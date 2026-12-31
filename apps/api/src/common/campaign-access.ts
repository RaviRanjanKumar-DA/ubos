import { ASSIGN_MODES, callerEnded, isTempCaller } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';

/** Campaigns that hand out customers beyond a caller's own leads (sticky, shared, or with temporary callers). */
const OPEN_MODES: string[] = (Object.keys(ASSIGN_MODES) as (keyof typeof ASSIGN_MODES)[]).filter((m) => m !== 'access');

/** Does this campaign give this caller customers they could not open otherwise? A manager decided so when making it. */
export const opensLeads = (c: { assignMode: string; tempAgentIds: string[] }, userId: string) => OPEN_MODES.includes(c.assignMode) || isTempCaller(c, userId);

/**
 * Leads a person may open because of a calling campaign (8.37): the one whose call they have open right now, and the
 * customers that are theirs on a sticky campaign. It ends by itself: with the outcome of the call, when the caller is
 * taken off or the temporary caller's last day is over, and when the campaign is archived. Null = none.
 */
export async function campaignLeads(tx: Tx, userId: string): Promise<Prisma.LeadWhereInput | null> {
  const on = await tx.callCampaign.findMany({
    where: { isArchived: false, agentIds: { has: userId }, OR: [{ assignMode: { in: OPEN_MODES } }, { tempAgentIds: { has: userId } }] },
    select: { id: true, assignMode: true, tempAgentIds: true, tempUntil: true },
  });
  const live = on.filter((c) => !callerEnded(c, userId));
  if (!live.length) return null;
  const sticky = live.filter((c) => c.assignMode === 'sticky' && !isTempCaller(c, userId)).map((c) => c.id);
  return {
    campaignItems: { some: { OR: [
      { campaignId: { in: live.map((c) => c.id) }, status: 'active', agentId: userId },
      ...(sticky.length ? [{ campaignId: { in: sticky }, stickyAgentId: userId }] : []),
    ] } },
  };
}

/** The caller a customer belongs to on the newest sticky campaign of the business line (their own calls back go there). */
export async function stickyCaller(tx: Tx, workspaceId: string, customer: Prisma.CustomerWhereInput): Promise<string | null> {
  const hit = await tx.callCampaignItem.findFirst({
    where: { stickyAgentId: { not: null }, campaign: { workspaceId, isArchived: false, assignMode: 'sticky' }, lead: { deletedAt: null, customer } },
    orderBy: { campaign: { createdAt: 'desc' } }, select: { stickyAgentId: true, campaign: { select: { agentIds: true } } },
  });
  return hit && hit.campaign.agentIds.includes(hit.stickyAgentId!) ? hit.stickyAgentId : null;
}
