import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '../../http/exceptions';
import type { Response } from 'express';
import { z } from 'zod';
import type { Prisma, Tx } from '@ubos/database';
import { DbService } from '../../common/db.service';
import { auth, tenantId } from '../../common/context';
import { parse } from '../../common/errors';
import { scopeFilter } from '../../common/scope';
import { contact, fieldAccess } from '../../common/field-access';
import { activity, addLeadFollowUp, syncNextFollowUp } from '../../common/lead-ops';
import { istStamp } from '../../common/ist';
import { AI_CALL_LIMITS, ASSIGN_MODES, BULK_CALL_LIMITS, CALL_AUDIENCES, CALL_PURPOSES, DIALER_LIMITS, STICKY_BY, callSetupProblem, callerEnded, dialerHoursOk, isTempCaller, normalizeMobile, toCsv, type CallAudience, type CallSetup } from '@ubos/shared';
import { opensLeads } from '../../common/campaign-access';
import { intakeLead } from '../../common/lead-intake';
import { findCustomer } from '../../common/customers';
import { createManualCall } from './call-pipeline';
import { CallsController } from './calls.controller';
import { CallingService } from './calling.service';
import { campaignHoursOpen } from './dialer';
import { CallFilter, addToCampaign, audienceWhere, billedWithoutLead, callAllowed, closeDecided, pickLeads, reassignSticky, type ListLead } from './call-lists';
import { controller, param } from '../../http/router';

const MAX_LEADS = BULK_CALL_LIMITS.customers;
const CLAIM_MS = 30 * 60_000;
/** Enough for 10,000 customers in one go. */
const LONG = { timeoutMs: 60_000 };
const Settings = { agentIds: z.array(z.string().uuid()).min(1).max(50), maxAttempts: z.number().int().min(1).max(10), retryAfterMin: z.number().int().min(5).max(10_080) };
const L = DIALER_LIMITS, B = BULK_CALL_LIMITS;
const oneOf = <T extends object>(o: T) => z.enum(Object.keys(o) as [string, ...string[]]);
const Callers = {
  assignMode: oneOf(ASSIGN_MODES), stickyBy: oneOf(STICKY_BY), stickyWaitMin: z.number().int().min(B.stickyWaitMin.min).max(B.stickyWaitMin.max).nullable(),
  tempAgentIds: z.array(z.string().uuid()).max(50), tempUntil: z.coerce.date().nullable(), wrapSec: z.number().int().min(B.wrapSec.min).max(B.wrapSec.max),
};
const Dialing = {
  mode: z.enum(['preview', 'cloud', 'predictive', 'ai']), pacing: z.number().min(L.pacing.min).max(L.pacing.max), maxAbandonPct: z.number().min(L.maxAbandonPct.min).max(L.maxAbandonPct.max),
  ringSec: z.number().int().min(L.ringSec.min).max(L.ringSec.max), callFrom: z.number().int().min(0).max(23), callTo: z.number().int().min(1).max(24),
};
const hoursOk = (v: { callFrom?: number; callTo?: number }) => v.callFrom === undefined || v.callTo === undefined || dialerHoursOk(v.callFrom, v.callTo);
const hoursMsg = { message: 'Calling hours must be within 9 AM to 9 PM, start before end', path: ['callTo'] };
const Ai = { aiCallerId: z.string().uuid().nullable(), aiMessage: z.string().trim().min(AI_CALL_LIMITS.message.min).max(AI_CALL_LIMITS.message.max).nullable() };
const Create = z.object({
  aiCallerId: Ai.aiCallerId.default(null), aiMessage: Ai.aiMessage.default(null),
  name: z.string().trim().min(2).max(80), filter: CallFilter.nullable().default(null), // null: an empty campaign, filled with numbers afterwards
  audience: oneOf(CALL_AUDIENCES).default('new'), purpose: oneOf(CALL_PURPOSES).default('sales'),
  assignMode: Callers.assignMode.default('access'), stickyBy: Callers.stickyBy.default('owner'), stickyWaitMin: Callers.stickyWaitMin.default(null), tempAgentIds: Callers.tempAgentIds.default([]), tempUntil: Callers.tempUntil.default(null), wrapSec: Callers.wrapSec.default(B.wrapSec.default),
  maxAttempts: Settings.maxAttempts.default(3), retryAfterMin: Settings.retryAfterMin.default(60), agentIds: z.array(z.string().uuid()).max(50).default([]),
  mode: Dialing.mode.default('preview'), pacing: Dialing.pacing.default(L.pacing.default), maxAbandonPct: Dialing.maxAbandonPct.default(L.maxAbandonPct.default), ringSec: Dialing.ringSec.default(L.ringSec.default), callFrom: Dialing.callFrom.default(10), callTo: Dialing.callTo.default(19),
}).refine(hoursOk, hoursMsg).refine((v) => v.mode === 'ai' || v.agentIds.length > 0, { message: 'Choose at least one caller', path: ['agentIds'] });
const Update = z.object({
  aiCallerId: Ai.aiCallerId.optional(), aiMessage: Ai.aiMessage.optional(),
  name: z.string().trim().min(2).max(80).optional(), agentIds: Settings.agentIds.optional(), maxAttempts: Settings.maxAttempts.optional(), retryAfterMin: Settings.retryAfterMin.optional(), status: z.enum(['active', 'paused']).optional(), archived: z.literal(true).optional(),
  mode: Dialing.mode.optional(), pacing: Dialing.pacing.optional(), maxAbandonPct: Dialing.maxAbandonPct.optional(), ringSec: Dialing.ringSec.optional(), callFrom: Dialing.callFrom.optional(), callTo: Dialing.callTo.optional(),
  purpose: oneOf(CALL_PURPOSES).optional(), assignMode: Callers.assignMode.optional(), stickyBy: Callers.stickyBy.optional(), stickyWaitMin: Callers.stickyWaitMin.optional(), tempAgentIds: Callers.tempAgentIds.optional(), tempUntil: Callers.tempUntil.optional(), wrapSec: Callers.wrapSec.optional(),
});
const Preview = z.object({ filter: CallFilter, audience: oneOf(CALL_AUDIENCES).default('new'), purpose: oneOf(CALL_PURPOSES).default('sales') });
const Numbers = z.object({ rows: z.array(z.object({ name: z.string().trim().min(1).max(120), mobile: z.string().max(20), city: z.string().trim().max(80).nullable().optional() })).min(1).max(B.numbers) });
const Outcome = z.object({ disposition: z.string().min(1).max(60), remark: z.string().trim().max(2000).optional(), durationSec: z.number().int().min(0).max(36_000).optional(), followUpAt: z.coerce.date().optional(), followUpNote: z.string().trim().max(300).optional() });

