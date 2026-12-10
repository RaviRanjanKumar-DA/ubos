import type { Tx } from '@ubos/database';
import { emitEvent } from './events';

interface ListRef { id: string; tenantId: string; workspaceId: string | null; name: string; kind: string }

/**
 * Adds leads to a static list (leads already in it are left alone) and tells automation and webhooks about each new
 * member ("lead.list_added"). Returns how many were added.
 */
export async function addToList(tx: Tx, list: ListRef, leadIds: string[], byUserId: string | null, via: string) {
  if (list.kind !== 'static' || !leadIds.length) return 0;
  const already = new Set((await tx.leadListMember.findMany({ where: { listId: list.id, leadId: { in: leadIds } }, select: { leadId: true } })).map((m) => m.leadId));
  const fresh = [...new Set(leadIds)].filter((id) => !already.has(id));
  if (!fresh.length) return 0;
  await tx.leadListMember.createMany({ data: fresh.map((leadId) => ({ tenantId: list.tenantId, listId: list.id, leadId, addedById: byUserId, via })), skipDuplicates: true });
  await announce(tx, list, fresh, 'lead.list_added');
  return fresh.length;
}

/** Takes leads out of a static list ("lead.list_removed" for each). Returns how many were removed. */
export async function removeFromList(tx: Tx, list: ListRef, leadIds: string[]) {
  if (list.kind !== 'static' || !leadIds.length) return 0;
  const there = (await tx.leadListMember.findMany({ where: { listId: list.id, leadId: { in: leadIds } }, select: { leadId: true } })).map((m) => m.leadId);
  if (!there.length) return 0;
  await tx.leadListMember.deleteMany({ where: { listId: list.id, leadId: { in: there } } });
  await announce(tx, list, there, 'lead.list_removed');
  return there.length;
}

/** One event per lead, only when a rule, flow or webhook listens for it (adding 5,000 leads stays quick otherwise). */
async function announce(tx: Tx, list: ListRef, leadIds: string[], event: 'lead.list_added' | 'lead.list_removed') {
  const listening = (await tx.automationRule.count({ where: { trigger: event, isActive: true, isArchived: false } }))
    + (await tx.automationFlow.count({ where: { trigger: event, isActive: true, isArchived: false } }))
    + (await tx.webhookSubscription.count({ where: { isActive: true, events: { has: event } } }));
  if (!listening) return;
  const leads = await tx.lead.findMany({ where: { id: { in: leadIds } }, select: { id: true, workspaceId: true, customerId: true } });
  for (const l of leads) await emitEvent(tx, list.tenantId, l.workspaceId, event, { leadId: l.id, customerId: l.customerId, listId: list.id, listName: list.name });
}
