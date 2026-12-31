import { z } from 'zod';
import { BULK_CALL_LIMITS, assignSticky, mayCall, type StickyBy } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { tenantId } from '../../common/context';
import { scopeFilter } from '../../common/scope';
import { listWhere } from '../../common/lead-filter';

const list = (n: number) => z.array(z.string().max(60)).max(n).default([]);
export const CallFilter = z.object({
  stageIds: list(50), statuses: list(50), sources: list(50), owners: list(200), dispositions: list(50), contacted: z.enum(['any', 'no', 'yes']).default('any'), listId: z.string().uuid().nullable().optional(),
  quietDays: z.number().int().min(1).max(730).nullable().optional(), // nobody was in touch with them for this long
  dueOnly: z.boolean().optional(), // an issued bill is still open
});
export type CallFilter = z.infer<typeof CallFilter>;

type Audience = { audience: string; workspaceId: string };
const stagesOf = async (tx: Tx, where: Prisma.LeadStageWhereInput) => (await tx.leadStage.findMany({ where, select: { id: true } })).map((s) => s.id);
/** A customer who bought in this business line: a won lead or an issued bill. */
const bought = (ws: string, won: string[]): Prisma.CustomerWhereInput => ({ OR: [{ leads: { some: { workspaceId: ws, deletedAt: null, stageId: { in: won } } } }, { invoices: { some: { workspaceId: ws, status: 'issued' } } }] });
const reachable = { mobile: { not: null }, mergedIntoId: null, erasedAt: null, isWalkIn: false } satisfies Prisma.CustomerWhereInput;

/** The leads a manager's choice stands for, inside what that manager may see. */
export async function audienceWhere(tx: Tx, a: Audience, f: CallFilter): Promise<Prisma.LeadWhereInput> {
  const [won, lost] = await Promise.all([stagesOf(tx, { isWon: true }), stagesOf(tx, { isLost: true })]);
  const named = f.owners.filter((o) => o !== 'unassigned');
  const buyer = bought(a.workspaceId, won);
  return {
    AND: [
      await scopeFilter(tx, 'crm.campaign.manage'),
      { workspaceId: a.workspaceId, stageId: { notIn: a.audience === 'new' ? [...won, ...lost] : lost }, customer: reachable },
      ...(a.audience === 'new' ? [{ customer: { NOT: buyer } }] : a.audience === 'existing' ? [{ customer: buyer }] : []),
      ...(f.stageIds.length ? [{ stageId: { in: f.stageIds } }] : []),
      ...(f.statuses.length ? [{ status: { in: f.statuses } }] : []),
      ...(f.sources.length ? [{ source: { in: f.sources } }] : []),
      ...(f.dispositions.length ? [{ lastDisposition: { in: f.dispositions } }] : []),
      ...(f.owners.length ? [{ OR: [...(f.owners.includes('unassigned') ? [{ ownerId: null }] : []), { ownerId: { in: named } }] }] : []),
      ...(f.contacted === 'no' ? [{ lastActivityAt: null }] : f.contacted === 'yes' ? [{ lastActivityAt: { not: null } }] : []),
      ...(f.quietDays ? [{ OR: [{ lastActivityAt: null }, { lastActivityAt: { lt: new Date(Date.now() - f.quietDays * 86_400_000) } }] }] : []),
      ...(f.dueOnly ? [{ customer: { invoices: { some: { workspaceId: a.workspaceId, status: 'issued', duePaise: { gt: 0 } } } } }] : []),
      ...(f.listId ? [await listWhere(tx, f.listId, 'crm.campaign.manage')] : []),
    ],
  };
}

export interface ListLead { id: string; customerId: string; ownerId: string | null; primaryRmId: string | null }
const LEAD = { id: true, customerId: true, ownerId: true, stageId: true, customer: { select: { primaryRmId: true } } } satisfies Prisma.LeadSelect;