/** Calling campaigns: a list of leads worked one at a time, with a required outcome after every call, retries and reports. */
export class CampaignsController {
  constructor(private db: DbService, private calls: CallsController) {}

  async options() {
    const ws = this.ws();
    const cloud = await this.calls.cloudReady();
    return this.db.tenant(async (tx) => {
      const [pipelines, opts, users, lists] = await Promise.all([
        tx.pipeline.findMany({ where: { workspaceId: ws }, include: { stages: { orderBy: { position: 'asc' } } } }),
        tx.workspaceOption.findMany({ where: { workspaceId: ws, isArchived: false } }),
        this.workspaceUsers(tx, ws),
        tx.leadList.findMany({ where: { isArchived: false, OR: [{ workspaceId: null }, { workspaceId: ws }] }, orderBy: { name: 'asc' }, select: { id: true, name: true, kind: true } }),
      ]);
      const of = (kind: string) => opts.filter((o) => o.kind === kind).map((o) => ({ value: o.value, label: o.label }));
      return {
        canManage: this.canManage(ws), users: users.map((u) => ({ value: u.id, label: u.name })), statuses: of('lead_status'), sources: of('lead_source'), dispositions: of('call_disposition'),
        lists: lists.map((l) => ({ value: l.id, label: l.kind === 'smart' ? `${l.name} (segment)` : l.name })),
        aiCallers: auth().features.has('svc.ai_calls') ? (await tx.aiCaller.findMany({ where: { workspaceId: ws, isArchived: false, isActive: true, syncError: null, providerOutId: { not: null } }, select: { id: true, name: true }, orderBy: { createdAt: 'asc' } })).map((x) => ({ value: x.id, label: x.name })) : null,
        cloud, myMobile: !!(await tx.user.findUnique({ where: { id: auth().userId }, select: { mobile: true } }))?.mobile, canImport: !!auth().permissions['crm.lead.create'],
        billed: this.canManage(ws) && this.wholeLine() ? await tx.customer.count({ where: await billedWithoutLead(tx, ws) }) : 0,
        stages: pipelines.flatMap((p) => p.stages.filter((s) => !s.isLost).map((s) => ({ won: s.isWon, value: s.id, label: pipelines.length > 1 ? `${p.name} · ${s.name}` : s.name }))),
      };
    });
  }

