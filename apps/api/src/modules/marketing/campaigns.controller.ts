import { BadRequestException, NotFoundException } from '../../http/exceptions';
import { z } from 'zod';
import { bestHour, EMAIL_BLOCK_TYPES, istHour, MERGE_TAGS, nextAtHour, renderEmail, splitAudience, validateEmailBlocks } from '@ubos/shared';
import { Prisma, type Tx } from '@ubos/database';
import { DbService } from '../../common/db.service';
import { auth, ctx, tenantId } from '../../common/context';
import { parse, parsePatch } from '../../common/errors';
import { scopeFilter } from '../../common/scope';
import { listWhere } from '../../common/lead-filter';
import { randomToken } from '../../auth/crypto';
import { Mailer } from '../../auth/mailer';
import { CampaignSender } from './campaign-sender';
import { asJson, cleanEmailVariants, cryptoRand, decideEmailTest, EmailAb, emailAbResults, emailVariants } from './ab';
import { controller, param } from '../../http/router';

const MAX_RECIPIENTS = 20_000;
const Base = z.object({
  name: z.string().trim().min(2).max(100), subject: z.string().trim().min(2).max(200), preheader: z.string().trim().max(200).nullable().optional(),
  blocks: z.array(z.record(z.string(), z.unknown())).max(60).optional(), brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(), listId: z.string().uuid().nullable().optional(),
}).merge(EmailAb);
const Winner = z.object({ key: z.enum(['A', 'B', 'C', 'D']) });
const Send = z.object({ mode: z.enum(['now', 'scheduled', 'best_time']), scheduledAt: z.coerce.date().optional() });
const Test = z.object({ email: z.string().trim().email().max(160).optional() });
const STARTER = [
  { type: 'heading', text: 'Hello {{first_name}},' },
  { type: 'text', text: 'Write your message here. Use **bold** for important words and [links](https://example.com) where needed.' },
  { type: 'button', label: 'Book a consultation', url: 'https://example.com' },
  { type: 'divider' },
  { type: 'text', text: 'Warm regards,\n{{org}}' },
];

/** Email campaigns of a business line: build, choose the audience, test, send now / at a time / at each person's best time, and read the report. */
export class EmailCampaignsController {
  constructor(private db: DbService, private mailer: Mailer, private sender: CampaignSender) {}

  private ws() {
    const ws = auth().workspaceId;
    if (!ws) throw new BadRequestException({ code: 'WORKSPACE_REQUIRED', message: 'Choose a business line first' });
    return ws;
  }

