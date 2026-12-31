import { BadRequestException, ConflictException, ForbiddenException, NotFoundException, UnauthorizedException } from '../../http/exceptions';
import { every } from '../../common/every';
import { Logger } from '../../common/logger';
import type { Request } from 'express';
import { z } from 'zod';
import { DIALER_AGENT_STATUS, DIALER_LIMITS, LIVE_TENANT_STATUSES, abandonPct, afterAttempt, agentDayStart, callerEnded, dialerOpen, linesToDial, pickAgent, type AttemptStatus } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { DbService } from '../../common/db.service';
import { auth, contextStore, ctx, tenantId, type TenantInfo } from '../../common/context';
import { licensed } from '../../common/auth-for';
import { parse } from '../../common/errors';
import { isDevMode } from '../../common/env';
import { scopeFilter } from '../../common/scope';
import { activity } from '../../common/lead-ops';
import { assertPublicUrl, publicFetch } from '../../common/ssrf';
import { isSandbox } from '../../common/sandbox-guard';
import { signBody, verifySigned } from '../../common/signed';
import { live } from '../../common/live';
import { decrypt, encrypt } from '../../auth/crypto';
import { asTenant, rateLimit } from '../integration-runtime';
import { apiBase } from '../connected/providers';
import { callAllowed, closeDecided } from './call-lists';
import { controller, header, param, uuid } from '../../http/router';

/** Tests only (never in production): dial at any hour. */
const anyHour = () => isDevMode() && process.env.DIALER_ANY_HOUR === 'true';
const now0 = () => new Date();
const open = (c: { callFrom: number; callTo: number }) => anyHour() || dialerOpen(c.callFrom, c.callTo);
export const campaignHoursOpen = open;
type Campaign = Prisma.CallCampaignGetPayload<object>;

/** Today's numbers for a campaign: what the pacing and the abandon limit work from. */
async function todayStats(tx: Tx, campaignId: string) {
  const rows = await tx.dialerAttempt.groupBy({ by: ['status'], where: { campaignId, startedAt: { gte: agentDayStart() } }, _count: true });
  const n = (s: string) => rows.find((r) => r.status === s)?._count ?? 0;
  const ended = rows.filter((r) => r.status !== 'dialing').reduce((a, r) => a + r._count, 0);
  return { dialing: n('dialing'), connected: n('connected'), abandoned: n('abandoned'), answered: n('connected') + n('abandoned'), attempts: ended, noAnswer: n('no_answer') + n('busy') + n('failed') };
}

const Setting = z.object({ url: z.string().trim().url().max(500).nullable(), key: z.string().trim().min(16).max(300).optional(), fromNumber: z.string().trim().max(20).nullable().default(null), isEnabled: z.boolean() }).strict();

/**
 * Slice 7.6: predictive dialing for calling campaigns in "predictive" mode. Callers press Start and wait; the dialer
 * rings customers for them and connects whoever answers to the caller who has waited longest. The caller then saves the
 * outcome on the usual campaign screen (the lead is already open for them), and goes back to waiting.
 */
export class DialerController {
  constructor(private db: DbService) {}

  settings() {
    return this.db.tenant(async (tx) => {
      const s = await tx.dialerSetting.findFirst();
      return { url: s?.url ?? null, hasKey: !!s?.keyEnc, fromNumber: s?.fromNumber ?? null, isEnabled: s?.isEnabled ?? false };
    });
  }