  /** Managers see every campaign of the business line; callers see the ones they are on. */
  list() {
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      const me = auth().userId;
      const rows = await tx.callCampaign.findMany({ where: { workspaceId: ws, isArchived: false, ...(this.canManage(ws) ? {} : { agentIds: { has: me } }) }, orderBy: { createdAt: 'desc' }, take: 200 });
      const counts = await tx.callCampaignItem.groupBy({ by: ['campaignId', 'status'], where: { campaignId: { in: rows.map((r) => r.id) } }, _count: true });
      const open = await tx.callCampaignItem.findFirst({ where: { agentId: me, status: 'active' }, select: { campaignId: true } });
      const people = await tx.user.findMany({ where: { id: { in: [...new Set(rows.flatMap((r) => r.agentIds))] } }, select: { id: true, name: true } });
      const bots = await tx.aiCaller.findMany({ where: { id: { in: rows.flatMap((r) => r.aiCallerId ?? []) } }, select: { id: true, name: true } });
      return rows.map((r) => {
        const n = (s: string) => counts.find((c) => c.campaignId === r.id && c.status === s)?._count ?? 0;
        return {
          id: r.id, name: r.name, status: r.status, mode: r.mode, aiCallerId: r.aiCallerId, aiMessage: r.aiMessage, aiCaller: bots.find((b) => b.id === r.aiCallerId)?.name ?? null, pacing: r.pacing, maxAbandonPct: r.maxAbandonPct, ringSec: r.ringSec, callFrom: r.callFrom, callTo: r.callTo, maxAttempts: r.maxAttempts, retryAfterMin: r.retryAfterMin, audience: r.audience, purpose: r.purpose, assignMode: r.assignMode, stickyBy: r.stickyBy, stickyWaitMin: r.stickyWaitMin, tempAgentIds: r.tempAgentIds, tempUntil: r.tempUntil, wrapSec: r.wrapSec, iAmTemp: isTempCaller(r, me), myTurnOver: callerEnded(r, me), agentIds: r.agentIds, agents: people.filter((p) => r.agentIds.includes(p.id)).map((p) => p.name), createdAt: r.createdAt,
          pending: n('pending'), active: n('active'), done: n('done'), closed: n('closed'), isAgent: r.agentIds.includes(me), hasMyOpenCall: open?.campaignId === r.id, canManage: this.canManage(r.workspaceId),
        };
      });
    });
  }

  /** How many customers a choice would put in a campaign, and how many are left out because they said no to calls. */
  preview(body: unknown) {
    const raw = (body ?? {}) as { filter?: unknown };
    const input = parse(Preview, raw.filter === undefined ? { filter: raw } : raw);
    const ws = this.ws();
    this.assertManage(ws);
    return this.db.tenant(async (tx) => {
      const { leads, refused } = await pickLeads(tx, await audienceWhere(tx, { audience: input.audience, workspaceId: ws }, input.filter), input.purpose);
      return { leads: leads.length, refused, max: MAX_LEADS };
    }, LONG);
  }

  create(body: unknown) {
    const input = parse(Create, body);
    const ws = this.ws();
    this.assertManage(ws);
    this.assertSetup(input);
    return this.db.tenant(async (tx) => {
      if (input.mode === 'ai') await this.assertAi(tx, ws, input);
      else await this.assertAgents(tx, ws, input.agentIds);
      const { filter, ...given } = input;
      // An AI campaign has no human callers: the AI hands over to the people chosen for it.
      const set = input.mode === 'ai' ? { ...given, agentIds: [], tempAgentIds: [], tempUntil: null, assignMode: 'shared' } : { ...given, aiCallerId: null, aiMessage: null };
      const leads = filter ? await this.pick(tx, { ...input, workspaceId: ws }, filter) : [];
      const c = await tx.callCampaign.create({ data: { ...set, tenantId: tenantId(), workspaceId: ws, agentIds: [...new Set(set.agentIds)], tempAgentIds: [...new Set(set.tempAgentIds)], filter: filter ?? {}, createdById: auth().userId } });
      const added = await addToCampaign(tx, c, leads);
      await this.db.audit(tx, { workspaceId: ws, entity: 'call_campaign', entityId: c.id, action: 'campaign.created', newValue: { name: c.name, leads: added, agents: c.agentIds.length, mode: c.mode, audience: c.audience, assignMode: c.assignMode, temporary: c.tempAgentIds.length } });
      return { id: c.id, leads: added };
    }, LONG);
  }

  private async pick(tx: Tx, c: { audience: string; purpose: string; workspaceId: string }, filter: CallFilter) {
    const { leads } = await pickLeads(tx, await audienceWhere(tx, c, filter), c.purpose);
    if (!leads.length) throw new BadRequestException({ code: 'NO_LEADS', message: 'No leads with a mobile number match this list' });
    if (leads.length > MAX_LEADS) throw new BadRequestException({ code: 'TOO_MANY_LEADS', message: `A campaign can hold up to ${MAX_LEADS} leads. Narrow the list.` });
    return leads;
  }

  /** More customers from UBOS for a campaign that exists. */
  addLeads(id: string, body: unknown) {
    const input = parse(z.object({ filter: CallFilter, audience: oneOf(CALL_AUDIENCES).optional() }), body);
    return this.db.tenant(async (tx) => {
      const c = await this.managed(tx, id);
      const audience = (input.audience ?? c.audience) as CallAudience;
      const added = await this.grow(tx, audience === c.audience ? c : await tx.callCampaign.update({ where: { id }, data: { audience: 'both' } }), await this.pick(tx, { ...c, audience }, input.filter));
      return { added };
    }, LONG);
  }

  /**
   * Typed or pasted numbers. Known customers are matched to their lead here (only leads this manager may see); a new
   * number becomes a lead of the business line, through the same way every other enquiry comes in.
   */
  addNumbers(id: string, body: unknown) {
    const { rows } = parse(Numbers, body);
    if (!auth().permissions['crm.lead.create']) throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'You need the right to create leads for this' });
    return this.db.tenant(async (tx) => {
      const c = await this.managed(tx, id);
      const scope = await scopeFilter(tx, 'crm.campaign.manage');
      const leads: ListLead[] = [];
      const out = { added: 0, created: 0, already: 0, invalid: 0, notYours: 0, refused: 0 };
      for (const row of rows) {
        const mobile = normalizeMobile(row.mobile);
        if (!mobile) { out.invalid++; continue; }
        const known = await findCustomer(tx, { mobile });
        if (known) {
          if (!(await callAllowed(tx, known.customer.id, c.purpose))) { out.refused++; continue; }
          const here = await tx.lead.findMany({ where: { customerId: known.customer.id, workspaceId: c.workspaceId, deletedAt: null }, select: { id: true } });
          const { leads: mine } = await pickLeads(tx, { AND: [scope, { id: { in: here.map((l) => l.id) }, stageId: { notIn: (await tx.leadStage.findMany({ where: { isLost: true }, select: { id: true } })).map((x) => x.id) } }] }, c.purpose);
          if (mine[0]) { leads.push(mine[0]); continue; }
          if (here.length && await tx.lead.count({ where: { id: { in: here.map((l) => l.id) }, NOT: scope } })) { out.notYours++; continue; }
        }
        const r = await intakeLead(tx, tenantId(), c.workspaceId, { name: known?.customer.name ?? row.name, mobile, city: row.city, source: 'calling_list', quiet: true }, 'skip', 'a calling list');
        if (!r.leadId || !r.customerId) { out.invalid++; continue; }
        if (r.outcome !== 'skip') out.created++;
        const l = await tx.lead.findUniqueOrThrow({ where: { id: r.leadId }, select: { ownerId: true, customer: { select: { primaryRmId: true } } } });
        leads.push({ id: r.leadId, customerId: r.customerId, ownerId: l.ownerId, primaryRmId: l.customer.primaryRmId });
      }
      out.added = await this.grow(tx, c.audience === 'new' ? await tx.callCampaign.update({ where: { id }, data: { audience: 'both' } }) : c, leads);
      out.already = leads.length - out.added;
      return out;
    }, LONG);
  }

  /** Buyers who only have bills here (counter, store, direct bills), 50 at a time: each gets a lead, then goes on the list. */
  addBilled(id: string) {
    return this.db.tenant(async (tx) => {
      const c = await this.managed(tx, id);
      if (!this.wholeLine()) throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'Only someone who sees the whole business line can add these customers' });
      const where = await billedWithoutLead(tx, c.workspaceId);
      const next = await tx.customer.findMany({ where, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, name: true, mobile: true, email: true, primaryRmId: true } });
      const leads: ListLead[] = [];
      for (const x of next) {
        const r = await intakeLead(tx, tenantId(), c.workspaceId, { name: x.name, mobile: x.mobile, email: x.email, source: 'existing_customer', quiet: true }, 'skip', 'a calling list');
        if (!r.leadId || !(await callAllowed(tx, x.id, c.purpose))) continue;
        const l = await tx.lead.findUniqueOrThrow({ where: { id: r.leadId }, select: { ownerId: true } });
        leads.push({ id: r.leadId, customerId: x.id, ownerId: l.ownerId, primaryRmId: x.primaryRmId });
      }
      const added = await this.grow(tx, c, leads);
      return { added, left: await tx.customer.count({ where }) };
    }, LONG);
  }

  private async grow(tx: Tx, c: Prisma.CallCampaignGetPayload<object>, leads: ListLead[]) {
    const has = await tx.callCampaignItem.count({ where: { campaignId: c.id } });
    if (has + leads.length > MAX_LEADS) throw new BadRequestException({ code: 'TOO_MANY_LEADS', message: `A campaign can hold up to ${MAX_LEADS} leads. Start another one for the rest.` });
    const added = await addToCampaign(tx, c, leads);
    if (added && c.status === 'completed') await tx.callCampaign.update({ where: { id: c.id }, data: { status: 'active' } });
    if (added) await this.db.audit(tx, { workspaceId: c.workspaceId, entity: 'call_campaign', entityId: c.id, action: 'campaign.leads_added', newValue: { added } });
    return added;
  }

  update(id: string, body: unknown) {
    const input = parse(Update, body);
    return this.db.tenant(async (tx) => {
      const c = await this.campaign(tx, id);
      this.assertManage(c.workspaceId);
      this.assertOpens(c, input);
      this.assertSetup({ ...c, ...input }, input.tempUntil !== undefined || !!input.tempAgentIds);
      const ai = c.mode === 'ai';
      if (input.mode && ai !== (input.mode === 'ai')) throw new BadRequestException({ code: 'MODE_FIXED', message: 'An AI campaign and a campaign with callers are two different campaigns. Create a new one.' });
      if (ai) { for (const k of ['agentIds', 'assignMode', 'stickyBy', 'stickyWaitMin', 'tempAgentIds', 'tempUntil'] as const) delete input[k]; } else { delete input.aiCallerId; delete input.aiMessage; }
      if (ai && (input.status === 'active' || input.aiCallerId !== undefined || input.aiMessage !== undefined)) await this.assertAi(tx, c.workspaceId, { ...c, ...input });
      if (input.agentIds) await this.assertAgents(tx, c.workspaceId, input.agentIds);
      if (!dialerHoursOk(input.callFrom ?? c.callFrom, input.callTo ?? c.callTo)) throw new BadRequestException({ code: 'BAD_HOURS', message: hoursMsg.message });
      if (input.mode && input.mode !== c.mode && await tx.callCampaignItem.count({ where: { campaignId: id, status: 'active' } })) throw new BadRequestException({ code: 'CALLS_OPEN', message: 'Calls are open in this campaign. Pause it and let them finish before changing the mode.' });
      if (input.status && c.status === 'completed') throw new BadRequestException({ code: 'CAMPAIGN_COMPLETED', message: 'This campaign is already complete' });
      if (input.archived && await tx.callCampaignItem.count({ where: { campaignId: id, status: 'active' } })) throw new BadRequestException({ code: 'CALLS_OPEN', message: 'Someone still has an open call in this campaign. Release it first.' });
      const { archived, agentIds, ...rest } = input;
      const now = await tx.callCampaign.update({ where: { id }, data: { ...rest, ...(agentIds ? { agentIds: [...new Set(agentIds)] } : {}), ...(archived ? { isArchived: true } : {}) } });
      if (agentIds || input.assignMode || input.tempAgentIds) await reassignSticky(tx, now);
      await this.db.audit(tx, { workspaceId: c.workspaceId, entity: 'call_campaign', entityId: id, action: archived ? 'campaign.archived' : 'campaign.updated', oldValue: { status: c.status, mode: c.mode, assignMode: c.assignMode, agentIds: c.agentIds, tempAgentIds: c.tempAgentIds, tempUntil: c.tempUntil, maxAttempts: c.maxAttempts, retryAfterMin: c.retryAfterMin }, newValue: input });
      return { ok: true };
    }, LONG);
  }

  // ── The dialer ──

  /** The caller's next lead. An open call comes back first: nobody moves on before saving the outcome of a dialed call. */
  async next(id: string) {
    const run = () => this.db.tenant((tx) => this.claimNext(tx, id));
    // Two clicks at once: the database lets one claim win, and the other simply returns that same open call.
    try { return await run(); } catch (e) { if ((e as { code?: string }).code === 'P2002') return run(); throw e; }
  }

  private async claimNext(tx: Tx, id: string) {
    const c = await this.campaign(tx, id);
    const me = auth().userId;
    if (!c.agentIds.includes(me)) throw new ForbiddenException({ code: 'NOT_ON_CAMPAIGN', message: 'You are not a caller on this campaign' });
    const now = new Date(), ended = callerEnded(c, me, now);
    const open = await tx.callCampaignItem.findFirst({ where: { agentId: me, status: 'active' }, include: { campaign: { select: { name: true } } } });
    if (open?.campaignId === id) return this.view(tx, c, open.id);
    if (open?.dialedAt) throw new ConflictException({ code: 'OUTCOME_REQUIRED', message: `Save the outcome of your open call in “${open.campaign.name}” first`, campaignId: open.campaignId });
    if (open) await this.release(tx, open.id);
    if (c.status !== 'active') return { item: null, reason: c.status, ...(await this.progress(tx, id)) };
    // Predictive campaigns hand out calls only when a customer has already picked up (see dialer.ts).
    if (ended) return { item: null, reason: 'temp_over', ...(await this.progress(tx, id)) };
    if (c.mode === 'predictive') return { item: null, reason: 'predictive', ...(await this.progress(tx, id)) };

    // Leads claimed but never dialed go back in the queue; won or lost leads leave it.
    await tx.callCampaignItem.updateMany({ where: { campaignId: id, status: 'active', dialedAt: null, lockedUntil: { lt: now } }, data: { status: 'pending', agentId: null, lockedUntil: null, claimedAt: null } });
    await closeDecided(tx, c);

    // Without "sticky" or "any caller" (a manager's choice) a campaign never widens access: callers get only their own leads.
    const lead = opensLeads(c, me) ? { deletedAt: null } : await scopeFilter(tx, 'crm.lead.update');
    const mine: Prisma.CallCampaignItemWhereInput = { campaignId: id, status: 'pending', lead, ...(c.assignMode === 'sticky' ? { stickyAgentId: me } : {}) };
    const turns = [mine];
    if (c.assignMode === 'sticky' && c.stickyWaitMin !== null) {
      const away = await this.awayCallers(tx, c, now);
      if (away.length) turns.push({ ...mine, stickyAgentId: { in: away } });
    }
    for (const turn of turns) {
      for (let tries = 0; tries < 5; tries++) {
        const candidates = await tx.callCampaignItem.findMany({ where: { ...turn, nextAt: { lte: now } }, orderBy: { position: 'asc' }, take: 10, select: { id: true, lead: { select: { customerId: true } } } });
        if (!candidates.length) break;
        for (const x of candidates) {
          if (!(await callAllowed(tx, x.lead.customerId, c.purpose))) { await tx.callCampaignItem.updateMany({ where: { id: x.id, status: 'pending' }, data: { status: 'closed', closedReason: 'no_calls' } }); continue; }
          const got = await tx.callCampaignItem.updateMany({ where: { id: x.id, status: 'pending' }, data: { status: 'active', agentId: me, claimedAt: now, lockedUntil: new Date(now.getTime() + CLAIM_MS), dialedAt: null } });
          if (got.count) return this.view(tx, c, x.id);
        }
      }
    }
    await this.completeIfEmpty(tx, id);
    const later = await tx.callCampaignItem.findFirst({ where: { ...mine, nextAt: { gt: now } }, orderBy: { nextAt: 'asc' }, select: { nextAt: true } });
    const others = await tx.callCampaignItem.count({ where: { campaignId: id, status: 'pending', nextAt: { lte: now } } });
    const reason = later ? 'retry_later' : others ? (c.assignMode === 'sticky' ? 'others_customers' : 'not_your_leads') : 'finished';
    return { item: null, reason, retryAt: later?.nextAt ?? null, ...(await this.progress(tx, id)) };
  }

  /** Sticky callers who took no call on this campaign for the waiting time: others may ring their customers now. */
  private async awayCallers(tx: Tx, c: { id: string; agentIds: string[]; stickyWaitMin: number | null; createdAt: Date }, now: Date) {
    const since = new Date(now.getTime() - c.stickyWaitMin! * 60_000);
    if (c.createdAt > since) return [];
    const busy = await tx.callCampaignItem.findMany({ where: { campaignId: c.id, agentId: { not: null }, OR: [{ claimedAt: { gte: since } }, { lastAt: { gte: since } }] }, distinct: ['agentId'], select: { agentId: true } });
    const on = new Set(busy.map((b) => b.agentId));
    return c.agentIds.filter((id) => id !== auth().userId && !on.has(id));
  }

  /** Cloud calling: UBOS asks the calling provider to ring the caller and then the customer. */
  async cloudCall(id: string) {
    const { leadId, before } = await this.db.tenant(async (tx) => {
      const item = await this.myItem(tx, id);
      const c = await this.campaign(tx, item.campaignId);
      if (c.status === 'paused') throw new BadRequestException({ code: 'CAMPAIGN_NOT_ACTIVE', message: 'This campaign is paused' });
      if (!campaignHoursOpen(c)) throw new BadRequestException({ code: 'OUTSIDE_HOURS', message: 'It is outside this campaign’s calling hours' });
      const lead = await tx.lead.findUniqueOrThrow({ where: { id: item.leadId }, select: { customerId: true } });
      if (!(await callAllowed(tx, lead.customerId, c.purpose))) throw new BadRequestException({ code: 'NO_CALLS', message: 'This customer asked not to be called' });
      // Two clicks, or two open tabs, place one call.
      const got = await tx.callCampaignItem.updateMany({ where: { id, status: 'active', OR: [{ dialedAt: null }, { dialedAt: { lt: new Date(Date.now() - 15_000) } }] }, data: { dialedAt: new Date(), lockedUntil: null } });
      if (!got.count) throw new ConflictException({ code: 'ALREADY_CALLING', message: 'This call is already being placed' });
      return { leadId: item.leadId, before: item.dialedAt };
    });
    try { return await this.calls.dial(leadId, { via: 'cloud' }); } catch (e) {
      // The provider refused: nobody was called, so no outcome is owed.
      await this.db.tenant((tx) => tx.callCampaignItem.updateMany({ where: { id, status: 'active' }, data: { dialedAt: before, ...(before ? {} : { lockedUntil: new Date(Date.now() + CLAIM_MS) }) } }));
      throw e;
    }
  }

  /** What the provider reported about the open call; the screen asks every few seconds. */
  callState(id: string) {
    return this.db.tenant(async (tx) => {
      const item = await this.myItem(tx, id);
      if (!item.dialedAt) return { state: 'waiting' as const };
      const call = await tx.call.findFirst({ where: { leadId: item.leadId, userId: auth().userId, channel: { not: 'manual' }, direction: 'outbound', receivedAt: { gte: item.dialedAt } }, orderBy: { receivedAt: 'desc' }, select: { answered: true, talkSec: true } });
      if (!call) return { state: 'ringing' as const };
      return { state: call.answered ? 'answered' as const : 'unanswered' as const, talkSec: call.talkSec };
    });
  }

  /** Called when the person presses Call: from here on the outcome is required. */
  dialed(id: string) {
    return this.db.tenant(async (tx) => {
      const item = await this.myItem(tx, id);
      if (!item.dialedAt) await tx.callCampaignItem.update({ where: { id }, data: { dialedAt: new Date(), lockedUntil: null } });
      return { ok: true };
    });
  }

  /** Puts a lead that was not dialed back for later, without counting an attempt. */
  skip(id: string) {
    return this.db.tenant(async (tx) => {
      const item = await this.myItem(tx, id);
      if (item.dialedAt) throw new ConflictException({ code: 'OUTCOME_REQUIRED', message: 'You called this lead. Save the outcome first.' });
      const c = await this.campaign(tx, item.campaignId);
      await tx.callCampaignItem.update({ where: { id }, data: { status: 'pending', agentId: null, claimedAt: null, lockedUntil: null, nextAt: new Date(Date.now() + c.retryAfterMin * 60_000) } });
      return { ok: true };
    });
  }

  /** The required outcome. Not connected calls come back after the retry gap until the attempts run out. */
  outcome(id: string, body: unknown) {
    const input = parse(Outcome, body);
    return this.db.tenant(async (tx) => {
      const me = auth().userId;
      const item = await this.myItem(tx, id);
      const c = await this.campaign(tx, item.campaignId);
      // Not re-checked against scope: if the lead was reassigned during the call, its outcome must still be saved.
      const lead = await tx.lead.findUniqueOrThrow({ where: { id: item.leadId } });
      const opt = await tx.workspaceOption.findFirst({ where: { workspaceId: lead.workspaceId, kind: 'call_disposition', value: input.disposition, isArchived: false } });
      if (!opt) throw new BadRequestException({ code: 'INVALID_DISPOSITION', message: 'Choose a call disposition' });
      const now = new Date();
      // The phone app or provider may already have reported this call; otherwise it is logged now and matched when it arrives.
      const real = await tx.call.findFirst({ where: { leadId: lead.id, userId: me, channel: { not: 'manual' }, direction: 'outbound', startedAt: { gte: new Date((item.claimedAt ?? now).getTime() - 60_000) } }, orderBy: { startedAt: 'desc' } });
      let callId: string;
      if (real) {
        await tx.call.update({ where: { id: real.id }, data: { disposition: opt.value, remark: input.remark ?? real.remark, campaignId: c.id } });
        if (real.activityId) await tx.leadActivity.update({ where: { id: real.activityId }, data: { disposition: opt.value, connected: opt.connected, remark: input.remark ?? real.remark } });
        callId = real.id;
      } else {
        const act = await tx.leadActivity.create({ data: activity(lead, me, { type: 'call', disposition: opt.value, connected: opt.connected, durationSec: input.durationSec ?? null, remark: input.remark ?? null }) });
        callId = (await createManualCall(tx, lead, act.id, me, { disposition: opt.value, connected: opt.connected, durationSec: input.durationSec ?? 0, remark: input.remark ?? null, campaignId: c.id })).id;
      }
      await tx.followUp.updateMany({ where: { leadId: lead.id, doneAt: null, dueAt: { lte: new Date(now.getTime() + 3_600_000) } }, data: { doneAt: now, outcome: opt.value } });
      // A sticky caller keeps their customer, so the follow-up is theirs too.
      if (input.followUpAt) await addLeadFollowUp(tx, item.stickyAgentId === me ? { ...lead, ownerId: me } : lead, me, input.followUpAt, input.followUpNote);
      await tx.lead.update({ where: { id: lead.id }, data: { lastActivityAt: now, lastDisposition: opt.value, ...(!lead.firstResponseAt ? { firstResponseAt: now } : {}) } });
      await syncNextFollowUp(tx, lead.id);

      const attempts = item.attempts + 1;
      const retry = !opt.connected && attempts < c.maxAttempts && !input.followUpAt;
      await tx.callCampaignItem.update({ where: { id }, data: { status: retry ? 'pending' : 'done', attempts, nextAt: retry ? new Date(now.getTime() + c.retryAfterMin * 60_000) : item.nextAt, callId, lastDisposition: opt.value, connected: opt.connected, lastAt: now, lockedUntil: null, dialedAt: null } });
      if (!retry) await this.completeIfEmpty(tx, c.id);
      return { ok: true, willRetry: retry };
    });
  }

  /** A manager frees a call someone left open (for example, they went home). */
  releaseItem(id: string) {
    return this.db.tenant(async (tx) => {
      const item = await tx.callCampaignItem.findUnique({ where: { id } });
      if (!item) throw new NotFoundException({ code: 'ITEM_NOT_FOUND', message: 'Lead not found in this campaign' });
      const c = await this.campaign(tx, item.campaignId);
      this.assertManage(c.workspaceId);
      if (item.status !== 'active') throw new BadRequestException({ code: 'NOT_OPEN', message: 'This call is not open' });
      await this.release(tx, id);
      await this.db.audit(tx, { workspaceId: c.workspaceId, entity: 'call_campaign', entityId: c.id, action: 'campaign.call_released', oldValue: { leadId: item.leadId, agentId: item.agentId } });
      return { ok: true };
    });
  }

  // ── Reports ──

  report(id: string) {
    return this.db.tenant(async (tx) => {
      const c = await this.campaign(tx, id);
      this.assertManage(c.workspaceId);
      const [counts, calls, open, opts] = await Promise.all([
        tx.callCampaignItem.groupBy({ by: ['status'], where: { campaignId: id }, _count: true }),
        tx.call.findMany({ where: { campaignId: id }, select: { userId: true, answered: true, talkSec: true, disposition: true }, take: 50_000 }),
        tx.callCampaignItem.findMany({ where: { campaignId: id, status: 'active', agentId: { not: null } }, include: { lead: { select: { customer: { select: { name: true } } } } }, orderBy: { claimedAt: 'asc' } }),
        tx.workspaceOption.findMany({ where: { workspaceId: c.workspaceId, kind: 'call_disposition' }, select: { value: true, label: true } }),
      ]);
      const [share, refused] = await Promise.all([
        tx.callCampaignItem.groupBy({ by: ['stickyAgentId', 'status'], where: { campaignId: id, stickyAgentId: { not: null } }, _count: true }),
        tx.callCampaignItem.count({ where: { campaignId: id, closedReason: 'no_calls' } }),
      ]);
      const ids = [...new Set([...c.agentIds, ...calls.map((x) => x.userId), ...open.map((x) => x.agentId)].filter(Boolean) as string[])];
      const people = await tx.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
      const nameOf = (u: string | null) => people.find((p) => p.id === u)?.name ?? '—';
      const n = (s: string) => counts.find((x) => x.status === s)?._count ?? 0;
      const byAgent = new Map<string, { userId: string | null; name: string; calls: number; connected: number; talkSec: number }>();
      const byOutcome = new Map<string, number>();
      for (const x of calls) {
        const k = x.userId ?? '-';
        const row = byAgent.get(k) ?? { userId: x.userId, name: c.mode === 'ai' && !x.userId ? 'AI caller' : nameOf(x.userId), calls: 0, connected: 0, talkSec: 0 };
        row.calls++; row.connected += x.answered ? 1 : 0; row.talkSec += x.talkSec;
        byAgent.set(k, row);
        if (x.disposition) byOutcome.set(x.disposition, (byOutcome.get(x.disposition) ?? 0) + 1);
      }
      const connected = calls.filter((x) => x.answered).length;
      return {
        callers: c.agentIds.map((u) => ({ userId: u, name: nameOf(u), temporary: isTempCaller(c, u), over: callerEnded(c, u), customers: share.filter((x) => x.stickyAgentId === u).reduce((a, x) => a + x._count, 0), waiting: share.find((x) => x.stickyAgentId === u && x.status === 'pending')?._count ?? 0 })),
        audience: c.audience, purpose: c.purpose, assignMode: c.assignMode, tempUntil: c.tempUntil, mode: c.mode, refused: refused,
        id: c.id, name: c.name, status: c.status, maxAttempts: c.maxAttempts, retryAfterMin: c.retryAfterMin,
        totals: { leads: counts.reduce((s, x) => s + x._count, 0), pending: n('pending'), active: n('active'), done: n('done'), closed: n('closed'), calls: calls.length, connected, talkSec: calls.reduce((s, x) => s + x.talkSec, 0), connectRate: calls.length ? Math.round((connected / calls.length) * 100) : 0 },
        byAgent: [...byAgent.values()].sort((a, b) => b.calls - a.calls),
        byOutcome: [...byOutcome.entries()].map(([value, count]) => ({ value, label: opts.find((o) => o.value === value)?.label ?? value, count })).sort((a, b) => b.count - a.count),
        open: open.map((x) => ({ id: x.id, customerName: x.lead.customer.name, agentName: nameOf(x.agentId), claimedAt: x.claimedAt, dialedAt: x.dialedAt })),
      };
    });
  }

  async export(id: string, res: Response) {
    const rows = await this.db.tenant(async (tx) => {
      const c = await this.campaign(tx, id);
      this.assertManage(c.workspaceId);
      const items = await tx.callCampaignItem.findMany({ where: { campaignId: id }, include: { lead: { select: { customer: { select: { code: true, name: true, mobile: true } } } } }, orderBy: { position: 'asc' }, take: MAX_LEADS });
      const [fa, people, opts] = await Promise.all([
        fieldAccess(tx),
        tx.user.findMany({ where: { id: { in: [...new Set(items.flatMap((i) => [i.agentId, i.stickyAgentId]))].filter(Boolean) as string[] } }, select: { id: true, name: true } }),
        tx.workspaceOption.findMany({ where: { workspaceId: c.workspaceId, kind: 'call_disposition' }, select: { value: true, label: true } }),
      ]);
      await this.db.audit(tx, { workspaceId: c.workspaceId, entity: 'call_campaign', entityId: id, action: 'campaign.exported', newValue: { rows: items.length } });
      return [
        ['Customer ID', 'Name', 'Mobile', 'Queue status', 'Attempts', 'Last outcome', 'Connected', 'Last called (IST)', 'Caller', 'Sticky caller'],
        ...items.map((i) => [i.lead.customer.code, i.lead.customer.name, contact(fa, 'mobile', i.lead.customer.mobile) ?? '', i.status, i.attempts, opts.find((o) => o.value === i.lastDisposition)?.label ?? i.lastDisposition ?? '', i.connected === null ? '' : i.connected ? 'Yes' : 'No', i.lastAt ? istStamp(i.lastAt) : '', people.find((p) => p.id === i.agentId)?.name ?? '', people.find((p) => p.id === i.stickyAgentId)?.name ?? '']),
      ];
    });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="campaign.csv"');
    res.send('﻿' + toCsv(rows));
  }

  // ── Helpers ──

  private async view(tx: Tx, c: { id: string; maxAttempts: number; workspaceId: string; name: string; mode: string; wrapSec: number; callFrom: number; callTo: number; purpose: string }, itemId: string) {
    const item = await tx.callCampaignItem.findUniqueOrThrow({ where: { id: itemId }, include: { lead: { include: { customer: true } } } });
    const [fa, stage, opts, script, progress] = await Promise.all([
      fieldAccess(tx),
      tx.leadStage.findUnique({ where: { id: item.lead.stageId }, select: { name: true, isWon: true } }),
      tx.workspaceOption.findMany({ where: { workspaceId: c.workspaceId, kind: { in: ['call_disposition', 'lead_status', 'lead_source'] } } }),
      tx.callScript.findFirst({ where: { workspaceId: c.workspaceId, isArchived: false, OR: [{ stageId: item.lead.stageId }, { stageId: null }] }, orderBy: { stageId: { sort: 'desc', nulls: 'last' } } }),
      this.progress(tx, c.id),
    ]);
    const label = (kind: string, v: string | null) => opts.find((o) => o.kind === kind && o.value === v)?.label ?? v;
    return {
      mode: c.mode, wrapSec: c.wrapSec, hoursOpen: campaignHoursOpen(c), callFrom: c.callFrom, callTo: c.callTo, purpose: c.purpose,
      item: {
        customer: stage?.isWon ? 'existing' : 'new', mine: item.stickyAgentId === auth().userId, standIn: !!item.stickyAgentId && item.stickyAgentId !== auth().userId,
        id: item.id, leadId: item.leadId, name: item.lead.customer.name, mobile: contact(fa, 'mobile', item.lead.customer.mobile), city: item.lead.customer.city ?? null, stage: stage?.name ?? '', status: label('lead_status', item.lead.status), source: label('lead_source', item.lead.source),
        lastOutcome: label('call_disposition', item.lastDisposition ?? item.lead.lastDisposition), lastActivityAt: item.lead.lastActivityAt, attempt: item.attempts + 1, maxAttempts: c.maxAttempts, dialed: !!item.dialedAt, script: script ? { title: script.title, body: script.body } : null,
      },
      dispositions: opts.filter((o) => o.kind === 'call_disposition' && !o.isArchived).map((o) => ({ value: o.value, label: o.label, connected: o.connected })),
      ...progress,
    };
  }

  private async progress(tx: Tx, id: string) {
    const counts = await tx.callCampaignItem.groupBy({ by: ['status'], where: { campaignId: id }, _count: true });
    const total = counts.reduce((s, x) => s + x._count, 0);
    const finished = counts.filter((x) => x.status === 'done' || x.status === 'closed').reduce((s, x) => s + x._count, 0);
    return { total, finished };
  }

  private async completeIfEmpty(tx: Tx, id: string) {
    const left = await tx.callCampaignItem.count({ where: { campaignId: id, status: { in: ['pending', 'active'] } } });
    if (!left) await tx.callCampaign.updateMany({ where: { id, status: { not: 'completed' } }, data: { status: 'completed' } });
  }

  private release(tx: Tx, id: string) {
    return tx.callCampaignItem.update({ where: { id }, data: { status: 'pending', agentId: null, claimedAt: null, lockedUntil: null, dialedAt: null, nextAt: new Date() } });
  }

  private async myItem(tx: Tx, id: string) {
    const item = await tx.callCampaignItem.findUnique({ where: { id } });
    if (!item || item.agentId !== auth().userId || item.status !== 'active') throw new NotFoundException({ code: 'ITEM_NOT_FOUND', message: 'This call is no longer open for you' });
    return item;
  }

  private async campaign(tx: Tx, id: string) {
    const c = await tx.callCampaign.findUnique({ where: { id } });
    if (!c || c.isArchived || !auth().accessibleWorkspaceIds.includes(c.workspaceId)) throw new NotFoundException({ code: 'CAMPAIGN_NOT_FOUND', message: 'Campaign not found' });
    return c;
  }

  private workspaceUsers(tx: Tx, ws: string) {
    // Only people who can work on leads can be callers (an auditor, say, cannot).
    return tx.user.findMany({ where: { isActive: true, roles: { some: { OR: [{ workspaceId: ws }, { workspaceId: null }], role: { permissions: { some: { isDeny: false, permission: { key: 'crm.lead.update' } } } } } } }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
  }

  private async assertAgents(tx: Tx, ws: string, ids: string[]) {
    const ok = new Set((await this.workspaceUsers(tx, ws)).map((u) => u.id));
    if (ids.some((id) => !ok.has(id))) throw new BadRequestException({ code: 'INVALID_AGENT', message: 'Every caller must be an active person in this business line' });
  }

  private assertSetup(c: CallSetup, checkEnd = true) {
    const problem = callSetupProblem({ ...c, tempUntil: checkEnd ? c.tempUntil : null });
    if (problem) throw new BadRequestException({ code: 'BAD_CALLERS', message: problem });
  }
  /**
   * Sticky, shared and temporary callers may open customers that are not their own. A manager who sees only a team may
   * hand out the list they made themselves, but not open somebody else's list to more people (or to themselves).
   */
  private assertOpens(c: { createdById: string; assignMode: string; tempAgentIds: string[] }, input: { agentIds?: string[]; assignMode?: string; tempAgentIds?: string[]; tempUntil?: Date | null }) {
    if (this.wholeLine() || c.createdById === auth().userId) return;
    const changes = input.agentIds || input.assignMode || input.tempAgentIds || input.tempUntil !== undefined;
    if (changes && ((input.assignMode ?? c.assignMode) !== 'access' || (input.tempAgentIds ?? c.tempAgentIds).length)) throw new ForbiddenException({ code: 'NOT_YOUR_CAMPAIGN', message: 'Only the person who made this campaign, or a manager of the whole business line, can change its callers' });
  }
  private async managed(tx: Tx, id: string) {
    const c = await this.campaign(tx, id);
    this.assertManage(c.workspaceId);
    return c;
  }
  /** An AI campaign needs an AI caller of this business line that is ready, and something to say. */
  private async assertAi(tx: Tx, ws: string, c: { aiCallerId?: string | null; aiMessage?: string | null }) {
    if (!auth().features.has('svc.ai_calls')) throw new ForbiddenException({ code: 'FEATURE_OFF', message: 'AI calling is not part of your licence' });
    const caller = c.aiCallerId ? await tx.aiCaller.findUnique({ where: { id: c.aiCallerId } }) : null;
    if (!caller || caller.workspaceId !== ws || caller.isArchived) throw new BadRequestException({ code: 'NO_AI_CALLER', message: 'Choose an AI caller' });
    if (!caller.isActive || !caller.providerOutId || caller.syncError) throw new BadRequestException({ code: 'AI_CALLER_NOT_READY', message: `${caller.name} is not ready to call yet. Look at Follow-ups & Calling → AI calling.` });
    if (!c.aiMessage) throw new BadRequestException({ code: 'NO_MESSAGE', message: 'Write what the AI should tell the customers' });
  }
  private wholeLine() { return ['WORKSPACE', 'ORGANIZATION'].includes(auth().permissions['crm.campaign.manage'] ?? ''); }

  private ws() {
    const ws = auth().workspaceId;
    if (!ws) throw new BadRequestException({ code: 'WORKSPACE_REQUIRED', message: 'Choose a business line first' });
    return ws;
  }
  private canManage(ws: string) {
    const s = auth().permissions['crm.campaign.manage'];
    return s === 'ORGANIZATION' || (!!s && auth().workspaceId === ws);
  }
  private assertManage(ws: string) {
    if (!this.canManage(ws)) throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'Only this business line’s managers can manage campaigns' });
  }
}

