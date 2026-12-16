import { BadRequestException } from '../http/exceptions';
import { z } from 'zod';
import type { Prisma, Tx } from '@ubos/database';
import { auth } from './context';
import type { PermissionKey } from '@ubos/shared';
import { scopeFilter } from './scope';

const csvList = z.string().max(4000).optional().transform((v) => (v ? v.split(',').map((x) => x.trim()).filter(Boolean) : []));
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional();
/** Flexible filters — every one is optional and they combine with AND; lists inside one filter combine with OR. */
export const LeadListQuery = z.object({
  pipelineId: z.string().uuid().optional(),
  stageIds: csvList, statuses: csvList, sources: csvList, owners: csvList, dispositions: csvList, lostReasons: csvList, labelIds: csvList,
  // single-value forms kept for simple links
  stageId: z.string().uuid().optional(), status: z.string().max(60).optional(), owner: z.string().max(60).optional(), source: z.string().max(60).optional(),
  createdFrom: day, createdTo: day, assignedFrom: day, assignedTo: day, activityFrom: day, activityTo: day, followUpFrom: day, followUpTo: day,
  followUp: z.enum(['today', 'overdue', 'none', 'planned']).optional(),
  contacted: z.enum(['yes', 'no']).optional(),
  stuck: z.enum(['yes']).optional(),
  scoreMin: z.coerce.number().int().optional(), scoreMax: z.coerce.number().int().optional(),
  q: z.string().max(100).optional(),
  listId: z.string().uuid().optional(), // a lead list or segment
  sort: z.enum(['created_desc', 'created_asc', 'activity_desc', 'followup_asc', 'score_desc', 'stage_age_desc']).default('created_desc'),
}).passthrough(); // cf_<fieldKey>=value filters on custom fields

export type LeadQuery = z.infer<typeof LeadListQuery>;
export type LeadPerm = PermissionKey;

const dayStart = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const from = (d?: string) => (d ? new Date(`${d}T00:00:00`) : undefined);
const to = (d?: string) => (d ? new Date(new Date(`${d}T00:00:00`).getTime() + 86_400_000) : undefined);
const range = (a?: string, b?: string) => (a || b ? { ...(a ? { gte: from(a) } : {}), ...(b ? { lt: to(b) } : {}) } : undefined);

export const LEAD_ORDER: Record<string, Prisma.LeadOrderByWithRelationInput[]> = {
  created_desc: [{ createdAt: 'desc' }], created_asc: [{ createdAt: 'asc' }],
  activity_desc: [{ lastActivityAt: { sort: 'desc', nulls: 'last' } }], followup_asc: [{ nextFollowUpAt: { sort: 'asc', nulls: 'last' } }],
  score_desc: [{ score: 'desc' }], stage_age_desc: [{ stageChangedAt: 'asc' }],
};

/** Leads in a list: the members of a static list, or the leads matching a smart list's saved filters (re-evaluated every time). */
export async function listWhere(tx: Tx, listId: string, perm: LeadPerm, depth = 0): Promise<Prisma.LeadWhereInput> {
  const list = await tx.leadList.findUnique({ where: { id: listId } });
  if (!list || list.isArchived || (list.workspaceId && !auth().accessibleWorkspaceIds.includes(list.workspaceId))) {
    throw new BadRequestException({ code: 'LIST_NOT_FOUND', message: 'That list was not found' });
  }
  const ws: Prisma.LeadWhereInput = list.workspaceId ? { workspaceId: list.workspaceId } : {};
  if (list.kind === 'static') return { AND: [ws, { listMemberships: { some: { listId } } }] };
  if (depth > 0) return { id: '__none__' }; // a segment built on a segment is not followed further
  const saved = LeadListQuery.safeParse(list.query ?? {});
  if (!saved.success) return { id: '__none__' };
  return { AND: [ws, await leadWhere(tx, saved.data, perm, depth + 1)] };
}

