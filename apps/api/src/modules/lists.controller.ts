import { BadRequestException, ForbiddenException, NotFoundException } from '../http/exceptions';
import { z } from 'zod';
import { cleanSegmentQuery, LIST_BATCH_MAX, segmentHasFilters } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { DbService } from '../common/db.service';
import { auth, tenantId } from '../common/context';
import { parse } from '../common/errors';
import { scopeFilter } from '../common/scope';
import { LeadListQuery, leadWhere, listWhere } from '../common/lead-filter';
import { addToList, removeFromList } from '../common/lead-lists';
import { controller, param } from '../http/router';

const Query = z.record(z.string(), z.unknown()).refine((q) => JSON.stringify(q).length < 8000, 'Filters are too long');
const Create = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(300).nullable().optional(),
  kind: z.enum(['static', 'smart']),
  workspaceId: z.string().uuid().nullable().optional(), // null = across all business lines
  query: Query.optional(),
});
const Update = z.object({ name: z.string().trim().min(2).max(80).optional(), description: z.string().trim().max(300).nullable().optional(), query: Query.optional() });
const Members = z.object({ leadIds: z.array(z.string().uuid()).max(LIST_BATCH_MAX).optional(), query: Query.optional() })
  .refine((b) => !!b.leadIds?.length !== !!b.query, 'Send either leadIds or query');
const Remove = z.object({ leadIds: z.array(z.string().uuid()).max(LIST_BATCH_MAX).optional(), all: z.literal(true).optional() })
  .refine((b) => !!b.leadIds?.length !== !!b.all, 'Send either leadIds or all');
const Copy = z.object({ name: z.string().trim().min(2).max(80) });

type List = NonNullable<Awaited<ReturnType<Tx['leadList']['findUnique']>>>;

/** Lead lists (static, you add and remove leads) and segments (smart lists: saved filters that update themselves). */
export class ListsController {
  constructor(private db: DbService) {}

