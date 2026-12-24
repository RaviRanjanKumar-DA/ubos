import { ConflictException, HttpException } from '../http/exceptions';
import { z } from 'zod';
import { Prisma } from '@ubos/database';
import type { Tx } from '@ubos/database';
import { cellToFieldValue, GRID_MAX_EDITS, matchOption, normalizeMobile, validateCustomFields } from '@ubos/shared';
import { DbService } from '../common/db.service';
import { auth } from '../common/context';
import { parse } from '../common/errors';
import { customerScope, scopeFilter } from '../common/scope';
import { fieldAccess, type FieldAccess } from '../common/field-access';
import { activity, applyStageChange, eligibleOwners } from '../common/lead-ops';
import { queueRescore } from '../common/lead-rules';
import { controller } from '../http/router';

/**
 * Spreadsheet view (slice 5.14). Rows come from the normal lead and customer lists (same filters, scope and masking);
 * this controller describes the columns a person may edit and saves many cell edits at once.
 * Every cell goes through the same rules as the lead page: data scope, permissions, field-level security,
 * custom-field validation, stage rules, status lists, eligible owners, unique mobile numbers.
 */
const CellValue = z.union([z.string().max(4000), z.number(), z.boolean(), z.array(z.string().max(200)).max(50), z.null()]);
const Edits = z.object({
  edits: z.array(z.object({ id: z.string().uuid(), field: z.string().min(2).max(80), value: CellValue })).min(1).max(GRID_MAX_EDITS),
});
type Edit = z.infer<typeof Edits>['edits'][number];
type CellResult = { id: string; field: string; ok: boolean; value?: unknown; error?: string };

export interface GridColumn {
  key: string; label: string; type: string; editable: boolean; why?: string;
  options?: { value: string; label: string; pipelineId?: string }[];
}

const CUSTOMER_FIELDS = ['name', 'mobile', 'email', 'city'] as const;
type CustomerField = (typeof CUSTOMER_FIELDS)[number];

class CellError extends Error {}
const fail = (m: string) => { throw new CellError(m); };

export class GridController {
  constructor(private db: DbService) {}