export async function leadWhere(tx: Tx, q: LeadQuery, perm: LeadPerm, depth = 0): Promise<Prisma.LeadWhereInput> {
  const and: Prisma.LeadWhereInput[] = [await scopeFilter(tx, perm)];
  if (q.listId) and.push(await listWhere(tx, q.listId, perm, depth));
  const stageIds = [...q.stageIds, ...(q.stageId ? [q.stageId] : [])];
  const statuses = [...q.statuses, ...(q.status ? [q.status] : [])];
  const sources = [...q.sources, ...(q.source ? [q.source] : [])];
  const owners = [...q.owners, ...(q.owner ? [q.owner] : [])];
  if (q.pipelineId) and.push({ pipelineId: q.pipelineId });
  if (stageIds.length) and.push({ stageId: { in: stageIds } });
  if (statuses.length) and.push({ OR: [{ status: { in: statuses.filter((s) => s !== '__none__') } }, ...(statuses.includes('__none__') ? [{ status: null }] : [])] });
  if (sources.length) and.push({ source: { in: sources } });
  if (owners.length) {
    and.push({ OR: [
      ...(owners.includes('me') ? [{ ownerId: auth().userId }] : []),
      ...(owners.includes('unassigned') ? [{ ownerId: null }] : []),
      { ownerId: { in: owners.filter((o) => o !== 'me' && o !== 'unassigned') } },
    ] });
  }
  if (q.dispositions.length) and.push({ lastDisposition: { in: q.dispositions } });
  if (q.lostReasons.length) and.push({ lostReason: { in: q.lostReasons } });
  if (q.labelIds.length) and.push({ labelIds: { hasSome: q.labelIds } });
  const created = range(q.createdFrom, q.createdTo); if (created) and.push({ createdAt: created });
  const assigned = range(q.assignedFrom, q.assignedTo); if (assigned) and.push({ assignedAt: assigned });
  const act = range(q.activityFrom, q.activityTo); if (act) and.push({ lastActivityAt: act });
  const fu = range(q.followUpFrom, q.followUpTo); if (fu) and.push({ nextFollowUpAt: fu });
  if (q.followUp === 'today') and.push({ nextFollowUpAt: { gte: dayStart(), lt: new Date(dayStart().getTime() + 86_400_000) } });
  if (q.followUp === 'overdue') and.push({ nextFollowUpAt: { lt: new Date() } });
  if (q.followUp === 'none') and.push({ nextFollowUpAt: null });
  if (q.followUp === 'planned') and.push({ nextFollowUpAt: { not: null } });
  if (q.contacted === 'no') and.push({ lastActivityAt: null });
  if (q.contacted === 'yes') and.push({ lastActivityAt: { not: null } });
  if (q.scoreMin !== undefined) and.push({ score: { gte: q.scoreMin } });
  if (q.scoreMax !== undefined) and.push({ score: { lte: q.scoreMax } });
  if (q.stuck === 'yes') {
    // Leads that stayed in an open stage longer than that stage's SLA.
    const slaStages = await tx.leadStage.findMany({ where: { slaDays: { not: null }, isWon: false, isLost: false }, select: { id: true, slaDays: true } });
    and.push({ OR: slaStages.length ? slaStages.map((s) => ({ stageId: s.id, stageChangedAt: { lt: new Date(Date.now() - s.slaDays! * 86_400_000) } })) : [{ id: '__none__' }] });
  }
  if (q.q) {
    const digits = q.q.replace(/\D/g, '');
    and.push({ customer: { OR: [
      { name: { contains: q.q, mode: 'insensitive' } }, { email: { contains: q.q, mode: 'insensitive' } }, { code: { equals: q.q.toUpperCase() } },
      ...(digits.length >= 4 ? [{ mobile: { contains: digits } }] : []),
    ] } });
  }
  // Custom-field filters: cf_<key>=value. Lists (multi-select) match if they contain the value; text matches exactly.
  for (const [k, v] of Object.entries(q)) {
    if (!k.startsWith('cf_') || typeof v !== 'string' || !v) continue;
    const key = k.slice(3);
    if (!/^[a-z][a-z0-9_]{0,59}$/.test(key)) continue;
    and.push({ OR: [{ customFields: { path: [key], equals: v } }, { customFields: { path: [key], array_contains: [v] } }] });
  }
  return { AND: and };
}