  options() {
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      const lists = await tx.leadList.findMany({ where: { isArchived: false, OR: [{ workspaceId: null }, { workspaceId: ws }] }, orderBy: { name: 'asc' }, select: { id: true, name: true, kind: true } });
      return {
        lists: lists.map((l) => ({ value: l.id, label: l.kind === 'smart' ? `${l.name} (segment)` : l.name })),
        blockTypes: Object.entries(EMAIL_BLOCK_TYPES).map(([value, label]) => ({ value, label })),
        mergeTags: Object.entries(MERGE_TAGS).map(([value, label]) => ({ value, label })),
      };
    });
  }

  list() {
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      const rows = await tx.emailCampaign.findMany({ where: { workspaceId: ws }, orderBy: { createdAt: 'desc' }, take: 200 });
      const stats = await tx.emailRecipient.groupBy({ by: ['campaignId', 'status'], where: { campaignId: { in: rows.map((r) => r.id) } }, _count: true });
      const opens = await tx.emailRecipient.groupBy({ by: ['campaignId'], where: { campaignId: { in: rows.map((r) => r.id) }, openedAt: { not: null } }, _count: true });
      const clicks = await tx.emailRecipient.groupBy({ by: ['campaignId'], where: { campaignId: { in: rows.map((r) => r.id) }, clickedAt: { not: null } }, _count: true });
      return rows.map((c) => {
        const by = (s: string) => stats.find((x) => x.campaignId === c.id && x.status === s)?._count ?? 0;
        return { id: c.id, name: c.name, subject: c.subject, status: c.status, sendMode: c.sendMode, scheduledAt: c.scheduledAt, startedAt: c.startedAt, finishedAt: c.finishedAt, createdAt: c.createdAt,
          recipients: stats.filter((x) => x.campaignId === c.id).reduce((n, x) => n + x._count, 0), sent: by('sent'), opened: opens.find((x) => x.campaignId === c.id)?._count ?? 0, clicked: clicks.find((x) => x.campaignId === c.id)?._count ?? 0 };
      });
    });
  }

  create(body: unknown) {
    const input = parse(Base, body);
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      if (input.listId) await listWhere(tx, input.listId, 'marketing.manage');
      const { blocks, error } = validateEmailBlocks(input.blocks ?? STARTER);
      if (error) throw new BadRequestException({ code: 'INVALID_BLOCKS', message: error });
      const ab = cleanEmailVariants(input.abVariants);
      const c = await tx.emailCampaign.create({ data: { tenantId: tenantId(), workspaceId: ws, name: input.name, subject: input.subject, preheader: input.preheader ?? null, blocks: blocks as unknown as Prisma.InputJsonValue, brandColor: input.brandColor ?? '#5b3fd6', listId: input.listId ?? null, createdById: auth().userId,
        abVariants: ab ? asJson(ab) : Prisma.DbNull, abTestPct: input.abTestPct, abMetric: input.abMetric, abWaitHours: input.abWaitHours } });
      await this.db.audit(tx, { workspaceId: ws, entity: 'email_campaign', entityId: c.id, action: 'email_campaign.created', newValue: { name: c.name } });
      return { id: c.id };
    });
  }

  one(id: string) {
    return this.db.tenant(async (tx) => {
      const c = await this.find(tx, id);
      const [byStatus, opened, clicked, unsub, links, recent] = await Promise.all([
        tx.emailRecipient.groupBy({ by: ['status'], where: { campaignId: id }, _count: true }),
        tx.emailRecipient.count({ where: { campaignId: id, openedAt: { not: null } } }),
        tx.emailRecipient.count({ where: { campaignId: id, clickedAt: { not: null } } }),
        tx.emailRecipient.count({ where: { campaignId: id, unsubscribedAt: { not: null } } }),
        tx.emailLinkClick.groupBy({ by: ['url'], where: { campaignId: id }, _count: true }),
        tx.emailRecipient.findMany({ where: { campaignId: id }, orderBy: [{ clickedAt: { sort: 'desc', nulls: 'last' } }, { openedAt: { sort: 'desc', nulls: 'last' } }], take: 200, select: { id: true, email: true, status: true, variant: true, sendAt: true, sentAt: true, openedAt: true, openCount: true, clickedAt: true, clickCount: true, unsubscribedAt: true, error: true, leadId: true } }),
      ]);
      const n = (s: string) => byStatus.find((x) => x.status === s)?._count ?? 0;
      const total = byStatus.reduce((a, x) => a + x._count, 0);
      const delivered = n('sent');
      const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0);
      const { blocks } = validateEmailBlocks(c.blocks);
      const render = (b: typeof blocks, pre: string | null) => (b.length ? renderEmail(b, { org: ctx().tenant!.name, brandColor: c.brandColor, preheader: pre ?? undefined, person: { name: auth().name, city: null }, unsubscribeUrl: '#' }).html : '');
      const preview = render(blocks, c.preheader);
      const variants = emailVariants(c.abVariants).map((v) => ({ ...v, preview: render(v.blocks ? validateEmailBlocks(v.blocks).blocks : blocks, v.preheader ?? c.preheader) }));
      const ab = variants.length ? { ...(await emailAbResults(tx, c)), held: await tx.emailRecipient.count({ where: { campaignId: id, status: 'held' } }) } : null;
      return {
        ...c, preview, variants, ab,
        stats: { total, queued: n('queued'), held: n('held'), sent: delivered, failed: n('failed'), bounced: n('bounced'), skipped: n('skipped'), opened, clicked, unsubscribed: unsub, openRate: pct(opened, delivered), clickRate: pct(clicked, delivered), clickToOpen: pct(clicked, opened) },
        links: links.map((l) => ({ url: l.url, clicks: l._count })).sort((a, b) => b.clicks - a.clicks), recipients: recent,
      };
    });
  }

  update(id: string, body: unknown) {
    const input = parsePatch(Base.partial(), body);
    return this.db.tenant(async (tx) => {
      const c = await this.find(tx, id);
      if (c.status !== 'draft') throw new BadRequestException({ code: 'NOT_DRAFT', message: 'Only a draft can be changed (duplicate it to send again)' });
      if (input.listId) await listWhere(tx, input.listId, 'marketing.manage');
      let blocks: Prisma.InputJsonValue | undefined;
      if (input.blocks) { const v = validateEmailBlocks(input.blocks); if (v.error) throw new BadRequestException({ code: 'INVALID_BLOCKS', message: v.error }); blocks = v.blocks as unknown as Prisma.InputJsonValue; }
      const ab = input.abVariants === undefined ? undefined : cleanEmailVariants(input.abVariants);
      await tx.emailCampaign.update({ where: { id }, data: { name: input.name, subject: input.subject, preheader: input.preheader, brandColor: input.brandColor, listId: input.listId, ...(blocks ? { blocks } : {}),
        ...(ab !== undefined ? { abVariants: ab ? asJson(ab) : Prisma.DbNull } : {}), abTestPct: input.abTestPct, abMetric: input.abMetric, abWaitHours: input.abWaitHours } });
      return { ok: true };
    });
  }

  /** How many people the campaign would go to right now (after opt-outs, missing emails, bounces and duplicates). */
  audience(id: string) {
    return this.db.tenant(async (tx) => {
      const c = await this.find(tx, id);
      const a = await this.recipients(tx, c);
      return { recipients: a.rows.length, skipped: a.skipped, max: MAX_RECIPIENTS };
    });
  }

  /** A test copy to the person (or an address they give), without tracking. */
  async test(id: string, body: unknown) {
    const input = parse(Test, body ?? {});
    const { c, to } = await this.db.tenant(async (tx) => {
      const c = await this.find(tx, id);
      const me = await tx.user.findUnique({ where: { id: auth().userId }, select: { email: true } });
      return { c, to: input.email ?? me?.email ?? null };
    });
    if (!to) throw new BadRequestException({ code: 'NO_EMAIL', message: 'Enter an email address for the test' });
    const { blocks, error } = validateEmailBlocks(c.blocks);
    if (error) throw new BadRequestException({ code: 'INVALID_BLOCKS', message: error });
    const { html, text } = renderEmail(blocks, { org: ctx().tenant!.name, brandColor: c.brandColor, preheader: c.preheader ?? undefined, person: { name: auth().name, city: null }, unsubscribeUrl: '#' });
    await this.mailer.send(to, `[TEST] ${c.subject}`, text, undefined, { html, fromName: ctx().tenant!.name }).catch(() => { throw new BadRequestException({ code: 'EMAIL_FAILED', message: 'The test email could not be sent' }); });
    return { sentTo: to };
  }

  /** Fixes the audience now and queues one email per person: now, at a time, or at each person's best hour. */
  async send(id: string, body: unknown) {
    const input = parse(Send, body);
    if (input.mode === 'scheduled' && (!input.scheduledAt || input.scheduledAt.getTime() < Date.now() + 60_000)) throw new BadRequestException({ code: 'BAD_TIME', message: 'Pick a time at least a minute from now' });
    const out = await this.db.tenant(async (tx) => {
      const c = await this.find(tx, id);
      if (c.status !== 'draft') throw new BadRequestException({ code: 'NOT_DRAFT', message: 'Already sent or scheduled' });
      const v = validateEmailBlocks(c.blocks);
      if (v.error) throw new BadRequestException({ code: 'INVALID_BLOCKS', message: v.error });
      const { rows, skipped } = await this.recipients(tx, c);
      if (!rows.length) throw new BadRequestException({ code: 'NO_RECIPIENTS', message: 'Nobody to send to (no emails, or everyone opted out)' });
      const start = input.mode === 'scheduled' ? input.scheduledAt! : new Date();
      const versions = emailVariants(c.abVariants);
      if (versions.length) {
        // A/B test: a random share of the audience gets the versions evenly; the rest wait for the winner.
        if (input.mode === 'best_time') throw new BadRequestException({ code: 'AB_BEST_TIME', message: 'An A/B test is sent now or at a set time, not at each person’s best time' });
        for (const v of versions) if (v.blocks && validateEmailBlocks(v.blocks).error) throw new BadRequestException({ code: 'INVALID_BLOCKS', message: `Version ${v.key} has a problem` });
        const keys = ['A', ...versions.map((v) => v.key)];
        if (rows.length < keys.length * 2) throw new BadRequestException({ code: 'AB_TOO_SMALL', message: `An A/B test with ${keys.length} versions needs at least ${keys.length * 2} recipients` });
        const { test, hold } = splitAudience(rows, keys, c.abTestPct, cryptoRand);
        const mk = (r: (typeof rows)[number], variant: string | null, status: string) => ({ tenantId: tenantId(), campaignId: id, leadId: r.leadId, customerId: r.customerId, email: r.email, token: randomToken(18), sendAt: start, variant, status });
        await tx.emailRecipient.createMany({ data: [...test.map((t) => mk(t.row, t.key, 'queued')), ...hold.map((r) => mk(r, null, 'held'))] });
        await tx.emailCampaign.update({ where: { id }, data: { status: 'scheduled', sendMode: input.mode, scheduledAt: input.mode === 'now' ? null : start, abStatus: 'testing', abDecideAt: new Date(start.getTime() + c.abWaitHours * 3_600_000), abWinner: null, abConfidence: null, abDecidedBy: null } });
        await this.db.audit(tx, { workspaceId: c.workspaceId, entity: 'email_campaign', entityId: id, action: 'email_campaign.sent', newValue: { mode: input.mode, recipients: rows.length, skipped, abTest: { versions: keys, inTest: test.length, held: hold.length, metric: c.abMetric, waitHours: c.abWaitHours } } });
        return { recipients: rows.length, skipped, inTest: test.length, held: hold.length };
      }
      let hourOf = (_e: string) => 0;
      if (input.mode === 'best_time') {
        const opens = await tx.emailRecipient.findMany({ where: { openedAt: { not: null } }, orderBy: { openedAt: 'desc' }, take: 5000, select: { email: true, openedAt: true } });
        const org = opens.slice(0, 500).map((o) => istHour(o.openedAt!));
        const per = new Map<string, number[]>();
        for (const o of opens) per.set(o.email, [...(per.get(o.email) ?? []), istHour(o.openedAt!)].slice(0, 20));
        hourOf = (e) => bestHour(per.get(e) ?? [], org);
      }
      await tx.emailRecipient.createMany({ data: rows.map((r) => ({ tenantId: tenantId(), campaignId: id, leadId: r.leadId, customerId: r.customerId, email: r.email, token: randomToken(18), sendAt: input.mode === 'best_time' ? nextAtHour(start, hourOf(r.email)) : start })) });
      await tx.emailCampaign.update({ where: { id }, data: { status: 'scheduled', sendMode: input.mode, scheduledAt: input.mode === 'now' ? null : start } });
      await this.db.audit(tx, { workspaceId: c.workspaceId, entity: 'email_campaign', entityId: id, action: 'email_campaign.sent', newValue: { mode: input.mode, recipients: rows.length, skipped } });
      return { recipients: rows.length, skipped };
    });
    if (input.mode === 'now') { const t = ctx().tenant!; setImmediate(() => this.sender.runTenantAs(t).catch(() => undefined)); }
    return { status: 'scheduled', ...out };
  }

  cancel(id: string) {
    return this.db.tenant(async (tx) => {
      const c = await this.find(tx, id);
      if (c.status !== 'scheduled' && c.status !== 'sending') throw new BadRequestException({ code: 'NOT_OUT', message: 'Only a scheduled or sending campaign can be stopped' });
      const r = await tx.emailRecipient.updateMany({ where: { campaignId: id, status: { in: ['queued', 'held'] } }, data: { status: 'skipped', error: 'campaign stopped' } });
      await tx.emailCampaign.update({ where: { id }, data: { status: 'cancelled', finishedAt: new Date(), ...(c.abStatus === 'testing' ? { abStatus: 'decided', abDecidedBy: 'stopped' } : {}) } });
      await this.db.audit(tx, { workspaceId: c.workspaceId, entity: 'email_campaign', entityId: id, action: 'email_campaign.cancelled', newValue: { notSent: r.count } });
      return { notSent: r.count };
    });
  }

  duplicate(id: string) {
    return this.db.tenant(async (tx) => {
      const c = await this.find(tx, id);
      const n = await tx.emailCampaign.create({ data: { tenantId: tenantId(), workspaceId: c.workspaceId, name: `${c.name} (copy)`.slice(0, 100), subject: c.subject, preheader: c.preheader, blocks: c.blocks as Prisma.InputJsonValue, brandColor: c.brandColor, listId: c.listId, createdById: auth().userId,
        abVariants: c.abVariants === null ? Prisma.DbNull : asJson(c.abVariants), abTestPct: c.abTestPct, abMetric: c.abMetric, abWaitHours: c.abWaitHours } });
      return { id: n.id };
    });
  }

  /** Ends an A/B test early with the version a person picks; the held-back people get it now. */
  async winner(id: string, body: unknown) {
    const input = parse(Winner, body);
    const out = await this.db.tenant(async (tx) => {
      const c = await this.find(tx, id);
      if (c.abStatus !== 'testing') throw new BadRequestException({ code: 'AB_NOT_TESTING', message: 'This campaign has no test running' });
      if (!['A', ...emailVariants(c.abVariants).map((v) => v.key)].includes(input.key)) throw new BadRequestException({ code: 'AB_KEY', message: 'No such version' });
      const r = await decideEmailTest(tx, c, auth().userId, input.key);
      if (!r) throw new BadRequestException({ code: 'AB_NOT_TESTING', message: 'This campaign has no test running' });
      await this.db.audit(tx, { workspaceId: c.workspaceId, entity: 'email_campaign', entityId: id, action: 'email_campaign.ab_winner', newValue: { winner: r.winner, chosenBy: 'person', confidence: r.confidence, released: r.released } });
      return r;
    });
    const t = ctx().tenant!; setImmediate(() => this.sender.runTenantAs(t).catch(() => undefined));
    return out;
  }

  // ── helpers ──

  private async find(tx: Tx, id: string) {
    const c = await tx.emailCampaign.findUnique({ where: { id } });
    if (!c || c.workspaceId !== auth().workspaceId) throw new NotFoundException({ code: 'CAMPAIGN_NOT_FOUND', message: 'Campaign not found' });
    return c;
  }

  /** Leads in the person's reach (and in the list, if one is chosen) with an email; opted-out, erased and bounced addresses and repeats are skipped. */
  private async recipients(tx: Tx, c: { workspaceId: string; listId: string | null }) {
    const leads = await tx.lead.findMany({
      where: { AND: [await scopeFilter(tx, 'marketing.manage'), { workspaceId: c.workspaceId }, c.listId ? await listWhere(tx, c.listId, 'marketing.manage') : {}] },
      select: { id: true, customerId: true, customer: { select: { email: true, emailOptOut: true, erasedAt: true, mergedIntoId: true } } }, orderBy: { createdAt: 'desc' }, take: MAX_RECIPIENTS * 2,
    });
    const bounced = new Set((await tx.emailRecipient.findMany({ where: { status: 'bounced' }, select: { email: true }, distinct: ['email'] })).map((r) => r.email));
    const seen = new Set<string>();
    const rows: { leadId: string; customerId: string; email: string }[] = [];
    let skipped = 0;
    for (const l of leads) {
      const e = l.customer.email?.trim().toLowerCase();
      if (!e || l.customer.emailOptOut || l.customer.erasedAt || l.customer.mergedIntoId || bounced.has(e) || seen.has(e)) { skipped++; continue; }
      seen.add(e);
      rows.push({ leadId: l.id, customerId: l.customerId, email: e });
      if (rows.length >= MAX_RECIPIENTS) break;
    }
    return { rows, skipped };
  }
}