  /** Lists the person can see (their business lines and organization-wide lists), with how many of their leads are in each. */
  index() {
    return this.db.tenant(async (tx) => {
      const ws = auth().workspaceId;
      const lists = await tx.leadList.findMany({
        where: { OR: [{ workspaceId: null }, { workspaceId: ws ? ws : { in: auth().accessibleWorkspaceIds } }] },
        orderBy: [{ isArchived: 'asc' }, { name: 'asc' }],
      });
      const owners = new Map((await tx.user.findMany({ where: { id: { in: [...new Set(lists.map((l) => l.ownerId))] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
      const wsNames = new Map((await tx.workspace.findMany({ where: { id: { in: lists.map((l) => l.workspaceId).filter(Boolean) as string[] } }, select: { id: true, name: true } })).map((w) => [w.id, w.name]));
      const scope = await scopeFilter(tx, 'crm.lead.view');
      const rows = [];
      for (const l of lists) {
        const count = l.isArchived ? null : await tx.lead.count({ where: { AND: [scope, await listWhere(tx, l.id, 'crm.lead.view')] } });
        rows.push({ ...this.shape(l), count, owner: owners.get(l.ownerId) ?? null, workspace: l.workspaceId ? wsNames.get(l.workspaceId) ?? null : null });
      }
      return { lists: rows, canManage: !!auth().permissions['crm.list.manage'] };
    });
  }

  /** One list with a small report: leads by stage, owner and source, and how many were contacted and won. */
  one(id: string) {
    return this.db.tenant(async (tx) => {
      const list = await this.find(tx, id);
      if (list.isArchived) return { ...this.shape(list), report: null };
      const where: Prisma.LeadWhereInput = { AND: [await scopeFilter(tx, 'crm.lead.view'), await listWhere(tx, id, 'crm.lead.view')] };
      const [total, byStage, byOwner, bySource, contacted] = await Promise.all([
        tx.lead.count({ where }),
        tx.lead.groupBy({ by: ['stageId'], where, _count: true }),
        tx.lead.groupBy({ by: ['ownerId'], where, _count: true }),
        tx.lead.groupBy({ by: ['source'], where, _count: true }),
        tx.lead.count({ where: { AND: [where, { lastActivityAt: { not: null } }] } }),
      ]);
      const stages = await tx.leadStage.findMany({ where: { id: { in: byStage.map((s) => s.stageId) } }, select: { id: true, name: true, color: true, isWon: true, isLost: true, position: true } });
      const people = new Map((await tx.user.findMany({ where: { id: { in: byOwner.map((o) => o.ownerId).filter(Boolean) as string[] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
      const st = new Map(stages.map((s) => [s.id, s]));
      const won = byStage.filter((s) => st.get(s.stageId)?.isWon).reduce((n, s) => n + s._count, 0);
      const lost = byStage.filter((s) => st.get(s.stageId)?.isLost).reduce((n, s) => n + s._count, 0);
      const desc = <T extends { count: number }>(a: T[]) => a.sort((x, y) => y.count - x.count);
      return {
        ...this.shape(list),
        report: {
          total, contacted, won, lost,
          byStage: desc(byStage.map((s) => ({ id: s.stageId, name: st.get(s.stageId)?.name ?? '—', color: st.get(s.stageId)?.color ?? null, count: s._count }))),
          byOwner: desc(byOwner.map((o) => ({ id: o.ownerId, name: o.ownerId ? people.get(o.ownerId) ?? '—' : 'Unassigned', count: o._count }))),
          bySource: desc(bySource.map((s) => ({ name: s.source, count: s._count }))),
        },
      };
    });
  }

  /** The static lists a lead is in, and the segments it matches right now (shown on the lead page). */
  ofLead(leadId: string) {
    return this.db.tenant(async (tx) => {
      const lead = await tx.lead.findFirst({ where: { AND: [await scopeFilter(tx, 'crm.lead.view'), { id: leadId }] }, select: { id: true, workspaceId: true } });
      if (!lead) throw new NotFoundException({ code: 'LEAD_NOT_FOUND', message: 'Lead not found' });
      const lists = await tx.leadList.findMany({ where: { isArchived: false, OR: [{ workspaceId: null }, { workspaceId: lead.workspaceId }] }, orderBy: { name: 'asc' } });
      const member = new Set((await tx.leadListMember.findMany({ where: { leadId }, select: { listId: true } })).map((m) => m.listId));
      const out = [];
      for (const l of lists) {
        const inIt = l.kind === 'static' ? member.has(l.id) : (await tx.lead.count({ where: { AND: [{ id: leadId }, await listWhere(tx, l.id, 'crm.lead.view')] } })) > 0;
        if (inIt) out.push({ id: l.id, name: l.name, kind: l.kind });
      }
      return out;
    });
  }

  create(body: unknown) {
    const input = parse(Create, body);
    const ws = input.workspaceId ?? null;
    if (ws && !auth().accessibleWorkspaceIds.includes(ws)) throw new ForbiddenException({ code: 'WORKSPACE_FORBIDDEN', message: 'No access to this business line' });
    if (!ws && auth().permissions['crm.list.manage'] !== 'ORGANIZATION') throw new ForbiddenException({ code: 'ORG_LIST_FORBIDDEN', message: 'Only organization admins can make lists across all business lines; choose a business line' });
    const query = input.kind === 'smart' ? this.segment(input.query) : {};
    return this.db.tenant(async (tx) => {
      const list = await tx.leadList.create({ data: { tenantId: tenantId(), workspaceId: ws, name: input.name, description: input.description ?? null, kind: input.kind, query, ownerId: auth().userId } });
      await this.db.audit(tx, { workspaceId: ws, entity: 'lead_list', entityId: list.id, action: 'lead_list.created', newValue: { name: list.name, kind: list.kind, query } });
      return this.shape(list);
    });
  }

  update(id: string, body: unknown) {
    const input = parse(Update, body);
    return this.db.tenant(async (tx) => {
      const list = await this.editable(tx, id);
      if (input.query && list.kind !== 'smart') throw new BadRequestException({ code: 'NOT_A_SEGMENT', message: 'Only segments have filters' });
      const data = { ...(input.name ? { name: input.name } : {}), ...(input.description !== undefined ? { description: input.description } : {}), ...(input.query ? { query: this.segment(input.query) } : {}) };
      const next = await tx.leadList.update({ where: { id }, data });
      await this.db.audit(tx, { workspaceId: list.workspaceId, entity: 'lead_list', entityId: id, action: 'lead_list.updated', oldValue: { name: list.name, query: list.query }, newValue: data });
      return this.shape(next);
    });
  }

  /** Lists are archived, never deleted: members stay so the list can be brought back. */
  archive(id: string) { return this.setArchived(id, true); }

  restore(id: string) { return this.setArchived(id, false); }

  /** Adds leads to a static list: chosen leads, or every lead matching the leads-page filters (up to 5,000). */
  add(id: string, body: unknown) {
    const input = parse(Members, body);
    return this.db.tenant(async (tx) => {
      const list = await this.editable(tx, id);
      if (list.kind !== 'static') throw new BadRequestException({ code: 'NOT_STATIC', message: 'Segments fill themselves from their filters; add leads to a static list' });
      const filter = input.query ? await leadWhere(tx, parse(LeadListQuery, this.asQuery(input.query)), 'crm.list.manage') : { id: { in: input.leadIds! } };
      const where: Prisma.LeadWhereInput = { AND: [await scopeFilter(tx, 'crm.list.manage'), filter, list.workspaceId ? { workspaceId: list.workspaceId } : {}] };
      const leads = await tx.lead.findMany({ where, select: { id: true }, orderBy: { createdAt: 'desc' }, take: LIST_BATCH_MAX + 1 });
      if (leads.length > LIST_BATCH_MAX) throw new BadRequestException({ code: 'TOO_MANY', message: `More than ${LIST_BATCH_MAX.toLocaleString('en-IN')} leads match; narrow the filters` });
      const added = await addToList(tx, list, leads.map((l) => l.id), auth().userId, input.query ? 'filter' : 'manual');
      const skipped = input.leadIds ? new Set(input.leadIds).size - leads.length : 0;
      await this.db.audit(tx, { workspaceId: list.workspaceId, entity: 'lead_list', entityId: id, action: 'lead_list.members_added', newValue: { added, matched: leads.length, skipped } });
      return { added, already: leads.length - added, skipped };
    });
  }

  /** Takes chosen leads (or everyone the person can see) out of a static list. */
  remove(id: string, body: unknown) {
    const input = parse(Remove, body);
    return this.db.tenant(async (tx) => {
      const list = await this.editable(tx, id);
      if (list.kind !== 'static') throw new BadRequestException({ code: 'NOT_STATIC', message: 'Change a segment’s filters to change who is in it' });
      const leads = await tx.lead.findMany({
        where: { AND: [await scopeFilter(tx, 'crm.list.manage'), { listMemberships: { some: { listId: id } } }, ...(input.leadIds ? [{ id: { in: input.leadIds } }] : [])] },
        select: { id: true },
      });
      const removed = await removeFromList(tx, list, leads.map((l) => l.id));
      await this.db.audit(tx, { workspaceId: list.workspaceId, entity: 'lead_list', entityId: id, action: 'lead_list.members_removed', newValue: { removed, all: !!input.all } });
      return { removed };
    });
  }

  /** Freezes who is in a list or segment right now into a new static list (e.g. "Diwali offer — called"). */
  copy(id: string, body: unknown) {
    const { name } = parse(Copy, body);
    return this.db.tenant(async (tx) => {
      const src = await this.find(tx, id);
      if (src.isArchived) throw new BadRequestException({ code: 'LIST_ARCHIVED', message: 'Restore the list first' });
      if (!src.workspaceId && auth().permissions['crm.list.manage'] !== 'ORGANIZATION') throw new ForbiddenException({ code: 'ORG_LIST_FORBIDDEN', message: 'Only organization admins can make lists across all business lines' });
      const leads = await tx.lead.findMany({ where: { AND: [await scopeFilter(tx, 'crm.list.manage'), await listWhere(tx, id, 'crm.list.manage')] }, select: { id: true }, take: LIST_BATCH_MAX + 1 });
      if (leads.length > LIST_BATCH_MAX) throw new BadRequestException({ code: 'TOO_MANY', message: `More than ${LIST_BATCH_MAX.toLocaleString('en-IN')} leads; copy a narrower segment` });
      const list = await tx.leadList.create({ data: { tenantId: tenantId(), workspaceId: src.workspaceId, name, description: `Copy of ${src.name}`, kind: 'static', ownerId: auth().userId } });
      const added = await addToList(tx, list, leads.map((l) => l.id), auth().userId, 'copy');
      await this.db.audit(tx, { workspaceId: list.workspaceId, entity: 'lead_list', entityId: list.id, action: 'lead_list.created', newValue: { name, kind: 'static', copiedFrom: id, added } });
      return { ...this.shape(list), added };
    });
  }

  // ── helpers ──

  private shape(l: List) {
    return { id: l.id, name: l.name, description: l.description, kind: l.kind, workspaceId: l.workspaceId, query: l.query, ownerId: l.ownerId, isArchived: l.isArchived, createdAt: l.createdAt, updatedAt: l.updatedAt };
  }

  private async find(tx: Tx, id: string) {
    const l = await tx.leadList.findUnique({ where: { id } });
    if (!l || (l.workspaceId && !auth().accessibleWorkspaceIds.includes(l.workspaceId)) || (l.workspaceId && auth().workspaceId && l.workspaceId !== auth().workspaceId)) {
      throw new NotFoundException({ code: 'LIST_NOT_FOUND', message: 'List not found' });
    }
    return l;
  }

  /** Org-wide lists are changed by organization admins only; business-line lists by anyone who may manage lists there. */
  private async editable(tx: Tx, id: string) {
    const l = await this.find(tx, id);
    if (!l.workspaceId && auth().permissions['crm.list.manage'] !== 'ORGANIZATION') throw new ForbiddenException({ code: 'ORG_LIST_FORBIDDEN', message: 'Only organization admins can change lists across all business lines' });
    if (l.isArchived) throw new BadRequestException({ code: 'LIST_ARCHIVED', message: 'Restore the list first' });
    return l;
  }

  private async setArchived(id: string, isArchived: boolean) {
    return this.db.tenant(async (tx) => {
      const l = await this.find(tx, id);
      if (!l.workspaceId && auth().permissions['crm.list.manage'] !== 'ORGANIZATION') throw new ForbiddenException({ code: 'ORG_LIST_FORBIDDEN', message: 'Only organization admins can change lists across all business lines' });
      const next = await tx.leadList.update({ where: { id }, data: { isArchived } });
      await this.db.audit(tx, { workspaceId: l.workspaceId, entity: 'lead_list', entityId: id, action: isArchived ? 'lead_list.archived' : 'lead_list.restored' });
      return this.shape(next);
    });
  }

  private segment(q: Record<string, unknown> | undefined) {
    const clean = cleanSegmentQuery(q ?? {});
    if (!segmentHasFilters(clean)) throw new BadRequestException({ code: 'SEGMENT_EMPTY', message: 'Pick at least one filter for the segment' });
    parse(LeadListQuery, clean); // same rules as the leads page
    return clean;
  }

  /** Leads-page filters for "add all matching": arrays become comma lists; sort and paging are ignored. */
  private asQuery(q: Record<string, unknown>) {
    const out: Record<string, unknown> = cleanSegmentQuery(q);
    if (typeof q.listId === 'string') out.listId = q.listId;
    return out;
  }
}

/** Routes of ListsController (Express). */
export const ListsRoutes = controller({ prefix: 'api/v1/lists', feature: 'module.crm', create: (get) => new ListsController(get(DbService)) }, (r, c) => {
  r.get('', { perm: 'crm.lead.view' }, () => c.index());
  r.get(':id', { perm: 'crm.lead.view' }, (req) => c.one(param(req, 'id')));
  r.get('of-lead/:leadId', { perm: 'crm.lead.view' }, (req) => c.ofLead(param(req, 'leadId')));
  r.post('', { perm: 'crm.list.manage' }, (req) => c.create(req.body));
  r.patch(':id', { perm: 'crm.list.manage' }, (req) => c.update(param(req, 'id'), req.body));
  r.post(':id/archive', { perm: 'crm.list.manage' }, (req) => c.archive(param(req, 'id')));
  r.post(':id/restore', { perm: 'crm.list.manage' }, (req) => c.restore(param(req, 'id')));
  r.post(':id/add', { perm: 'crm.list.manage' }, (req) => c.add(param(req, 'id'), req.body));
  r.post(':id/remove', { perm: 'crm.list.manage' }, (req) => c.remove(param(req, 'id'), req.body));
  r.post(':id/copy', { perm: 'crm.list.manage' }, (req) => c.copy(param(req, 'id'), req.body));
});
