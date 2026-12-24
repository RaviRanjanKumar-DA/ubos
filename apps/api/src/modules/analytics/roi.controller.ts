import { BadRequestException, NotFoundException } from '../../http/exceptions';
import { z } from 'zod';
import { CHANNELS, channelLabel, channelOf, parseSpendRow, roiMetrics } from '@ubos/shared';
import type { Tx } from '@ubos/database';
import { DbService } from '../../common/db.service';
import { auth, tenantId } from '../../common/context';
import { parse, parsePatch } from '../../common/errors';
import { scopeFilter } from '../../common/scope';
import { dealValue, loadLookups } from './engine';
import { controller, param, query } from '../../http/router';

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const RoiQuery = z.object({ from: Day.optional(), to: Day.optional(), model: z.enum(['first', 'last']).default('first'), groupBy: z.enum(['channel', 'campaign']).default('channel') });
const Spend = z.object({
  day: Day, channel: z.string().trim().min(2).max(40), campaign: z.string().trim().max(120).nullable().optional(), amountPaise: z.number().int().min(0).max(10_000_000_000),
  clicks: z.number().int().min(0).nullable().optional(), impressions: z.number().int().min(0).nullable().optional(), note: z.string().trim().max(300).nullable().optional(),
});
const Import = z.object({ rows: z.array(z.record(z.string(), z.string())).min(1).max(5000), dryRun: z.boolean().default(false) });
const istToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const startOf = (day: string) => new Date(`${day}T00:00:00+05:30`);
const NO_CAMPAIGN = '(no campaign)';
const normChannel = (c: string) => channelOf({ utm_source: c.toLowerCase() });

/** Source ROI: leads, sales and money received per channel or campaign against ad spend; and the ad spend itself. */
export class RoiController {
  constructor(private db: DbService) {}

  roi(query: unknown) {
    const q = parse(RoiQuery, query);
    const to = q.to ?? istToday();
    const from = q.from ?? `${to.slice(0, 8)}01`;
    if (from > to) throw new BadRequestException({ code: 'BAD_RANGE', message: 'The start date is after the end date' });
    return this.db.tenant(async (tx) => {
      const L = await loadLookups(tx, tenantId());
      const wsFilter = auth().workspaceId ? [auth().workspaceId!] : auth().accessibleWorkspaceIds;
      // Leads that first enquired in the period (each is counted once, under its first or last touch).
      const leads = await tx.lead.findMany({
        where: { AND: [await scopeFilter(tx, 'marketing.manage'), { workspaceId: { in: wsFilter }, createdAt: { gte: startOf(from), lt: new Date(startOf(to).getTime() + 86_400_000) } }] },
        select: { id: true, source: true, stageId: true, workspaceId: true, customFields: true }, take: 50_000,
      });
      const ids = leads.map((l) => l.id);
      const touches = await tx.leadTouch.findMany({ where: { leadId: { in: ids } }, orderBy: { at: 'asc' }, select: { leadId: true, channel: true, utmCampaign: true } });
      const first = new Map<string, { channel: string; campaign: string | null }>(), last = new Map<string, { channel: string; campaign: string | null }>();
      for (const t of touches) { const v = { channel: t.channel, campaign: t.utmCampaign }; if (!first.has(t.leadId)) first.set(t.leadId, v); last.set(t.leadId, v); }
      const pays = await tx.payment.groupBy({ by: ['leadId'], where: { leadId: { in: ids }, isVoided: false }, _sum: { amountPaise: true } });
      const paid = new Map(pays.map((p) => [p.leadId!, p._sum.amountPaise ?? 0]));
      const spend = await tx.adSpend.findMany({ where: { isArchived: false, workspaceId: { in: wsFilter }, day: { gte: from, lte: to } } });

      const key = (channel: string, campaign: string | null) => (q.groupBy === 'channel' ? channel : `${channel}|${(campaign ?? '').trim().toLowerCase() || NO_CAMPAIGN}`);
      const rows = new Map<string, { channel: string; campaign: string | null; spendPaise: number; leads: number; won: number; revenuePaise: number; wonValuePaise: number; clicks: number }>();
      const row = (channel: string, campaign: string | null) => {
        const k = key(channel, campaign);
        if (!rows.has(k)) rows.set(k, { channel, campaign: q.groupBy === 'campaign' ? (campaign?.trim() || NO_CAMPAIGN) : null, spendPaise: 0, leads: 0, won: 0, revenuePaise: 0, wonValuePaise: 0, clicks: 0 });
        return rows.get(k)!;
      };
      let untracked = 0;
      for (const l of leads) {
        const t = (q.model === 'first' ? first : last).get(l.id);
        if (!t) untracked++;
        const r = row(t?.channel ?? channelOf({}, l.source), t?.campaign ?? null);
        r.leads++;
        if (L.stages.get(l.stageId)?.isWon) { r.won++; r.wonValuePaise += dealValue(L, l.workspaceId, l.customFields); }
        r.revenuePaise += paid.get(l.id) ?? 0;
      }
      for (const s of spend) { const r = row(s.channel, s.campaign); r.spendPaise += s.amountPaise; r.clicks += s.clicks ?? 0; }
      const out = [...rows.values()].map((r) => ({ ...r, label: channelLabel(r.channel), ...roiMetrics(r) })).sort((a, b) => b.spendPaise - a.spendPaise || b.leads - a.leads);
      const tot = out.reduce((a, r) => ({ spendPaise: a.spendPaise + r.spendPaise, leads: a.leads + r.leads, won: a.won + r.won, revenuePaise: a.revenuePaise + r.revenuePaise, wonValuePaise: a.wonValuePaise + r.wonValuePaise }), { spendPaise: 0, leads: 0, won: 0, revenuePaise: 0, wonValuePaise: 0 });
      return { from, to, model: q.model, groupBy: q.groupBy, rows: out, totals: { ...tot, ...roiMetrics(tot) }, untrackedLeads: untracked, channels: Object.entries(CHANNELS).map(([value, label]) => ({ value, label })) };
    });
  }

