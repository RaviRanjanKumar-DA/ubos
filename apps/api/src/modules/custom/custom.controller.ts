import { BadRequestException, ForbiddenException, NotFoundException } from '../../http/exceptions';
import { z } from 'zod';
import { Prisma } from '@ubos/database';
import { checkKey, cleanRecordData, CONDITION_OPS, CUSTOM_FIELD_TYPES, displayValue, groupRecords, keyFromLabel, MAX_CUSTOM_FIELDS, MAX_CUSTOM_OBJECTS, MAX_OPTIONS, recordTitle, toCsv } from '@ubos/shared';
import { DbService } from '../../common/db.service';
import { auth, tenantId } from '../../common/context';
import { parse, parsePatch } from '../../common/errors';
import { emitEvent } from '../../common/events';
import { scopeFilter } from '../../common/scope';
import { CustomService, defs, type ObjectRow } from './custom.service';
import { controller, param, query } from '../../http/router';

const ADMIN = 'custom.object.manage';
const Key = z.string().trim().max(40).optional();
const ObjectBody = z.object({
  key: Key, name: z.string().trim().min(2).max(40), pluralName: z.string().trim().min(2).max(40), icon: z.string().trim().max(20).default('box'),
  description: z.string().trim().max(300).nullable().optional(), workspaceIds: z.array(z.string().uuid()).max(50).default([]), roleIds: z.array(z.string().uuid()).max(50).default([]),
});
const ObjectPatch = ObjectBody.omit({ key: true }).partial().extend({ titleFieldKey: z.string().max(40).nullable().optional(), isArchived: z.boolean().optional() });
const FieldBody = z.object({
  key: Key, label: z.string().trim().min(1).max(60), type: z.enum(Object.keys(CUSTOM_FIELD_TYPES) as [keyof typeof CUSTOM_FIELD_TYPES, ...(keyof typeof CUSTOM_FIELD_TYPES)[]]),
  options: z.array(z.string().trim().min(1).max(80)).max(MAX_OPTIONS).default([]), targetObjectId: z.string().uuid().nullable().optional(),
  required: z.boolean().default(false), showInList: z.boolean().default(true), position: z.number().int().min(0).max(1000).optional(),
});
const FieldPatch = FieldBody.pick({ label: true, options: true, required: true, showInList: true, position: true }).partial().extend({ isArchived: z.boolean().optional() });
const Cond = z.object({ field: z.string().max(40), op: z.enum(Object.keys(CONDITION_OPS) as [keyof typeof CONDITION_OPS, ...(keyof typeof CONDITION_OPS)[]]), value: z.string().max(200).optional() });
const Action = z.object({
  type: z.enum(['set_field', 'notify_owner', 'notify_user', 'create_task']), fieldKey: z.string().max(40).optional(), value: z.unknown().optional(),
  userId: z.string().uuid().optional(), text: z.string().trim().max(300).optional(), title: z.string().trim().max(140).optional(), dueHours: z.number().int().min(0).max(24 * 90).optional(),
});
const RuleBody = z.object({
  name: z.string().trim().min(2).max(80), trigger: z.enum(['created', 'updated']), watchField: z.string().max(40).nullable().optional(),
  conditions: z.array(Cond).max(10).default([]), actions: z.array(Action).min(1).max(10), isActive: z.boolean().default(true),
});
const RecordBody = z.object({ data: z.record(z.string(), z.unknown()).default({}), ownerId: z.string().uuid().optional(), workspaceId: z.string().uuid().optional() });
const ListQuery = z.object({
  q: z.string().trim().max(100).optional(), field: z.string().max(40).optional(), value: z.string().max(200).optional(), owner: z.string().uuid().optional(),
  sort: z.enum(['updated', 'number', 'title']).default('updated'), take: z.coerce.number().int().min(1).max(200).default(50), skip: z.coerce.number().int().min(0).default(0),
});
const ReportQuery = z.object({ groupBy: z.string().max(40).default('owner'), sum: z.string().max(40).optional() });

/** Designing custom modules (6.1): objects, fields, who sees them, rules. */
export class CustomObjectsController {
  constructor(private db: DbService, private svc: CustomService) {}