/** Routes of CampaignsController (Express). */
export const CampaignsRoutes = controller({ prefix: 'api/v1', feature: 'svc.bulkcalls', create: (get) => new CampaignsController(get(DbService), new CallsController(get(DbService), get(CallingService))) }, (r, c) => {
  r.get('call-campaigns/options', { perm: 'crm.lead.view' }, () => c.options());
  r.get('call-campaigns', { perm: 'crm.lead.view' }, () => c.list());
  r.post('call-campaigns/preview', { perm: 'crm.campaign.manage' }, (req) => c.preview(req.body));
  r.post('call-campaigns', { perm: 'crm.campaign.manage' }, (req) => c.create(req.body));
  r.patch('call-campaigns/:id', { perm: 'crm.campaign.manage' }, (req) => c.update(param(req, 'id'), req.body));
  r.post('call-campaigns/:id/leads', { perm: 'crm.campaign.manage' }, (req) => c.addLeads(param(req, 'id'), req.body));
  r.post('call-campaigns/:id/numbers', { perm: 'crm.campaign.manage' }, (req) => c.addNumbers(param(req, 'id'), req.body));
  r.post('call-campaigns/:id/billed', { perm: 'crm.campaign.manage' }, (req) => c.addBilled(param(req, 'id')));
  r.post('call-campaigns/items/:id/call', { perm: 'crm.lead.update' }, (req) => c.cloudCall(param(req, 'id')));
  r.get('call-campaigns/items/:id/call', { perm: 'crm.lead.update' }, (req) => c.callState(param(req, 'id')));
  r.post('call-campaigns/:id/next', { perm: 'crm.lead.update' }, (req) => c.next(param(req, 'id')));
  r.post('call-campaigns/items/:id/dialed', { perm: 'crm.lead.update' }, (req) => c.dialed(param(req, 'id')));
  r.post('call-campaigns/items/:id/skip', { perm: 'crm.lead.update' }, (req) => c.skip(param(req, 'id')));
  r.post('call-campaigns/items/:id/outcome', { perm: 'crm.lead.update' }, (req) => c.outcome(param(req, 'id'), req.body));
  r.post('call-campaigns/items/:id/release', { perm: 'crm.campaign.manage' }, (req) => c.releaseItem(param(req, 'id')));
  r.get('call-campaigns/:id/report', { perm: 'crm.campaign.manage' }, (req) => c.report(param(req, 'id')));
  r.get('call-campaigns/:id/export', { perm: 'crm.lead.export', manual: true }, (req, res) => c.export(param(req, 'id'), res));
});
