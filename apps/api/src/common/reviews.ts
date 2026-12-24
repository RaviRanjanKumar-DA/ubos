import type { Tx } from '@ubos/database';
import { REVIEW_REST_DAYS } from '@ubos/shared';
import { tenantId } from './context';

/**
 * Asks for a Google review after a ticket is resolved or an after-sale process is completed (8.27). Everybody is asked,
 * whatever they think of the work: Google forbids choosing only happy customers. The scheduler sends and checks again.
 */
export async function queueReviews(tx: Tx, after: 'ticket' | 'process', about: { workspaceId: string; customerId: string }) {
  const s = await tx.reviewSetup.findFirst({ where: { workspaceId: about.workspaceId, reviewUrl: { not: null }, ...(after === 'ticket' ? { onTicketResolved: true } : { onProcessCompleted: true }) }, select: { delayHours: true } });
  if (!s || await askedLately(tx, about)) return;
  await tx.reviewRequest.create({ data: { tenantId: tenantId(), ...about, channel: 'email', status: 'queued', sendAt: new Date(Date.now() + s.delayHours * 3_600_000) } });
}

export const askedLately = (tx: Tx, { workspaceId, customerId }: { workspaceId: string; customerId: string }, days = REVIEW_REST_DAYS) =>
  tx.reviewRequest.count({ where: { workspaceId, customerId, status: { in: ['queued', 'sent'] }, createdAt: { gt: new Date(Date.now() - days * 86_400_000) } } });