  /** The provider's endpoint and key (stored encrypted, never shown again). The key also signs the provider's call events. */
  async save(body: unknown) {
    const input = parse(Setting, body);
    if (input.url) {
      if (!input.url.startsWith('https://') && !isDevMode()) throw new BadRequestException({ code: 'HTTPS_ONLY', message: 'The dialer endpoint must use https' });
      await assertPublicUrl(input.url).catch(() => { throw new BadRequestException({ code: 'URL_NOT_ALLOWED', message: 'That address cannot be used' }); });
    }
    if (input.fromNumber && !/^\+?[0-9]{6,15}$/.test(input.fromNumber)) throw new BadRequestException({ code: 'BAD_NUMBER', message: 'Caller number: digits only, with country code' });
    return this.db.tenant(async (tx) => {
      const old = await tx.dialerSetting.findFirst();
      const hasKey = !!(input.key || old?.keyEnc);
      if (input.isEnabled && (!input.url || !hasKey)) throw new BadRequestException({ code: 'DIALER_INCOMPLETE', message: 'Add the endpoint and the key before switching the dialer on' });
      const data = { url: input.url, fromNumber: input.fromNumber, isEnabled: input.isEnabled, updatedById: auth().userId, ...(input.key ? { keyEnc: encrypt(input.key) } : {}) };
      const s = old ? await tx.dialerSetting.update({ where: { id: old.id }, data }) : await tx.dialerSetting.create({ data: { tenantId: tenantId(), ...data } });
      if (!s.isEnabled) await tx.dialerAgent.updateMany({ where: { status: 'ready' }, data: { status: 'paused' } });
      await this.db.audit(tx, { entity: 'dialer', entityId: s.id, action: 'dialer.settings_saved', newValue: { url: s.url, fromNumber: s.fromNumber, isEnabled: s.isEnabled, key: input.key ? 'changed' : 'unchanged' } });
      return { url: s.url, hasKey: !!s.keyEnc, fromNumber: s.fromNumber, isEnabled: s.isEnabled };
    });
  }

  /** Start taking calls on a predictive campaign (or come back from a pause). */
  start(id: string) {
    rateLimit(`dialer-start:${auth().userId}`, 30);
    return this.db.tenant(async (tx) => {
      const me = auth().userId;
      const c = await tx.callCampaign.findUnique({ where: { id } });
      if (!c || c.isArchived || !auth().accessibleWorkspaceIds.includes(c.workspaceId)) throw new NotFoundException({ code: 'CAMPAIGN_NOT_FOUND', message: 'Campaign not found' });
      if (!c.agentIds.includes(me)) throw new ForbiddenException({ code: 'NOT_ON_CAMPAIGN', message: 'You are not a caller on this campaign' });
      if (callerEnded(c, me)) throw new ForbiddenException({ code: 'TEMP_OVER', message: 'Your time as a temporary caller on this campaign is over' });
      if (c.mode !== 'predictive') throw new BadRequestException({ code: 'NOT_PREDICTIVE', message: 'This campaign dials one lead at a time' });
      if (c.status !== 'active') throw new BadRequestException({ code: 'CAMPAIGN_NOT_ACTIVE', message: 'This campaign is not running' });
      const s = await tx.dialerSetting.findFirst();
      if (!s?.isEnabled || !s.url || !s.keyEnc) throw new BadRequestException({ code: 'DIALER_OFF', message: 'Predictive dialing is not set up. An admin can add the dialer account under Calling campaigns.' });
      const user = await tx.user.findUnique({ where: { id: me }, select: { mobile: true } });
      if (!user?.mobile) throw new BadRequestException({ code: 'NO_MOBILE', message: 'Add your mobile number in My profile: answered calls are connected to it.' });
      const openItem = await tx.callCampaignItem.findFirst({ where: { agentId: me, status: 'active', dialedAt: { not: null } }, select: { id: true } });
      if (openItem) throw new ConflictException({ code: 'OUTCOME_REQUIRED', message: 'Save the outcome of your open call first' });
      // A lead opened but never dialed (preview screen) goes back to its queue: answered calls need a free caller.
      await tx.callCampaignItem.updateMany({ where: { agentId: me, status: 'active', dialedAt: null }, data: { status: 'pending', agentId: null, claimedAt: null, lockedUntil: null, nextAt: now0() } });
      const cur = await tx.dialerAgent.findFirst({ where: { agentId: me } });
      if (cur && (cur.status === 'on_call' || cur.status === 'wrap')) throw new ConflictException({ code: 'ON_CALL', message: 'Finish your current call first' });
      const now = new Date();
      if (cur) await tx.dialerAgent.update({ where: { id: cur.id }, data: { campaignId: id, status: 'ready', since: now, seenAt: now, attemptId: null } });
      else await tx.dialerAgent.create({ data: { tenantId: tenantId(), campaignId: id, agentId: me, status: 'ready', since: now, seenAt: now } });
      await this.db.audit(tx, { workspaceId: c.workspaceId, entity: 'call_campaign', entityId: id, action: 'dialer.started' });
      return { status: 'ready', hoursOpen: open(c), callFrom: c.callFrom, callTo: c.callTo };
    });
  }