  /** Columns of the lead grid for the selected business line, with what this person may change. */
  leadColumns() {
    const a = auth();
    return this.db.tenant(async (tx) => {
      const fa = await fieldAccess(tx);
      const canLead = !!a.permissions['crm.lead.update'];
      const canCustomer = canLead && !!a.permissions['crm.customer.update'];
      const canAssign = !!a.permissions['crm.lead.assign'];
      const noCustomer = 'Needs permission to change customers';
      const locked = (f: string) => (fa.of(f) !== 'editable' ? 'Your role cannot change this field' : undefined);
      const contactCol = (key: 'mobile' | 'email', label: string): GridColumn | null => {
        if (fa.of(key) === 'hidden') return null;
        const why = !canCustomer ? noCustomer : locked(key);
        return { key, label, type: key === 'mobile' ? 'phone' : 'email', editable: !why, why };
      };
      const ws = a.workspaceId;
      const [pipelines, opts, owners, defs] = ws
        ? await Promise.all([
          tx.pipeline.findMany({ where: { workspaceId: ws }, orderBy: { position: 'asc' }, include: { stages: { orderBy: { position: 'asc' } } } }),
          tx.workspaceOption.findMany({ where: { workspaceId: ws, isArchived: false }, orderBy: { position: 'asc' } }),
          eligibleOwners(tx, ws),
          tx.leadField.findMany({ where: { workspaceId: ws, isArchived: false }, orderBy: { position: 'asc' } }),
        ])
        : [[], [], [], []];
      const needWs = 'Choose one business line to change this column';
      const cols: (GridColumn | null)[] = [
        { key: 'customerCode', label: 'Customer ID', type: 'text', editable: false, why: 'Given by UBOS' },
        { key: 'name', label: 'Name', type: 'text', editable: canCustomer, why: canCustomer ? undefined : noCustomer },
        contactCol('mobile', 'Mobile'),
        contactCol('email', 'Email'),
        { key: 'city', label: 'City', type: 'text', editable: canCustomer, why: canCustomer ? undefined : noCustomer },
        {
          key: 'stageId', label: 'Stage', type: 'stage', editable: canLead && !!ws, why: !canLead ? 'Needs permission to update leads' : !ws ? needWs : undefined,
          options: pipelines.flatMap((p) => p.stages.map((s) => ({ value: s.id, label: s.name, pipelineId: p.id }))),
        },
        {
          key: 'status', label: 'Status', type: 'dropdown', editable: canLead && !!ws, why: !canLead ? 'Needs permission to update leads' : !ws ? needWs : undefined,
          options: opts.filter((o) => o.kind === 'lead_status').map((o) => ({ value: o.value, label: o.label })),
        },
        {
          key: 'ownerId', label: 'Owner', type: 'person', editable: canAssign && !!ws, why: !canAssign ? 'Needs permission to assign leads' : !ws ? needWs : undefined,
          options: owners.map((u) => ({ value: u.id, label: u.name })),
        },
        { key: 'source', label: 'Source', type: 'text', editable: false, why: 'Where the lead came from is kept as it arrived' },
        { key: 'score', label: 'Score', type: 'number', editable: false, why: 'Worked out by the lead score rules' },
        { key: 'nextFollowUpAt', label: 'Next follow-up', type: 'datetime', editable: false, why: 'Set follow-ups on the lead page' },
        { key: 'lastActivityAt', label: 'Last worked', type: 'datetime', editable: false },
        { key: 'createdAt', label: 'Created', type: 'datetime', editable: false },
        { key: 'workspace', label: 'Business line', type: 'text', editable: false },
        ...defs.filter((d) => fa.of(`cf:${d.key}`) !== 'hidden').map((d): GridColumn => {
          const why = !canLead ? 'Needs permission to update leads' : locked(`cf:${d.key}`);
          return { key: `cf:${d.key}`, label: d.label, type: d.type, editable: !why, why, options: d.options.map((o) => ({ value: o, label: o })) };
        }),
      ];
      return { workspaceId: ws ?? null, columns: cols.filter(Boolean) as GridColumn[] };
    });
  }

  /** Saves many lead cells. Each lead's cells are saved together; a refused cell never stops the others. */
  async leadCells(body: unknown) {
    const { edits } = parse(Edits, body);
    const byLead = this.group(edits);
    const results: CellResult[] = [];
    for (const [id, cells] of byLead) {
      try {
        const done = await this.db.tenant((tx) => this.saveLead(tx, id, cells));
        results.push(...done);
      } catch (e) {
        const error = e instanceof CellError || e instanceof HttpException ? this.message(e) : 'Could not save';
        results.push(...cells.map((c) => ({ id, field: c.field, ok: false, error })));
      }
    }
    await this.summaryAudit('lead', results);
    return this.summary(results);
  }

  /** Columns of the customer grid. */
  customerColumns() {
    const a = auth();
    return this.db.tenant(async (tx) => {
      const fa = await fieldAccess(tx);
      const can = !!a.permissions['crm.customer.update'];
      const why = (f?: string) => (!can ? 'Needs permission to change customers' : f && fa.of(f) !== 'editable' ? 'Your role cannot change this field' : undefined);
      const cols: (GridColumn | null)[] = [
        { key: 'code', label: 'Customer ID', type: 'text', editable: false, why: 'Given by UBOS' },
        { key: 'name', label: 'Name', type: 'text', editable: can, why: why() },
        fa.of('mobile') === 'hidden' ? null : { key: 'mobile', label: 'Mobile', type: 'phone', editable: !why('mobile'), why: why('mobile') },
        fa.of('email') === 'hidden' ? null : { key: 'email', label: 'Email', type: 'email', editable: !why('email'), why: why('email') },
        { key: 'city', label: 'City', type: 'text', editable: can, why: why() },
        { key: 'workspaces', label: 'Business lines', type: 'text', editable: false },
        { key: 'leadCount', label: 'Leads', type: 'number', editable: false },
        { key: 'primaryRm', label: 'Primary RM', type: 'text', editable: false, why: 'Set by the first lead owner' },
        { key: 'lastActivityAt', label: 'Last lead', type: 'datetime', editable: false },
      ];
      return { columns: cols.filter(Boolean) as GridColumn[] };
    });
  }

