import { AI_CALL_LIMITS, LIVE_TENANT_STATUSES, afterAttempt, agentDayStart, aiCallEnded, campaignMessage, dialerOpen, normalizeMobile, readAiReport, spokenName, type AiCallReport, type AiCallStatus } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { every } from '../../common/every';
import { Logger } from '../../common/logger';
import { DbService } from '../../common/db.service';
import { isDevMode } from '../../common/env';
import { contextStore, type TenantInfo } from '../../common/context';
import { licensed } from '../../common/auth-for';
import { recordConsent } from '../../common/consent';
import { intakeLead } from '../../common/lead-intake';
import { live } from '../../common/live';
import { notify } from '../../common/notify';
import { stickyCaller } from '../../common/campaign-access';
import { holdSandboxCall } from '../../common/sandbox-guard';
import { attachToLead, leadForNumber } from '../calling/call-pipeline';
import { callAllowed, closeDecided } from '../calling/call-lists';
import type { CallingService } from '../calling/calling.service';
import { bolna, ProviderError, type Execution } from './bolna';
import { account, callFacts, helpers, syncCaller, type Account, type AiCaller } from './ai-caller-core';

/** Tests only (never in production): call at any hour. */
const anyHour = () => isDevMode() && process.env.DIALER_ANY_HOUR === 'true';
const DAY = 86_400_000, GIVE_UP = 2 * 3_600_000;
type Campaign = Prisma.CallCampaignGetPayload<object>;
type AiCall = Prisma.AiCallerCallGetPayload<object>;
const whole = (v: unknown) => { const n = Math.round(Number(v ?? 0)); return Number.isFinite(n) ? Math.min(7200, Math.max(0, n)) : 0; };

/**
 * AI calling in the background (AI_CALL_TICK_MS, default 3 s): rings the customers of running AI campaigns, asks the
 * provider how open calls ended, and puts the result on the lead. A sandbox never calls.
 */
export class AiCallRunner {
  private readonly log = new Logger('AiCalling');
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  private syncedAt = 0;
  constructor(private db: DbService, private calling: CallingService) {}