  /** Where one lead came from: every enquiry with its UTM tags, click ids, referrer and page. */
  touches(id: string) {
    return this.db.tenant(async (tx) => {
      const lead = await tx.lead.findFirst({ where: { AND: [await scopeFilter(tx, 'crm.lead.view'), { id }] }, select: { id: true, source: true, createdAt: true } });
      if (!lead) throw new NotFoundException({ code: 'LEAD_NOT_FOUND', message: 'Lead not found' });
      const rows = await tx.leadTouch.findMany({ where: { leadId: id }, orderBy: { at: 'asc' } });
      const shape = (t: (typeof rows)[number]) => ({ ...t, channelLabel: channelLabel(t.channel) });
      return { touches: rows.map(shape), first: rows[0] ? shape(rows[0]) : null, last: rows.length ? shape(rows[rows.length - 1]) : null, fallback: rows.length ? null : { channel: channelOf({}, lead.source), channelLabel: channelLabel(channelOf({}, lead.source)), at: lead.createdAt } };
    });
  }

  // ── Ad spend ──

  spend(fromQ?: string, toQ?: string) {
    const ws = this.ws();
    const to = toQ && /^\d{4}-\d{2}-\d{2}$/.test(toQ) ? toQ : istToday();
    const from = fromQ && /^\d{4}-\d{2}-\d{2}$/.test(fromQ) ? fromQ : `${to.slice(0, 8)}01`;
    return this.db.tenant(async (tx) => {
      const rows = await tx.adSpend.findMany({ where: { workspaceId: ws, isArchived: false, day: { gte: from, lte: to } }, orderBy: [{ day: 'desc' }, { channel: 'asc' }], take: 2000 });
      return { from, to, rows: rows.map((r) => ({ ...r, channelLabel: channelLabel(r.channel) })), totalPaise: rows.reduce((n, r) => n + r.amountPaise, 0) };
    });
  }

  add(body: unknown) {
    const input = parse(Spend, body);
    const ws = this.ws();
    if (input.day > istToday()) throw new BadRequestException({ code: 'FUTURE_DAY', message: 'Spend can only be entered for today or earlier' });
    return this.db.tenant(async (tx) => {
      const r = await tx.adSpend.create({ data: { tenantId: tenantId(), workspaceId: ws, day: input.day, channel: normChannel(input.channel), campaign: input.campaign || null, amountPaise: input.amountPaise, clicks: input.clicks ?? null, impressions: input.impressions ?? null, note: input.note ?? null, createdById: auth().userId } });
      await this.db.audit(tx, { workspaceId: ws, entity: 'ad_spend', entityId: r.id, action: 'ad_spend.added', newValue: { day: r.day, channel: r.channel, amountPaise: r.amountPaise } });
      return r;
    });
  }

