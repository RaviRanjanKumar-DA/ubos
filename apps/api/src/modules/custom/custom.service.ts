import { BadRequestException, ForbiddenException, NotFoundException } from '../../http/exceptions';
import { Logger } from '../../common/logger';
import { Prisma, type Tx } from '@ubos/database';
import { cleanRecordData, matchesConditions, recordTitle, type CustomFieldDef, type RecordLink, type RuleCondition } from '@ubos/shared';
import { DbService } from '../../common/db.service';
import { auth } from '../../common/context';
import { scopeFilter, scopedPeople } from '../../common/scope';
import { notify } from '../../common/notify';

export type ObjectRow = Prisma.CustomObjectGetPayload<{ include: { fields: true } }>;
export interface RuleAction { type: 'set_field' | 'notify_owner' | 'notify_user' | 'create_task'; fieldKey?: string; value?: unknown; userId?: string; text?: string; title?: string; dueHours?: number }

export const defs = (o: ObjectRow): CustomFieldDef[] => [...o.fields].sort((a, b) => a.position - b.position).map((f) => ({ key: f.key, label: f.label, type: f.type as CustomFieldDef['type'], options: f.options, required: f.required, targetObjectId: f.targetObjectId, isArchived: f.isArchived }));
const fill = (text: string, title: string, data: Record<string, unknown>) => text.replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/g, (_, k: string) => (k === 'title' ? title : data[k] == null ? '' : String(data[k]))).slice(0, 300);

/** Access, scope and links for custom modules; and the rules that run after a record is saved. */
export class CustomService {
  private readonly log = new Logger('CustomModules');
  constructor(private db: DbService) {}

  /** Objects this person may use here: in this business line and open to one of their roles. Designers see all. */
  async visibleObjects(tx: Tx, opts: { all?: boolean } = {}) {
    const a = auth();
    const rows = await tx.customObject.findMany({ where: { isArchived: false }, include: { fields: { orderBy: { position: 'asc' } } }, orderBy: { name: 'asc' } });
    if (opts.all && a.permissions['custom.object.manage']) return rows;
    if (!a.permissions['custom.record.view']) return [];
    const names = a.assignments.filter((x) => x.workspaceId === null || !a.workspaceId || x.workspaceId === a.workspaceId).map((x) => x.roleName);
    const myRoles = new Set((await tx.role.findMany({ where: { name: { in: names } }, select: { id: true } })).map((r) => r.id));
    const wsOk = (ids: string[]) => !ids.length || (a.workspaceId ? ids.includes(a.workspaceId) : ids.some((w) => a.accessibleWorkspaceIds.includes(w)));
    return rows.filter((o) => wsOk(o.workspaceIds) && (!o.roleIds.length || o.roleIds.some((r) => myRoles.has(r))));
  }

  /** Field rows in display order, for screens (id, list column, position…). */
  fieldRows(o: ObjectRow) { return [...o.fields].sort((a, b) => a.position - b.position); }

  async objectByKey(tx: Tx, key: string) {
    const o = (await this.visibleObjects(tx)).find((x) => x.key === key);
    if (!o) throw new NotFoundException({ code: 'OBJECT_NOT_FOUND', message: 'This module was not found' });
    return o;
  }

  /** Records within the person's scope for a permission (view / edit / delete). */
  async scope(tx: Tx, perm: 'custom.record.view' | 'custom.record.edit' | 'custom.record.delete', objectId?: string): Promise<Prisma.CustomRecordWhereInput> {
    const a = auth();
    const s = a.permissions[perm];
    if (!s) return { id: '__none__' };
    const base: Prisma.CustomRecordWhereInput = { deletedAt: null, ...(objectId ? { objectId } : {}), ...(a.workspaceId ? { workspaceId: a.workspaceId } : { workspaceId: { in: a.accessibleWorkspaceIds } }) };
    const people = await scopedPeople(tx, s);
    return people === null ? base : { ...base, ownerId: { in: people } };
  }

