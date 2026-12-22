import { BadRequestException, ForbiddenException, NotFoundException } from '../../http/exceptions';
import { z } from 'zod';
import { AGENT_LIMITS, AGENT_TOOLS, AGENT_TOOL_KEYS, AGENT_TRIGGERS, DATA_SCOPES, VOICE_LANGUAGES, agentProblems, normalizeAgent, type AgentConfig, type AgentTool, type DataScope, type PermissionKey } from '@ubos/shared';
import type { Prisma } from '@ubos/database';
import { DbService } from '../../common/db.service';
import { auth, ctx, tenantId, type AuthInfo } from '../../common/context';
import { parse } from '../../common/errors';
import { scopeFilter } from '../../common/scope';
import { authFor } from '../../common/auth-for';
import { asWorkspace, inWorkspace } from '../../common/per-workspace';
import { queueAgentRun } from '../../common/agent-queue';
import { assertPublicUrl } from '../../common/ssrf';
import { encrypt } from '../../auth/crypto';
import { isDevMode } from '../../common/env';
import { rateLimit } from '../integration-runtime';
import { ToolError } from '../mcp/mcp-tools';
import { actionRow, runTool } from './agent-tools';
import { controller, param, query, uuid } from '../../http/router';

const toolEnum = z.enum(AGENT_TOOL_KEYS as [AgentTool, ...AgentTool[]]);
const AgentBody = z.object({
  workspaceId: z.string().uuid(),
  name: z.string().trim().min(2).max(60),
  goal: z.string().trim().min(10).max(AGENT_LIMITS.goal),
  tools: z.array(toolEnum).min(1).max(AGENT_TOOL_KEYS.length),
  askFirst: z.array(toolEnum).max(AGENT_TOOL_KEYS.length).default([]),
  trigger: z.enum(Object.keys(AGENT_TRIGGERS) as [keyof typeof AGENT_TRIGGERS, ...(keyof typeof AGENT_TRIGGERS)[]]),
  staleDays: z.number().int().nullable().default(null),
  onlyStageIds: z.array(z.string().uuid()).max(30).default([]),
  maxSteps: z.number().int().default(AGENT_LIMITS.maxSteps.default),
  runsPerDay: z.number().int().default(AGENT_LIMITS.runsPerDay.default),
  runAsUserId: z.string().uuid(),
  voice: z.object({ greeting: z.string().max(AGENT_LIMITS.greeting), questions: z.array(z.string().max(AGENT_LIMITS.question)).max(AGENT_LIMITS.questions), language: z.enum(Object.keys(VOICE_LANGUAGES) as ['english', 'hindi', 'hinglish']) }).nullable().default(null),
  callsPerDay: z.number().int().default(AGENT_LIMITS.callsPerDay.default),
  callFrom: z.number().int().min(0).max(23).default(10),
  callTo: z.number().int().min(1).max(24).default(19),
  isActive: z.boolean().default(true),
}).strict();
const Voice = z.object({ url: z.string().trim().url().max(500).nullable(), key: z.string().trim().min(16).max(300).optional(), removeKey: z.boolean().optional(), from: z.string().trim().max(20).nullable().default(null) }).strict();
const rank = (s: DataScope | undefined) => (s ? DATA_SCOPES.indexOf(s) : -1);
type Agent = Prisma.AiAgentGetPayload<object>;

/**
 * Slice 7.2: AI agents. Admins (ai.agent.manage) set agents up per business line; people with ai.agent.use start them on
 * leads and approve what they asked for. An agent acts with one person's permissions, never more than its creator has.
 */
export class AiAgentsController {
  constructor(private db: DbService) {}

  /** Business lines in view: the selected one, or every one the person can open (organization view). */
  private lines(a: AuthInfo = auth()) { return a.workspaceId ? [a.workspaceId] : a.accessibleWorkspaceIds; }
  private canIn(ws: string, perm: PermissionKey) { const a = auth(); return a.accessibleWorkspaceIds.includes(ws) && !!asWorkspace(a, ws).permissions[perm]; }