  onModuleInit() {
    if (process.env.AI_CALLING_DISABLED === 'true') return;
    this.timer = every(Number(process.env.AI_CALL_TICK_MS ?? 3000), () => this.tick(), this.log);
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  async tick() {
    if (this.busy) return;
    this.busy = true;
    const safe = (p: Promise<unknown>) => p.catch((e) => this.log.error(e instanceof Error ? e.message : e));
    try {
      const open = await this.db.platform.aiCallerCall.findMany({ where: { status: 'dialing', executionId: { not: null }, checkAt: { lte: new Date() } }, orderBy: { checkAt: 'asc' }, take: 40, select: { id: true, tenantId: true } });
      // Five at a time: one slow answer does not hold up the others, and the provider is not flooded.
      for (let i = 0; i < open.length; i += 5) await Promise.all(open.slice(i, i + 5).map((o) => safe(this.withTenant(o.tenantId, (t) => this.follow(t, o.id)))));
      // A call that was never placed (the server stopped in between) goes back in the queue.
      const lost = await this.db.platform.aiCallerCall.findMany({ where: { status: 'dialing', executionId: null, createdAt: { lt: new Date(Date.now() - 120_000) } }, take: 40, select: { id: true, tenantId: true } });
      for (const l of lost) await safe(this.withTenant(l.tenantId, () => this.db.tenant((tx) => this.close(tx, l.id, 'failed', { error: 'The call was not placed' }))));
      const running = await this.db.platform.callCampaign.findMany({ where: { mode: 'ai', status: 'active', isArchived: false }, select: { id: true, tenantId: true } });
      for (const c of running) await safe(this.withTenant(c.tenantId, (t) => this.dialFor(t, c.id)));
      if (Date.now() - this.syncedAt > 3_600_000) {
        this.syncedAt = Date.now();
        for (const c of await this.db.platform.aiCaller.findMany({ where: { isArchived: false, OR: [{ syncedAt: { not: null } }, { syncError: { not: null } }] }, select: { id: true, tenantId: true } })) await safe(this.withTenant(c.tenantId, async (t) => { if (await licensed(this.db, 'svc.ai_calls')) await syncCaller(this.db, t, c.id); }));
      }
    } finally { this.busy = false; }
  }

  private async withTenant<T>(id: string, fn: (t: TenantInfo) => Promise<T>) {
    const t = await this.db.platform.tenant.findUnique({ where: { id }, select: { id: true, slug: true, name: true, status: true } });
    if (!t || !LIVE_TENANT_STATUSES.includes(t.status)) return null;
    return contextStore.run({ traceId: `ai-call-${Date.now()}`, ip: null, tenant: t }, () => fn(t));
  }

  // ── Campaigns ──

  private async dialFor(t: TenantInfo, campaignId: string) {
    if (!(await licensed(this.db, 'svc.ai_calls')) || !(await licensed(this.db, 'svc.bulkcalls'))) return;
    const plan = await this.db.tenant(async (tx) => {
      const c = await tx.callCampaign.findUnique({ where: { id: campaignId } });
      if (!c || c.mode !== 'ai' || c.status !== 'active' || c.isArchived || !c.aiCallerId || !c.aiMessage || !(anyHour() || dialerOpen(c.callFrom, c.callTo))) return null;
      const [caller, a] = await Promise.all([tx.aiCaller.findUnique({ where: { id: c.aiCallerId } }), account(tx)]);
      if (!caller?.isActive || caller.isArchived || !caller.providerOutId || !a) return null;
      const [now, today] = await Promise.all([
        tx.aiCallerCall.count({ where: { aiCallerId: caller.id, status: 'dialing' } }),
        tx.aiCallerCall.count({ where: { aiCallerId: caller.id, direction: 'outbound', isTest: false, createdAt: { gte: agentDayStart() } } }),
      ]);
      const room = Math.min(caller.parallel - now, caller.callsPerDay - today);
      return room > 0 ? { c, caller, a, calls: await this.claim(tx, t, c, caller, room) } : null;
    });
    if (!plan) return;
    for (const [i, x] of plan.calls.entries()) {
      if (await this.place(t, plan.c, plan.caller, plan.a, x)) continue;
      // The rest was not rung either: back in the queue, without losing a try.
      const rest = plan.calls.slice(i + 1);
      await this.db.tenant(async (tx) => { for (const r of rest) { await tx.aiCallerCall.delete({ where: { id: r.callId } }); await this.putBack(tx, r.itemId, 60_000); } });
      return;
    }
  }

  private async claim(tx: Tx, t: TenantInfo, c: Campaign, caller: AiCaller, max: number) {
    const now = new Date();
    await closeDecided(tx, c);
    const out: { callId: string; itemId: string; phone: string; data: Record<string, string> }[] = [];
    const next = await tx.callCampaignItem.findMany({ where: { campaignId: c.id, status: 'pending', nextAt: { lte: now } }, orderBy: { position: 'asc' }, take: max * 3, include: { lead: { select: { id: true, customerId: true, ownerId: true, customer: { select: { name: true, mobile: true } } } } } });
    for (const x of next) {
      if (out.length >= max) break;
      const phone = x.lead.customer.mobile;
      if (!phone || !(await callAllowed(tx, x.lead.customerId, c.purpose))) { await tx.callCampaignItem.updateMany({ where: { id: x.id, status: 'pending' }, data: { status: 'closed', closedReason: 'no_calls' } }); continue; }
      const later = (ms: number) => tx.callCampaignItem.updateMany({ where: { id: x.id, status: 'pending' }, data: { nextAt: new Date(now.getTime() + ms) } });
      if (await tx.aiCallerCall.count({ where: { customerId: x.lead.customerId, status: 'dialing' } })) { await later(10 * 60_000); continue; }
      if (c.purpose === 'sales' && await tx.aiCallerCall.count({ where: { customerId: x.lead.customerId, sales: true, createdAt: { gte: new Date(now.getTime() - 7 * DAY) }, OR: [{ campaignId: { not: c.id } }, { status: 'completed' }] } }) >= AI_CALL_LIMITS.salesPerWeek) { await later(DAY); continue; }
      const got = await tx.callCampaignItem.updateMany({ where: { id: x.id, status: 'pending' }, data: { status: 'active', agentId: null, claimedAt: now, lockedUntil: new Date(now.getTime() + GIVE_UP), dialedAt: now } });
      if (!got.count) continue;
      const call = await tx.aiCallerCall.create({ data: { tenantId: t.id, aiCallerId: caller.id, workspaceId: c.workspaceId, direction: 'outbound', campaignId: c.id, itemId: x.id, leadId: x.lead.id, customerId: x.lead.customerId, phone, sales: c.purpose === 'sales' } });
      const facts = await callFacts(tx, caller, x.lead, x.lead.customer.name);
      out.push({ callId: call.id, itemId: x.id, phone, data: { ...facts, message: campaignMessage(c.aiMessage!, facts.customer_name) } });
    }
    if (!next.length && !(await tx.callCampaignItem.count({ where: { campaignId: c.id, status: { in: ['pending', 'active'] } } }))) await tx.callCampaign.updateMany({ where: { id: c.id, status: 'active' }, data: { status: 'completed' } });
    return out;
  }

  /** Rings one customer. False: the account itself has a problem, so the campaign was paused. */
  private async place(t: TenantInfo, c: Campaign, caller: AiCaller, a: Account, x: { callId: string; itemId: string; phone: string; data: Record<string, string> }) {
    if (await holdSandboxCall(this.db.platform, t.id, x.phone, x.data.message)) { await this.db.tenant((tx) => this.close(tx, x.callId, 'held', { error: 'Sandbox: the call was not placed' })); return true; }
    try {
      const executionId = await bolna.call(a.key, { agentId: caller.providerOutId!, to: x.phone, from: caller.phoneNumber, data: x.data });
      await this.db.tenant((tx) => tx.aiCallerCall.update({ where: { id: x.callId }, data: { executionId, checkAt: new Date(Date.now() + 20_000) } }));
      return true;
    } catch (e) {
      const error = (e instanceof Error ? e.message : String(e)).slice(0, 300);
      if (e instanceof ProviderError && (e.account || e.status === 429)) {
        // Nobody was called: the customer keeps the attempt. A full line is tried again soon, an account problem stops the campaign.
        await this.db.tenant(async (tx) => {
          await tx.aiCallerCall.delete({ where: { id: x.callId } });
          await this.putBack(tx, x.itemId, 60_000);
          if (e.account) await this.pause(tx, c.id, error);
        });
        return false;
      }
      await this.db.tenant((tx) => this.close(tx, x.callId, 'failed', { error }));
      return true;
    }
  }

  private putBack(tx: Tx, itemId: string, wait: number) {
    return tx.callCampaignItem.updateMany({ where: { id: itemId, status: 'active', agentId: null }, data: { status: 'pending', claimedAt: null, lockedUntil: null, dialedAt: null, nextAt: new Date(Date.now() + wait) } });
  }

  private async pause(tx: Tx, campaignId: string, why: string) {
    const got = await tx.callCampaign.updateMany({ where: { id: campaignId, status: 'active' }, data: { status: 'paused' } });
    if (!got.count) return;
    const c = await tx.callCampaign.findUniqueOrThrow({ where: { id: campaignId } });
    await this.db.audit(tx, { workspaceId: c.workspaceId, entity: 'call_campaign', entityId: c.id, action: 'campaign.paused_by_provider', newValue: { why } });
    await notify(tx, [c.createdById], { type: 'call', title: `AI campaign “${c.name}” was paused`, body: why, link: '/app/campaigns' });
  }

  // ── Results ──

  /** Asks the provider about one call, with the organization's own key: what a webhook says is never trusted by itself. */
  private async follow(t: TenantInfo, id: string) {
    const { call, a, caller } = await this.db.tenant(async (tx) => { const call = await tx.aiCallerCall.findUniqueOrThrow({ where: { id } }); return { call, a: await account(tx), caller: await tx.aiCaller.findUnique({ where: { id: call.aiCallerId } }) }; });
    const again = () => this.db.tenant((tx) => tx.aiCallerCall.updateMany({ where: { id, status: 'dialing' }, data: { checks: { increment: 1 }, checkAt: new Date(Date.now() + Math.min(120_000, 10_000 + call.checks * 5000)) } }));
    if (Date.now() - call.createdAt.getTime() > GIVE_UP || !a || !caller) return this.db.tenant((tx) => this.close(tx, id, 'failed', { error: 'The voice provider gave no result' }));
    let e: Execution;
    try { e = await bolna.execution(a.key, call.executionId!); }
    catch (x) {
      if (x instanceof ProviderError && x.status === 404 && call.checks > 3) return this.db.tenant((tx) => this.close(tx, id, 'failed', { error: 'The voice provider does not know this call' }));
      return again();
    }
    // The account may hold other agents too: only calls of this AI caller count.
    if (![caller.providerInId, caller.providerOutId].includes(e.agent_id)) return this.db.tenant((tx) => this.close(tx, id, 'failed', { error: 'This call belongs to another agent' }));
    const seconds = whole(e.conversation_duration ?? e.telephony_data?.duration);
    const ended = aiCallEnded(String(e.status), seconds, !!e.answered_by_voice_mail);
    if (!ended) return again();
    await this.settle(t, call, caller, e, ended, seconds);
  }

  private async settle(t: TenantInfo, call: AiCall, caller: AiCaller, e: Execution, status: AiCallStatus, seconds: number) {
    const transcript = typeof e.transcript === 'string' ? e.transcript.trim().slice(0, 60_000) || null : null;
    const report = readAiReport(e.extracted_data, e.summary, transcript);
    const settings = await this.db.tenant((tx) => tx.organizationSetting.findFirst({ select: { recordingMode: true } }));
    const done = await this.db.tenant(async (tx) => {
      // Claimed first, so a call is written down once.
      if (!(await this.close(tx, call.id, status, { seconds, report, error: status === 'failed' ? String(e.error_message ?? e.status).slice(0, 300) : null }))) return null;
      if (e.status === 'balance-low' && call.campaignId) { await this.pause(tx, call.campaignId, 'The balance of the voice account is too low'); }
      if (call.isTest) return null;
      const phone = call.phone || normalizeMobile(e.telephony_data?.from_number ?? '') || '';
      const talked = status === 'completed';
      let lead = call.leadId ? await tx.lead.findUnique({ where: { id: call.leadId } }) : phone ? await leadForNumber(tx, phone, null) : null;
      if (!lead && call.direction === 'inbound' && normalizeMobile(phone)) {
        const r = await intakeLead(tx, t.id, caller.workspaceId, { name: spokenName(report.callerName) ? report.callerName : `Caller ${phone}`, mobile: phone, source: 'phone_call', remark: 'First call from this number, answered by the AI caller' }, 'add_remark', 'AI call');
        if (r.leadId) lead = await tx.lead.findUnique({ where: { id: r.leadId } });
      }
      // Whom the caller was connected to, by the number the provider rang.
      const to = e.transfer_call_data?.to_number ? normalizeMobile(e.transfer_call_data.to_number) : null;
      const person = to ? (await helpers(tx, caller)).find((p) => p.mobile === to) ?? null : null;
      const reached = person ? e.transfer_call_data?.status === 'completed' && whole(e.transfer_call_data?.duration) > 0 : null;
      const remark = this.words(call, status, report, person?.name ?? null, reached);
      const row = await tx.call.create({ data: { tenantId: t.id, externalId: `ai:${call.id}`, channel: 'cloud', provider: 'ai_caller', direction: call.direction, phone, startedAt: call.createdAt, ringSec: whole(e.telephony_data?.ring_duration), talkSec: seconds, answered: talked, isVoicemail: status === 'voicemail', transcript, aiSummary: report.summary, campaignId: call.campaignId, remark } });
      await tx.aiCallerCall.update({ where: { id: call.id }, data: { phone, callRowId: row.id, leadId: lead?.id ?? null, customerId: lead?.customerId ?? null, handedTo: person?.id ?? null, handedOk: reached } });
      if (call.itemId) await tx.callCampaignItem.updateMany({ where: { id: call.itemId }, data: { callId: row.id } });
      if (!lead) return { row, leadId: null };
      await attachToLead(tx, row.id, lead, null);
      if (report.doNotCall) await recordConsent(tx, { customerId: lead.customerId, channel: 'call', granted: false, source: 'ai_call', note: 'Asked the AI caller not to call again' });
      const needs = !report.doNotCall && !reached && (call.direction === 'inbound' ? !talked || report.wantsPerson || !!person : talked && (report.wantsPerson || !!person));
      if (needs) await this.askPerson(tx, lead, caller, person?.id ?? null, report, talked);
      return { row, leadId: lead.id };
    });
    if (!done) return;
    live.publish(t.id, { type: 'call.logged', leadId: done.leadId, userId: null, callId: done.row.id });
    if (e.telephony_data?.recording_url) await this.calling.keepRecording(t.id, done.row.id, e.telephony_data.recording_url, settings?.recordingMode ?? 'ubos').catch((x) => this.log.warn(`Recording: ${x instanceof Error ? x.message : x}`));
  }

  private words(call: AiCall, status: AiCallStatus, r: AiCallReport, person: string | null, reached: boolean | null) {
    if (status === 'voicemail') return 'The AI caller reached a voicemail.';
    if (status !== 'completed') return call.direction === 'inbound' ? 'The caller hung up before talking to the AI caller.' : 'The AI caller rang, nobody talked.';
    return ['Call with the AI caller.', r.summary, person ? (reached ? `Connected to ${person}.` : `${person} did not pick up.`) : null, r.bestTime ? `Best time to call back: ${r.bestTime}.` : null, r.doNotCall ? 'Asked not to be called again.' : null].filter(Boolean).join(' ').slice(0, 2000);
  }

  /** The AI could not finish it: a call-back task for the customer's own person (one open call-back per lead). */
  private async askPerson(tx: Tx, lead: { id: string; tenantId: string; workspaceId: string; customerId: string; ownerId: string | null }, caller: AiCaller, asked: string | null, r: AiCallReport, talked: boolean) {
    const who = asked ?? await stickyCaller(tx, lead.workspaceId, { id: lead.customerId }) ?? lead.ownerId ?? (await helpers(tx, caller))[0]?.id ?? null;
    if (!who || await tx.task.findFirst({ where: { leadId: lead.id, type: 'call', doneAt: null, title: { startsWith: 'Call back' } }, select: { id: true } })) return;
    const name = (await tx.customer.findUnique({ where: { id: lead.customerId }, select: { name: true } }))?.name ?? 'the customer';
    const title = `Call back ${name} — ${talked ? 'the AI caller could not finish it' : 'missed call'}`;
    await tx.task.create({ data: { tenantId: lead.tenantId, workspaceId: lead.workspaceId, leadId: lead.id, type: 'call', title, dueAt: new Date(), assigneeId: who, createdById: who } });
    await notify(tx, [who], { type: 'call', title, body: r.summary, link: `/app/leads/${lead.id}` });
  }

  /** Ends a call once, and moves its customer on in the campaign: finished, or back in the queue for another try. */
  private async close(tx: Tx, id: string, status: AiCallStatus, x: { seconds?: number; report?: AiCallReport; error?: string | null }) {
    const now = new Date();
    const got = await tx.aiCallerCall.updateMany({ where: { id, status: 'dialing' }, data: { status, endedAt: now, durationSec: x.seconds ?? 0, error: x.error ?? null, ...(x.report ? { summary: x.report.summary, solved: x.report.solved, optOut: x.report.doNotCall } : {}) } });
    if (!got.count) return false;
    const call = await tx.aiCallerCall.findUniqueOrThrow({ where: { id } });
    const item = call.itemId ? await tx.callCampaignItem.findUnique({ where: { id: call.itemId }, include: { campaign: true } }) : null;
    if (item?.status === 'active' && !item.agentId) {
      const next = status === 'completed' || status === 'held' ? { attempts: item.attempts + 1, status: 'done' as const, nextAt: now } : afterAttempt(status === 'busy' ? 'busy' : status === 'failed' ? 'failed' : 'no_answer', item.attempts, item.campaign.maxAttempts, item.campaign.retryAfterMin, now);
      await tx.callCampaignItem.update({ where: { id: item.id }, data: { ...next, lastAt: now, connected: status === 'completed', lockedUntil: null, claimedAt: null, dialedAt: null } });
    }
    return true;
  }
}
