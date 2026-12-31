import { BadRequestException, NotFoundException, UnauthorizedException } from '../../http/exceptions';
import { every } from '../../common/every';
import { Logger } from '../../common/logger';
import type { Request } from 'express';
import { z } from 'zod';
import { AGENT_LIMITS, LIVE_TENANT_STATUSES, VOICE_LANGUAGES, agentDayStart, cleanAnswers, inCallingHours, nextCallingTime, type AgentVoice } from '@ubos/shared';
import type { Tx } from '@ubos/database';
import { DbService } from '../../common/db.service';
import { isDevMode } from '../../common/env';
import { contextStore, ctx, type TenantInfo } from '../../common/context';
import { licensed } from '../../common/auth-for';
import { decrypt } from '../../auth/crypto';
import { currentConsent, recordConsent } from '../../common/consent';
import { activity } from '../../common/lead-ops';
import { publicFetch } from '../../common/ssrf';
import { holdSandboxCall } from '../../common/sandbox-guard';
import { verifySigned } from '../../common/signed';
import { queueAgentRun } from '../../common/agent-queue';
import { asTenant, rateLimit } from '../integration-runtime';
import { apiBase } from '../connected/providers';
import { ToolError } from '../mcp/mcp-tools';
import { signature } from '../marketplace/app-runtime';
import { controller, header, param } from '../../http/router';

const DAY = 86_400_000;
/** Tests only (never in production): place calls at any hour. */
const anyHour = () => isDevMode() && process.env.VOICE_ANY_HOUR === 'true';
const openNow = (from: number, to: number) => anyHour() || inCallingHours(from, to);
const nextOpen = (from: number, to: number) => (anyHour() ? new Date() : nextCallingTime(from, to));
const ist = (d: Date) => d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/**
 * Queues a phone call by the AI voice agent, after the safety checks: the voice account is set up, the customer has a
 * mobile and has not said no to calls, at most 2 AI calls a week per customer, the agent's daily call limit, and one
 * open call per lead. The call is placed inside the agent's calling hours (India time).
 */
export async function queueVoiceCall(tx: Tx, a: { tenantId: string; agent: { id: string; workspaceId: string; voice: unknown; callsPerDay: number; callFrom: number; callTo: number }; leadId: string; runId: string | null; actionId: string | null }) {
  const voice = a.agent.voice as AgentVoice | null;
  if (!voice?.questions?.length) throw new ToolError('This agent has no call script.');
  const s = await tx.aiSetting.findFirst({ select: { voiceUrl: true, voiceKeyEnc: true } });
  if (!s?.voiceUrl || !s.voiceKeyEnc) throw new ToolError('AI voice calling is not set up for this organization yet. An admin can add the voice account on the AI agents page.');
  const lead = await tx.lead.findFirst({ where: { id: a.leadId, workspaceId: a.agent.workspaceId, deletedAt: null }, include: { customer: { select: { id: true, mobile: true } } } });
  if (!lead) throw new ToolError('Lead not found.');
  if (!lead.customer.mobile) throw new ToolError('The customer has no mobile number.');
  const consent = await currentConsent(tx, lead.customer.id);
  if (consent.current.call?.granted === false || consent.current.marketing?.granted === false) throw new ToolError('The customer said no to calls. Do not call.');
  const [open, week, today] = await Promise.all([
    tx.aiVoiceCall.count({ where: { leadId: lead.id, status: { in: ['queued', 'dialing'] } } }),
    tx.aiVoiceCall.count({ where: { customerId: lead.customer.id, createdAt: { gte: new Date(Date.now() - 7 * DAY) }, status: { notIn: ['cancelled'] } } }),
    tx.aiVoiceCall.count({ where: { agentId: a.agent.id, createdAt: { gte: agentDayStart() } } }),
  ]);
  if (open) throw new ToolError('A call to this customer is already waiting.');
  if (week >= AGENT_LIMITS.callsPerCustomerWeek) throw new ToolError('This customer already had 2 AI calls this week. Do not call again now.');
  if (today >= a.agent.callsPerDay) throw new ToolError('The agent’s calls for today are used up.');
  const when = nextOpen(a.agent.callFrom, a.agent.callTo);
  const c = await tx.aiVoiceCall.create({ data: { tenantId: a.tenantId, agentId: a.agent.id, runId: a.runId, actionId: a.actionId, workspaceId: lead.workspaceId, leadId: lead.id, customerId: lead.customer.id, phone: lead.customer.mobile, notBefore: when } });
  return { ok: true, callId: c.id, callAt: ist(when), note: 'The answers will come back in a new run after the call.' };
}

export const verifyVoiceSignature = verifySigned;

/**
 * Places queued AI calls through the organization's voice provider (VOICE_TICK_MS, default 15 s). The provider gets
 * the number, the greeting and questions, and a result URL; it calls back with the outcome (signed with the same key).
 * A sandbox never dials: the call is kept in its outbox.
 */