  /** Modules this person can use (designers with ?all=true also see ones not open to them). */
  list(all?: string) {
    return this.db.tenant(async (tx) => (await this.svc.visibleObjects(tx, { all: all === 'true' })).map((o) => this.out(o)));
  }

  archived() {
    return this.db.tenant(async (tx) => (await tx.customObject.findMany({ where: { isArchived: true }, include: { fields: true }, orderBy: { name: 'asc' } })).map((o) => this.out(o)));
  }

  create(body: unknown) {
    const input = parse(ObjectBody, body);
    const key = input.key || keyFromLabel(input.pluralName);
    const bad = checkKey(key);
    if (bad) throw new BadRequestException({ code: 'INVALID_KEY', message: bad });
    return this.db.tenant(async (tx) => {
      if ((await tx.customObject.count()) >= MAX_CUSTOM_OBJECTS) throw new BadRequestException({ code: 'TOO_MANY', message: `At most ${MAX_CUSTOM_OBJECTS} custom modules` });
      if (await tx.customObject.findFirst({ where: { key } })) throw new BadRequestException({ code: 'KEY_TAKEN', message: 'Another module already uses this name in its address' });
      await this.checkScopes(tx, input.workspaceIds, input.roleIds);
      const o = await tx.customObject.create({ data: { tenantId: tenantId(), ...input, key, description: input.description ?? null, createdById: auth().userId }, include: { fields: true } });
      await this.db.audit(tx, { entity: 'custom_object', entityId: o.id, action: 'custom_object.created', newValue: { ...input, key } });
      return this.out(o);
    });
  }

  update(id: string, body: unknown) {
    const input = parsePatch(ObjectPatch, body);
    return this.db.tenant(async (tx) => {
      const o = await this.own(tx, id);
      if (input.workspaceIds || input.roleIds) await this.checkScopes(tx, input.workspaceIds ?? [], input.roleIds ?? []);
      if (input.titleFieldKey && !o.fields.some((f) => f.key === input.titleFieldKey && !f.isArchived)) throw new BadRequestException({ code: 'INVALID_FIELD', message: 'Pick a field of this module as its title' });
      const updated = await tx.customObject.update({ where: { id }, data: input, include: { fields: true } });
      if (input.titleFieldKey !== undefined && input.titleFieldKey !== o.titleFieldKey) await this.retitle(tx, updated);
      await this.db.audit(tx, { entity: 'custom_object', entityId: id, action: input.isArchived ? 'custom_object.archived' : 'custom_object.updated', oldValue: { name: o.name, workspaceIds: o.workspaceIds, roleIds: o.roleIds, titleFieldKey: o.titleFieldKey }, newValue: input });
      return this.out(updated);
    });
  }

  addField(id: string, body: unknown) {
    const input = parse(FieldBody, body);
    const key = input.key || keyFromLabel(input.label);
    const bad = checkKey(key);
    if (bad) throw new BadRequestException({ code: 'INVALID_KEY', message: bad });
    return this.db.tenant(async (tx) => {
      const o = await this.own(tx, id);
      if (o.fields.length >= MAX_CUSTOM_FIELDS) throw new BadRequestException({ code: 'TOO_MANY', message: `At most ${MAX_CUSTOM_FIELDS} fields` });
      if (o.fields.some((f) => f.key === key)) throw new BadRequestException({ code: 'KEY_TAKEN', message: 'This module already has a field with this key' });
      this.checkOptions(input.type, input.options);
      if (input.type === 'record') {
        if (!input.targetObjectId || !(await tx.customObject.findFirst({ where: { id: input.targetObjectId } }))) throw new BadRequestException({ code: 'INVALID_TARGET', message: 'Pick which module this field links to' });
      }
      const f = await tx.customField.create({ data: { tenantId: tenantId(), objectId: id, ...input, key, targetObjectId: input.type === 'record' ? input.targetObjectId! : null, position: input.position ?? o.fields.length } });
      if (!o.titleFieldKey && input.type === 'text') { await tx.customObject.update({ where: { id }, data: { titleFieldKey: key } }); }
      await this.db.audit(tx, { entity: 'custom_object', entityId: id, action: 'custom_field.created', newValue: { ...input, key } });
      return f;
    });
  }