  pause() {
    return this.db.tenant(async (tx) => {
      // A caller on a call stays on it; only waiting callers pause.
      const r = await tx.dialerAgent.updateMany({ where: { agentId: auth().userId, status: 'ready' }, data: { status: 'paused', since: new Date() } });
      return { ok: true, paused: r.count > 0 };
    });
  }

  /** The caller's screen checks in every few seconds; an outcome saved after a call puts the caller back to waiting. */
  me() {
    return this.db.tenant(async (tx) => {
      const me = auth().userId;
      const a = await tx.dialerAgent.findFirst({ where: { agentId: me } });
      if (!a) return { status: null };
      const now = new Date();
      let status = a.status;
      if (status === 'wrap') {
        const pending = await tx.callCampaignItem.count({ where: { agentId: me, status: 'active' } });
        if (!pending) { status = 'ready'; await tx.dialerAgent.update({ where: { id: a.id }, data: { status, since: now, attemptId: null } }); }
      }
      await tx.dialerAgent.update({ where: { id: a.id }, data: { seenAt: now } });
      const c = await tx.callCampaign.findUnique({ where: { id: a.campaignId }, select: { id: true, name: true, status: true, callFrom: true, callTo: true } });
      const stats = c ? await todayStats(tx, c.id) : null;
      const ready = c ? await tx.dialerAgent.count({ where: { campaignId: c.id, status: 'ready', seenAt: { gte: new Date(Date.now() - DIALER_LIMITS.agentTimeoutMs) } } }) : 0;
      return { status, label: DIALER_AGENT_STATUS[status as keyof typeof DIALER_AGENT_STATUS] ?? status, since: a.since, campaign: c ? { ...c, hoursOpen: open(c) } : null, waiting: ready, ringing: stats?.dialing ?? 0 };
    });
  }

  /** Live view for the campaign's managers: callers, lines ringing, answer and abandon rates today. */
  liveView(id: string) {
    return this.db.tenant(async (tx) => {
      const c = await tx.callCampaign.findUnique({ where: { id } });
      if (!c || !auth().accessibleWorkspaceIds.includes(c.workspaceId)) throw new NotFoundException({ code: 'CAMPAIGN_NOT_FOUND', message: 'Campaign not found' });
      const s = auth().permissions['crm.campaign.manage'];
      if (!(s === 'ORGANIZATION' || auth().workspaceId === c.workspaceId)) throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'Only this business line’s managers can see this' });
      const [agents, stats] = await Promise.all([tx.dialerAgent.findMany({ where: { campaignId: id } }), todayStats(tx, id)]);
      const people = await tx.user.findMany({ where: { id: { in: agents.map((a) => a.agentId) } }, select: { id: true, name: true } });
      const fresh = (a: { seenAt: Date }) => Date.now() - a.seenAt.getTime() < DIALER_LIMITS.agentTimeoutMs;
      const ready = agents.filter((a) => a.status === 'ready' && fresh(a)).length;
      const pace = linesToDial({ ready, dialing: stats.dialing, pacing: c.pacing, answered: stats.answered, attempts: stats.attempts, abandoned: stats.abandoned, maxAbandonPct: c.maxAbandonPct });
      return {
        mode: c.mode, pacing: c.pacing, maxAbandonPct: c.maxAbandonPct, hoursOpen: open(c), callFrom: c.callFrom, callTo: c.callTo,
        today: { ...stats, abandonPct: abandonPct(stats.answered, stats.abandoned), answerPct: stats.attempts ? Math.round((stats.answered / stats.attempts) * 100) : 0 },
        linesPerCaller: pace.perAgent, safe: pace.safe,
        agents: agents.map((a) => ({ name: people.find((p) => p.id === a.agentId)?.name ?? '—', status: fresh(a) || a.status !== 'ready' ? a.status : 'away', since: a.since })),
      };
    });
  }
}