  async customerCells(body: unknown) {
    const { edits } = parse(Edits, body);
    const results: CellResult[] = [];
    for (const [id, cells] of this.group(edits)) {
      try {
        results.push(...await this.db.tenant(async (tx) => {
          const visible = await this.customerVisible(tx);
          const c = await tx.customer.findFirst({ where: { AND: [visible, { id }] } });
          if (!c) fail('Customer not found or not in your access');
          return this.saveCustomer(tx, c!.id, cells, await fieldAccess(tx));
        }));
      } catch (e) {
        const error = e instanceof CellError || e instanceof HttpException ? this.message(e) : 'Could not save';
        results.push(...cells.map((c) => ({ id, field: c.field, ok: false, error })));
      }
    }
    await this.summaryAudit('customer', results);
    return this.summary(results);
  }

  // ── saving ──

  private async saveLead(tx: Tx, id: string, cells: Edit[]): Promise<CellResult[]> {
    const a = auth();
    const lead = await tx.lead.findFirst({ where: { AND: [await scopeFilter(tx, 'crm.lead.view'), { id }] } });
    if (!lead) fail('Lead not found or not in your access');
    const fa = await fieldAccess(tx);
    const out: CellResult[] = [];
    const run = async (c: Edit, fn: () => Promise<unknown>) => {
      try { out.push({ id, field: c.field, ok: true, value: await fn() }); }
      catch (e) { if (e instanceof CellError || e instanceof HttpException) out.push({ id, field: c.field, ok: false, error: this.message(e) }); else throw e; }
    };
    const inScope = async (perm: 'crm.lead.update' | 'crm.lead.assign') => {
      if (!a.permissions[perm]) fail(perm === 'crm.lead.assign' ? 'You cannot assign leads' : 'You cannot update leads');
      if (!(await tx.lead.count({ where: { AND: [await scopeFilter(tx, perm), { id }] } }))) fail('This lead is not in the leads you may change');
    };

    // Custom fields of one lead are checked and saved together, as on the lead page.
    const cf = cells.filter((c) => c.field.startsWith('cf:'));
    if (cf.length) {
      const defs = await tx.leadField.findMany({ where: { workspaceId: lead!.workspaceId } });
      const changes: Record<string, unknown> = {};
      const okCells: Edit[] = [];
      for (const c of cf) {
        await run(c, async () => {
          await inScope('crm.lead.update');
          const key = c.field.slice(3);
          const def = defs.find((d) => d.key === key && !d.isArchived);
          if (!def) fail('No such field in this business line');
          if (fa.of(c.field) !== 'editable') fail('Your role cannot change this field');
          let value: unknown = c.value;
          if (typeof c.value === 'string') {
            const r = cellToFieldValue(def!, c.value);
            if ('error' in r) fail(r.error);
            value = (r as { value: unknown }).value;
          }
          const { values, errors } = validateCustomFields([def!], { [key]: value }, { partial: true });
          if (errors[key]) fail(errors[key]);
          changes[key] = values[key];
          okCells.push(c);
          return values[key];
        });
      }
      if (Object.keys(changes).length) {
        const before = (lead!.customFields ?? {}) as Record<string, unknown>;
        const merged = { ...before, ...changes } as Prisma.InputJsonObject;
        const updated = await tx.lead.update({ where: { id }, data: { customFields: merged } });
        await queueRescore(tx, updated);
        await this.db.audit(tx, {
          workspaceId: lead!.workspaceId, entity: 'lead', entityId: id, action: 'lead.fields_changed',
          oldValue: Object.fromEntries(Object.keys(changes).map((k) => [k, before[k] ?? null])), newValue: { ...changes, via: 'grid' } as Prisma.InputJsonObject,
        });
      }
    }

    for (const c of cells.filter((x) => !x.field.startsWith('cf:'))) {
      await run(c, async () => {
        const text = c.value === null ? '' : String(c.value).trim();
        switch (c.field) {
          case 'name': case 'mobile': case 'email': case 'city': {
            if (!a.permissions['crm.customer.update']) fail('You cannot change customers');
            await inScope('crm.lead.update');
            const r = await this.saveCustomer(tx, lead!.customerId, [c], fa);
            if (!r[0].ok) fail(r[0].error!);
            return r[0].value;
          }
          case 'status': {
            await inScope('crm.lead.update');
            const opts = await tx.workspaceOption.findMany({ where: { workspaceId: lead!.workspaceId, kind: 'lead_status', isArchived: false } });
            const status = matchOption(opts, text);
            if (status === undefined) fail(`"${text}" is not a status of this business line`);
            const fresh = await tx.lead.findUniqueOrThrow({ where: { id } });
            if (fresh.status !== status) {
              await tx.lead.update({ where: { id }, data: { status } });
              await queueRescore(tx, fresh);
              await tx.leadActivity.create({ data: activity(fresh, a.userId, { type: 'status', data: { from: fresh.status, to: status ?? null } }) });
            }
            return status;
          }
          case 'stageId': {
            await inScope('crm.lead.update');
            if (!text) fail('Every lead needs a stage');
            const stages = await tx.leadStage.findMany({ where: { pipelineId: lead!.pipelineId } });
            const stage = stages.find((s) => s.id === text) ?? stages.find((s) => s.name.toLowerCase() === text.toLowerCase());
            if (!stage) fail(`"${text}" is not a stage of this lead's pipeline`);
            const fresh = await tx.lead.findUniqueOrThrow({ where: { id } });
            if (fresh.stageId === stage!.id) return stage!.id;
            if (stage!.isLost) fail('Mark a lead lost from the lead page, where you choose the reason');
            const old = stages.find((s) => s.id === fresh.stageId);
            const refused = await applyStageChange(tx, fresh, stage!, a.userId);
            if (refused) fail(refused);
            await this.db.audit(tx, { workspaceId: fresh.workspaceId, entity: 'lead', entityId: id, action: 'lead.stage_changed', oldValue: { stage: old?.name }, newValue: { stage: stage!.name, via: 'grid' } });
            return stage!.id;
          }
          case 'ownerId': {
            await inScope('crm.lead.assign');
            const owners = (await eligibleOwners(tx, lead!.workspaceId)).map((u) => ({ value: u.id, label: u.name, email: u.email }));
            if (!text) fail('Every lead needs an owner');
            const owner = owners.find((o) => o.value === text || o.label.toLowerCase() === text.toLowerCase() || o.email.toLowerCase() === text.toLowerCase());
            if (!owner) fail('That person does not work leads in this business line');
            const fresh = await tx.lead.findUniqueOrThrow({ where: { id } });
            await tx.customer.updateMany({ where: { id: fresh.customerId, primaryRmId: null }, data: { primaryRmId: owner!.value } });
            if (fresh.ownerId !== owner!.value) {
              await tx.lead.update({ where: { id }, data: { ownerId: owner!.value, assignedAt: new Date() } });
              await tx.followUp.updateMany({ where: { leadId: id, doneAt: null, userId: fresh.ownerId ?? undefined }, data: { userId: owner!.value } });
              await tx.leadActivity.create({ data: activity(fresh, a.userId, { type: 'assignment', data: { from: fresh.ownerId, to: owner!.value } }) });
            }
            return owner!.value;
          }
          default:
            fail('This column cannot be changed here');
        }
      });
    }
    return out;
  }

