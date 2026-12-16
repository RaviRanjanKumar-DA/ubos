import { z } from 'zod';
import type Anthropic from '@anthropic-ai/sdk';
import { AGENT_TOOLS, AI_CHANNELS, actionText, type AgentTool } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import type { AuthInfo } from '../../common/context';
import type { DbService } from '../../common/db.service';
import { activity } from '../../common/lead-ops';
import { ToolError, toolByName, type Ctx } from '../mcp/mcp-tools';
import { queueVoiceCall } from './voice-agent';

const uuid = z.string().uuid();
const str = (description: string, extra: Record<string, unknown> = {}) => ({ type: 'string', description, ...extra });
const obj = (properties: Record<string, unknown>, required: string[]) => ({ type: 'object' as const, properties, required, additionalProperties: false });
const LEAD = str('The lead id you were given');

/** What the model sees for each tool (descriptions written for an agent that works on one lead). */
const DEFS: Record<AgentTool, { description: string; schema: ReturnType<typeof obj> }> = {
  get_lead: { description: 'Reads the lead: customer, stage, owner, custom fields, open follow-ups and the latest activity.', schema: obj({ leadId: LEAD }, ['leadId']) },
  list_stages: { description: 'Lists the stages of the lead’s pipeline in order (won and lost stages are marked).', schema: obj({ leadId: LEAD }, ['leadId']) },
  add_lead_note: { description: 'Adds a short note to the lead’s activity.', schema: obj({ leadId: LEAD, note: str('The note, plain text') }, ['leadId', 'note']) },
  schedule_follow_up: { description: 'Schedules a follow-up for the lead’s owner. Time in ISO 8601 with offset, e.g. 2026-12-18T11:00:00+05:30.', schema: obj({ leadId: LEAD, dueAt: str('When, ISO 8601 with offset'), note: str('What to do') }, ['leadId', 'dueAt']) },
  create_task: { description: 'Creates a task on the lead for the person the agent works for. Time in ISO 8601 with offset.', schema: obj({ leadId: LEAD, title: str('What to do'), dueAt: str('When, ISO 8601 with offset'), kind: { type: 'string', enum: ['task', 'call', 'meeting'] }, notes: str('Details') }, ['leadId', 'title', 'dueAt']) },
  move_lead_stage: { description: 'Moves the lead to another stage of its pipeline, by stage name (see list_stages). Lost stages may need a lost reason.', schema: obj({ leadId: LEAD, stage: str('Stage name'), lostReason: str('Why it was lost (lost stages only)') }, ['leadId', 'stage']) },
  draft_message: { description: 'Writes a WhatsApp, SMS or email for the customer. It is not sent: a person checks it and sends it.', schema: obj({ leadId: LEAD, channel: { type: 'string', enum: Object.keys(AI_CHANNELS) }, subject: str('Email subject (email only)'), body: str('The message text') }, ['leadId', 'channel', 'body']) },
  call_lead: { description: 'Asks the AI voice agent to phone the customer and ask the saved qualification questions (within calling hours). The answers come back in a later run.', schema: obj({ leadId: LEAD, reason: str('Why the call is needed, one line') }, ['leadId', 'reason']) },
};

export function toolDefs(tools: AgentTool[]): Anthropic.Beta.BetaTool[] {
  return tools.map((t) => ({ name: t, description: DEFS[t].description, input_schema: DEFS[t].schema }));
}

const Draft = z.object({ leadId: uuid, channel: z.enum(Object.keys(AI_CHANNELS) as [string, ...string[]]), subject: z.string().trim().max(150).optional(), body: z.string().trim().min(1).max(2000) }).strict();
const CallAsk = z.object({ leadId: uuid, reason: z.string().trim().min(1).max(300) }).strict();
const LeadOnly = z.object({ leadId: uuid }).strict();

export interface AgentRef { id: string; name: string; workspaceId: string; voice: unknown; callsPerDay: number; callFrom: number; callTo: number }
export interface ToolRun { db: DbService; tx: Tx; base: AuthInfo; tenantId: string; agent: AgentRef; runId: string | null; actionId: string | null }