  edit(id: string, body: unknown) {
    const input = parsePatch(Spend.partial(), body);
    return this.db.tenant(async (tx) => {
      const r = await this.find(tx, id);
      const next = await tx.adSpend.update({ where: { id }, data: { day: input.day, channel: input.channel ? normChannel(input.channel) : undefined, campaign: input.campaign, amountPaise: input.amountPaise, clicks: input.clicks, impressions: input.impressions, note: input.note } });
      await this.db.audit(tx, { workspaceId: r.workspaceId, entity: 'ad_spend', entityId: id, action: 'ad_spend.changed', oldValue: { amountPaise: r.amountPaise, day: r.day }, newValue: { amountPaise: next.amountPaise, day: next.day } });
      return next;
    });
  }

  /** Archived, never deleted (reports stop counting it). */
  archive(id: string) {
    return this.db.tenant(async (tx) => {
      const r = await this.find(tx, id);
      await tx.adSpend.update({ where: { id }, data: { isArchived: true } });
      await this.db.audit(tx, { workspaceId: r.workspaceId, entity: 'ad_spend', entityId: id, action: 'ad_spend.archived', newValue: { day: r.day, channel: r.channel, amountPaise: r.amountPaise } });
      return { ok: true };
    });
  }

  /**
   * CSV import (date, channel, campaign, amount, clicks, impressions). With dryRun it only checks. A line for a day,
   * channel and campaign that already exists replaces the amount, so importing the same file twice does not double it.
   */
  import(body: unknown) {
    const input = parse(Import, body);
    const ws = this.ws();
    const today = istToday();
    const parsed = input.rows.map((r, i) => { const p = parseSpendRow(r); if (p.day && p.day > today) p.errors.push('date is in the future'); return { line: i + 2, ...p }; });
    const bad = parsed.filter((p) => p.errors.length);
    if (input.dryRun || bad.length) return { ok: !bad.length, rows: parsed.length, errors: bad.slice(0, 50).map((b) => ({ line: b.line, errors: b.errors })), totalPaise: parsed.reduce((n, p) => n + p.amountPaise, 0) };
    return this.db.tenant(async (tx) => {
      let added = 0, updated = 0;
      for (const p of parsed) {
        const existing = await tx.adSpend.findFirst({ where: { workspaceId: ws, isArchived: false, day: p.day!, channel: p.channel, campaign: p.campaign } });
        if (existing) { await tx.adSpend.update({ where: { id: existing.id }, data: { amountPaise: p.amountPaise, clicks: p.clicks, impressions: p.impressions, origin: 'csv' } }); updated++; }
        else { await tx.adSpend.create({ data: { tenantId: tenantId(), workspaceId: ws, day: p.day!, channel: p.channel, campaign: p.campaign, amountPaise: p.amountPaise, clicks: p.clicks, impressions: p.impressions, origin: 'csv', createdById: auth().userId } }); added++; }
      }
      await this.db.audit(tx, { workspaceId: ws, entity: 'ad_spend', entityId: ws, action: 'ad_spend.imported', newValue: { added, updated } });
      return { ok: true, added, updated, totalPaise: parsed.reduce((n, p) => n + p.amountPaise, 0) };
    }, { timeoutMs: 60_000 });
  }

  private ws() {
    const ws = auth().workspaceId;
    if (!ws) throw new BadRequestException({ code: 'WORKSPACE_REQUIRED', message: 'Choose a business line first' });
    return ws;
  }

  private async find(tx: Tx, id: string) {
    const r = await tx.adSpend.findUnique({ where: { id } });
    if (!r || r.isArchived || r.workspaceId !== auth().workspaceId) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Spend line not found' });
    return r;
  }
}

/** Routes of RoiController (Express). */
export const RoiRoutes = controller({ prefix: 'api/v1', feature: 'module.marketing', create: (get) => new RoiController(get(DbService)) }, (r, c) => {
  r.get('roi', { perm: 'marketing.manage' }, (req) => c.roi(query(req)));
  r.get('leads/:id/touches', { perm: 'crm.lead.view' }, (req) => c.touches(param(req, 'id')));
  r.get('ad-spend', { perm: 'marketing.manage' }, (req) => c.spend(query(req, 'from'), query(req, 'to')));
  r.post('ad-spend', { perm: 'marketing.manage' }, (req) => c.add(req.body));
  r.patch('ad-spend/:id', { perm: 'marketing.manage' }, (req) => c.edit(param(req, 'id'), req.body));
  r.post('ad-spend/:id/archive', { perm: 'marketing.manage', status: 200 }, (req) => c.archive(param(req, 'id')));
  r.post('ad-spend/import', { perm: 'marketing.manage', status: 200 }, (req) => c.import(req.body));
});