  updateField(id: string, fieldId: string, body: unknown) {
    const input = parsePatch(FieldPatch, body);
    return this.db.tenant(async (tx) => {
      const o = await this.own(tx, id);
      const f = o.fields.find((x) => x.id === fieldId);
      if (!f) throw new NotFoundException({ code: 'FIELD_NOT_FOUND', message: 'Field not found' });
      if (input.options) this.checkOptions(f.type, input.options);
      if (input.isArchived && o.titleFieldKey === f.key) throw new BadRequestException({ code: 'TITLE_FIELD', message: 'Pick another title field before removing this one' });
      // Old records keep values no longer offered; they show as they are until someone changes them.
      const updated = await tx.customField.update({ where: { id: fieldId }, data: input });
      await this.db.audit(tx, { entity: 'custom_object', entityId: id, action: input.isArchived ? 'custom_field.archived' : 'custom_field.updated', oldValue: { key: f.key, label: f.label, options: f.options, required: f.required }, newValue: input });
      return updated;
    });
  }

  rules(id: string) {
    return this.db.tenant(async (tx) => { await this.own(tx, id); return tx.customRule.findMany({ where: { objectId: id }, orderBy: { createdAt: 'asc' } }); });
  }

  addRule(id: string, body: unknown) {
    const input = parse(RuleBody, body);
    return this.db.tenant(async (tx) => {
      const o = await this.own(tx, id);
      await this.checkRule(tx, o, input);
      const r = await tx.customRule.create({ data: { tenantId: tenantId(), objectId: id, ...input, watchField: input.watchField ?? null, conditions: input.conditions as unknown as Prisma.InputJsonValue, actions: input.actions as unknown as Prisma.InputJsonValue, createdById: auth().userId } });
      await this.db.audit(tx, { entity: 'custom_object', entityId: id, action: 'custom_rule.created', newValue: input as Prisma.InputJsonValue });
      return r;
    });
  }

  updateRule(id: string, ruleId: string, body: unknown) {
    const input = parsePatch(RuleBody.partial(), body);
    return this.db.tenant(async (tx) => {
      const o = await this.own(tx, id);
      const r = await tx.customRule.findFirst({ where: { id: ruleId, objectId: id } });
      if (!r) throw new NotFoundException({ code: 'RULE_NOT_FOUND', message: 'Rule not found' });
      await this.checkRule(tx, o, { conditions: input.conditions ?? [], actions: input.actions ?? [], watchField: input.watchField });
      const { conditions, actions, ...rest } = input;
      const updated = await tx.customRule.update({ where: { id: ruleId }, data: { ...rest, ...(conditions ? { conditions: conditions as unknown as Prisma.InputJsonValue } : {}), ...(actions ? { actions: actions as unknown as Prisma.InputJsonValue } : {}) } });
      await this.db.audit(tx, { entity: 'custom_object', entityId: id, action: 'custom_rule.updated', newValue: { ruleId, ...input } as Prisma.InputJsonValue });
      return updated;
    });
  }

  // ── helpers ──

  private out(o: ObjectRow) {
    const { fields, nextNumber: _n, ...rest } = o;
    return { ...rest, fields: [...fields].sort((a, b) => a.position - b.position) };
  }

  private async own(tx: Prisma.TransactionClient, id: string) {
    const o = await tx.customObject.findUnique({ where: { id }, include: { fields: true } });
    if (!o) throw new NotFoundException({ code: 'OBJECT_NOT_FOUND', message: 'Module not found' });
    return o;
  }

  private async checkScopes(tx: Prisma.TransactionClient, workspaceIds: string[], roleIds: string[]) {
    if (workspaceIds.length && (await tx.workspace.count({ where: { id: { in: workspaceIds } } })) !== new Set(workspaceIds).size) throw new BadRequestException({ code: 'INVALID_WORKSPACE', message: 'Pick business lines of this organization' });
    if (roleIds.length && (await tx.role.count({ where: { id: { in: roleIds } } })) !== new Set(roleIds).size) throw new BadRequestException({ code: 'INVALID_ROLE', message: 'Pick roles of this organization' });
  }