/** Routes of DialerController (Express). */
export const DialerRoutes = controller({ prefix: 'api/v1', feature: 'svc.bulkcalls', create: (get) => new DialerController(get(DbService)) }, (r, c) => {
  r.get('dialer/settings', { perm: 'integrations.manage', minScope: 'ORGANIZATION' }, () => c.settings());
  r.put('dialer/settings', { perm: 'integrations.manage', minScope: 'ORGANIZATION' }, (req) => c.save(req.body));
  r.post('call-campaigns/:id/dialer/start', { perm: 'crm.lead.update', status: 200 }, (req) => c.start(uuid(param(req, 'id'))));
  r.post('dialer/pause', { perm: 'crm.lead.update', status: 200 }, () => c.pause());
  r.get('dialer/me', { perm: 'crm.lead.update' }, () => c.me());
  r.get('call-campaigns/:id/dialer', { perm: 'crm.campaign.manage' }, (req) => c.liveView(uuid(param(req, 'id'))));
});

/**
 * Places the calls (DIALER_TICK_MS, default 2 s). Per predictive campaign with callers waiting: how many lines to ring
 * comes from linesToDial (answer rate, pacing, abandon limit). Leads skipped: closed, no mobile, said no to calls, not
 * in the callers' reach. Inside calling hours only; a sandbox never dials. Callers whose screen stopped checking in are
 * paused, so nobody is connected to an empty desk.
 */
export class DialerService {
  private readonly log = new Logger('Dialer');
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  constructor(private db: DbService) {}