  /** A link that is new or changed must point at something this person can see. */
  async checkLinks(tx: Tx, fields: CustomFieldDef[], links: RecordLink[], data: Record<string, unknown>, before: Record<string, unknown>) {
    for (const l of links) {
      if (before[l.fieldKey] === l.targetId) continue;
      const f = fields.find((x) => x.key === l.fieldKey)!;
      const ok = l.kind === 'lead'
        ? !!auth().permissions['crm.lead.view'] && !!(await tx.lead.findFirst({ where: { AND: [{ id: l.targetId }, await scopeFilter(tx, 'crm.lead.view')] }, select: { id: true } }))
        : l.kind === 'customer'
          ? !!auth().permissions['crm.customer.view'] && !!(await tx.customer.findFirst({ where: { id: l.targetId, mergedIntoId: null, ...(auth().permissions['crm.customer.view'] === 'ORGANIZATION' && !auth().workspaceId ? {} : { leads: { some: await scopeFilter(tx, 'crm.customer.view') } }) }, select: { id: true } }))
          : !!f.targetObjectId && !!(await tx.customRecord.findFirst({ where: { AND: [{ id: l.targetId, objectId: f.targetObjectId }, await this.scope(tx, 'custom.record.view')] }, select: { id: true } }));
      if (!ok) throw new BadRequestException({ code: 'INVALID_LINK', message: `${f.label}: pick something you can see`, details: { field: f.key } });
    }
    for (const f of fields.filter((x) => x.type === 'user' && !x.isArchived)) {
      const v = data[f.key];
      if (typeof v === 'string' && v !== before[f.key] && !(await tx.user.findFirst({ where: { id: v, isActive: true }, select: { id: true } }))) {
        throw new BadRequestException({ code: 'INVALID_USER', message: `${f.label}: pick an active person`, details: { field: f.key } });
      }
    }
  }

  async syncLinks(tx: Tx, tenantId: string, recordId: string, links: RecordLink[]) {
    await tx.customRecordLink.deleteMany({ where: { recordId } });
    if (links.length) await tx.customRecordLink.createMany({ data: links.map((l) => ({ tenantId, recordId, ...l })) });
  }

  /** Who may own a record: anyone in the person's edit scope (everyone in the business line for wide scopes). */
  async checkOwner(tx: Tx, ownerId: string, workspaceId: string) {
    if (ownerId === auth().userId) return;
    const people = await scopedPeople(tx, auth().permissions['custom.record.edit']);
    const u = await tx.user.findFirst({ where: { id: ownerId, isActive: true }, select: { id: true, roles: { select: { workspaceId: true } } } });
    const inLine = !!u && u.roles.some((r) => r.workspaceId === null || r.workspaceId === workspaceId);
    if (!u || !inLine || (people !== null && !people.includes(ownerId))) throw new ForbiddenException({ code: 'OWNER_NOT_ALLOWED', message: 'You cannot give records to this person' });
  }