  private checkOptions(type: string, options: string[]) {
    if ((type === 'select' || type === 'multi_select') && !options.length) throw new BadRequestException({ code: 'OPTIONS_REQUIRED', message: 'Add the choices people can pick' });
    if (new Set(options).size !== options.length) throw new BadRequestException({ code: 'DUPLICATE_OPTION', message: 'Each choice can appear once' });
  }

  private async checkRule(tx: Prisma.TransactionClient, o: ObjectRow, r: { conditions: { field: string }[]; actions: { type: string; fieldKey?: string; userId?: string }[]; watchField?: string | null }) {
    const keys = new Set([...o.fields.filter((f) => !f.isArchived).map((f) => f.key), 'owner']);
    if (r.watchField && !keys.has(r.watchField)) throw new BadRequestException({ code: 'INVALID_FIELD', message: 'Watch a field of this module' });
    if (r.conditions.some((c) => !keys.has(c.field))) throw new BadRequestException({ code: 'INVALID_FIELD', message: 'Conditions must use fields of this module' });
    for (const a of r.actions) {
      if (a.type === 'set_field' && (!a.fieldKey || !keys.has(a.fieldKey) || a.fieldKey === 'owner')) throw new BadRequestException({ code: 'INVALID_FIELD', message: 'Pick a field to set' });
      if (a.type === 'notify_user' && (!a.userId || !(await tx.user.findFirst({ where: { id: a.userId, isActive: true } })))) throw new BadRequestException({ code: 'INVALID_USER', message: 'Pick an active person to notify' });
    }
  }

  private async retitle(tx: Prisma.TransactionClient, o: ObjectRow) {
    const fields = defs(o);
    const rows = await tx.customRecord.findMany({ where: { objectId: o.id }, select: { id: true, data: true, number: true }, take: 20_000 });
    for (const r of rows) await tx.customRecord.update({ where: { id: r.id }, data: { title: recordTitle(fields, r.data as Record<string, unknown>, o.titleFieldKey, `${o.name} #${r.number}`) } });
  }
}

/** Routes of CustomObjectsController (Express). */
export const CustomObjectsRoutes = controller({ prefix: 'api/v1/custom-objects', feature: 'svc.custom_modules', create: (get) => new CustomObjectsController(get(DbService), get(CustomService)) }, (r, c) => {
  r.get('', {}, (req) => c.list(query(req, 'all')));
  r.get('archived', { perm: ADMIN, minScope: 'ORGANIZATION' }, () => c.archived());
  r.post('', { perm: ADMIN, minScope: 'ORGANIZATION' }, (req) => c.create(req.body));
  r.patch(':id', { perm: ADMIN, minScope: 'ORGANIZATION' }, (req) => c.update(param(req, 'id'), req.body));
  r.post(':id/fields', { perm: ADMIN, minScope: 'ORGANIZATION' }, (req) => c.addField(param(req, 'id'), req.body));
  r.patch(':id/fields/:fieldId', { perm: ADMIN, minScope: 'ORGANIZATION' }, (req) => c.updateField(param(req, 'id'), param(req, 'fieldId'), req.body));
  r.get(':id/rules', { perm: ADMIN, minScope: 'ORGANIZATION' }, (req) => c.rules(param(req, 'id')));
  r.post(':id/rules', { perm: ADMIN, minScope: 'ORGANIZATION' }, (req) => c.addRule(param(req, 'id'), req.body));
  r.patch(':id/rules/:ruleId', { perm: ADMIN, minScope: 'ORGANIZATION' }, (req) => c.updateRule(param(req, 'id'), param(req, 'ruleId'), req.body));
});

/** Records of custom modules, by the module's key. */
export class CustomRecordsController {
  constructor(private db: DbService, private svc: CustomService) {}