/** One lead per customer (their open lead before a won one, then the newest), without people who said no to these calls. */
export async function pickLeads(tx: Tx, where: Prisma.LeadWhereInput, purpose: string): Promise<{ leads: ListLead[]; refused: number }> {
  const [rows, won] = await Promise.all([
    tx.lead.findMany({ where, select: LEAD, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], take: BULK_CALL_LIMITS.customers * 3 }),
    stagesOf(tx, { isWon: true }),
  ]);
  const closed = new Set(won), by = new Map<string, (typeof rows)[number]>();
  for (const r of rows) {
    const had = by.get(r.customerId);
    if (!had || (closed.has(had.stageId) && !closed.has(r.stageId))) by.set(r.customerId, r);
  }
  const no = await refusedCalls(tx, purpose);
  const leads = [...by.values()].filter((r) => !no.has(r.customerId)).map((r) => ({ id: r.id, customerId: r.customerId, ownerId: r.ownerId, primaryRmId: r.customer.primaryRmId }));
  return { leads, refused: by.size - leads.length };
}

/** Customers whose latest answer on calls (or on marketing, for a sales list) is no. */
async function refusedCalls(tx: Tx, purpose: string): Promise<Set<string>> {
  const channels = purpose === 'service' ? ['call'] : ['call', 'marketing'];
  const rows = await tx.$queryRaw<{ customerId: string }[]>`
    SELECT DISTINCT "customerId" FROM (
      SELECT DISTINCT ON ("customerId", channel) "customerId", granted FROM "CustomerConsent" WHERE channel = ANY(${channels}) ORDER BY "customerId", channel, "createdAt" DESC
    ) latest WHERE NOT granted`;
  return new Set(rows.map((r) => r.customerId));
}

/** Asked again right before each call: the answer may have changed since the list was made. */
export async function callAllowed(tx: Tx, customerId: string, purpose: string) {
  const latest = async (channel: string) => (await tx.customerConsent.findFirst({ where: { customerId, channel }, orderBy: { createdAt: 'desc' }, select: { granted: true } })) ?? undefined;
  return mayCall({ call: await latest('call'), marketing: await latest('marketing') }, purpose);
}

type Sticky = { id: string; workspaceId: string; stickyBy: string; agentIds: string[]; tempAgentIds: string[] };
/** The caller each of these customers belongs to: whom they know, else spread evenly. Temporary callers get none. */
export async function stickyFor(tx: Tx, c: Sticky, leads: ListLead[]): Promise<(string | null)[]> {
  const callers = c.agentIds.filter((id) => !c.tempAgentIds.includes(id));
  const customers = leads.map((l) => l.customerId);
  if (!leads.length || !callers.length) return leads.map(() => null);
  const [before, last, load] = await Promise.all([
    tx.$queryRaw<{ customerId: string; who: string }[]>`
      SELECT DISTINCT ON (l."customerId") l."customerId", i."stickyAgentId" AS who FROM "CallCampaignItem" i
      JOIN "Lead" l ON l.id = i."leadId" JOIN "CallCampaign" k ON k.id = i."campaignId"
      WHERE i."stickyAgentId" = ANY(${callers}) AND l."customerId" = ANY(${customers}) AND k."workspaceId" = ${c.workspaceId}
      ORDER BY l."customerId", k."createdAt" DESC`,
    tx.$queryRaw<{ customerId: string; who: string }[]>`
      SELECT DISTINCT ON ("customerId") "customerId", "userId" AS who FROM "Call"
      WHERE answered AND "userId" = ANY(${callers}) AND "customerId" = ANY(${customers}) AND "workspaceId" = ${c.workspaceId}
      ORDER BY "customerId", "startedAt" DESC`,
    tx.callCampaignItem.groupBy({ by: ['stickyAgentId'], where: { campaignId: c.id, stickyAgentId: { in: callers } }, _count: true }),
  ]);
  const was = new Map(before.map((r) => [r.customerId, r.who])), spoke = new Map(last.map((r) => [r.customerId, r.who]));
  return assignSticky(leads.map((l) => ({ ownerId: l.ownerId, primaryId: l.primaryRmId, stickyId: was.get(l.customerId), lastCallerId: spoke.get(l.customerId) })), callers, c.stickyBy as StickyBy, new Map(load.map((r) => [r.stickyAgentId!, r._count])));
}