  /** Display names for link values: leads and customers the person cannot see show as hidden. */
  async labels(tx: Tx, fields: CustomFieldDef[], rows: { data: unknown }[]) {
    const ids = (type: string) => [...new Set(rows.flatMap((r) => fields.filter((f) => f.type === type).map((f) => (r.data as Record<string, unknown>)[f.key]).filter((v): v is string => typeof v === 'string')))];
    const out: Record<string, string> = {};
    const leadIds = ids('lead'), custIds = ids('customer'), recIds = ids('record'), userIds = ids('user');
    if (leadIds.length) {
      const seen = auth().permissions['crm.lead.view'] ? await tx.lead.findMany({ where: { AND: [{ id: { in: leadIds } }, await scopeFilter(tx, 'crm.lead.view')] }, select: { id: true, customer: { select: { name: true } } } }) : [];
      for (const id of leadIds) out[id] = seen.find((l) => l.id === id)?.customer.name ?? 'Lead (hidden)';
    }
    if (custIds.length) {
      const seen = await tx.customer.findMany({ where: { id: { in: custIds } }, select: { id: true, name: true } });
      for (const id of custIds) out[id] = auth().permissions['crm.customer.view'] ? seen.find((c) => c.id === id)?.name ?? 'Customer (removed)' : 'Customer (hidden)';
    }
    if (recIds.length) {
      const seen = await tx.customRecord.findMany({ where: { AND: [{ id: { in: recIds } }, await this.scope(tx, 'custom.record.view')] }, select: { id: true, title: true } });
      for (const id of recIds) out[id] = seen.find((r) => r.id === id)?.title ?? 'Record (hidden)';
    }
    if (userIds.length) for (const u of await tx.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })) out[u.id] = u.name;
    return out;
  }

  /**
   * Rules of the object after a record is saved. They run in their own transaction, so a broken rule never undoes the
   * save; the error is kept on the rule. A rule's own field change does not set off rules again.
   */
  async runRules(objectId: string, recordId: string, trigger: 'created' | 'updated', changed: string[]) {
    const rules = await this.db.tenant((tx) => tx.customRule.findMany({ where: { objectId, isActive: true, trigger }, orderBy: { createdAt: 'asc' } }));
    for (const rule of rules) {
      if (trigger === 'updated' && rule.watchField && !changed.includes(rule.watchField)) continue;
      try {
        await this.db.tenant(async (tx) => {
          const [o, r] = await Promise.all([tx.customObject.findUniqueOrThrow({ where: { id: objectId }, include: { fields: true } }), tx.customRecord.findUnique({ where: { id: recordId } })]);
          if (!r || r.deletedAt) return;
          const data = (r.data ?? {}) as Record<string, unknown>;
          if (!matchesConditions((rule.conditions ?? []) as unknown as RuleCondition[], { ...data, owner: r.ownerId })) return;
          const link = `/app/records/${o.key}/${r.id}`;
          for (const act of (rule.actions ?? []) as unknown as RuleAction[]) {
            if (act.type === 'set_field' && act.fieldKey) {
              const fields = defs(o);
              const f = fields.find((x) => x.key === act.fieldKey && !x.isArchived);
              if (!f) throw new Error(`Field ${act.fieldKey} no longer exists`);
              const c = cleanRecordData([f], { [f.key]: act.value });
              if (Object.keys(c.errors).length) throw new Error(Object.values(c.errors)[0]);
              const next = { ...data, [f.key]: c.data[f.key] ?? null };
              if (c.data[f.key] === undefined) delete next[f.key];
              await tx.customRecord.update({ where: { id: r.id }, data: { data: next as Prisma.InputJsonValue, title: recordTitle(fields, next, o.titleFieldKey, `${o.name} #${r.number}`) } });
              Object.assign(data, next);
            } else if (act.type === 'notify_owner' || act.type === 'notify_user') {
              const to = act.type === 'notify_owner' ? r.ownerId : act.userId;
              if (to) await notify(tx, [to], { type: 'reminder', title: fill(act.text || `${o.name}: ${r.title}`, r.title, data), link });
            } else if (act.type === 'create_task') {
              const lead = await tx.customRecordLink.findFirst({ where: { recordId: r.id, kind: 'lead' }, select: { targetId: true } });
              await tx.task.create({ data: { tenantId: r.tenantId, workspaceId: r.workspaceId, leadId: lead?.targetId ?? null, type: 'task', title: fill(act.title || `Follow up ${r.title}`, r.title, data), notes: `From ${o.name} ${r.title}: ${link}`, dueAt: new Date(Date.now() + (act.dueHours ?? 24) * 3_600_000), assigneeId: r.ownerId, createdById: rule.createdById } });
            }
          }
          await tx.customRule.update({ where: { id: rule.id }, data: { runs: { increment: 1 }, lastRunAt: new Date(), lastError: null } });
        });
      } catch (e) {
        const message = (e instanceof Error ? e.message : 'Failed').slice(0, 300);
        this.log.warn(`Rule ${rule.id}: ${message}`);
        await this.db.tenant((tx) => tx.customRule.update({ where: { id: rule.id }, data: { lastRunAt: new Date(), lastError: message } })).catch(() => undefined);
      }
    }
  }
}