export class VoiceDialer {
  private readonly log = new Logger('VoiceDialer');
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  constructor(private db: DbService) {}

  onModuleInit() {
    if (process.env.AGENTS_DISABLED === 'true') return;
    this.timer = every(Number(process.env.VOICE_TICK_MS ?? 15_000), () => this.tick(), this.log);
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      // A call the provider never reported back on is closed after 2 hours.
      await this.db.platform.aiVoiceCall.updateMany({ where: { status: 'dialing', notBefore: { lt: new Date(Date.now() - 2 * 3_600_000) } }, data: { status: 'failed', error: 'No result from the voice provider', endedAt: new Date() } });
      const due = await this.db.platform.aiVoiceCall.findMany({ where: { status: 'queued', notBefore: { lte: new Date() } }, orderBy: { notBefore: 'asc' }, take: 20, select: { id: true, tenantId: true } });
      for (const d of due) {
        const claimed = await this.db.platform.aiVoiceCall.updateMany({ where: { id: d.id, status: 'queued' }, data: { status: 'dialing', notBefore: new Date(), attempts: { increment: 1 } } });
        if (!claimed.count) continue;
        const t = await this.db.platform.tenant.findUnique({ where: { id: d.tenantId }, select: { id: true, slug: true, name: true, status: true } });
        if (!t || !LIVE_TENANT_STATUSES.includes(t.status)) { await this.db.platform.aiVoiceCall.update({ where: { id: d.id }, data: { status: 'failed', error: 'The organization is not active', endedAt: new Date() } }); continue; }
        await contextStore.run({ traceId: `voice-${d.id}`, ip: null, tenant: t }, () => this.dial(t, d.id)).catch((e) => this.log.error(e instanceof Error ? e.message : e));
      }
    } finally { this.busy = false; }
  }

  private async dial(t: TenantInfo, id: string) {
    const job = await this.db.tenant(async (tx) => {
      const call = await tx.aiVoiceCall.findUniqueOrThrow({ where: { id } });
      const [agent, s, customer] = await Promise.all([
        tx.aiAgent.findUnique({ where: { id: call.agentId } }),
        tx.aiSetting.findFirst({ select: { voiceUrl: true, voiceKeyEnc: true, voiceFrom: true } }),
        tx.customer.findUnique({ where: { id: call.customerId }, select: { name: true } }),
      ]);
      return { call, agent, s, customer };
    });
    const { call, agent, s } = job;
    const end = (status: string, error: string | null, more: { notBefore?: Date } = {}) => this.db.tenant((tx) => tx.aiVoiceCall.update({ where: { id }, data: { status, error, ...(status === 'queued' ? more : { endedAt: new Date() }) } }));
    if (!(await licensed(this.db, 'svc.ai_agents'))) return void (await end('failed', 'AI agents are not part of the licence'));
    if (!agent?.isActive || !s?.voiceUrl || !s.voiceKeyEnc) return end('cancelled', 'The agent or the voice account was switched off');
    if (!openNow(agent.callFrom, agent.callTo)) return end('queued', null, { notBefore: nextOpen(agent.callFrom, agent.callTo) });
    const voice = agent.voice as unknown as AgentVoice;
    const payload = {
      callId: call.id, to: call.phone, from: s.voiceFrom ?? null, language: voice.language, languageName: VOICE_LANGUAGES[voice.language] ?? 'English',
      business: t.name, customerName: job.customer?.name?.split(' ')[0] ?? null, greeting: voice.greeting, questions: voice.questions,
      rules: 'Introduce yourself as an AI assistant of the business. Ask only these questions. If the person asks not to be called, end politely and report optOut: true.',
      resultUrl: `${apiBase()}/public/voice-agent/${t.slug}/${call.id}`,
    };
    if (await holdSandboxCall(this.db.platform, t.id, call.phone, JSON.stringify(payload, null, 2))) return end('held', 'Sandbox: the call was not placed');
    const key = decrypt(s.voiceKeyEnc);
    const body = JSON.stringify(payload);
    try {
      const res = await publicFetch(s.voiceUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}`, 'X-UBOS-Signature': signature(key, body), 'User-Agent': 'UBOS-Voice/1.0' }, body, signal: AbortSignal.timeout(10_000), redirect: 'error' });
      if (!res.ok) throw new Error(`provider answered ${res.status}`);
      const r = (await res.json().catch(() => ({}))) as { id?: unknown };
      await this.db.tenant((tx) => tx.aiVoiceCall.update({ where: { id }, data: { providerCallId: typeof r.id === 'string' ? r.id.slice(0, 120) : null } }));
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (call.attempts + 1 >= 3) return end('failed', `Could not reach the voice provider: ${msg}`.slice(0, 300));
      return end('queued', `Retrying: ${msg}`.slice(0, 300), { notBefore: new Date(Date.now() + 10 * 60_000) });
    }
  }
}

const Result = z.object({
  status: z.enum(['completed', 'no_answer', 'busy', 'failed']),
  durationSec: z.number().int().min(0).max(7200).default(0),
  transcript: z.string().max(60_000).optional(),
  answers: z.array(z.object({ question: z.string().max(300), answer: z.string().max(2000) })).max(30).optional(),
  optOut: z.boolean().optional(),
});

/** The voice provider reports a finished call here. Signed with the organization's voice key; each call reports once. */
export class VoiceResultController {
  constructor(private db: DbService) {}

  async result(org: string, id: string, req: Request & { rawBody?: Buffer }, sig: string | undefined, body: unknown) {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
    return asTenant(this.db, org, async (t) => {
      rateLimit(`voice-ip:${ctx().ip ?? 'unknown'}`, 120);
      const found = await this.db.tenant(async (tx) => ({ call: await tx.aiVoiceCall.findUnique({ where: { id } }), s: await tx.aiSetting.findFirst({ select: { voiceKeyEnc: true } }) }));
      if (!found.call || !found.s?.voiceKeyEnc) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
      if (!verifyVoiceSignature(decrypt(found.s.voiceKeyEnc), req.rawBody ?? Buffer.alloc(0), sig)) throw new UnauthorizedException({ code: 'BAD_SIGNATURE', message: 'Signature does not match' });
      const r = Result.safeParse(body);
      if (!r.success) throw new BadRequestException({ code: 'BAD_RESULT', message: 'Result not valid' });
      return this.db.tenant(async (tx) => {
        // Claim the call so a repeated report changes nothing.
        const claimed = await tx.aiVoiceCall.updateMany({ where: { id, status: 'dialing' }, data: { status: r.data.status === 'completed' ? 'completed' : r.data.status === 'failed' ? 'failed' : 'no_answer', durationSec: r.data.durationSec, endedAt: new Date() } });
        if (!claimed.count) return { ok: true, duplicate: true };
        const call = found.call!;
        const [agent, lead] = await Promise.all([tx.aiAgent.findUnique({ where: { id: call.agentId } }), tx.lead.findUnique({ where: { id: call.leadId } })]);
        if (!lead) return { ok: true };
        const actor = agent?.runAsUserId ?? null;
        if (r.data.status !== 'completed') {
          await tx.leadActivity.create({ data: activity(lead, actor, { type: 'remark', remark: `AI voice agent called: ${r.data.status === 'failed' ? 'the call failed' : 'no answer'}.`, data: { aiVoiceCallId: id } }) });
          return { ok: true };
        }
        const voice = agent?.voice as unknown as AgentVoice | null;
        const answers = cleanAnswers(voice?.questions ?? [], r.data.answers);
        const started = new Date(Date.now() - r.data.durationSec * 1000);
        const row = await tx.call.create({ data: { tenantId: t.id, externalId: `ai-voice:${id}`, channel: 'cloud', provider: 'ai_voice', direction: 'outbound', phone: call.phone, userId: actor, workspaceId: lead.workspaceId, leadId: lead.id, customerId: call.customerId, startedAt: started, talkSec: r.data.durationSec, answered: true, transcript: r.data.transcript?.trim() || null, remark: 'Call by the AI voice agent' } });
        await tx.aiVoiceCall.update({ where: { id }, data: { answers, callRowId: row.id } });
        const lines = answers.map((x) => `• ${x.question} — ${x.answer}`).join('\n');
        await tx.leadActivity.create({ data: activity(lead, actor, { type: 'remark', remark: `AI voice agent call (${Math.round(r.data.durationSec / 60)} min).${lines ? `\n${lines}` : ''}${r.data.optOut ? '\nThe customer asked not to be called again.' : ''}`.slice(0, 3000), data: { aiVoiceCallId: id, callId: row.id } }) });
        await tx.lead.update({ where: { id: lead.id }, data: { lastActivityAt: new Date() } });
        if (r.data.optOut) await recordConsent(tx, { customerId: call.customerId, channel: 'call', granted: false, source: 'ai_voice_call', note: 'Asked the AI voice agent not to call again' });
        if (agent?.isActive && !r.data.optOut) await queueAgentRun(tx, { tenantId: t.id, agentId: agent.id, workspaceId: lead.workspaceId, leadId: lead.id, trigger: 'after_call', context: { voiceCallId: id } });
        return { ok: true };
      });
    });
  }
}

/** Routes of VoiceResultController (Express). */
export const VoiceResultRoutes = controller({ prefix: 'public/voice-agent/:org/:id', create: (get) => new VoiceResultController(get(DbService)) }, (r, c) => {
  r.post('', { status: 200 }, (req) => c.result(param(req, 'org'), param(req, 'id'), req, header(req, 'x-ubos-signature'), req.body));
});
