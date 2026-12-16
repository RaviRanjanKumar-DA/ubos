import { BadRequestException, NotFoundException } from '../../http/exceptions';
import { z } from 'zod';
import { attainment, FORECAST_CATEGORIES, forecastPeriod, rollUpForecast, type ForecastCategory, type ForecastDeal, type ForecastTotals } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { DbService } from '../../common/db.service';
import { auth, tenantId } from '../../common/context';
import { parse } from '../../common/errors';
import { scopeFilter } from '../../common/scope';
import { visibleUserIds } from '../../common/people';
import { activity } from '../../common/lead-ops';
import { dealValue, loadLookups, type Lookups } from './engine';
import { controller, param, query } from '../../http/router';

const CATS = Object.keys(FORECAST_CATEGORIES) as [ForecastCategory, ...ForecastCategory[]];
const Q = z.object({
  period: z.enum(['month', 'quarter']).default('month'),
  offset: z.coerce.number().int().min(-12).max(12).default(0),
  groupBy: z.enum(['owner', 'team', 'workspace']).default('owner'),
});
const Edit = z.object({
  expectedCloseAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date').nullable().optional(),
  forecastCategory: z.enum(CATS).nullable().optional(),
}).refine((b) => b.expectedCloseAt !== undefined || b.forecastCategory !== undefined, 'Nothing to change');