  onModuleInit() {
    if (process.env.DIALER_DISABLED === 'true') return;
    this.timer = every(Number(process.env.DIALER_TICK_MS ?? 2000), () => this.tick(), this.log);
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      const now = Date.now();
      await this.db.platform.dialerAgent.updateMany({ where: { status: 'ready', seenAt: { lt: new Date(now - DIALER_LIMITS.agentTimeoutMs) } }, data: { status: 'paused', since: new Date() } });
      // A call the provider never reported on is closed; its lead goes back in the queue.
      const lost = await this.db.platform.dialerAttempt.findMany({ where: { status: 'dialing', startedAt: { lt: new Date(now - 120_000) } }, select: { id: true, tenantId: true } });
      for (const l of lost) await this.withTenant(l.tenantId, () => this.db.tenant((tx) => finishAttempt(tx, l.id, 'failed', 0, 'No report from the dialer')));
      const groups = await this.db.platform.dialerAgent.groupBy({ by: ['tenantId', 'campaignId'], where: { status: 'ready' }, _count: true });
      for (const g of groups) await this.withTenant(g.tenantId, (t) => this.dialFor(t, g.campaignId)).catch((e) => this.log.error(e instanceof Error ? e.message : e));
    } finally { this.busy = false; }
  }

  private async withTenant<T>(id: string, fn: (t: TenantInfo) => Promise<T>) {
    const t = await this.db.platform.tenant.findUnique({ where: { id }, select: { id: true, slug: true, name: true, status: true } });
    if (!t || !LIVE_TENANT_STATUSES.includes(t.status)) return null;
    return contextStore.run({ traceId: `dialer-${Date.now()}`, ip: null, tenant: t }, () => fn(t));
  }

  private async dialFor(t: TenantInfo, campaignId: string) {
    if (await isSandbox(this.db.platform, t.id)) return;
    if (!(await licensed(this.db, 'svc.bulkcalls'))) return;
    const plan = await this.db.tenant(async (tx) => {
      const [c, s] = await Promise.all([tx.callCampaign.findUnique({ where: { id: campaignId } }), tx.dialerSetting.findFirst()]);
      if (!c || c.mode !== 'predictive' || c.status !== 'active' || c.isArchived || !s?.isEnabled || !s.url || !s.keyEnc || !open(c)) return null;
      const waiting = await tx.dialerAgent.findMany({ where: { campaignId, status: 'ready' } });
      const over = waiting.filter((a) => callerEnded(c, a.agentId) || !c.agentIds.includes(a.agentId));
      if (over.length) await tx.dialerAgent.updateMany({ where: { id: { in: over.map((a) => a.id) }, status: 'ready' }, data: { status: 'paused', since: new Date() } });
      const agents = waiting.filter((a) => !over.includes(a));
      const stats = await todayStats(tx, campaignId);
      const pace = linesToDial({ ready: agents.length, dialing: stats.dialing, pacing: c.pacing, answered: stats.answered, attempts: stats.attempts, abandoned: stats.abandoned, maxAbandonPct: c.maxAbandonPct });
      if (!pace.lines) return null;
      const items = await this.claim(tx, c, agents.map((a) => a.agentId), pace.lines);
      return { c, s, items };
    });
    if (!plan) return;
    for (const it of plan.items) await this.place(t, plan.c, plan.s.url!, decrypt(plan.s.keyEnc!), plan.s.fromNumber, it);
  }

  /** Leads to ring: only ones at least one waiting caller may work on (a campaign never widens access). */
  private async claim(tx: Tx, c: Campaign, agentIds: string[], max: number) {
    const now = new Date();
    await closeDecided(tx, c);
    const owners = c.assignMode === 'shared' ? { deletedAt: null } : await this.reach(tx, c.workspaceId, agentIds);
    const out: { itemId: string; leadId: string; phone: string; attempts: number }[] = [];
    const cands = await tx.callCampaignItem.findMany({ where: { campaignId: c.id, status: 'pending', nextAt: { lte: now }, lead: { AND: [owners, { customer: { mobile: { not: null } } }] } }, orderBy: { position: 'asc' }, take: max * 3, include: { lead: { select: { customerId: true, customer: { select: { mobile: true } } } } } });
    for (const x of cands) {
      if (out.length >= max) break;
      if (!(await callAllowed(tx, x.lead.customerId, c.purpose))) { await tx.callCampaignItem.update({ where: { id: x.id }, data: { status: 'closed', closedReason: 'no_calls' } }); continue; }
      // Locked as "active" with no caller while it rings (released by the attempt's result).
      const got = await tx.callCampaignItem.updateMany({ where: { id: x.id, status: 'pending' }, data: { status: 'active', agentId: null, claimedAt: now, lockedUntil: new Date(now.getTime() + 5 * 60_000), dialedAt: null } });
      if (got.count) out.push({ itemId: x.id, leadId: x.leadId, phone: x.lead.customer.mobile!, attempts: x.attempts });
    }
    if (!out.length && !cands.length) {
      const left = await tx.callCampaignItem.count({ where: { campaignId: c.id, status: { in: ['pending', 'active'] } } });
      if (!left) await tx.callCampaign.updateMany({ where: { id: c.id, status: 'active' }, data: { status: 'completed' } });
    }
    return out;
  }

  /** Leads any of these callers may change (their own data scope for crm.lead.update in this business line). */
  private async reach(tx: Tx, workspaceId: string, agentIds: string[]): Promise<Prisma.LeadWhereInput> {
    const { authFor } = await import('../../common/auth-for');
    const { asWorkspace } = await import('../../common/per-workspace');
    const ors: Prisma.LeadWhereInput[] = [];
    for (const id of agentIds) {
      const a = asWorkspace(await authFor(this.db, ctx().tenant!, id), workspaceId);
      if (!a.permissions['crm.lead.update']) continue;
      const base = ctx().auth;
      ctx().auth = a;
      try { ors.push(await scopeFilter(tx, 'crm.lead.update')); } finally { ctx().auth = base; }
    }
    return ors.length ? { OR: ors } : { id: '__none__' };
  }

  private async place(t: TenantInfo, c: Campaign, url: string, key: string, from: string | null, it: { itemId: string; leadId: string; phone: string; attempts: number }) {
    const a = await this.db.tenant((tx) => tx.dialerAttempt.create({ data: { tenantId: t.id, campaignId: c.id, itemId: it.itemId, leadId: it.leadId, phone: it.phone } }));
    const body = JSON.stringify({ attemptId: a.id, to: it.phone, from, ringSec: c.ringSec, eventUrl: `${apiBase()}/public/dialer/${t.slug}/${a.id}` });
    try {
      const res = await publicFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}`, 'X-UBOS-Signature': signBody(key, body), 'User-Agent': 'UBOS-Dialer/1.0' }, body, signal: AbortSignal.timeout(8000), redirect: 'error' });
      if (!res.ok) throw new Error(`provider answered ${res.status}`);
      const r = (await res.json().catch(() => ({}))) as { id?: unknown };
      if (typeof r.id === 'string') await this.db.tenant((tx) => tx.dialerAttempt.update({ where: { id: a.id }, data: { providerCallId: r.id as string } }));
    } catch (e) {
      await this.db.tenant((tx) => finishAttempt(tx, a.id, 'failed', 0, (e instanceof Error ? e.message : String(e)).slice(0, 200)));
    }
  }
}

/** Closes an attempt that did not reach a caller, and puts its lead back for a retry (or ends it). */
async function finishAttempt(tx: Tx, id: string, status: AttemptStatus, talkSec: number, error: string | null) {
  const got = await tx.dialerAttempt.updateMany({ where: { id, status: 'dialing' }, data: { status, endedAt: new Date(), talkSec, error } });
  if (!got.count) return false;
  const a = await tx.dialerAttempt.findUniqueOrThrow({ where: { id } });
  const item = await tx.callCampaignItem.findUnique({ where: { id: a.itemId }, include: { campaign: true } });
  if (item && item.status === 'active' && !item.agentId) {
    const next = afterAttempt(status, item.attempts, item.campaign.maxAttempts, item.campaign.retryAfterMin);
    await tx.callCampaignItem.update({ where: { id: item.id }, data: { status: next.status, attempts: next.attempts, nextAt: next.nextAt, lastAt: new Date(), connected: false, lockedUntil: null, claimedAt: null } });
  }
  return true;
}

const Event = z.object({
  event: z.enum(['answered', 'ended']),
  status: z.enum(['completed', 'no_answer', 'busy', 'failed']).optional(),
  talkSec: z.number().int().min(0).max(36_000).optional(),
});

/**
 * Call events from the dialing provider, signed with the organization's dialer key (5-minute window). "answered" is
 * answered at once with where to connect the call: the free caller's number, or hang up (no caller free = abandoned,
 * counted against the abandon limit). "ended" closes the attempt.
 */
export class DialerEventsController {
  constructor(private db: DbService) {}

  async event(org: string, id: string, req: Request & { rawBody?: Buffer }, sig: string | undefined, body: unknown) {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
    return asTenant(this.db, org, async (t) => {
      rateLimit(`dialer-ip:${ctx().ip ?? 'unknown'}`, 600);
      const found = await this.db.tenant(async (tx) => ({ a: await tx.dialerAttempt.findUnique({ where: { id } }), s: await tx.dialerSetting.findFirst({ select: { keyEnc: true } }) }));
      if (!found.a || !found.s?.keyEnc) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
      if (!verifySigned(decrypt(found.s.keyEnc), req.rawBody ?? Buffer.alloc(0), sig)) throw new UnauthorizedException({ code: 'BAD_SIGNATURE', message: 'Signature does not match' });
      const e = Event.safeParse(body);
      if (!e.success) throw new BadRequestException({ code: 'BAD_EVENT', message: 'Event not valid' });
      return e.data.event === 'answered' ? this.answered(t, id) : this.ended(id, e.data.status ?? 'completed', e.data.talkSec ?? 0);
    });
  }

  private async answered(t: TenantInfo, id: string) {
    const r = await this.db.tenant(async (tx) => {
      const a = await tx.dialerAttempt.findUniqueOrThrow({ where: { id } });
      if (a.status !== 'dialing' || a.answeredAt) return { action: 'hangup' as const, repeat: true };
      const now = new Date();
      await tx.dialerAttempt.update({ where: { id }, data: { answeredAt: now } });
      const fresh = new Date(now.getTime() - DIALER_LIMITS.agentTimeoutMs);
      const waiting = await tx.dialerAgent.findMany({ where: { campaignId: a.campaignId, status: 'ready', seenAt: { gte: fresh } } });
      // Try callers from the longest waiting; each claim is atomic, so two answered calls never get the same caller.
      for (let left = [...waiting]; left.length;) {
        const ag = pickAgent(left)!;
        left = left.filter((x) => x.id !== ag.id);
        const got = await tx.dialerAgent.updateMany({ where: { id: ag.id, status: 'ready' }, data: { status: 'on_call', since: now, attemptId: id } });
        if (!got.count) continue;
        const [user, lead, c] = await Promise.all([
          tx.user.findUnique({ where: { id: ag.agentId }, select: { id: true, name: true, mobile: true, isActive: true } }),
          tx.lead.findUnique({ where: { id: a.leadId } }),
          tx.callCampaign.findUnique({ where: { id: a.campaignId }, select: { id: true } }),
        ]);
        // A caller who opened a lead elsewhere meanwhile (preview campaign) is paused, not double-booked.
        const busy = await tx.callCampaignItem.count({ where: { agentId: ag.agentId, status: 'active' } });
        if (busy || !user?.isActive || !user.mobile || !lead || !c) { await tx.dialerAgent.update({ where: { id: ag.id }, data: { status: 'paused', attemptId: null } }); continue; }
        // The item must still be the dialer's (not released or closed by a manager meanwhile).
        const item = await tx.callCampaignItem.updateMany({ where: { id: a.itemId, status: 'active', agentId: null }, data: { agentId: user.id, claimedAt: now, dialedAt: now, lockedUntil: null } });
        if (!item.count) {
          await tx.dialerAgent.update({ where: { id: ag.id }, data: { status: 'ready', attemptId: null } });
          await tx.dialerAttempt.update({ where: { id }, data: { status: 'failed', endedAt: now, error: 'Lead left the queue' } });
          return { action: 'hangup' as const, repeat: true };
        }
        const act = await tx.leadActivity.create({ data: activity(lead, user.id, { type: 'call', connected: true, remark: 'Predictive dialer call' }) });
        const call = await tx.call.create({ data: { tenantId: t.id, externalId: `dialer:${id}`, channel: 'cloud', provider: 'dialer', direction: 'outbound', phone: a.phone, userId: user.id, workspaceId: lead.workspaceId, leadId: lead.id, customerId: lead.customerId, activityId: act.id, startedAt: now, answered: true, campaignId: a.campaignId } });
        await tx.dialerAttempt.update({ where: { id }, data: { status: 'connected', agentId: user.id, callId: call.id } });
        return { action: 'connect' as const, to: user.mobile, agentName: user.name, agentId: user.id, leadId: lead.id, callId: call.id };
      }
      await finishAttempt(tx, id, 'abandoned', 0, 'Answered, no caller free');
      return { action: 'hangup' as const, repeat: false };
    });
    if (r.action === 'connect') {
      live.publish(t.id, { type: 'call.logged', userId: r.agentId, leadId: r.leadId, callId: r.callId });
      return { action: 'connect', to: r.to, agentName: r.agentName };
    }
    return { action: 'hangup', message: r.repeat ? null : 'Sorry, all our team members are busy. We will call you back shortly.' };
  }

  private async ended(id: string, status: 'completed' | 'no_answer' | 'busy' | 'failed', talkSec: number) {
    return this.db.tenant(async (tx) => {
      const a = await tx.dialerAttempt.findUniqueOrThrow({ where: { id } });
      if (a.endedAt) return { ok: true, duplicate: true };
      if (a.status === 'connected') {
        await tx.dialerAttempt.update({ where: { id }, data: { endedAt: new Date(), talkSec } });
        if (a.callId) {
          const call = await tx.call.update({ where: { id: a.callId }, data: { talkSec } });
          if (call.activityId) await tx.leadActivity.update({ where: { id: call.activityId }, data: { durationSec: talkSec } });
        }
        // The caller now saves the outcome; once saved, their screen puts them back to waiting.
        await tx.dialerAgent.updateMany({ where: { attemptId: id, status: 'on_call' }, data: { status: 'wrap', since: new Date() } });
        return { ok: true };
      }
      await finishAttempt(tx, id, status === 'completed' ? 'failed' : status, talkSec, null);
      return { ok: true };
    });
  }
}

/** Routes of DialerEventsController (Express). */
export const DialerEventsRoutes = controller({ prefix: 'public/dialer/:org/:id', create: (get) => new DialerEventsController(get(DbService)) }, (r, c) => {
  r.post('', { status: 200 }, (req) => c.event(param(req, 'org'), param(req, 'id'), req, header(req, 'x-ubos-signature'), req.body));
});