/** Puts customers at the end of a campaign's queue; those already on it are left out. Gives how many were added. */
export async function addToCampaign(tx: Tx, c: Sticky & { assignMode: string }, leads: ListLead[]): Promise<number> {
  const onIt = new Set((await tx.lead.findMany({ where: { campaignItems: { some: { campaignId: c.id } } }, select: { customerId: true } })).map((l) => l.customerId));
  const fresh = leads.filter((l) => !onIt.has(l.customerId) && onIt.add(l.customerId));
  if (!fresh.length) return 0;
  const last = await tx.callCampaignItem.aggregate({ where: { campaignId: c.id }, _max: { position: true } });
  const from = (last._max.position ?? -1) + 1;
  const who = c.assignMode === 'sticky' ? await stickyFor(tx, c, fresh) : [];
  const data = fresh.map((l, i) => ({ tenantId: tenantId(), campaignId: c.id, leadId: l.id, position: from + i, stickyAgentId: who[i] ?? null }));
  let added = 0;
  for (let i = 0; i < data.length; i += 2000) added += (await tx.callCampaignItem.createMany({ data: data.slice(i, i + 2000), skipDuplicates: true })).count;
  return added;
}

/** After the callers or the way of sharing changed: every waiting customer has a caller who is still on the campaign. */
export async function reassignSticky(tx: Tx, c: Sticky & { assignMode: string }) {
  if (c.assignMode !== 'sticky') return void (await tx.callCampaignItem.updateMany({ where: { campaignId: c.id, stickyAgentId: { not: null } }, data: { stickyAgentId: null } }));
  const callers = c.agentIds.filter((id) => !c.tempAgentIds.includes(id));
  const items = await tx.callCampaignItem.findMany({ where: { campaignId: c.id, OR: [{ stickyAgentId: null }, { stickyAgentId: { notIn: callers } }] }, select: { id: true, lead: { select: LEAD } } });
  if (!items.length) return;
  const who = await stickyFor(tx, c, items.map(({ lead: l }) => ({ id: l.id, customerId: l.customerId, ownerId: l.ownerId, primaryRmId: l.customer.primaryRmId })));
  for (const caller of callers) {
    const ids = items.filter((_, i) => who[i] === caller).map((x) => x.id);
    if (ids.length) await tx.callCampaignItem.updateMany({ where: { id: { in: ids } }, data: { stickyAgentId: caller } });
  }
}

/** Takes customers off the queue who need no call any more: lost, or won since the campaign began (a sales list of buyers keeps them). */
export async function closeDecided(tx: Tx, c: { id: string; audience: string; createdAt: Date }) {
  const [won, lost] = await Promise.all([stagesOf(tx, { isWon: true }), stagesOf(tx, { isLost: true })]);
  await tx.callCampaignItem.updateMany({
    where: { campaignId: c.id, status: 'pending', lead: { OR: [{ stageId: { in: lost } }, { deletedAt: { not: null } }, { stageId: { in: won }, ...(c.audience === 'new' ? {} : { stageChangedAt: { gt: c.createdAt } }) }] } },
    data: { status: 'closed', closedReason: 'stage' },
  });
}

/** Customers with a bill in this business line but no lead to call on (shop counter, online store, direct bills). */
export async function billedWithoutLead(tx: Tx, workspaceId: string): Promise<Prisma.CustomerWhereInput> {
  const lost = await stagesOf(tx, { isLost: true });
  return { ...reachable, invoices: { some: { workspaceId, status: 'issued' } }, leads: { none: { workspaceId, deletedAt: null, stageId: { notIn: lost } } } };
}
