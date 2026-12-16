import { z } from 'zod';
import type { Prisma, Tx } from '@ubos/database';
import type { McpScope, PermissionKey } from '@ubos/shared';
import type { AuthInfo } from '../../common/context';
import type { DbService } from '../../common/db.service';
import { inWorkspace, perWorkspace } from '../../common/per-workspace';
import { scopeFilter, ticketScope } from '../../common/scope';
import { fieldAccess, maskMobile, type FieldAccess } from '../../common/field-access';
import { intakeLead } from '../../common/lead-intake';
import { activity, addLeadFollowUp, applyStageChange } from '../../common/lead-ops';
import { webBase } from '../connected/providers';

/** A tool error the assistant should read and explain (not a protocol error). */
export class ToolError extends Error {}

export interface Ctx { db: DbService; tx: Tx; base: AuthInfo; tenantId: string; client: string; via?: 'ai_assistant' | 'browser_extension' | 'ai_agent' }
interface Tool {
  name: string; title: string; description: string; scope: McpScope; input: z.ZodTypeAny; schema: Record<string, unknown>;
  annotations: { readOnlyHint: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint: false };
  run(c: Ctx, args: never): Promise<unknown>;
}

const uuid = z.string().uuid();
const ist = (d: Date | null | undefined) => (d ? d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : null);
const leadUrl = (id: string) => `${webBase()}/app/leads/${id}`;
const str = (description: string, extra: Record<string, unknown> = {}) => ({ type: 'string', description, ...extra });

function contact(fa: FieldAccess, mobile: string | null, email: string | null) {
  const m = fa.of('mobile'), e = fa.of('email');
  return { mobile: m === 'hidden' ? undefined : m === 'masked' ? maskMobile(mobile) : mobile, email: e === 'hidden' ? undefined : e === 'masked' ? (email ? email.replace(/^(.).*(@.*)$/, '$1•••$2') : null) : email };
}

/** Lead filters for every business line where the person may do `perm`, each with that line's field rules. */
async function leadScopes(c: Ctx, perm: PermissionKey) {
  return perWorkspace(c.base, perm, async (ws) => ({ ws, where: await scopeFilter(c.tx, perm), fa: await fieldAccess(c.tx) }));
}

async function findLead(c: Ctx, id: string, perm: PermissionKey) {
  const scopes = await leadScopes(c, perm);
  for (const s of scopes) {
    const l = await c.tx.lead.findFirst({ where: { AND: [s.where, { id }] } });
    if (l) return { lead: l, fa: s.fa };
  }
  throw new ToolError(perm === 'crm.lead.view' ? 'Lead not found, or you cannot see it.' : 'Lead not found, or you cannot change it.');
}

async function names(tx: Tx, userIds: (string | null)[], stageIds: string[], wsIds: string[]) {
  const [u, s, w] = await Promise.all([
    tx.user.findMany({ where: { id: { in: userIds.filter(Boolean) as string[] } }, select: { id: true, name: true } }),
    tx.leadStage.findMany({ where: { id: { in: stageIds } }, select: { id: true, name: true } }),
    tx.workspace.findMany({ where: { id: { in: wsIds } }, select: { id: true, name: true } }),
  ]);
  const m = (rows: { id: string; name: string }[]) => new Map(rows.map((r) => [r.id, r.name]));
  return { user: m(u), stage: m(s), ws: m(w) };
}

async function audit(c: Ctx, workspaceId: string | null, entity: string, entityId: string, action: string, newValue: Record<string, unknown>) {
  if (c.via === 'browser_extension') action = action.replace(/_by_assistant$/, '_by_extension');
  if (c.via === 'ai_agent') action = action.replace(/_by_assistant$/, '_by_agent');
  await c.db.audit(c.tx, { workspaceId, entity, entityId, action, newValue: { ...newValue, via: c.via ?? 'ai_assistant', client: c.client } });
}

const T = <I extends z.ZodTypeAny>(t: Omit<Tool, 'input' | 'run'> & { input: I; run(c: Ctx, args: z.infer<I>): Promise<unknown> }) => t as unknown as Tool;
const RO = { readOnlyHint: true, openWorldHint: false } as const;