/** Whether moving to this stage name closes the lead (won or lost) — that always needs a person. */
export async function closesLead(tx: Tx, leadId: string, stageName: unknown) {
  if (typeof stageName !== 'string') return false;
  const lead = await tx.lead.findUnique({ where: { id: leadId }, select: { pipelineId: true } });
  if (!lead) return false;
  const st = await tx.leadStage.findFirst({ where: { pipelineId: lead.pipelineId, name: { equals: stageName.trim(), mode: 'insensitive' } }, select: { isWon: true, isLost: true } });
  return !!st && (st.isWon || st.isLost);
}

/**
 * Runs one tool as the person in `base` (the agent's person during a run, the approver after an OK). The CRM tools are
 * the same ones the Claude / ChatGPT connector uses, so permissions, field masking and audit work the same way.
 */
export async function runTool(r: ToolRun, tool: AgentTool, input: Record<string, unknown>): Promise<unknown> {
  const c: Ctx = { db: r.db, tx: r.tx, base: r.base, tenantId: r.tenantId, client: `agent:${r.agent.name}`, via: 'ai_agent' };
  if (tool === 'list_stages') {
    const { leadId } = parse(LeadOnly, input);
    const lead = await r.tx.lead.findUnique({ where: { id: leadId }, select: { workspaceId: true } });
    if (!lead) throw new ToolError('Lead not found.');
    return toolByName.get('list_stages')!.run(c, { businessLineId: lead.workspaceId } as never);
  }
  if (tool === 'draft_message') {
    const a = parse(Draft, input);
    // Reaches here only after a person approved it: the draft becomes a note and a task for that person to send it.
    const lead = await r.tx.lead.findUnique({ where: { id: a.leadId } });
    if (!lead) throw new ToolError('Lead not found.');
    const ch = AI_CHANNELS[a.channel as keyof typeof AI_CHANNELS];
    const t = await r.tx.task.create({ data: { tenantId: r.tenantId, workspaceId: lead.workspaceId, leadId: lead.id, type: 'task', title: `Send ${ch} message (written by ${r.agent.name})`.slice(0, 140), notes: [a.subject ? `Subject: ${a.subject}` : null, a.body].filter(Boolean).join('\n\n'), dueAt: new Date(Date.now() + 3_600_000), assigneeId: r.base.userId, createdById: r.base.userId, mentionIds: [] } });
    await r.tx.leadActivity.create({ data: activity(lead, r.base.userId, { type: 'remark', remark: `${ch} draft by AI agent “${r.agent.name}” approved: ${a.body.slice(0, 1500)}`, data: { aiAgentId: r.agent.id, taskId: t.id } }) });
    return { ok: true, taskId: t.id, note: 'A person will send it.' };
  }
  if (tool === 'call_lead') {
    const a = parse(CallAsk, input);
    return queueVoiceCall(r.tx, { tenantId: r.tenantId, agent: r.agent, leadId: a.leadId, runId: r.runId, actionId: r.actionId });
  }
  const t = toolByName.get(tool);
  if (!t) throw new ToolError('Unknown tool.');
  const parsed = t.input.safeParse(tool === 'create_task' ? { kind: 'task', ...input } : input);
  if (!parsed.success) throw new ToolError(`Input not valid: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
  return t.run(c, parsed.data as never);
}

function parse<T extends z.ZodTypeAny>(s: T, v: unknown): z.infer<T> {
  const r = s.safeParse(v);
  if (!r.success) throw new ToolError(`Input not valid: ${r.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
  return r.data;
}

/** Tool output for the model: JSON, cut to a size that keeps a run cheap. */
export const resultText = (v: unknown) => { const s = JSON.stringify(v ?? null); return s.length > 8000 ? `${s.slice(0, 8000)}…` : s; };

export const actionRow = (a: { id: string; tool: string; input: Prisma.JsonValue; status: string; error: string | null; createdAt: Date; decidedAt: Date | null }) =>
  ({ id: a.id, tool: a.tool, label: AGENT_TOOLS[a.tool as AgentTool]?.label ?? a.tool, text: actionText(a.tool, (a.input ?? {}) as Record<string, unknown>), status: a.status, error: a.error, at: a.createdAt, decidedAt: a.decidedAt });