/** Routes of EmailCampaignsController (Express). */
export const EmailCampaignsRoutes = controller({ prefix: 'api/v1', feature: 'module.marketing', create: (get) => new EmailCampaignsController(get(DbService), get(Mailer), get(CampaignSender)) }, (r, c) => {
  r.get('email-campaigns/options', { perm: 'marketing.manage' }, () => c.options());
  r.get('email-campaigns', { perm: 'marketing.manage' }, () => c.list());
  r.post('email-campaigns', { perm: 'marketing.manage' }, (req) => c.create(req.body));
  r.get('email-campaigns/:id', { perm: 'marketing.manage' }, (req) => c.one(param(req, 'id')));
  r.patch('email-campaigns/:id', { perm: 'marketing.manage' }, (req) => c.update(param(req, 'id'), req.body));
  r.post('email-campaigns/:id/audience', { perm: 'marketing.manage', status: 200 }, (req) => c.audience(param(req, 'id')));
  r.post('email-campaigns/:id/test', { perm: 'marketing.manage', status: 200 }, (req) => c.test(param(req, 'id'), req.body));
  r.post('email-campaigns/:id/send', { perm: 'marketing.manage', status: 200 }, (req) => c.send(param(req, 'id'), req.body));
  r.post('email-campaigns/:id/cancel', { perm: 'marketing.manage', status: 200 }, (req) => c.cancel(param(req, 'id')));
  r.post('email-campaigns/:id/duplicate', { perm: 'marketing.manage' }, (req) => c.duplicate(param(req, 'id')));
  r.post('email-campaigns/:id/ab/winner', { perm: 'marketing.manage', status: 200 }, (req) => c.winner(param(req, 'id'), req.body));
});