export const TOOLS: Tool[] = [
  T({
    name: 'list_business_lines', title: 'List business lines', scope: 'ubos.read', annotations: RO,
    description: 'Lists the business lines (workspaces) you can open in UBOS and what you may do in each. Use the ids with other tools.',
    input: z.object({}).strict(), schema: { type: 'object', properties: {}, additionalProperties: false },
    async run(c) {
      const ws = await c.tx.workspace.findMany({ where: { id: { in: c.base.accessibleWorkspaceIds }, isArchived: false }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
      const out = [];
      for (const w of ws) {
        const can = await inWorkspace(c.base, w.id, 'crm.lead.view', async () => true);
        const create = await inWorkspace(c.base, w.id, 'crm.lead.create', async () => true);
        const update = await inWorkspace(c.base, w.id, 'crm.lead.update', async () => true);
        out.push({ id: w.id, name: w.name, canViewLeads: !!can, canCreateLeads: !!create, canUpdateLeads: !!update });
      }
      return { businessLines: out };
    },
  }),
  T({
    name: 'list_stages', title: 'List pipeline stages', scope: 'ubos.read', annotations: RO,
    description: 'Lists the sales pipeline stages of a business line, in order.',
    input: z.object({ businessLineId: uuid }).strict(), schema: { type: 'object', properties: { businessLineId: str('Business line id from list_business_lines') }, required: ['businessLineId'], additionalProperties: false },
    async run(c, a) {
      const r = await inWorkspace(c.base, a.businessLineId, 'crm.lead.view', async () => {
        const pipes = await c.tx.pipeline.findMany({ where: { workspaceId: a.businessLineId }, orderBy: { position: 'asc' }, select: { id: true, name: true } });
        const stages = await c.tx.leadStage.findMany({ where: { pipelineId: { in: pipes.map((p) => p.id) } }, orderBy: { position: 'asc' }, select: { name: true, isWon: true, isLost: true, pipelineId: true } });
        return stages.map((st) => ({ ...st, pipeline: { name: pipes.find((p) => p.id === st.pipelineId)?.name ?? '' } }));
      });
      if (!r) throw new ToolError('You cannot see leads in that business line.');
      return { stages: r.map((s) => ({ name: s.name, pipeline: s.pipeline.name, won: s.isWon, lost: s.isLost })) };
    },
  }),
  T({
    name: 'search_leads', title: 'Search leads', scope: 'ubos.read', annotations: RO,
    description: 'Finds leads you can see by customer name, mobile, email or customer code, optionally in one business line or stage. Newest activity first.',
    input: z.object({ query: z.string().trim().max(100).optional(), businessLineId: uuid.optional(), stage: z.string().trim().max(60).optional(), mineOnly: z.boolean().optional(), limit: z.number().int().min(1).max(25).default(10) }).strict(),
    schema: { type: 'object', properties: { query: str('Name, mobile, email or customer code (optional)'), businessLineId: str('Only this business line (optional)'), stage: str('Only leads in a stage with this name (optional)'), mineOnly: { type: 'boolean', description: 'Only leads you own' }, limit: { type: 'integer', minimum: 1, maximum: 25, default: 10 } }, additionalProperties: false },
    async run(c, a) {
      const scopes = (await leadScopes(c, 'crm.lead.view')).filter((s) => !a.businessLineId || s.ws === a.businessLineId);
      if (!scopes.length) throw new ToolError('You cannot see leads there.');
      const q = a.query, digits = /^[+\d\s().-]+$/.test(q ?? '') ? (q ?? '').replace(/\D/g, '') : ''; // only a phone-like query searches mobiles
      const filter: Prisma.LeadWhereInput[] = [];
      if (q) filter.push({ customer: { OR: [{ name: { contains: q, mode: 'insensitive' } }, { code: { equals: q.toUpperCase() } }, { email: { equals: q.toLowerCase() } }, ...(digits.length >= 5 ? [{ mobile: { contains: digits } }] : [])] } });
      if (a.stage) filter.push({ stageId: { in: (await c.tx.leadStage.findMany({ where: { name: { equals: a.stage, mode: 'insensitive' } }, select: { id: true } })).map((x) => x.id) } });
      if (a.mineOnly) filter.push({ ownerId: c.base.userId });
      const rows = await c.tx.lead.findMany({ where: { AND: [{ OR: scopes.map((s) => s.where) }, ...filter] }, orderBy: { updatedAt: 'desc' }, take: a.limit, include: { customer: { select: { name: true, code: true, mobile: true, email: true } } } });
      const n = await names(c.tx, rows.map((r) => r.ownerId), rows.map((r) => r.stageId), rows.map((r) => r.workspaceId));
      const fa = new Map(scopes.map((s) => [s.ws, s.fa]));
      return {
        count: rows.length,
        leads: rows.map((l) => ({ id: l.id, name: l.customer.name, customerCode: l.customer.code, ...contact(fa.get(l.workspaceId)!, l.customer.mobile, l.customer.email), businessLine: n.ws.get(l.workspaceId), stage: n.stage.get(l.stageId), status: l.status, owner: l.ownerId ? n.user.get(l.ownerId) ?? null : null, source: l.source, nextFollowUp: ist(l.nextFollowUpAt), updated: ist(l.updatedAt), url: leadUrl(l.id) })),
      };
    },
  }),
  T({
    name: 'get_lead', title: 'Get a lead', scope: 'ubos.read', annotations: RO,
    description: 'Shows one lead: contact (as your role allows), stage, owner, custom fields, open follow-ups and the latest activity (remarks, calls, stage changes).',
    input: z.object({ leadId: uuid }).strict(), schema: { type: 'object', properties: { leadId: str('Lead id from search_leads') }, required: ['leadId'], additionalProperties: false },
    async run(c, a) {
      const { lead, fa } = await findLead(c, a.leadId, 'crm.lead.view');
      const [customer, acts, follow] = await Promise.all([
        c.tx.customer.findUniqueOrThrow({ where: { id: lead.customerId }, select: { name: true, code: true, mobile: true, email: true, city: true, company: true } }),
        c.tx.leadActivity.findMany({ where: { leadId: lead.id }, orderBy: { createdAt: 'desc' }, take: 10, select: { type: true, remark: true, disposition: true, createdAt: true, userId: true } }),
        c.tx.followUp.findMany({ where: { leadId: lead.id, doneAt: null }, orderBy: { dueAt: 'asc' }, take: 5, select: { dueAt: true, note: true } }),
      ]);
      const n = await names(c.tx, [lead.ownerId, ...acts.map((x) => x.userId)], [lead.stageId], [lead.workspaceId]);
      const cf = Object.fromEntries(Object.entries((lead.customFields ?? {}) as Record<string, unknown>).filter(([k]) => fa.of(`cf:${k}`) !== 'hidden' && fa.of(`cf:${k}`) !== 'masked'));
      return {
        id: lead.id, name: customer.name, customerCode: customer.code, ...contact(fa, customer.mobile, customer.email), city: customer.city, company: customer.company,
        businessLine: n.ws.get(lead.workspaceId), stage: n.stage.get(lead.stageId), status: lead.status, owner: lead.ownerId ? n.user.get(lead.ownerId) ?? null : null, source: lead.source,
        lostReason: lead.lostReason, customFields: cf, created: ist(lead.createdAt), url: leadUrl(lead.id),
        openFollowUps: follow.map((f) => ({ due: ist(f.dueAt), note: f.note })),
        recentActivity: acts.map((x) => ({ type: x.type, remark: x.remark, disposition: x.disposition, by: x.userId ? n.user.get(x.userId) ?? null : null, at: ist(x.createdAt) })),
      };
    },
  }),
  T({
    name: 'my_tasks', title: 'My tasks and follow-ups', scope: 'ubos.read', annotations: RO,
    description: 'Your open tasks and lead follow-ups that are overdue or due within the next few days (default: today).',
    input: z.object({ days: z.number().int().min(0).max(14).default(0) }).strict(), schema: { type: 'object', properties: { days: { type: 'integer', minimum: 0, maximum: 14, default: 0, description: 'Also include the next N days' } }, additionalProperties: false },
    async run(c, a) {
      const end = new Date(); end.setUTCHours(18, 29, 59, 999); if (end.getTime() < Date.now()) end.setTime(end.getTime() + 86_400_000);
      end.setTime(end.getTime() + a.days * 86_400_000);
      const me = c.base.userId;
      const [tasks, follow] = await Promise.all([
        c.tx.task.findMany({ where: { assigneeId: me, doneAt: null, dueAt: { lte: end } }, orderBy: { dueAt: 'asc' }, take: 50, select: { id: true, title: true, type: true, dueAt: true, leadId: true } }),
        c.tx.followUp.findMany({ where: { userId: me, doneAt: null, dueAt: { lte: end } }, orderBy: { dueAt: 'asc' }, take: 50, select: { dueAt: true, note: true, leadId: true, lead: { select: { customer: { select: { name: true } } } } } }),
      ]);
      const now = new Date();
      return {
        tasks: tasks.map((t) => ({ title: t.title, kind: t.type, due: ist(t.dueAt), overdue: t.dueAt < now, leadUrl: t.leadId ? leadUrl(t.leadId) : null })),
        followUps: follow.map((f) => ({ lead: f.lead?.customer.name ?? null, due: ist(f.dueAt), overdue: f.dueAt < now, note: f.note, leadId: f.leadId, url: f.leadId ? leadUrl(f.leadId) : null })),
      };
    },
  }),
  T({
    name: 'pipeline_summary', title: 'Pipeline summary', scope: 'ubos.read', annotations: RO,
    description: 'Counts of the leads you can see by stage, plus leads won and lost this month, per business line.',
    input: z.object({ businessLineId: uuid.optional() }).strict(), schema: { type: 'object', properties: { businessLineId: str('Only this business line (optional)') }, additionalProperties: false },
    async run(c, a) {
      const scopes = (await leadScopes(c, 'crm.lead.view')).filter((s) => !a.businessLineId || s.ws === a.businessLineId);
      if (!scopes.length) throw new ToolError('You cannot see leads there.');
      const month = new Date(); month.setUTCDate(1); month.setUTCHours(0, 0, 0, 0);
      const out = [];
      for (const s of scopes) {
        const groups = await c.tx.lead.groupBy({ by: ['stageId'], where: s.where, _count: { _all: true } });
        const stages = await c.tx.leadStage.findMany({ where: { id: { in: groups.map((g) => g.stageId) } }, select: { id: true, name: true, isWon: true, isLost: true } });
        const closing = await c.tx.leadStage.findMany({ where: { OR: [{ isWon: true }, { isLost: true }] }, select: { id: true, isWon: true } });
        const won = await c.tx.lead.count({ where: { AND: [s.where, { stageId: { in: closing.filter((x) => x.isWon).map((x) => x.id) }, stageChangedAt: { gte: month } }] } });
        const lost = await c.tx.lead.count({ where: { AND: [s.where, { stageId: { in: closing.filter((x) => !x.isWon).map((x) => x.id) }, stageChangedAt: { gte: month } }] } });
        const ws = await c.tx.workspace.findUnique({ where: { id: s.ws }, select: { name: true } });
        out.push({ businessLine: ws?.name, byStage: groups.map((g) => ({ stage: stages.find((x) => x.id === g.stageId)?.name ?? '?', leads: g._count._all })), wonThisMonth: won, lostThisMonth: lost });
      }
      return { businessLines: out };
    },
  }),
  T({
    name: 'search_tickets', title: 'Search support tickets', scope: 'ubos.read', annotations: RO,
    description: 'Finds support tickets you can see by subject, ticket number or customer name; open ones first.',
    input: z.object({ query: z.string().trim().max(100).optional(), status: z.enum(['open', 'pending', 'resolved', 'closed']).optional(), limit: z.number().int().min(1).max(25).default(10) }).strict(),
    schema: { type: 'object', properties: { query: str('Subject words, #number or customer name (optional)'), status: { type: 'string', enum: ['open', 'pending', 'resolved', 'closed'] }, limit: { type: 'integer', minimum: 1, maximum: 25, default: 10 } }, additionalProperties: false },
    async run(c, a) {
      const scopes = await perWorkspace(c.base, 'support.ticket.view', () => ticketScope(c.tx, 'support.ticket.view'));
      if (!scopes.length) throw new ToolError('You cannot see support tickets.');
      const num = a.query && /^#?\d+$/.test(a.query) ? Number(a.query.replace('#', '')) : null;
      const rows = await c.tx.ticket.findMany({
        where: { AND: [{ OR: scopes }, ...(a.status ? [{ status: a.status }] : []), ...(a.query ? [num ? { number: num } : { OR: [{ subject: { contains: a.query, mode: 'insensitive' as const } }, { customer: { name: { contains: a.query, mode: 'insensitive' as const } } }] }] : [])] },
        orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }], take: a.limit, select: { id: true, number: true, subject: true, status: true, priority: true, resolutionDueAt: true, customer: { select: { name: true } } },
      });
      return { tickets: rows.map((t) => ({ number: t.number, subject: t.subject, customer: t.customer.name, status: t.status, priority: t.priority, resolveBy: ist(t.resolutionDueAt), url: `${webBase()}/app/tickets/${t.id}` })) };
    },
  }),
  // ── Changes (need the ubos.write scope and the same UBOS permission as in the app) ──
  T({
    name: 'create_lead', title: 'Add a lead', scope: 'ubos.write', annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    description: 'Adds a lead to a business line, as you. If the customer already has an open lead there, the details are added to it as a remark instead. Assignment rules choose the owner.',
    input: z.object({ businessLineId: uuid, name: z.string().trim().min(2).max(120), mobile: z.string().trim().max(20).optional(), email: z.string().trim().email().max(160).optional(), city: z.string().trim().max(80).optional(), source: z.string().trim().max(40).optional(), remark: z.string().trim().max(2000).optional() }).strict(),
    schema: { type: 'object', properties: { businessLineId: str('Business line id'), name: str('Customer name'), mobile: str('Mobile number'), email: str('Email'), city: str('City'), source: str('Lead source, e.g. referral (default: ai_assistant)'), remark: str('Note about the enquiry') }, required: ['businessLineId', 'name'], additionalProperties: false },
    async run(c, a) {
      if (!a.mobile && !a.email) throw new ToolError('Give a mobile number or an email.');
      const r = await inWorkspace(c.base, a.businessLineId, 'crm.lead.create', async () => {
        const out = await intakeLead(c.tx, c.tenantId, a.businessLineId, { name: a.name, mobile: a.mobile, email: a.email, city: a.city, source: a.source ?? 'ai_assistant', remark: a.remark }, 'add_remark', c.via === 'browser_extension' ? 'browser extension' : 'ai assistant');
        if (out.outcome === 'rejected' || !out.leadId) throw new ToolError(out.errors.join('. ') || 'The lead could not be added.');
        await audit(c, a.businessLineId, 'lead', out.leadId, 'lead.created_by_assistant', { outcome: out.outcome });
        return { leadId: out.leadId, result: out.outcome === 'created' ? 'New lead added' : 'Added to the customer’s open lead', url: leadUrl(out.leadId) };
      });
      if (!r) throw new ToolError('You cannot add leads in that business line.');
      return r;
    },
  }),
  T({
    name: 'add_lead_note', title: 'Add a note to a lead', scope: 'ubos.write', annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    description: 'Adds a remark to a lead’s activity, as you.',
    input: z.object({ leadId: uuid, note: z.string().trim().min(1).max(2000) }).strict(), schema: { type: 'object', properties: { leadId: str('Lead id'), note: str('The remark') }, required: ['leadId', 'note'], additionalProperties: false },
    async run(c, a) {
      const { lead } = await findLead(c, a.leadId, 'crm.lead.update');
      await c.tx.leadActivity.create({ data: activity(lead, c.base.userId, { type: 'remark', remark: a.note }) });
      await c.tx.lead.update({ where: { id: lead.id }, data: { lastActivityAt: new Date() } });
      await audit(c, lead.workspaceId, 'lead', lead.id, 'lead.remark_by_assistant', { length: a.note.length });
      return { ok: true, url: leadUrl(lead.id) };
    },
  }),
  T({
    name: 'schedule_follow_up', title: 'Schedule a follow-up', scope: 'ubos.write', annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    description: 'Schedules a follow-up on a lead for its owner (or you, if it has none). Give the time in ISO 8601 with a time zone, e.g. 2026-12-14T11:00:00+05:30.',
    input: z.object({ leadId: uuid, dueAt: z.string().datetime({ offset: true }), note: z.string().trim().max(500).optional() }).strict(),
    schema: { type: 'object', properties: { leadId: str('Lead id'), dueAt: str('When, ISO 8601 with offset', { format: 'date-time' }), note: str('What to do') }, required: ['leadId', 'dueAt'], additionalProperties: false },
    async run(c, a) {
      const due = new Date(a.dueAt);
      if (due.getTime() < Date.now() - 60_000 || due.getTime() > Date.now() + 366 * 86_400_000) throw new ToolError('Choose a time from now to a year ahead.');
      const { lead } = await findLead(c, a.leadId, 'crm.lead.update');
      await addLeadFollowUp(c.tx, lead, c.base.userId, due, a.note ?? null);
      await audit(c, lead.workspaceId, 'lead', lead.id, 'lead.follow_up_by_assistant', { dueAt: due.toISOString() });
      return { ok: true, due: ist(due), url: leadUrl(lead.id) };
    },
  }),
  T({
    name: 'move_lead_stage', title: 'Move a lead to another stage', scope: 'ubos.write', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description: 'Moves a lead to a stage of its pipeline by stage name (see list_stages). Moving to a lost stage may need a lost reason.',
    input: z.object({ leadId: uuid, stage: z.string().trim().min(1).max(60), lostReason: z.string().trim().max(200).optional() }).strict(),
    schema: { type: 'object', properties: { leadId: str('Lead id'), stage: str('Stage name'), lostReason: str('Why it was lost (for lost stages)') }, required: ['leadId', 'stage'], additionalProperties: false },
    async run(c, a) {
      const { lead } = await findLead(c, a.leadId, 'crm.lead.update');
      const stage = await c.tx.leadStage.findFirst({ where: { pipelineId: lead.pipelineId, name: { equals: a.stage, mode: 'insensitive' } } });
      if (!stage) throw new ToolError(`No stage called “${a.stage}” in this lead’s pipeline.`);
      if (stage.id === lead.stageId) return { ok: true, stage: stage.name, unchanged: true };
      let reason: string | null = null;
      if (stage.isLost) {
        const reasons = await c.tx.workspaceOption.findMany({ where: { workspaceId: lead.workspaceId, kind: 'lost_reason', isArchived: false }, select: { value: true } });
        if (reasons.length) {
          const hit = reasons.find((r) => r.value.toLowerCase() === (a.lostReason ?? '').toLowerCase());
          if (!hit) throw new ToolError(`Give a lost reason, one of: ${reasons.map((r) => r.value).join(', ')}`);
          reason = hit.value;
        } else reason = a.lostReason ?? null;
      }
      // applyStageChange answers null when it worked, or a reason it could not; inWorkspace answers null without the permission.
      const out = await inWorkspace(c.base, lead.workspaceId, 'crm.lead.update', async () => ({ problem: await applyStageChange(c.tx, lead as never, stage as never, c.base.userId, reason) }));
      if (out === null) throw new ToolError('You cannot change this lead.');
      if (out.problem) throw new ToolError(out.problem);
      await audit(c, lead.workspaceId, 'lead', lead.id, 'lead.stage_by_assistant', { from: lead.stageId, to: stage.id });
      return { ok: true, stage: stage.name, url: leadUrl(lead.id) };
    },
  }),
  T({
    name: 'create_task', title: 'Create a task', scope: 'ubos.write', annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    description: 'Creates a task (or call / meeting) for you, optionally on a lead you can see. Time in ISO 8601 with offset.',
    input: z.object({ title: z.string().trim().min(2).max(140), dueAt: z.string().datetime({ offset: true }), kind: z.enum(['task', 'call', 'meeting']).default('task'), leadId: uuid.optional(), notes: z.string().trim().max(3000).optional() }).strict(),
    schema: { type: 'object', properties: { title: str('What to do'), dueAt: str('When, ISO 8601 with offset', { format: 'date-time' }), kind: { type: 'string', enum: ['task', 'call', 'meeting'], default: 'task' }, leadId: str('Lead id (optional)'), notes: str('Details') }, required: ['title', 'dueAt'], additionalProperties: false },
    async run(c, a) {
      const due = new Date(a.dueAt);
      if (Number.isNaN(due.getTime()) || due.getTime() > Date.now() + 366 * 86_400_000) throw new ToolError('Choose a time within a year.');
      const found = a.leadId ? await findLead(c, a.leadId, 'crm.lead.view') : null;
      const lead = found?.lead ?? null;
      const t = await c.tx.task.create({ data: { tenantId: c.tenantId, workspaceId: lead?.workspaceId ?? null, leadId: lead?.id ?? null, type: a.kind, title: a.title, notes: a.notes ?? null, dueAt: due, assigneeId: c.base.userId, createdById: c.base.userId, mentionIds: [] } });
      if (lead) await c.tx.leadActivity.create({ data: activity(lead, c.base.userId, { type: 'task', data: { taskId: t.id, kind: t.type, title: t.title, dueAt: t.dueAt.toISOString() } }) });
      await audit(c, lead?.workspaceId ?? null, 'task', t.id, 'task.created_by_assistant', { title: t.title });
      return { ok: true, taskId: t.id, due: ist(due) };
    },
  }),
];

export const toolByName = new Map(TOOLS.map((t) => [t.name, t]));