  /** Customer cells: same checks as the customer page (valid and unique mobile, valid email). */
  private async saveCustomer(tx: Tx, id: string, cells: Edit[], fa: FieldAccess): Promise<CellResult[]> {
    const out: CellResult[] = [];
    for (const c of cells) {
      try {
        const field = c.field as CustomerField;
        if (!CUSTOMER_FIELDS.includes(field)) fail('This column cannot be changed here');
        if ((field === 'mobile' || field === 'email') && fa.of(field) !== 'editable') fail('Your role cannot change this field');
        const cur = await tx.customer.findUniqueOrThrow({ where: { id } });
        const text = c.value === null ? '' : String(c.value).trim();
        let value: string | null = text || null;
        if (field === 'name') { if (text.length < 2 || text.length > 120) fail('Name must be 2 to 120 characters'); }
        if (field === 'city') { if (text.length > 80) fail('City is too long'); }
        if (field === 'email') {
          value = text.toLowerCase() || null;
          if (value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) fail(`"${text}" is not a valid email`);
        }
        if (field === 'mobile') {
          if (!text) fail('Mobile cannot be empty');
          value = normalizeMobile(text);
          if (!value) fail(`"${text}" is not a valid mobile number`);
          const other = await tx.customer.findFirst({ where: { mergedIntoId: null, id: { not: id }, OR: [{ mobile: value! }, { alternateMobiles: { has: value! } }] }, select: { code: true } });
          if (other) throw new ConflictException({ code: 'MOBILE_BELONGS_TO_OTHER', message: `This number is already on customer ${other.code}. Merge the two records instead.` });
        }
        if ((cur[field] ?? null) !== value) {
          await tx.customer.update({ where: { id }, data: { [field]: value } });
          await this.db.audit(tx, { entity: 'customer', entityId: id, action: 'customer.updated', oldValue: { [field]: cur[field] ?? null }, newValue: { [field]: value, via: 'grid' } });
        }
        out.push({ id, field: c.field, ok: true, value });
      } catch (e) {
        if (e instanceof CellError || e instanceof HttpException) out.push({ id, field: c.field, ok: false, error: this.message(e) });
        else throw e;
      }
    }
    return out;
  }