  list() {
    const lines = this.lines().filter((w) => this.canIn(w, 'ai.agent.use'));
    return this.db.tenant(async (tx) => {
      const [agents, setting, wss] = await Promise.all([
        tx.aiAgent.findMany({ where: { workspaceId: { in: lines } }, orderBy: { createdAt: 'asc' } }),
        tx.aiSetting.findFirst({ select: { isEnabled: true, apiKeyEnc: true, voiceUrl: true, voiceKeyEnc: true } }),
        tx.workspace.findMany({ where: { id: { in: lines } }, select: { id: true, name: true } }),
      ]);
      const since = new Date(Date.now() - 86_400_000);
      const runs = await tx.aiAgentRun.groupBy({ by: ['agentId', 'status'], where: { agentId: { in: agents.map((a) => a.id) }, queuedAt: { gte: since } }, _count: true });
      const people = await tx.user.findMany({ where: { id: { in: agents.map((a) => a.runAsUserId) } }, select: { id: true, name: true } });
      const pending = await tx.aiAgentAction.count({ where: { status: 'pending', workspaceId: { in: lines } } });
      const manage = lines.some((w) => this.canIn(w, 'ai.agent.manage'));
      return {
        aiReady: !!(setting?.isEnabled && setting.apiKeyEnc), voiceReady: !!(setting?.voiceUrl && setting.voiceKeyEnc), canManage: manage, pending,
        businessLines: wss.map((w) => ({ ...w, canManage: this.canIn(w.id, 'ai.agent.manage') })),
        tools: AGENT_TOOL_KEYS.map((k) => ({ key: k, ...AGENT_TOOLS[k] })), triggers: Object.entries(AGENT_TRIGGERS).map(([value, label]) => ({ value, label })), limits: AGENT_LIMITS,
        agents: agents.map((a) => ({
          ...this.view(a), runAs: people.find((p) => p.id === a.runAsUserId)?.name ?? '—', businessLine: wss.find((w) => w.id === a.workspaceId)?.name ?? '',
          last24h: Object.fromEntries(runs.filter((r) => r.agentId === a.id).map((r) => [r.status, r._count])),
        })),
      };
    });
  }

