import type { Prisma, Tx } from '@ubos/database';

/**
 * Slice 7.2: puts an AI agent run on the queue (the AgentRunner picks it up within seconds). A lead gets at most one
 * waiting or working run per agent, so repeated events never pile up work or cost.
 */
export async function queueAgentRun(tx: Tx, a: { tenantId: string; agentId: string; workspaceId: string; leadId: string; trigger: string; startedById?: string | null; context?: Prisma.InputJsonValue }) {
  const open = await tx.aiAgentRun.findFirst({ where: { agentId: a.agentId, leadId: a.leadId, status: { in: ['queued', 'running'] } }, select: { id: true } });
  if (open) return { id: open.id, already: true };
  const r = await tx.aiAgentRun.create({ data: { tenantId: a.tenantId, agentId: a.agentId, workspaceId: a.workspaceId, leadId: a.leadId, trigger: a.trigger, startedById: a.startedById ?? null, context: a.context } });
  return { id: r.id, already: false };
}

/** New lead: queue every active "new lead" agent of the business line (stage filter applied when the run starts). */
export async function queueNewLeadAgents(tx: Tx, tenantId: string, workspaceId: string, leadId: unknown) {
  if (typeof leadId !== 'string') return;
  const agents = await tx.aiAgent.findMany({ where: { workspaceId, trigger: 'new_lead', isActive: true }, select: { id: true } });
  for (const ag of agents) await queueAgentRun(tx, { tenantId, agentId: ag.id, workspaceId, leadId, trigger: 'new_lead' });
}
