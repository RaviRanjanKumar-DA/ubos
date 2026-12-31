import { HttpException } from '../../http/exceptions';
import { every } from '../../common/every';
import { Logger } from '../../common/logger';
import type Anthropic from '@anthropic-ai/sdk';
import { AGENT_LIMITS, LIVE_TENANT_STATUSES, actionText, agentDayStart, agentSystemPrompt, decideTool, runOpening, type AgentTool } from '@ubos/shared';
import type { Prisma } from '@ubos/database';
import { DbService } from '../../common/db.service';
import { authFor } from '../../common/auth-for';
import { asWorkspace } from '../../common/per-workspace';
import { contextStore, ctx, type AuthInfo, type TenantInfo } from '../../common/context';
import { notify } from '../../common/notify';
import { queueAgentRun } from '../../common/agent-queue';

import { ToolError } from '../mcp/mcp-tools';
import { AiService } from './ai.service';
import { closesLead, resultText, runTool, toolDefs } from './agent-tools';

type Agent = Prisma.AiAgentGetPayload<object>;
const STUCK_MS = 15 * 60_000;

/**
 * Runs queued AI agent runs (AGENT_TICK_MS, default 5 s) and, every hour (AGENT_SWEEP_MS), queues "stale lead" agents.
 * A run is a tool loop on the Messages API: Claude asks for a tool, UBOS checks it (this lead only, allowed tools, ask-
 * first rules), runs it with the permissions of the person the agent acts for, and sends the result back, until Claude
 * finishes or the step limit is reached. Every action is stored and audited; every Claude request counts against the
 * organization's monthly AI limit.
 */
export class AgentRunner {
  private readonly log = new Logger('AgentRunner');
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  private lastSweep = 0;
  constructor(private db: DbService, private ai: AiService) {}

