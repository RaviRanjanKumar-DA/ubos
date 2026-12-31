import { Prisma } from '@ubos/database';
import type { Tx } from '@ubos/database';
import type { PermissionKey } from '@ubos/shared';
import { auth } from './context';
import { campaignLeads } from './campaign-access';

/**
 * Translates the user's data scope for `perm` into a Prisma filter on records that have
 * `workspaceId` and `ownerId` (leads today; tasks, deals etc. later).
 */
export async function scopeFilter(tx: Tx, perm: PermissionKey, opts: { deleted?: boolean } = {}): Promise<Prisma.LeadWhereInput> {
  const a = auth();
  const scope = a.permissions[perm];
  if (!scope) return { id: '__none__' };

  // Deleted leads drop out of every list, count and report, except Reports → Deleted leads.
  const gone: Prisma.LeadWhereInput = opts.deleted ? { deletedAt: { not: null } } : { deletedAt: null };
  const where: Prisma.LeadWhereInput = a.workspaceId
    ? { workspaceId: a.workspaceId, ...gone }
    : { workspaceId: { in: a.accessibleWorkspaceIds }, ...gone };

  if (scope === 'WORKSPACE' || scope === 'ORGANIZATION') return where;
  // Besides their own leads, people see leads they were added to (lead team) and leads of colleagues they cover for.
  const onTeam: Prisma.LeadWhereInput = { teamMembers: { some: { userId: a.userId, removedAt: null } } };
  const covering = await coveredUserIds(tx, a.userId);
  // Reading and working on a lead (nothing else, e.g. no export) also opens through a calling campaign.
  const byCall = perm === 'crm.lead.view' || perm === 'crm.lead.update' ? await campaignLeads(tx, a.userId) : null;
  const more = byCall ? [onTeam, byCall] : [onTeam];
  if (scope === 'OWN') return { ...where, OR: [{ ownerId: { in: [a.userId, ...covering] } }, ...more] };

  // TEAM / DEPARTMENT / BRANCH: owners who share the user's team, department or branch.
  const me = await tx.user.findUnique({
    where: { id: a.userId },
    include: { team: { include: { department: true } } },
  });
  if (!me?.team) return { ...where, OR: [{ ownerId: { in: [a.userId, ...covering] } }, ...more] };
  const teamWhere: Prisma.TeamWhereInput =
    scope === 'TEAM' ? { id: me.team.id }
    : scope === 'DEPARTMENT' ? { departmentId: me.team.departmentId }
    : { department: { branchId: me.team.department.branchId } };
  const owners = await tx.user.findMany({ where: { team: teamWhere }, select: { id: true } });
  return { ...where, OR: [{ ownerId: { in: [...owners.map((o) => o.id), ...covering] } }, ...more] };
}

/** People this user is covering for right now (temporary cover / out of office). */
export async function coveredUserIds(tx: Tx, userId: string) {
  const now = new Date();
  const rows = await tx.userCover.findMany({ where: { coverUserId: userId, cancelledAt: null, startsAt: { lte: now }, endsAt: { gt: now } }, select: { userId: true } });
  return rows.map((r) => r.userId);
}

/** Bills without a lead (8.18) this person may see or work on with `perm`: their own, their people's, or all of the business line. */
async function directBills(tx: Tx, perm: PermissionKey): Promise<Prisma.InvoiceWhereInput> {
  const a = auth();
  const scope = a.permissions[perm];
  if (!scope) return { id: '__none__' };
  const people = await scopedPeople(tx, scope);
  return { leadId: null, workspaceId: a.workspaceId ? a.workspaceId : { in: a.accessibleWorkspaceIds }, ...(people ? { createdById: { in: people } } : {}) };
}

/** Invoices a person may see or work on with `perm`: those of leads in their scope, and direct bills. */
export async function invoiceScope(tx: Tx, perm: PermissionKey): Promise<Prisma.InvoiceWhereInput> {
  return { OR: [{ lead: await scopeFilter(tx, perm) }, await directBills(tx, perm)] };
}

/** Customers a person may see with `perm`: through a lead in their scope or a direct bill. */
export async function customerScope(tx: Tx, perm: PermissionKey): Promise<Prisma.CustomerWhereInput> {
  return { OR: [{ leads: { some: await scopeFilter(tx, perm) } }, { invoices: { some: await directBills(tx, perm) } }] };
}

/** Tickets a person may see or work on with `perm` (support.ticket.view / work), by the permission's scope. */
export async function ticketScope(tx: Tx, perm: PermissionKey): Promise<Prisma.TicketWhereInput> {
  const a = auth();
  const s = a.permissions[perm];
  if (!s) return { id: '__none__' };
  const base: Prisma.TicketWhereInput = a.workspaceId ? { workspaceId: a.workspaceId } : { workspaceId: { in: a.accessibleWorkspaceIds } };
  if (s === 'WORKSPACE' || s === 'ORGANIZATION') return base;
  let people = [a.userId, ...(await coveredUserIds(tx, a.userId))];
  if (s !== 'OWN') {
    const me = await tx.user.findUnique({ where: { id: a.userId }, include: { team: { include: { department: true } } } });
    if (me?.team) {
      const teamWhere: Prisma.TeamWhereInput = s === 'TEAM' ? { id: me.team.id } : s === 'DEPARTMENT' ? { departmentId: me.team.departmentId } : { department: { branchId: me.team.department.branchId } };
      people = [...people, ...(await tx.user.findMany({ where: { team: teamWhere }, select: { id: true } })).map((u) => u.id)];
    }
  }
  return { ...base, OR: [{ assigneeId: null }, { assigneeId: { in: people } }, { createdById: a.userId }] };
}

/**
 * The people whose records a data scope covers, for records with an owner (custom modules): null means everyone
 * in the business lines (WORKSPACE / ORGANIZATION). Covered colleagues count as the person's own.
 */
export async function scopedPeople(tx: Tx, scope: string | undefined): Promise<string[] | null> {
  const a = auth();
  if (!scope) return [];
  if (scope === 'WORKSPACE' || scope === 'ORGANIZATION') return null;
  const people = [a.userId, ...(await coveredUserIds(tx, a.userId))];
  if (scope === 'OWN') return people;
  const me = await tx.user.findUnique({ where: { id: a.userId }, include: { team: { include: { department: true } } } });
  if (!me?.team) return people;
  const teamWhere: Prisma.TeamWhereInput = scope === 'TEAM' ? { id: me.team.id } : scope === 'DEPARTMENT' ? { departmentId: me.team.departmentId } : { department: { branchId: me.team.department.branchId } };
  return [...new Set([...people, ...(await tx.user.findMany({ where: { team: teamWhere }, select: { id: true } })).map((u) => u.id)])];
}