  // ── helpers ──

  private group(edits: Edit[]) {
    const m = new Map<string, Edit[]>();
    for (const e of edits) {
      const list = m.get(e.id) ?? [];
      const same = list.findIndex((x) => x.field === e.field);
      if (same >= 0) list[same] = e; else list.push(e); // the last value pasted into a cell wins
      m.set(e.id, list);
    }
    return m;
  }

  private async customerVisible(tx: Tx): Promise<Prisma.CustomerWhereInput> {
    const base = { mergedIntoId: null };
    if (auth().permissions['crm.customer.update'] === 'ORGANIZATION' && !auth().workspaceId) return base;
    return { ...base, ...(await customerScope(tx, 'crm.customer.update')) };
  }

  private message(e: unknown) {
    if (e instanceof HttpException) {
      const r = e.getResponse() as { message?: string } | string;
      return typeof r === 'string' ? r : r.message ?? e.message;
    }
    return (e as Error).message;
  }

  private summary(results: CellResult[]) {
    return { saved: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results };
  }

  private async summaryAudit(entity: 'lead' | 'customer', results: CellResult[]) {
    if (results.length < 2) return; // single cells are already audited field by field
    await this.db.tenant((tx) => this.db.audit(tx, {
      entity, entityId: 'grid', action: `${entity}.grid_edit`,
      newValue: { cells: results.length, saved: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, rows: new Set(results.map((r) => r.id)).size },
    }));
  }
}

/** Routes of GridController (Express). */
export const GridRoutes = controller({ prefix: 'api/v1/grid', feature: 'module.crm', create: (get) => new GridController(get(DbService)) }, (r, c) => {
  r.get('leads/columns', { perm: 'crm.lead.view' }, () => c.leadColumns());
  r.post('leads/cells', { perm: 'crm.lead.view', status: 200 }, (req) => c.leadCells(req.body));
  r.get('customers/columns', { perm: 'crm.customer.view' }, () => c.customerColumns());
  r.post('customers/cells', { perm: 'crm.customer.update', status: 200 }, (req) => c.customerCells(req.body));
});