  /** People an agent may act for in a business line: you, or someone whose lead access there is not wider than yours. */
  async people(ws: string) {
    if (!this.canIn(ws, 'ai.agent.manage')) throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Not allowed in this business line' });
    const users = await this.db.tenant((tx) => tx.user.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: 'asc' }, take: 300 }));
    const out: { id: string; name: string }[] = [];
    for (const u of users) if (await this.runAsAllowed(u.id, ws).catch(() => false)) out.push(u);
    return out;
  }

  private async runAsAllowed(userId: string, ws: string) {
    const me = asWorkspace(auth(), ws);
    if (userId === me.userId) return !!me.permissions['crm.lead.update'];
    const them = asWorkspace(await authFor(this.db, ctx().tenant!, userId), ws);
    if (!them.accessibleWorkspaceIds.includes(ws) || !them.permissions['crm.lead.update']) return false;
    return (['crm.lead.view', 'crm.lead.update'] as const).every((p) => rank(them.permissions[p]) <= rank(me.permissions[p]));
  }

  private view(a: Agent) {
    return { id: a.id, workspaceId: a.workspaceId, name: a.name, goal: a.goal, tools: a.tools, askFirst: a.askFirst, trigger: a.trigger, staleDays: a.staleDays, onlyStageIds: a.onlyStageIds, maxSteps: a.maxSteps, runsPerDay: a.runsPerDay, runAsUserId: a.runAsUserId, voice: a.voice, callsPerDay: a.callsPerDay, callFrom: a.callFrom, callTo: a.callTo, isActive: a.isActive, createdAt: a.createdAt };
  }

  private async checked(body: unknown) {
    const input = parse(AgentBody, body);
    if (!this.canIn(input.workspaceId, 'ai.agent.manage')) throw new ForbiddenException({ code: 'FORBIDDEN', message: 'You cannot set up agents in this business line' });
    const n = normalizeAgent(input as AgentConfig);
    const problems = agentProblems(n);
    if (problems.length) throw new BadRequestException({ code: 'AGENT_INVALID', message: problems[0], details: { problems } });
    if (!(await this.runAsAllowed(input.runAsUserId, input.workspaceId).catch(() => false))) throw new BadRequestException({ code: 'RUN_AS_NOT_ALLOWED', message: 'The agent can act for you, or for someone whose lead access is not wider than yours, who can change leads in this business line.' });
    if (n.onlyStageIds.length) {
      const ok = await this.db.tenant((tx) => tx.leadStage.count({ where: { id: { in: n.onlyStageIds }, pipeline: { workspaceId: input.workspaceId } } }));
      if (ok !== n.onlyStageIds.length) throw new BadRequestException({ code: 'BAD_STAGE', message: 'A chosen stage is not in this business line' });
    }
    const data = { workspaceId: input.workspaceId, name: n.name, goal: n.goal, tools: n.tools, askFirst: n.askFirst, trigger: n.trigger, staleDays: n.staleDays, onlyStageIds: n.onlyStageIds, maxSteps: n.maxSteps, runsPerDay: n.runsPerDay, runAsUserId: input.runAsUserId, voice: (n.voice ?? undefined) as Prisma.InputJsonValue | undefined, callsPerDay: n.callsPerDay, callFrom: n.callFrom, callTo: n.callTo, isActive: input.isActive };
    return data;
  }

  async create(body: unknown) {
    const data = await this.checked(body);
    return this.db.tenant(async (tx) => {
      if ((await tx.aiAgent.count()) >= AGENT_LIMITS.agentsPerOrg) throw new BadRequestException({ code: 'TOO_MANY_AGENTS', message: `At most ${AGENT_LIMITS.agentsPerOrg} agents per organization` });
      const a = await tx.aiAgent.create({ data: { tenantId: tenantId(), createdById: auth().userId, ...data, voice: data.voice ?? undefined } });
      await this.db.audit(tx, { workspaceId: a.workspaceId, entity: 'ai_agent', entityId: a.id, action: 'ai_agent.created', newValue: { name: a.name, tools: a.tools, askFirst: a.askFirst, trigger: a.trigger, runAsUserId: a.runAsUserId } });
      return this.view(a);
    });
  }

  private async own(tx: Prisma.TransactionClient, id: string, perm: PermissionKey = 'ai.agent.manage') {
    const a = await tx.aiAgent.findUnique({ where: { id } });
    if (!a || !this.lines().includes(a.workspaceId) || !this.canIn(a.workspaceId, perm)) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Agent not found' });
    return a;
  }

  async update(id: string, body: unknown) {
    const data = await this.checked(body);
    return this.db.tenant(async (tx) => {
      const old = await this.own(tx, id);
      if (old.workspaceId !== data.workspaceId) throw new BadRequestException({ code: 'LINE_FIXED', message: 'An agent stays in its business line. Make a new one for another line.' });
      const a = await tx.aiAgent.update({ where: { id }, data: { ...data, voice: data.voice ?? (null as unknown as Prisma.InputJsonValue) } });
      if (!a.isActive) await tx.aiAgentRun.updateMany({ where: { agentId: id, status: 'queued' }, data: { status: 'stopped', error: 'The agent was switched off', endedAt: new Date() } });
      await this.db.audit(tx, { workspaceId: a.workspaceId, entity: 'ai_agent', entityId: a.id, action: 'ai_agent.updated', oldValue: { tools: old.tools, askFirst: old.askFirst, isActive: old.isActive }, newValue: { tools: a.tools, askFirst: a.askFirst, isActive: a.isActive, runAsUserId: a.runAsUserId } });
      return this.view(a);
    });
  }

  remove(id: string) {
    return this.db.tenant(async (tx) => {
      const a = await this.own(tx, id);
      await tx.aiAgentRun.updateMany({ where: { agentId: id, status: { in: ['queued', 'running'] } }, data: { status: 'stopped', error: 'The agent was removed', endedAt: new Date() } });
      await tx.aiAgentAction.updateMany({ where: { agentId: id, status: 'pending' }, data: { status: 'rejected', error: 'The agent was removed', decidedAt: new Date() } });
      await tx.aiVoiceCall.updateMany({ where: { agentId: id, status: 'queued' }, data: { status: 'cancelled', error: 'The agent was removed', endedAt: new Date() } });
      await tx.aiAgent.delete({ where: { id } });
      await this.db.audit(tx, { workspaceId: a.workspaceId, entity: 'ai_agent', entityId: id, action: 'ai_agent.removed', oldValue: { name: a.name } });
      return { ok: true };
    });
  }

  /** Start an agent on a lead the person can change. */
  async run(id: string, body: unknown) {
    const { leadId } = parse(z.object({ leadId: z.string().uuid() }).strict(), body);
    rateLimit(`agent-run:${auth().userId}`, 20);
    return this.db.tenant(async (tx) => {
      const a = await this.own(tx, id, 'ai.agent.use');
      if (!a.isActive) throw new BadRequestException({ code: 'AGENT_OFF', message: 'This agent is switched off' });
      const s = await tx.aiSetting.findFirst({ select: { isEnabled: true, apiKeyEnc: true } });
      if (!s?.isEnabled || !s.apiKeyEnc) throw new BadRequestException({ code: 'AI_OFF', message: 'The AI assistant is not switched on. An admin can add the Claude key in Settings → AI assistant.' });
      const lead = await inWorkspace(auth(), a.workspaceId, 'crm.lead.update', async () => tx.lead.findFirst({ where: { AND: [await scopeFilter(tx, 'crm.lead.update'), { id: leadId, workspaceId: a.workspaceId }] }, select: { id: true } }));
      if (!lead) throw new NotFoundException({ code: 'LEAD_NOT_FOUND', message: 'Lead not found in this agent’s business line, or you cannot change it' });
      const r = await queueAgentRun(tx, { tenantId: tenantId(), agentId: a.id, workspaceId: a.workspaceId, leadId, trigger: 'manual', startedById: auth().userId });
      await this.db.audit(tx, { workspaceId: a.workspaceId, entity: 'ai_agent_run', entityId: r.id, action: 'ai_agent.started', newValue: { agentId: a.id, leadId } });
      return { runId: r.id, already: r.already };
    });
  }

  /** Runs (newest first) with their actions; only business lines where the person may use agents. */
  runs(agentId?: string, leadId?: string) {
    const lines = this.lines().filter((w) => this.canIn(w, 'ai.agent.use'));
    const uuid = (v?: string) => (v && /^[0-9a-f-]{36}$/.test(v) ? v : undefined);
    return this.db.tenant(async (tx) => {
      const runs = await tx.aiAgentRun.findMany({ where: { workspaceId: { in: lines }, agentId: uuid(agentId), leadId: uuid(leadId) }, orderBy: { queuedAt: 'desc' }, take: 50 });
      return this.runViews(tx, runs);
    });
  }

  async oneRun(id: string) {
    return this.db.tenant(async (tx) => {
      const r = await tx.aiAgentRun.findUnique({ where: { id } });
      if (!r || !this.lines().includes(r.workspaceId) || !this.canIn(r.workspaceId, 'ai.agent.use')) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Run not found' });
      return (await this.runViews(tx, [r]))[0];
    });
  }

  private async runViews(tx: Prisma.TransactionClient, runs: Prisma.AiAgentRunGetPayload<object>[]) {
    const [actions, agents, leads] = await Promise.all([
      tx.aiAgentAction.findMany({ where: { runId: { in: runs.map((r) => r.id) } }, orderBy: { createdAt: 'asc' } }),
      tx.aiAgent.findMany({ where: { id: { in: runs.map((r) => r.agentId) } }, select: { id: true, name: true } }),
      tx.lead.findMany({ where: { id: { in: runs.map((r) => r.leadId) } }, select: { id: true, customer: { select: { name: true } } } }),
    ]);
    return runs.map((r) => ({
      id: r.id, agentId: r.agentId, agent: agents.find((a) => a.id === r.agentId)?.name ?? 'Removed agent', leadId: r.leadId, lead: leads.find((l) => l.id === r.leadId)?.customer.name ?? '—',
      trigger: r.trigger, status: r.status, steps: r.steps, tokens: r.inputTokens + r.outputTokens, summary: r.summary, error: r.error, queuedAt: r.queuedAt, startedAt: r.startedAt, endedAt: r.endedAt,
      actions: actions.filter((a) => a.runId === r.id).map(actionRow),
    }));
  }

  stop(id: string) {
    return this.db.tenant(async (tx) => {
      const r = await tx.aiAgentRun.findUnique({ where: { id } });
      if (!r || !this.lines().includes(r.workspaceId) || !this.canIn(r.workspaceId, 'ai.agent.use')) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Run not found' });
      const n = await tx.aiAgentRun.updateMany({ where: { id, status: { in: ['queued', 'running'] } }, data: { status: 'stopped', error: `Stopped by ${auth().name}`, endedAt: new Date() } });
      if (n.count) await this.db.audit(tx, { workspaceId: r.workspaceId, entity: 'ai_agent_run', entityId: id, action: 'ai_agent.stopped' });
      return { ok: true, stopped: n.count > 0 };
    });
  }

  /** Actions waiting for an OK, on leads the person can change. */
  async approvals() {
    const out: unknown[] = [];
    for (const ws of this.lines()) {
      const rows = await inWorkspace(auth(), ws, 'ai.agent.use', () => this.db.tenant(async (tx) => {
        if (!auth().permissions['crm.lead.update']) return [];
        const pending = await tx.aiAgentAction.findMany({ where: { workspaceId: ws, status: 'pending' }, orderBy: { createdAt: 'asc' }, take: 100 });
        const visible = new Set((await tx.lead.findMany({ where: { AND: [await scopeFilter(tx, 'crm.lead.update'), { id: { in: pending.map((p) => p.leadId) } }] }, select: { id: true } })).map((l) => l.id));
        const mine = pending.filter((p) => visible.has(p.leadId));
        const [agents, leads] = await Promise.all([
          tx.aiAgent.findMany({ where: { id: { in: mine.map((p) => p.agentId) } }, select: { id: true, name: true } }),
          tx.lead.findMany({ where: { id: { in: mine.map((p) => p.leadId) } }, select: { id: true, customer: { select: { name: true } } } }),
        ]);
        return mine.map((p) => ({ ...actionRow(p), input: p.input, why: p.error, runId: p.runId, agent: agents.find((a) => a.id === p.agentId)?.name ?? '—', leadId: p.leadId, lead: leads.find((l) => l.id === p.leadId)?.customer.name ?? '—' }));
      }));
      if (rows) out.push(...rows);
    }
    return out;
  }

  /** Approve: the action runs now, as the approver (their permissions; it is credited to them). */
  async approve(id: string) {
    rateLimit(`agent-approve:${auth().userId}`, 60);
    const base = auth();
    return this.db.tenant(async (tx) => {
      const { act, agent } = await this.pendingAction(tx, id);
      const done = await inWorkspace(base, act.workspaceId, 'crm.lead.update', async () => {
        try {
          const result = await runTool({ db: this.db, tx, base, tenantId: tenantId(), agent, runId: act.runId, actionId: act.id }, act.tool as AgentTool, act.input as Record<string, unknown>);
          return { ok: true as const, result };
        } catch (e) {
          if (e instanceof ToolError) return { ok: false as const, error: e.message };
          throw e;
        }
      });
      if (!done) throw new ForbiddenException({ code: 'FORBIDDEN', message: 'You cannot change this lead' });
      const status = done.ok ? 'approved' : 'failed';
      await tx.aiAgentAction.update({ where: { id }, data: { status, decidedById: base.userId, decidedAt: new Date(), error: done.ok ? null : done.error.slice(0, 300), result: done.ok ? (JSON.parse(JSON.stringify(done.result ?? null)) as Prisma.InputJsonValue) : undefined } });
      await this.db.audit(tx, { workspaceId: act.workspaceId, entity: 'ai_agent_action', entityId: id, action: 'ai_agent.approved', newValue: { tool: act.tool, ok: done.ok } });
      return { ok: done.ok, error: done.ok ? null : done.error };
    });
  }

  reject(id: string, body: unknown) {
    const { note } = parse(z.object({ note: z.string().trim().max(300).optional() }).strict(), body ?? {});
    return this.db.tenant(async (tx) => {
      const { act } = await this.pendingAction(tx, id);
      await tx.aiAgentAction.update({ where: { id }, data: { status: 'rejected', decidedById: auth().userId, decidedAt: new Date(), error: note ?? null } });
      await this.db.audit(tx, { workspaceId: act.workspaceId, entity: 'ai_agent_action', entityId: id, action: 'ai_agent.rejected', newValue: { tool: act.tool } });
      return { ok: true };
    });
  }

  private async pendingAction(tx: Prisma.TransactionClient, id: string) {
    const act = await tx.aiAgentAction.findUnique({ where: { id } });
    if (!act || !this.lines().includes(act.workspaceId) || !this.canIn(act.workspaceId, 'ai.agent.use')) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Action not found' });
    const lead = await inWorkspace(auth(), act.workspaceId, 'crm.lead.update', async () => tx.lead.findFirst({ where: { AND: [await scopeFilter(tx, 'crm.lead.update'), { id: act.leadId }] }, select: { id: true } }));
    if (!lead) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Action not found' });
    if (act.status !== 'pending') throw new BadRequestException({ code: 'ALREADY_DECIDED', message: 'Someone already decided this' });
    const agent = await tx.aiAgent.findUnique({ where: { id: act.agentId } });
    if (!agent) throw new BadRequestException({ code: 'AGENT_REMOVED', message: 'The agent was removed' });
    // Claim it first, so two people pressing at once cannot both run it.
    const claimed = await tx.aiAgentAction.updateMany({ where: { id, status: 'pending' }, data: { status: 'pending', decidedAt: new Date() } });
    if (!claimed.count) throw new BadRequestException({ code: 'ALREADY_DECIDED', message: 'Someone already decided this' });
    return { act, agent };
  }

  /** Agents that can be started on this lead, and the lead's latest runs (lead page card). */
  forLead(leadId: string) {
    return this.db.tenant(async (tx) => {
      const lead = await tx.lead.findFirst({ where: { AND: [await scopeFilter(tx, 'crm.lead.view'), { id: leadId }] }, select: { id: true, workspaceId: true } });
      if (!lead) throw new NotFoundException({ code: 'LEAD_NOT_FOUND', message: 'Lead not found' });
      if (!this.canIn(lead.workspaceId, 'ai.agent.use')) return { canUse: false, agents: [], runs: [] };
      const agents = await tx.aiAgent.findMany({ where: { workspaceId: lead.workspaceId, isActive: true }, select: { id: true, name: true, goal: true, trigger: true }, orderBy: { name: 'asc' } });
      const runs = await tx.aiAgentRun.findMany({ where: { leadId }, orderBy: { queuedAt: 'desc' }, take: 5 });
      return { canUse: true, agents: agents.map((a) => ({ ...a, goal: a.goal.slice(0, 160) })), runs: await this.runViews(tx, runs) };
    });
  }

  /** AI voice calls (newest first). */
  calls() {
    const lines = this.lines().filter((w) => this.canIn(w, 'ai.agent.use'));
    return this.db.tenant(async (tx) => {
      const rows = await tx.aiVoiceCall.findMany({ where: { workspaceId: { in: lines } }, orderBy: { createdAt: 'desc' }, take: 50 });
      const leads = await tx.lead.findMany({ where: { id: { in: rows.map((r) => r.leadId) } }, select: { id: true, customer: { select: { name: true } } } });
      return rows.map((r) => ({ id: r.id, leadId: r.leadId, lead: leads.find((l) => l.id === r.leadId)?.customer.name ?? '—', status: r.status, callAt: r.notBefore, durationSec: r.durationSec, answers: r.answers, error: r.error, createdAt: r.createdAt }));
    });
  }

  voice() {
    return this.db.tenant(async (tx) => {
      const s = await tx.aiSetting.findFirst({ select: { voiceUrl: true, voiceKeyEnc: true, voiceFrom: true } });
      return { url: s?.voiceUrl ?? null, hasKey: !!s?.voiceKeyEnc, from: s?.voiceFrom ?? null };
    });
  }

  /** The voice provider's endpoint and key (stored encrypted, never shown again). The key also signs its result calls. */
  async saveVoice(body: unknown) {
    const input = parse(Voice, body);
    if (input.url) {
      if (!/^https:\/\//.test(input.url) && !isDevMode()) throw new BadRequestException({ code: 'HTTPS_ONLY', message: 'The voice endpoint must use https' });
      await assertPublicUrl(input.url).catch(() => { throw new BadRequestException({ code: 'URL_NOT_ALLOWED', message: 'That address cannot be used' }); });
    }
    if (input.from && !/^\+?[0-9]{6,15}$/.test(input.from)) throw new BadRequestException({ code: 'BAD_NUMBER', message: 'Caller number: digits only, with country code' });
    return this.db.tenant(async (tx) => {
      const old = await tx.aiSetting.findFirst();
      const key = input.removeKey ? { voiceKeyEnc: null } : input.key ? { voiceKeyEnc: encrypt(input.key) } : {};
      const data = { voiceUrl: input.url, voiceFrom: input.from, ...key, updatedById: auth().userId };
      const s = old ? await tx.aiSetting.update({ where: { id: old.id }, data }) : await tx.aiSetting.create({ data: { tenantId: tenantId(), ...data } });
      await this.db.audit(tx, { entity: 'ai', entityId: s.id, action: 'ai.voice_saved', newValue: { url: s.voiceUrl, from: s.voiceFrom, key: input.removeKey ? 'removed' : input.key ? 'changed' : 'unchanged' } });
      return { url: s.voiceUrl, hasKey: !!s.voiceKeyEnc, from: s.voiceFrom };
    });
  }
}