  onModuleInit() {
    if (process.env.AGENTS_DISABLED === 'true') return;
    this.timer = every(Number(process.env.AGENT_TICK_MS ?? 5000), () => this.tick(), this.log);
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      // A run left "working" by a restart is closed, so the lead can get a new one.
      await this.db.platform.aiAgentRun.updateMany({ where: { status: 'running', startedAt: { lt: new Date(Date.now() - STUCK_MS) } }, data: { status: 'failed', error: 'Stopped: the server restarted during the run', endedAt: new Date() } });
      if (Date.now() - this.lastSweep >= Number(process.env.AGENT_SWEEP_MS ?? 3_600_000)) { this.lastSweep = Date.now(); await this.sweepStale(); }
      for (let i = 0; i < 10; i++) {
        const next = await this.db.platform.aiAgentRun.findFirst({ where: { status: 'queued' }, orderBy: { queuedAt: 'asc' }, select: { id: true, tenantId: true } });
        if (!next) break;
        const claimed = await this.db.platform.aiAgentRun.updateMany({ where: { id: next.id, status: 'queued' }, data: { status: 'running', startedAt: new Date() } });
        if (!claimed.count) continue;
        await this.execute(next.id, next.tenantId).catch(async (e) => {
          this.log.error(e instanceof Error ? e.message : e);
          await this.db.platform.aiAgentRun.update({ where: { id: next.id }, data: { status: 'failed', error: 'Something went wrong', endedAt: new Date() } }).catch(() => undefined);
        });
      }
    } finally { this.busy = false; }
  }

  /** "Stale lead" agents: open leads with no activity for the agent's days, not worked by it since, a few per hour. */
  private async sweepStale() {
    const agents = await this.db.platform.aiAgent.findMany({ where: { trigger: 'stale_lead', isActive: true } });
    for (const a of agents) {
      const since = new Date(Date.now() - (a.staleDays ?? 7) * 86_400_000);
      const closed = await this.db.platform.leadStage.findMany({ where: { tenantId: a.tenantId, OR: [{ isWon: true }, { isLost: true }] }, select: { id: true } });
      const leads = await this.db.platform.lead.findMany({
        where: {
          tenantId: a.tenantId, workspaceId: a.workspaceId, deletedAt: null, stageId: { notIn: closed.map((s) => s.id), ...(a.onlyStageIds.length ? { in: a.onlyStageIds } : {}) },
          OR: [{ lastActivityAt: { lt: since } }, { lastActivityAt: null, createdAt: { lt: since } }],
        },
        orderBy: { lastActivityAt: 'asc' }, take: AGENT_LIMITS.staleBatch * 3, select: { id: true },
      });
      const recent = new Set((await this.db.platform.aiAgentRun.findMany({ where: { agentId: a.id, leadId: { in: leads.map((l) => l.id) }, queuedAt: { gte: since } }, select: { leadId: true } })).map((r) => r.leadId));
      for (const l of leads.filter((x) => !recent.has(x.id)).slice(0, AGENT_LIMITS.staleBatch)) {
        await this.db.platform.$transaction((tx) => queueAgentRun(tx as never, { tenantId: a.tenantId, agentId: a.id, workspaceId: a.workspaceId, leadId: l.id, trigger: 'stale_lead' }));
      }
      await this.db.platform.aiAgent.update({ where: { id: a.id }, data: { lastSweepAt: new Date() } });
    }
  }

  private async execute(runId: string, tenantId: string) {
    const t = await this.db.platform.tenant.findUnique({ where: { id: tenantId }, select: { id: true, slug: true, name: true, status: true } });
    const finish = (status: string, data: { summary?: string | null; error?: string | null } = {}) => this.db.platform.aiAgentRun.update({ where: { id: runId }, data: { status, ...data, endedAt: new Date() } });
    if (!t || !LIVE_TENANT_STATUSES.includes(t.status)) return finish('stopped', { error: 'The organization is not active' });
    const run = await this.db.platform.aiAgentRun.findUniqueOrThrow({ where: { id: runId } });
    const agent = await this.db.platform.aiAgent.findUnique({ where: { id: run.agentId } });
    if (!agent?.isActive) return finish('stopped', { error: 'The agent is switched off' });
    const person = await this.db.platform.user.findFirst({ where: { id: agent.runAsUserId, tenantId, isActive: true }, select: { id: true } });
    if (!person) return finish('stopped', { error: 'The person this agent works for is switched off' });
    const base = await authFor(this.db, t, person.id, `agent:${agent.id}`);
    if (!base.features.has('svc.ai_agents')) return finish('stopped', { error: 'AI agents are not part of the licence' });
    const here = asWorkspace(base, agent.workspaceId);
    if (!here.permissions['crm.lead.update']) return finish('stopped', { error: 'The person this agent works for cannot change leads in this business line' });
    return contextStore.run({ traceId: `agent-${runId}`, ip: null, tenant: t, auth: base }, () => this.loop(t, agent, run, base));
  }

  private async loop(t: TenantInfo, agent: Agent, run: Prisma.AiAgentRunGetPayload<object>, base: AuthInfo) {
    const finish = (status: string, data: { summary?: string | null; error?: string | null } = {}) => this.db.tenant((tx) => tx.aiAgentRun.update({ where: { id: run.id }, data: { status, ...data, endedAt: new Date() } }));
    const pre = await this.db.tenant(async (tx) => {
      const lead = await tx.lead.findFirst({ where: { id: run.leadId, workspaceId: agent.workspaceId, deletedAt: null }, select: { id: true, stageId: true } });
      const used = await tx.aiAgentRun.count({ where: { agentId: agent.id, startedAt: { gte: agentDayStart() }, id: { not: run.id } } });
      const ws = await tx.workspace.findUnique({ where: { id: agent.workspaceId }, select: { name: true } });
      const voice = run.context && typeof run.context === 'object' && 'voiceCallId' in run.context ? await tx.aiVoiceCall.findUnique({ where: { id: String((run.context as { voiceCallId: unknown }).voiceCallId) } }) : null;
      const transcript = voice?.callRowId ? (await tx.call.findUnique({ where: { id: voice.callRowId }, select: { transcript: true } }))?.transcript : null;
      return { lead, used, ws, voice, transcript };
    });
    if (!pre.lead) return finish('stopped', { error: 'The lead was removed' });
    if (agent.onlyStageIds.length && !agent.onlyStageIds.includes(pre.lead.stageId)) return finish('stopped', { summary: 'Skipped: the lead is not in a stage this agent works on' });
    if (pre.used >= agent.runsPerDay) return finish('limit', { error: `The agent’s ${agent.runsPerDay} runs for today are used up` });

    const tools = agent.tools as AgentTool[];
    const system = agentSystemPrompt({
      name: agent.name, goal: agent.goal, org: t.name, businessLine: pre.ws?.name ?? '', askFirst: agent.askFirst, maxSteps: agent.maxSteps, voice: tools.includes('call_lead'),
      today: new Date().toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
    });
    const answers = Array.isArray(pre.voice?.answers) ? (pre.voice!.answers as { question: string; answer: string }[]) : undefined;
    const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: 'user', content: runOpening(run.trigger, run.leadId, { answers, callSummary: pre.transcript ? `Transcript (may be cut): ${pre.transcript.slice(0, 6000)}` : undefined }) }];
    const defs = toolDefs(tools);
    let steps = 0;
    let asked = 0;
    while (steps < agent.maxSteps) {
      // A person can press Stop between steps.
      const now = await this.db.tenant((tx) => tx.aiAgentRun.findUnique({ where: { id: run.id }, select: { status: true } }));
      if (now?.status !== 'running') return;
      let msg: Anthropic.Beta.BetaMessage;
      try {
        msg = await this.ai.agentStep(system, messages, defs, { leadId: run.leadId });
      } catch (e) {
        const r = e instanceof HttpException ? (e.getResponse() as { code?: string; message?: string }) : null;
        return finish(r?.code === 'AI_LIMIT' ? 'limit' : 'failed', { error: r?.message ?? 'Claude is not reachable right now' });
      }
      steps++;
      await this.db.tenant((tx) => tx.aiAgentRun.update({ where: { id: run.id }, data: { steps, inputTokens: { increment: msg.usage.input_tokens }, outputTokens: { increment: msg.usage.output_tokens } } }));
      if (msg.stop_reason === 'refusal') return finish('stopped', { error: 'Claude declined to continue with this lead' });
      // The reply goes back unchanged (thinking blocks included), as the API requires for the next step.
      messages.push({ role: 'assistant', content: msg.content as unknown as Anthropic.Beta.BetaContentBlockParam[] });
      const uses = msg.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use');
      if (msg.stop_reason !== 'tool_use' || !uses.length) {
        const text = msg.content.map((b) => (b.type === 'text' ? b.text : '')).join(' ').trim();
        return finish('done', { summary: (text || (msg.stop_reason === 'max_tokens' ? 'Stopped: the reply was too long' : 'Finished')).slice(0, 2000) });
      }
      const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
      for (const u of uses) results.push(await this.handle(t, agent, run, base, u, () => asked++));
      messages.push({ role: 'user', content: results });
    }
    return finish('limit', { summary: `Stopped after ${agent.maxSteps} steps${asked ? `; ${asked} action(s) wait for a person` : ''}` });
  }

  /** One tool call: decide, record, run (or hold for a person), and answer Claude. */
  private async handle(t: TenantInfo, agent: Agent, run: Prisma.AiAgentRunGetPayload<object>, base: AuthInfo, u: Anthropic.Beta.BetaToolUseBlock, onAsk: () => void): Promise<Anthropic.Beta.BetaToolResultBlockParam> {
    const input = (u.input && typeof u.input === 'object' ? u.input : {}) as Record<string, unknown>;
    const closes = u.name === 'move_lead_stage' && input.leadId === run.leadId ? await this.db.tenant((tx) => closesLead(tx, run.leadId, input.stage)) : false;
    const d = decideTool({ tools: agent.tools as AgentTool[], askFirst: agent.askFirst as AgentTool[] }, run.leadId, u.name, input, closes);
    const row = (status: string, extra: { result?: Prisma.InputJsonValue; error?: string | null } = {}) => this.db.tenant((tx) => tx.aiAgentAction.create({
      data: { tenantId: t.id, runId: run.id, agentId: agent.id, leadId: run.leadId, workspaceId: agent.workspaceId, tool: u.name.slice(0, 60), input: input as Prisma.InputJsonValue, status, ...extra },
    }));
    if (d.kind === 'block') { await row('blocked', { error: d.why }); return { type: 'tool_result', tool_use_id: u.id, is_error: true, content: d.why }; }
    if (d.kind === 'ask') {
      const a = await row('pending', { error: d.why });
      onAsk();
      await this.db.tenant(async (tx) => {
        const lead = await tx.lead.findUnique({ where: { id: run.leadId }, select: { ownerId: true } });
        await contextStore.run({ ...ctx(), auth: undefined }, () => notify(tx, [agent.runAsUserId, lead?.ownerId ?? ''], { type: 'ai_agent', title: `AI agent “${agent.name}” asks for your OK`, body: actionText(u.name, input).slice(0, 200), link: `/app/ai-agents?tab=approvals&action=${a.id}` }));
        await this.db.audit(tx, { workspaceId: agent.workspaceId, entity: 'ai_agent_action', entityId: a.id, action: 'ai_agent.asked', newValue: { agentId: agent.id, runId: run.id, tool: u.name } });
      });
      return { type: 'tool_result', tool_use_id: u.id, content: 'Waiting for a person to approve this. It is not done yet; do not ask for it again in this run.' };
    }
    try {
      const out = await this.db.tenant(async (tx) => {
        const a = await tx.aiAgentAction.create({ data: { tenantId: t.id, runId: run.id, agentId: agent.id, leadId: run.leadId, workspaceId: agent.workspaceId, tool: u.name, input: input as Prisma.InputJsonValue, status: 'done' } });
        const r = await runTool({ db: this.db, tx, base, tenantId: t.id, agent, runId: run.id, actionId: a.id }, u.name as AgentTool, input);
        return r;
      });
      return { type: 'tool_result', tool_use_id: u.id, content: resultText(out) };
    } catch (e) {
      const why = e instanceof ToolError ? e.message : e instanceof HttpException ? String((e.getResponse() as { message?: string }).message ?? 'Not allowed') : 'The action failed';
      if (!(e instanceof ToolError) && !(e instanceof HttpException)) this.log.warn(`Tool ${u.name} failed: ${e instanceof Error ? e.message : e}`);
      await row('failed', { error: why.slice(0, 300) });
      return { type: 'tool_result', tool_use_id: u.id, is_error: true, content: why };
    }
  }
}
