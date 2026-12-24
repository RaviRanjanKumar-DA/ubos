import type { Tx } from '@ubos/database';
import { SURVEY_REST_DAYS } from '@ubos/shared';
import { tenantId } from './context';

/**
 * Asks for a rating after a ticket is resolved or an after-sale process is completed (8.3), when a survey of that
 * business line is set to do so. Only queues the request, in the same transaction; the scheduler emails it
 * (modules/surveys/survey-sender.ts) and checks again then. A customer asked in the last days is left alone.
 */
export async function queueSurveys(tx: Tx, after: 'ticket' | 'process', about: { workspaceId: string; customerId: string; leadId?: string | null; ticketId?: string; processRunId?: string }) {
  const surveys = await tx.survey.findMany({ where: { workspaceId: about.workspaceId, isActive: true, isArchived: false, ...(after === 'ticket' ? { onTicketResolved: true } : { onProcessCompleted: true }) }, select: { id: true, delayHours: true } });
  const now = Date.now();
  for (const s of surveys) {
    const recent = await tx.surveyResponse.count({ where: { surveyId: s.id, customerId: about.customerId, kind: 'invite', status: { in: ['queued', 'sent', 'answered'] }, createdAt: { gt: new Date(now - SURVEY_REST_DAYS * 86_400_000) } } });
    if (recent) continue;
    await tx.surveyResponse.create({ data: { tenantId: tenantId(), surveyId: s.id, status: 'queued', channel: 'email', sendAt: new Date(now + s.delayHours * 3_600_000), ...about } });
  }
}