  list(key: string, query: unknown) {
    const q = parse(ListQuery, query);
    return this.db.tenant(async (tx) => {
      const o = await this.svc.objectByKey(tx, key);
      const fields = defs(o);
      const f = q.field ? fields.find((x) => x.key === q.field) : null;
      if (q.field && !f) throw new BadRequestException({ code: 'INVALID_FIELD', message: 'Unknown field' });
      const filter: Prisma.CustomRecordWhereInput[] = [];
      if (q.q) filter.push(/^\d+$/.test(q.q) ? { OR: [{ number: Number(q.q) }, { title: { contains: q.q, mode: 'insensitive' } }] } : { title: { contains: q.q, mode: 'insensitive' } });
      if (f && q.value !== undefined) filter.push(f.type === 'multi_select' ? { data: { path: [f.key], array_contains: [q.value] } } : { data: { path: [f.key], equals: f.type === 'checkbox' ? q.value === 'true' : ['number', 'amount'].includes(f.type) ? Number(q.value) : q.value } });
      if (q.owner) filter.push({ ownerId: q.owner });
      const where: Prisma.CustomRecordWhereInput = { AND: [await this.svc.scope(tx, 'custom.record.view', o.id), ...filter] };
      const orderBy: Prisma.CustomRecordOrderByWithRelationInput = q.sort === 'number' ? { number: 'desc' } : q.sort === 'title' ? { title: 'asc' } : { updatedAt: 'desc' };
      const [rows, total] = await Promise.all([tx.customRecord.findMany({ where, orderBy, take: q.take, skip: q.skip }), tx.customRecord.count({ where })]);
      const owners = new Map((await tx.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.ownerId))] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
      return {
        object: { id: o.id, key: o.key, name: o.name, pluralName: o.pluralName, icon: o.icon, description: o.description }, fields: this.svc.fieldRows(o).filter((x) => !x.isArchived), total,
        labels: await this.svc.labels(tx, fields, rows),
        canEdit: !!auth().permissions['custom.record.edit'], canDelete: !!auth().permissions['custom.record.delete'],
        items: rows.map((r) => ({ id: r.id, number: r.number, title: r.title, ownerId: r.ownerId, ownerName: owners.get(r.ownerId) ?? null, workspaceId: r.workspaceId, data: r.data, updatedAt: r.updatedAt, createdAt: r.createdAt })),
      };
    });
  }

  export(key: string) {
    return this.db.tenant(async (tx) => {
      const o = await this.svc.objectByKey(tx, key);
      const fields = defs(o).filter((f) => !f.isArchived);
      const rows = await tx.customRecord.findMany({ where: await this.svc.scope(tx, 'custom.record.view', o.id), orderBy: { number: 'asc' }, take: 50_000 });
      const labels = await this.svc.labels(tx, fields, rows);
      const owners = new Map((await tx.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.ownerId))] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
      await this.db.audit(tx, { entity: 'custom_object', entityId: o.id, action: 'custom_records.exported', newValue: { rows: rows.length } });
      return toCsv([['Number', 'Title', ...fields.map((f) => f.label), 'Owner', 'Created'], ...rows.map((r) => [r.number, r.title, ...fields.map((f) => displayValue(f, (r.data as Record<string, unknown>)[f.key], labels)), owners.get(r.ownerId) ?? '', r.createdAt.toISOString()])]);
    });
  }

  report(key: string, query: unknown) {
    const q = parse(ReportQuery, query);
    return this.db.tenant(async (tx) => {
      const o = await this.svc.objectByKey(tx, key);
      const fields = defs(o);
      const by = q.groupBy === 'owner' ? { kind: 'owner' as const } : q.groupBy === 'month' ? { kind: 'month' as const } : { kind: 'field' as const, field: fields.find((f) => f.key === q.groupBy && ['select', 'multi_select', 'checkbox', 'date', 'user', 'text'].includes(f.type))! };
      if (by.kind === 'field' && !by.field) throw new BadRequestException({ code: 'INVALID_FIELD', message: 'Group by a pick-one, pick-several, yes/no, date, person or text field' });
      const sum = q.sum ? fields.find((f) => f.key === q.sum && (f.type === 'number' || f.type === 'amount')) : null;
      if (q.sum && !sum) throw new BadRequestException({ code: 'INVALID_FIELD', message: 'Add up a number or amount field' });
      const rows = await tx.customRecord.findMany({ where: await this.svc.scope(tx, 'custom.record.view', o.id), select: { data: true, ownerId: true, createdAt: true }, take: 50_000 });
      const groups = groupRecords(rows.map((r) => ({ ...r, data: r.data as Record<string, unknown> })), by, sum?.key);
      const names = by.kind === 'owner' || (by.kind === 'field' && by.field.type === 'user') ? new Map((await tx.user.findMany({ where: { id: { in: groups.map((g) => g.key) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name])) : null;
      return { total: rows.length, sumLabel: sum?.label ?? null, groups: groups.map((g) => ({ ...g, label: names?.get(g.key) ?? g.key })) };
    });
  }

  get(key: string, id: string) {
    return this.db.tenant(async (tx) => {
      const o = await this.svc.objectByKey(tx, key);
      const r = await tx.customRecord.findFirst({ where: { AND: [{ id }, await this.svc.scope(tx, 'custom.record.view', o.id)] } });
      if (!r) throw new NotFoundException({ code: 'RECORD_NOT_FOUND', message: 'Record not found' });
      const fields = defs(o);
      const [owner, canEdit, canDelete, history] = await Promise.all([
        tx.user.findUnique({ where: { id: r.ownerId }, select: { id: true, name: true } }),
        tx.customRecord.count({ where: { AND: [{ id }, await this.svc.scope(tx, 'custom.record.edit', o.id)] } }),
        tx.customRecord.count({ where: { AND: [{ id }, await this.svc.scope(tx, 'custom.record.delete', o.id)] } }),
        tx.auditLog.findMany({ where: { entity: 'custom_record', entityId: id }, orderBy: { id: 'desc' }, take: 30, select: { id: true, action: true, actorId: true, createdAt: true, newValue: true } }),
      ]);
      const actors = new Map((await tx.user.findMany({ where: { id: { in: history.map((h) => h.actorId).filter(Boolean) as string[] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
      return {
        object: { id: o.id, key: o.key, name: o.name, pluralName: o.pluralName, icon: o.icon }, fields: this.svc.fieldRows(o).filter((f) => !f.isArchived || (r.data as Record<string, unknown>)[f.key] !== undefined),
        record: { ...r, owner }, labels: await this.svc.labels(tx, fields, [r]), canEdit: canEdit > 0, canDelete: canDelete > 0,
        history: history.map((h) => ({ id: h.id.toString(), action: h.action, at: h.createdAt, by: h.actorId ? actors.get(h.actorId) ?? null : null, changed: Object.keys((h.newValue ?? {}) as object) })),
      };
    });
  }

  async create(key: string, body: unknown) {
    const input = parse(RecordBody, body);
    const out = await this.db.tenant(async (tx) => {
      const o = await this.svc.objectByKey(tx, key);
      const ws = input.workspaceId ?? auth().workspaceId;
      if (!ws) throw new BadRequestException({ code: 'WORKSPACE_REQUIRED', message: 'Choose a business line first' });
      if (!auth().accessibleWorkspaceIds.includes(ws) || (o.workspaceIds.length && !o.workspaceIds.includes(ws))) throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'This module is not used in that business line' });
      const ownerId = input.ownerId ?? auth().userId;
      await this.svc.checkOwner(tx, ownerId, ws);
      const fields = defs(o);
      const c = cleanRecordData(fields, input.data);
      if (Object.keys(c.errors).length) throw new BadRequestException({ code: 'INVALID_VALUES', message: Object.values(c.errors)[0], details: { errors: c.errors } });
      await this.svc.checkLinks(tx, fields, c.links, c.data, {});
      const n = (await tx.customObject.update({ where: { id: o.id }, data: { nextNumber: { increment: 1 } }, select: { nextNumber: true } })).nextNumber - 1;
      const r = await tx.customRecord.create({ data: { tenantId: tenantId(), objectId: o.id, workspaceId: ws, ownerId, number: n, title: recordTitle(fields, c.data, o.titleFieldKey, `${o.name} #${n}`), data: c.data as Prisma.InputJsonValue, createdById: auth().userId } });
      await this.svc.syncLinks(tx, tenantId(), r.id, c.links);
      await this.db.audit(tx, { workspaceId: ws, entity: 'custom_record', entityId: r.id, action: 'custom_record.created', newValue: { object: o.key, number: n, ...c.data } as Prisma.InputJsonValue });
      await emitEvent(tx, tenantId(), ws, 'record.created', { objectKey: o.key, recordId: r.id, number: n, title: r.title, ownerId });
      return { r, objectId: o.id };
    });
    await this.svc.runRules(out.objectId, out.r.id, 'created', Object.keys(out.r.data as object));
    return out.r;
  }

  async update(key: string, id: string, body: unknown) {
    const input = parse(RecordBody, body);
    const out = await this.db.tenant(async (tx) => {
      const o = await this.svc.objectByKey(tx, key);
      const r = await tx.customRecord.findFirst({ where: { AND: [{ id }, await this.svc.scope(tx, 'custom.record.edit', o.id)] } });
      if (!r) throw new NotFoundException({ code: 'RECORD_NOT_FOUND', message: 'Record not found' });
      if (input.workspaceId && input.workspaceId !== r.workspaceId) throw new BadRequestException({ code: 'WORKSPACE_FIXED', message: 'A record stays in its business line' });
      if (input.ownerId && input.ownerId !== r.ownerId) await this.svc.checkOwner(tx, input.ownerId, r.workspaceId);
      const before = (r.data ?? {}) as Record<string, unknown>;
      const fields = defs(o);
      const c = cleanRecordData(fields, input.data, before);
      if (Object.keys(c.errors).length) throw new BadRequestException({ code: 'INVALID_VALUES', message: Object.values(c.errors)[0], details: { errors: c.errors } });
      await this.svc.checkLinks(tx, fields, c.links, c.data, before);
      const changed = [...new Set([...Object.keys(before), ...Object.keys(c.data)])].filter((k) => JSON.stringify(before[k]) !== JSON.stringify(c.data[k]));
      if (input.ownerId && input.ownerId !== r.ownerId) changed.push('owner');
      if (!changed.length) return { r, objectId: o.id, changed };
      const updated = await tx.customRecord.update({ where: { id }, data: { data: c.data as Prisma.InputJsonValue, title: recordTitle(fields, c.data, o.titleFieldKey, `${o.name} #${r.number}`), ...(input.ownerId ? { ownerId: input.ownerId } : {}) } });
      await this.svc.syncLinks(tx, tenantId(), id, c.links);
      await this.db.audit(tx, { workspaceId: r.workspaceId, entity: 'custom_record', entityId: id, action: 'custom_record.updated', oldValue: Object.fromEntries(changed.map((k) => [k, k === 'owner' ? r.ownerId : before[k] ?? null])) as Prisma.InputJsonValue, newValue: Object.fromEntries(changed.map((k) => [k, k === 'owner' ? input.ownerId : c.data[k] ?? null])) as Prisma.InputJsonValue });
      await emitEvent(tx, tenantId(), r.workspaceId, 'record.updated', { objectKey: o.key, recordId: id, number: r.number, title: updated.title, changed });
      return { r: updated, objectId: o.id, changed };
    });
    if (out.changed.length) await this.svc.runRules(out.objectId, out.r.id, 'updated', out.changed);
    return out.r;
  }

  /** Removed records drop out of lists, links and reports; the audit log keeps what they held. */
  remove(key: string, id: string) {
    return this.db.tenant(async (tx) => {
      const o = await this.svc.objectByKey(tx, key);
      const r = await tx.customRecord.findFirst({ where: { AND: [{ id }, await this.svc.scope(tx, 'custom.record.delete', o.id)] } });
      if (!r) throw new NotFoundException({ code: 'RECORD_NOT_FOUND', message: 'Record not found' });
      await tx.customRecord.update({ where: { id }, data: { deletedAt: new Date(), deletedById: auth().userId } });
      await tx.customRecordLink.deleteMany({ where: { recordId: id } });
      await this.db.audit(tx, { workspaceId: r.workspaceId, entity: 'custom_record', entityId: id, action: 'custom_record.deleted', oldValue: { object: o.key, number: r.number, ...(r.data as object) } as Prisma.InputJsonValue });
      return { ok: true };
    });
  }
}

/** Routes of CustomRecordsController (Express). */
export const CustomRecordsRoutes = controller({ prefix: 'api/v1/records', feature: 'svc.custom_modules', create: (get) => new CustomRecordsController(get(DbService), get(CustomService)) }, (r, c) => {
  r.get(':key', { perm: 'custom.record.view' }, (req) => c.list(param(req, 'key'), query(req)));
  r.get(':key/export', { perm: 'custom.record.view', headers: { 'Content-Type': 'text/csv; charset=utf-8' } }, (req) => c.export(param(req, 'key')));
  r.get(':key/report', { perm: 'custom.record.view' }, (req) => c.report(param(req, 'key'), query(req)));
  r.get(':key/:id', { perm: 'custom.record.view' }, (req) => c.get(param(req, 'key'), param(req, 'id')));
  r.post(':key', { perm: 'custom.record.edit' }, (req) => c.create(param(req, 'key'), req.body));
  r.patch(':key/:id', { perm: 'custom.record.edit' }, (req) => c.update(param(req, 'key'), param(req, 'id'), req.body));
  r.post(':key/:id/delete', { perm: 'custom.record.delete', status: 200 }, (req) => c.remove(param(req, 'key'), param(req, 'id')));
});

/** What points at a lead, a customer or a record: records of the modules this person can see. */
export class RelatedRecordsController {
  constructor(private db: DbService, private svc: CustomService) {}

  related(kind: string, id: string) {
    if (!['lead', 'customer', 'record'].includes(kind)) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
    return this.db.tenant(async (tx) => {
      const seen = kind === 'lead'
        ? !!auth().permissions['crm.lead.view'] && !!(await tx.lead.findFirst({ where: { AND: [{ id }, await scopeFilter(tx, 'crm.lead.view')] }, select: { id: true } }))
        : kind === 'customer'
          ? !!auth().permissions['crm.customer.view'] && !!(await tx.customer.findFirst({ where: { id, ...(auth().permissions['crm.customer.view'] === 'ORGANIZATION' && !auth().workspaceId ? {} : { leads: { some: await scopeFilter(tx, 'crm.customer.view') } }) }, select: { id: true } }))
          : !!(await tx.customRecord.findFirst({ where: { AND: [{ id }, await this.svc.scope(tx, 'custom.record.view')] }, select: { id: true } }));
      if (!seen) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
      const objects = await this.svc.visibleObjects(tx);
      const links = await tx.customRecordLink.findMany({ where: { kind, targetId: id }, take: 2000 });
      if (!links.length || !objects.length) return [];
      const rows = await tx.customRecord.findMany({ where: { AND: [{ id: { in: links.map((l) => l.recordId) }, objectId: { in: objects.map((o) => o.id) } }, await this.svc.scope(tx, 'custom.record.view')] }, orderBy: { updatedAt: 'desc' } });
      return objects.map((o) => ({
        object: { key: o.key, name: o.name, pluralName: o.pluralName, icon: o.icon },
        records: rows.filter((r) => r.objectId === o.id).map((r) => ({ id: r.id, number: r.number, title: r.title, via: links.filter((l) => l.recordId === r.id).map((l) => o.fields.find((f) => f.key === l.fieldKey)?.label ?? l.fieldKey) })),
      })).filter((g) => g.records.length);
    });
  }
}

/** Routes of RelatedRecordsController (Express). */
export const RelatedRecordsRoutes = controller({ prefix: 'api/v1/related', feature: 'svc.custom_modules', create: (get) => new RelatedRecordsController(get(DbService), get(CustomService)) }, (r, c) => {
  r.get(':kind/:id', { perm: 'custom.record.view' }, (req) => c.related(param(req, 'kind'), param(req, 'id')));
});