const LIMIT = 5000;
const istDay = (d = new Date()) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const istDate = (day: string) => new Date(`${day}T12:00:00+05:30`); // noon, so the date never shifts
const showDay = (d: Date | null) => (d ? d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' }) : 'no date');
type Row = { id: string; ownerId: string | null; workspaceId: string; stageId: string; customFields: Prisma.JsonValue; expectedCloseAt: Date | null; forecastCategory: string | null; stageChangedAt: Date };

/**
 * Sales forecast: deals won in a month or quarter plus open deals expected to close in it, rolled up by person, team or
 * business line, against quotas (Goals on "won value"). Each viewer sees only the leads their access allows.
 */
export class ForecastController {
  constructor(private db: DbService) {}

  forecast(query: unknown) {
    const q = parse(Q, query);
    return this.db.tenant(async (tx) => {
      const L = await loadLookups(tx, tenantId());
      const P = forecastPeriod(q.period, q.offset);
      const scope = await scopeFilter(tx, 'crm.lead.view');
      const rows = await this.deals(tx, L, scope, P.from, P.to);
      const toDeal = (r: Row): ForecastDeal => ({ valuePaise: dealValue(L, r.workspaceId, r.customFields), probability: L.stages.get(r.stageId)?.prob ?? 0, category: (r.forecastCategory as ForecastCategory | null) ?? null, won: !!L.stages.get(r.stageId)?.isWon });

      // Groups
      const teamOf = new Map<string, string | null>();
      const teamNames = new Map<string, string>();
      if (q.groupBy === 'team') {
        const users = await tx.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.ownerId).filter(Boolean) as string[])] } }, select: { id: true, teamId: true } });
        for (const u of users) teamOf.set(u.id, u.teamId);
        for (const t of await tx.team.findMany({ select: { id: true, name: true } })) teamNames.set(t.id, t.name);
      }
      const keyOf = (r: Row) => (q.groupBy === 'owner' ? r.ownerId ?? 'none' : q.groupBy === 'team' ? (r.ownerId ? teamOf.get(r.ownerId) ?? 'none' : 'none') : r.workspaceId);
      const nameOf = (k: string) => (k === 'none' ? (q.groupBy === 'owner' ? 'Unassigned' : 'No team') : q.groupBy === 'owner' ? L.users.get(k) ?? 'Former user' : q.groupBy === 'team' ? teamNames.get(k) ?? 'Team' : L.workspaces.get(k)?.name ?? 'Business line');
      const groups = new Map<string, Row[]>();
      for (const r of rows) { const k = keyOf(r); groups.set(k, [...(groups.get(k) ?? []), r]); }

      // Quotas: Goals on "won value" for this kind of period.
      const goals = await tx.goal.findMany({ where: { isArchived: false, metric: 'won_value', period: q.period } });
      const okWs = (g: { workspaceId: string | null }) => !g.workspaceId || auth().accessibleWorkspaceIds.includes(g.workspaceId);
      const quotaFor = (k: string): number | null => {
        const sum = (gs: typeof goals) => (gs.length ? gs.reduce((n, g) => n + g.target, 0) : null);
        if (q.groupBy === 'owner') return sum(goals.filter((g) => g.userId === k && okWs(g)));
        if (q.groupBy === 'team') return sum(goals.filter((g) => g.teamId === k && !g.userId && okWs(g)));
        return sum(goals.filter((g) => g.workspaceId === k && !g.userId && !g.teamId));
      };
      const groupRows = [...groups].map(([k, list]) => {
        const t = rollUpForecast(list.map(toDeal));
        const quota = k === 'none' ? null : quotaFor(k);
        return { key: k, name: nameOf(k), ...t, quota, attainment: attainment(t.won, quota) };
      }).sort((a, b) => b.bestCase - a.bestCase || a.name.localeCompare(b.name));
      const totals = rollUpForecast(rows.map(toDeal));
      const orgGoal = goals.filter((g) => !g.userId && !g.teamId && (auth().workspaceId ? g.workspaceId === auth().workspaceId : !g.workspaceId));
      const totalQuota = orgGoal.length ? orgGoal.reduce((n, g) => n + g.target, 0) : groupRows.some((g) => g.quota) ? groupRows.reduce((n, g) => n + (g.quota ?? 0), 0) : null;

      // Open deals without a close date (they are in nobody's forecast until dated).
      const openIds = [...L.stages].filter(([, s]) => !s.isWon && !s.isLost).map(([id]) => id);
      const undated = await tx.lead.findMany({ where: { AND: [scope, { stageId: { in: openIds }, expectedCloseAt: null }] }, select: { workspaceId: true, customFields: true }, take: LIMIT });

      // Deals list: open deals closing in the period, biggest first.
      const canEdit = new Set((await tx.lead.findMany({ where: { AND: [await scopeFilter(tx, 'crm.lead.update'), { id: { in: rows.map((r) => r.id) } }] }, select: { id: true } })).map((r) => r.id));
      const open = rows.filter((r) => !L.stages.get(r.stageId)?.isWon);
      const names = new Map((await tx.lead.findMany({ where: { id: { in: open.map((r) => r.id) } }, select: { id: true, customer: { select: { name: true } } } })).map((l) => [l.id, l.customer.name]));
      const deals = open.map((r) => {
        const st = L.stages.get(r.stageId);
        return { id: r.id, name: names.get(r.id) ?? '', owner: r.ownerId ? L.users.get(r.ownerId) ?? null : null, stage: st?.name ?? '', stageColor: st?.color ?? null, probability: st?.prob ?? 0, valuePaise: dealValue(L, r.workspaceId, r.customFields), expectedCloseAt: r.expectedCloseAt, category: r.forecastCategory ?? 'pipeline', workspace: L.workspaces.get(r.workspaceId)?.name ?? '', canEdit: canEdit.has(r.id) };
      }).sort((a, b) => b.valuePaise - a.valuePaise).slice(0, 300);

      // Trend (current periods only) and what moved recently.
      if (q.offset === 0) await this.snapshot(tx, L, P);
      const visible = await visibleUserIds(tx);
      const snaps = await tx.forecastSnapshot.findMany({ where: { periodKey: P.key, ...(visible ? { ownerId: { in: [...visible, ...(auth().permissions['crm.lead.view'] === 'ORGANIZATION' || auth().permissions['crm.lead.view'] === 'WORKSPACE' ? ['none'] : [])] } } : {}) }, orderBy: { day: 'asc' } });
      const byDay = new Map<string, { day: string; won: number; commit: number; bestCase: number; weighted: number }>();
      for (const s of snaps) {
        const d = byDay.get(s.day) ?? { day: s.day, won: 0, commit: 0, bestCase: 0, weighted: 0 };
        d.won += Number(s.wonPaise); d.commit += Number(s.commitPaise); d.bestCase += Number(s.bestPaise); d.weighted += Number(s.weightedPaise);
        byDay.set(s.day, d);
      }
      const moved = await tx.leadActivity.findMany({ where: { type: 'forecast', createdAt: { gte: new Date(Date.now() - 14 * 86_400_000) }, lead: scope }, orderBy: { createdAt: 'desc' }, take: 30, select: { id: true, leadId: true, remark: true, userId: true, createdAt: true, lead: { select: { customer: { select: { name: true } } } } } });

      return {
        period: { key: P.key, label: P.label, from: P.from, to: P.to, kind: q.period, offset: q.offset },
        hasValueField: [...L.workspaces.values()].some((w) => !!w.valueFieldKey),
        totals: { ...totals, quota: totalQuota, attainment: attainment(totals.won, totalQuota) },
        groups: groupRows,
        undated: { count: undated.length, valuePaise: undated.reduce((n, l) => n + dealValue(L, l.workspaceId, l.customFields), 0) },
        deals, trend: [...byDay.values()],
        moved: moved.map((m) => ({ id: m.id, leadId: m.leadId, name: m.lead.customer.name, text: m.remark, by: m.userId ? L.users.get(m.userId) ?? '' : '', at: m.createdAt })),
        categories: Object.entries(FORECAST_CATEGORIES).map(([value, label]) => ({ value, label })),
        canSetQuotas: !!auth().permissions['crm.goal.manage'],
      };
    });
  }

  /** The owner's close date and forecast category for one open lead; every change is on the lead's journey. */
  edit(id: string, body: unknown) {
    const input = parse(Edit, body);
    return this.db.tenant(async (tx) => {
      const lead = await tx.lead.findFirst({ where: { AND: [await scopeFilter(tx, 'crm.lead.update'), { id }] } });
      if (!lead) throw new NotFoundException({ code: 'LEAD_NOT_FOUND', message: 'Lead not found' });
      const st = await tx.leadStage.findUnique({ where: { id: lead.stageId }, select: { isWon: true, isLost: true } });
      if (st?.isWon || st?.isLost) throw new BadRequestException({ code: 'LEAD_CLOSED', message: 'This lead is already won or lost' });
      const data: Prisma.LeadUpdateInput = {};
      const said: string[] = [];
      if (input.expectedCloseAt !== undefined) {
        const next = input.expectedCloseAt ? istDate(input.expectedCloseAt) : null;
        if ((lead.expectedCloseAt ? istDay(lead.expectedCloseAt) : null) !== input.expectedCloseAt) {
          data.expectedCloseAt = next;
          said.push(`Expected close ${lead.expectedCloseAt ? `moved from ${showDay(lead.expectedCloseAt)} to` : 'set to'} ${showDay(next)}`);
        }
      }
      if (input.forecastCategory !== undefined && (lead.forecastCategory ?? null) !== input.forecastCategory) {
        data.forecastCategory = input.forecastCategory;
        const name = (c: string | null) => (c ? FORECAST_CATEGORIES[c as ForecastCategory].split(' (')[0] : 'Pipeline');
        said.push(`Forecast ${name(lead.forecastCategory)} → ${name(input.forecastCategory)}`);
      }
      if (!said.length) return { id, expectedCloseAt: lead.expectedCloseAt, forecastCategory: lead.forecastCategory, changed: false };
      const next = await tx.lead.update({ where: { id }, data });
      await tx.leadActivity.create({ data: activity(lead, auth().userId, { type: 'forecast', remark: said.join(' · '), data: { from: { closeAt: lead.expectedCloseAt, category: lead.forecastCategory }, to: { closeAt: next.expectedCloseAt, category: next.forecastCategory } } }) });
      return { id, expectedCloseAt: next.expectedCloseAt, forecastCategory: next.forecastCategory, changed: true };
    });
  }

  /** Won in the period, or open and expected to close in it. */
  private deals(tx: Tx, L: Lookups, scope: Prisma.LeadWhereInput, from: Date, to: Date): Promise<Row[]> {
    const won = [...L.stages].filter(([, s]) => s.isWon).map(([id]) => id);
    const open = [...L.stages].filter(([, s]) => !s.isWon && !s.isLost).map(([id]) => id);
    return tx.lead.findMany({
      where: { AND: [scope, { OR: [{ stageId: { in: won }, stageChangedAt: { gte: from, lt: to } }, { stageId: { in: open }, expectedCloseAt: { gte: from, lt: to } }] }] },
      select: { id: true, ownerId: true, workspaceId: true, stageId: true, customFields: true, expectedCloseAt: true, forecastCategory: true, stageChangedAt: true },
      take: LIMIT,
    });
  }

  /** Today's forecast per owner for the whole organization, written once a day (on the first look) for the trend. */
  private async snapshot(tx: Tx, L: Lookups, P: { key: string; from: Date; to: Date }) {
    const day = istDay();
    if (await tx.forecastSnapshot.findFirst({ where: { periodKey: P.key, day }, select: { id: true } })) return;
    const rows = await this.deals(tx, L, { deletedAt: null }, P.from, P.to);
    const by = new Map<string, ForecastDeal[]>();
    for (const r of rows) {
      const k = r.ownerId ?? 'none';
      by.set(k, [...(by.get(k) ?? []), { valuePaise: dealValue(L, r.workspaceId, r.customFields), probability: L.stages.get(r.stageId)?.prob ?? 0, category: (r.forecastCategory as ForecastCategory | null) ?? null, won: !!L.stages.get(r.stageId)?.isWon }]);
    }
    const data = [...by].map(([ownerId, ds]) => { const t: ForecastTotals = rollUpForecast(ds); return { tenantId: tenantId(), periodKey: P.key, day, ownerId, wonPaise: BigInt(t.won), commitPaise: BigInt(t.commit), bestPaise: BigInt(t.bestCase), pipelinePaise: BigInt(t.pipeline), weightedPaise: BigInt(t.weighted) }; });
    if (!data.length) data.push({ tenantId: tenantId(), periodKey: P.key, day, ownerId: 'none', wonPaise: 0n, commitPaise: 0n, bestPaise: 0n, pipelinePaise: 0n, weightedPaise: 0n });
    await tx.forecastSnapshot.createMany({ data, skipDuplicates: true });
  }
}

/** Routes of ForecastController (Express). */
export const ForecastRoutes = controller({ prefix: 'api/v1', feature: 'module.crm', create: (get) => new ForecastController(get(DbService)) }, (r, c) => {
  r.get('forecast', { perm: 'crm.lead.view' }, (req) => c.forecast(query(req)));
  r.patch('leads/:id/forecast', { perm: 'crm.lead.update' }, (req) => c.edit(param(req, 'id'), req.body));
});