/** Routes of AiAgentsController (Express). */
export const AiAgentsRoutes = controller({ prefix: 'api/v1/ai-agents', feature: 'svc.ai_agents', create: (get) => new AiAgentsController(get(DbService)) }, (r, c) => {
  r.get('', { perm: 'ai.agent.use' }, () => c.list());
  r.get('people', { perm: 'ai.agent.manage' }, (req) => c.people(uuid(query(req, 'workspaceId'))));
  r.post('', { perm: 'ai.agent.manage' }, (req) => c.create(req.body));
  r.put(':id', { perm: 'ai.agent.manage' }, (req) => c.update(uuid(param(req, 'id')), req.body));
  r.delete(':id', { perm: 'ai.agent.manage' }, (req) => c.remove(uuid(param(req, 'id'))));
  r.post(':id/run', { perm: 'ai.agent.use', status: 200 }, (req) => c.run(uuid(param(req, 'id')), req.body));
  r.get('runs', { perm: 'ai.agent.use' }, (req) => c.runs(query(req, 'agentId'), query(req, 'leadId')));
  r.get('runs/:id', { perm: 'ai.agent.use' }, (req) => c.oneRun(uuid(param(req, 'id'))));
  r.post('runs/:id/stop', { perm: 'ai.agent.use', status: 200 }, (req) => c.stop(uuid(param(req, 'id'))));
  r.get('approvals', { perm: 'ai.agent.use' }, () => c.approvals());
  r.post('actions/:id/approve', { perm: 'ai.agent.use', status: 200 }, (req) => c.approve(uuid(param(req, 'id'))));
  r.post('actions/:id/reject', { perm: 'ai.agent.use', status: 200 }, (req) => c.reject(uuid(param(req, 'id')), req.body));
  r.get('lead/:leadId', { perm: 'crm.lead.view' }, (req) => c.forLead(uuid(param(req, 'leadId'))));
  r.get('calls', { perm: 'ai.agent.use' }, () => c.calls());
  r.get('settings/voice', { perm: 'ai.agent.manage', minScope: 'ORGANIZATION' }, () => c.voice());
  r.put('settings/voice', { perm: 'ai.agent.manage', minScope: 'ORGANIZATION' }, (req) => c.saveVoice(req.body));
});
