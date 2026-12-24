import { ForbiddenException, NotFoundException } from '../../http/exceptions';
import { createHash } from 'crypto';
import { z } from 'zod';
import { normalizeMobile, resolvePermissions, type PermissionKey } from '@ubos/shared';
import type { Tx } from '@ubos/database';
import { DbService } from '../../common/db.service';
import { auth, ctx, type AuthInfo } from '../../common/context';
import { parse } from '../../common/errors';
import { scopeFilter } from '../../common/scope';
import { activity } from '../../common/lead-ops';
import { contact, fieldAccess } from '../../common/field-access';
import { LeadsController } from '../leads.controller';
import { LeadWorkController } from '../lead-work.controller';
import { withDevice } from './mobile.controller';
import { controller, header, param, query } from '../../http/router';

const Search = z.object({ q: z.string().trim().max(60).optional(), stageId: z.string().uuid().optional(), closed: z.enum(['0', '1']).default('0'), limit: z.coerce.number().int().min(1).max(300).default(100) });
const NewLead = z.object({ workspaceId: z.string().uuid() }).passthrough();
const Stage = z.object({ stageId: z.string().uuid(), lostReason: z.string().trim().max(120).optional() });
const Status = z.object({ status: z.string().max(60).nullable() });
const Note = z.object({ remark: z.string().trim().min(1).max(2000) });
const FollowUpIn = z.object({ dueAt: z.coerce.date(), note: z.string().trim().max(300).optional() });
const Done = z.object({ outcome: z.string().trim().max(300).optional() });
const MessageLog = z.object({ channel: z.enum(['whatsapp', 'sms']), text: z.string().trim().min(1).max(4000), template: z.string().max(120).optional() });
const Match = z.object({ numbers: z.array(z.string().max(30)).max(500) });
const Range = z.object({ range: z.enum(['today', 'week', 'month']).default('today') });
const CallsQuery = z.object({ days: z.coerce.number().int().min(1).max(90).default(7) });

/**
 * Business lines whose leads this person's role opens. Leads, follow-ups, calls and everything about them reach the
 * phone only for these: a lead assigned to somebody in accounts or operations stays out of their app.
 */
export function leadLines(a: AuthInfo) {
  if (!a.features.has('module.crm')) return [];
  return a.accessibleWorkspaceIds.filter((id) => !!resolvePermissions(a.assignments, { workspaceId: id, features: a.features })['crm.lead.view']);
}

/** Changes when the person's roles or the licence change, so the app reads its menu again at once. */
function accessKey(a: AuthInfo) {
  const lines = [null, ...a.accessibleWorkspaceIds].map((id) => [id, Object.entries(resolvePermissions(a.assignments, { workspaceId: id, features: a.features })).sort()]);
  return createHash('sha256').update(JSON.stringify([lines, [...a.features].sort()])).digest('hex').slice(0, 16);
}

/** Lists and templates for the phone's CRM screens, sent with every sync. Runs with the phone owner's permissions. */
export async function mobileMeta(tx: Tx) {
  const a = auth();
  const wsIds = leadLines(a);
  const [workspaces, pipelines, options, templates, fields] = await Promise.all([
    tx.workspace.findMany({ where: { id: { in: wsIds }, isArchived: false }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    tx.pipeline.findMany({ where: { workspaceId: { in: wsIds } }, include: { stages: { orderBy: { position: 'asc' } } }, orderBy: { position: 'asc' } }),
    tx.workspaceOption.findMany({ where: { workspaceId: { in: wsIds }, kind: { in: ['lead_status', 'lost_reason', 'lead_source'] }, isArchived: false }, orderBy: { position: 'asc' } }),
    wsIds.length ? tx.messageTemplate.findMany({ where: { channel: { in: ['whatsapp', 'sms'] }, isArchived: false }, orderBy: { name: 'asc' }, take: 200 }) : [],
    tx.leadField.findMany({ where: { workspaceId: { in: wsIds }, isArchived: false }, orderBy: { position: 'asc' } }),
  ]);
  // Permissions can differ per business line: say where this person may add leads.
  const perms = workspaces.map((w) => ({ id: w.id, p: resolvePermissions(a.assignments, { workspaceId: w.id, features: a.features }) }));
  const where = (k: PermissionKey) => perms.filter((x) => !!x.p[k]).map((x) => x.id);
  return {
    me: { id: a.userId, name: a.name, leads: wsIds.length > 0, access: accessKey(a), canUpdate: where('crm.lead.update').length > 0, canUpdateIn: where('crm.lead.update'), canCreateIn: where('crm.lead.create'), canHearRecordings: where('crm.call.recording').length > 0 },
    workspaces,
    pipelines: pipelines.map((p) => ({ id: p.id, workspaceId: p.workspaceId, name: p.name, stages: p.stages.map((s) => ({ id: s.id, name: s.name, color: s.color, isWon: s.isWon, isLost: s.isLost })) })),
    options: options.map((o) => ({ workspaceId: o.workspaceId, kind: o.kind, value: o.value, label: o.label, isDefault: o.isDefault })),
    // Custom lead fields, so the Add lead form can ask for the required ones.
    fields: fields.map((f) => ({ workspaceId: f.workspaceId, key: f.key, label: f.label, type: f.type, options: f.options, required: f.required })),
    templates: templates.map((t) => ({ id: t.id, channel: t.channel, name: t.name, language: t.language, body: t.body, variables: t.variables })),
  };
}

/**
 * Phones work across business lines, and a person's roles can differ per business line (a rep may have no
 * organization-wide role at all). Before working on one lead, take that lead's business line's permissions, the
 * same as when the person picks that business line on the website.
 */
function asWorkspace(workspaceId: string) {
  const a = auth();
  if (!a.accessibleWorkspaceIds.includes(workspaceId)) throw new NotFoundException({ code: 'LEAD_NOT_FOUND', message: 'Lead not found' });
  ctx().auth = { ...a, workspaceId, permissions: resolvePermissions(a.assignments, { workspaceId, features: a.features }) };
}

function need(perm: PermissionKey) {
  const a = auth();
  if (!a.features.has('module.crm')) throw new ForbiddenException({ code: 'PLAN_UPGRADE_REQUIRED', message: 'Your plan does not include the CRM' });
  if (!a.permissions[perm]) throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'You do not have permission to do this' });
}

/**
 * CRM work from the phone app (same `Authorization: Device <token>` as the calling API). Everything runs as the
 * phone's owner with the same checks as the website: the web handlers are reused, so data scope, stage rules,
 * masked numbers and the audit log apply unchanged.
 */
export class MobileCrmController {
  private leads: LeadsController;
  private work: LeadWorkController;
  constructor(private db: DbService) {
    this.leads = new LeadsController(db);
    this.work = new LeadWorkController(db);
  }

  /** Takes the permissions of the lead's business line (a lead that does not exist is "not found"). */
  private async onLead(id: string) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new NotFoundException({ code: 'LEAD_NOT_FOUND', message: 'Lead not found' });
    const lead = await this.db.tenant((tx) => tx.lead.findFirst({ where: { id, deletedAt: null }, select: { workspaceId: true } }));
    if (!lead) throw new NotFoundException({ code: 'LEAD_NOT_FOUND', message: 'Lead not found' });
    asWorkspace(lead.workspaceId);
  }

  /** Search all leads this person may see (not only the ones assigned to them), including won and lost with closed=1. */
  search(authz: string, query: unknown) {
    const q = parse(Search, query);
    return withDevice(this.db, authz, () => this.db.tenant(async (tx) => {
      const base = auth();
      if (!base.features.has('module.crm')) throw new ForbiddenException({ code: 'PLAN_UPGRADE_REQUIRED', message: 'Your plan does not include the CRM' });
      const scopes = [];
      for (const w of base.accessibleWorkspaceIds) {
        ctx().auth = base; asWorkspace(w);
        if (auth().permissions['crm.lead.view']) scopes.push(await scopeFilter(tx, 'crm.lead.view'));
      }
      ctx().auth = base;
      if (!scopes.length) return [];
      const scope = { OR: scopes };
      const open = q.closed === '1' ? null : (await tx.leadStage.findMany({ where: { isWon: false, isLost: false }, select: { id: true } })).map((s) => s.id);
      const digits = (q.q ?? '').replace(/\D/g, '');
      const text = q.q && digits.length < 4 ? q.q : null;
      const rows = await tx.lead.findMany({
        where: {
          AND: [scope,
            q.stageId ? { stageId: q.stageId } : open ? { stageId: { in: open } } : {},
            text ? { customer: { OR: [{ name: { contains: text, mode: 'insensitive' } }, { code: { contains: text, mode: 'insensitive' } }, { city: { contains: text, mode: 'insensitive' } }] } } : {},
            digits.length >= 4 ? { customer: { OR: [{ mobile: { contains: digits } }, { alternateMobiles: { has: normalizeMobile(digits) ?? digits } }] } } : {}],
        },
        include: { customer: true }, orderBy: [{ updatedAt: 'desc' }], take: q.limit,
      });
      const fa = await fieldAccess(tx);
      const stages = new Map((await tx.leadStage.findMany({ where: { id: { in: [...new Set(rows.map((l) => l.stageId))] } }, select: { id: true, name: true } })).map((s) => [s.id, s.name]));
      return rows.map((l) => ({
        id: l.id, workspaceId: l.workspaceId, name: l.customer.name, customerCode: l.customer.code, dialNumber: l.customer.mobile, phoneDisplay: contact(fa, 'mobile', l.customer.mobile),
        stage: stages.get(l.stageId) ?? null, stageId: l.stageId, pipelineId: l.pipelineId, status: l.status, city: l.customer.city, source: l.source,
        nextFollowUpAt: l.nextFollowUpAt, lastDisposition: l.lastDisposition, updatedAt: l.updatedAt, createdAt: l.createdAt, lastActivityAt: l.lastActivityAt, score: l.score, ownerId: l.ownerId,
      }));
    }));
  }

  /** The lead with its journey (calls, remarks, stage changes, messages), follow-ups and calls with recordings. */
  detail(authz: string, id: string) {
    return withDevice(this.db, authz, async () => {
      await this.onLead(id);
      need('crm.lead.view');
      const d = await this.work.detail(id);
      return this.db.tenant(async (tx) => {
        const lead = await tx.lead.findUniqueOrThrow({ where: { id }, include: { customer: { select: { mobile: true, whatsappOptOut: true, smsOptOut: true } } } });
        const calls = await tx.call.findMany({ where: { leadId: id }, orderBy: { startedAt: 'desc' }, take: 50 });
        return {
          ...d, dialNumber: lead.customer.mobile, whatsappOptOut: lead.customer.whatsappOptOut, smsOptOut: lead.customer.smsOptOut,
          calls: calls.map((c) => ({ id: c.id, direction: c.direction, channel: c.channel, startedAt: c.startedAt, talkSec: c.talkSec, answered: c.answered, disposition: c.disposition, remark: c.remark, recording: c.recordingStatus, mine: c.userId === auth().userId })),
        };
      });
    });
  }

  /** Adds a lead in a business line where this person may create leads (the same rules as the website). */
  create(authz: string, body: unknown) {
    const { workspaceId, ...rest } = parse(NewLead, body);
    return withDevice(this.db, authz, async () => {
      if (!auth().accessibleWorkspaceIds.includes(workspaceId)) throw new ForbiddenException({ code: 'WORKSPACE_DENIED', message: 'You do not work in that business line' });
      asWorkspace(workspaceId);
      need('crm.lead.create');
      return this.leads.create({ source: 'manual', ...rest });
    });
  }

  stage(authz: string, id: string, body: unknown) {
    const input = parse(Stage, body);
    return withDevice(this.db, authz, async () => { await this.onLead(id); need('crm.lead.update'); return this.leads.moveStage(id, input); });
  }

  status(authz: string, id: string, body: unknown) {
    const input = parse(Status, body);
    return withDevice(this.db, authz, async () => { await this.onLead(id); need('crm.lead.update'); return this.work.patch(id, { status: input.status }); });
  }

  note(authz: string, id: string, body: unknown) {
    const input = parse(Note, body);
    return withDevice(this.db, authz, async () => { await this.onLead(id); need('crm.lead.update'); return this.work.log(id, { type: 'remark', remark: input.remark }); });
  }

  followUp(authz: string, id: string, body: unknown) {
    const input = parse(FollowUpIn, body);
    return withDevice(this.db, authz, async () => { await this.onLead(id); need('crm.lead.update'); return this.work.createFollowUp(id, input); });
  }

  followUpDone(authz: string, id: string, body: unknown) {
    const input = parse(Done, body ?? {});
    return withDevice(this.db, authz, async () => {
      const f = await this.db.tenant((tx) => tx.followUp.findUnique({ where: { id }, select: { leadId: true } }));
      if (!f) throw new NotFoundException({ code: 'FOLLOW_UP_NOT_FOUND', message: 'Follow-up not found' });
      await this.onLead(f.leadId);
      need('crm.lead.update');
      return this.work.completeFollowUp(id, { done: true, outcome: input.outcome });
    });
  }

  /** Marks one of my own tasks done. */
  taskDone(authz: string, id: string) {
    return withDevice(this.db, authz, (d) => this.db.tenant(async (tx) => {
      const t = await tx.task.findFirst({ where: { id, assigneeId: d.userId } });
      if (!t) throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found' });
      if (!t.doneAt) await tx.task.update({ where: { id }, data: { doneAt: new Date() } });
      return { ok: true };
    }));
  }

  /** A WhatsApp or SMS message sent from the phone's own app: goes on the lead's journey. */
  message(authz: string, id: string, body: unknown) {
    const input = parse(MessageLog, body);
    return withDevice(this.db, authz, async () => { await this.onLead(id); need('crm.lead.update'); return this.db.tenant(async (tx) => {
      const scope = await scopeFilter(tx, 'crm.lead.update');
      const lead = await tx.lead.findFirst({ where: { AND: [scope, { id }] } });
      if (!lead) throw new NotFoundException({ code: 'LEAD_NOT_FOUND', message: 'Lead not found' });
      const label = input.channel === 'whatsapp' ? 'WhatsApp' : 'SMS';
      await tx.leadActivity.create({ data: activity(lead, auth().userId, { type: 'message', remark: `${label} sent from phone: ${input.text}`.slice(0, 2000), data: { channel: input.channel, via: 'phone', template: input.template ?? null } }) });
      const now = new Date();
      await tx.lead.update({ where: { id }, data: { lastActivityAt: now, ...(!lead.firstResponseAt ? { firstResponseAt: now } : {}) } });
      return { ok: true };
    }); });
  }

  /**
   * Which numbers from the phone's call log belong to a customer in UBOS. The phone sends only calls with these
   * numbers, so personal calls never leave the phone. Answers with the lead each number would be logged on.
   */
  match(authz: string, body: unknown) {
    const input = parse(Match, body);
    return withDevice(this.db, authz, (d) => this.db.tenant(async (tx) => {
      const byE164 = new Map<string, string>();
      for (const n of input.numbers) { const e = normalizeMobile(n); if (e) byE164.set(e, n); }
      const lines = leadLines(auth());
      if (!byE164.size || !lines.length) return { matches: [] };
      const phones = [...byE164.keys()];
      const customers = await tx.customer.findMany({ where: { mergedIntoId: null, erasedAt: null, OR: [{ mobile: { in: phones } }, { alternateMobiles: { hasSome: phones } }] }, select: { id: true, name: true, mobile: true, alternateMobiles: true } });
      if (!customers.length) return { matches: [] };
      const leads = await tx.lead.findMany({ where: { customerId: { in: customers.map((c) => c.id) }, workspaceId: { in: lines }, deletedAt: null }, orderBy: { updatedAt: 'desc' }, select: { id: true, customerId: true, ownerId: true, stageId: true } });
      const closed = new Set((await tx.leadStage.findMany({ where: { id: { in: leads.map((l) => l.stageId) }, OR: [{ isWon: true }, { isLost: true }] }, select: { id: true } })).map((s) => s.id));
      const matches = [];
      for (const c of customers) {
        const own = leads.filter((l) => l.customerId === c.id);
        if (!own.length) continue;
        // The same choice the server makes when the call arrives: an open lead (mine first), else the latest.
        const open = own.filter((l) => !closed.has(l.stageId));
        const lead = open.find((l) => l.ownerId === d.userId) ?? open[0] ?? own.find((l) => l.ownerId === d.userId) ?? own[0];
        for (const p of [c.mobile, ...c.alternateMobiles]) if (p && byE164.has(p)) matches.push({ number: byE164.get(p)!, leadId: lead.id, name: lead.ownerId === d.userId ? c.name : null });
      }
      return { matches };
    }));
  }

  /** My calls from every channel (phone, cloud, logged by hand) for the call history screen. */
  myCalls(authz: string, query: unknown) {
    const q = parse(CallsQuery, query);
    return withDevice(this.db, authz, (d) => this.db.tenant(async (tx) => {
      if (!leadLines(auth()).length) return [];
      const calls = await tx.call.findMany({ where: { userId: d.userId, startedAt: { gte: new Date(Date.now() - q.days * 86_400_000) } }, orderBy: { startedAt: 'desc' }, take: 500 });
      const leads = await tx.lead.findMany({ where: { id: { in: [...new Set(calls.map((c) => c.leadId).filter(Boolean) as string[])] } }, select: { id: true, customer: { select: { name: true } } } });
      const name = new Map(leads.map((l) => [l.id, l.customer.name]));
      const fa = await fieldAccess(tx);
      return calls.map((c) => ({
        id: c.id, externalId: c.externalId, leadId: c.leadId, name: c.leadId ? name.get(c.leadId) ?? null : null, phoneDisplay: contact(fa, 'mobile', c.phone),
        direction: c.direction, channel: c.channel, startedAt: c.startedAt, talkSec: c.talkSec, answered: c.answered, disposition: c.disposition, remark: c.remark, recording: c.recordingStatus,
      }));
    }));
  }

  /** My performance: calls, talk time, follow-ups, leads added and won, day by day; open leads by stage. */
  stats(authz: string, query: unknown) {
    const { range } = parse(Range, query);
    return withDevice(this.db, authz, (d) => this.db.tenant(async (tx) => {
      if (!leadLines(auth()).length) throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'You do not have permission to do this' });
      const since = istDayStart(range === 'today' ? 0 : range === 'week' ? 6 : 29);
      const [calls, followDone, followDue, overdue, added, stageMoves, openLeads] = await Promise.all([
        tx.call.findMany({ where: { userId: d.userId, startedAt: { gte: since } }, select: { startedAt: true, answered: true, talkSec: true, direction: true, leadId: true } }),
        tx.followUp.count({ where: { userId: d.userId, doneAt: { gte: since } } }),
        tx.followUp.count({ where: { userId: d.userId, doneAt: null, dueAt: { lt: istDayStart(-1) } } }),
        tx.followUp.count({ where: { userId: d.userId, doneAt: null, dueAt: { lt: new Date() } } }),
        tx.lead.count({ where: { ownerId: d.userId, createdAt: { gte: since }, deletedAt: null } }),
        tx.leadActivity.findMany({ where: { userId: d.userId, type: 'stage', createdAt: { gte: since } }, select: { data: true } }),
        tx.lead.groupBy({ by: ['stageId'], where: { ownerId: d.userId, deletedAt: null }, _count: { _all: true } }),
      ]);
      const stages = await tx.leadStage.findMany({ where: { id: { in: [...openLeads.map((g) => g.stageId), ...stageMoves.map((m) => (m.data as { to?: string } | null)?.to ?? '')].filter(Boolean) } } });
      const stageById = new Map(stages.map((s) => [s.id, s]));
      const won = stageMoves.filter((m) => stageById.get((m.data as { to?: string } | null)?.to ?? '')?.isWon).length;
      const days = new Map<string, { day: string; calls: number; connected: number; talkSec: number }>();
      for (const c of calls) {
        const key = istDay(c.startedAt);
        const row = days.get(key) ?? { day: key, calls: 0, connected: 0, talkSec: 0 };
        row.calls++; if (c.answered) row.connected++; row.talkSec += c.talkSec;
        days.set(key, row);
      }
      return {
        range, since,
        calls: calls.length, outgoing: calls.filter((c) => c.direction === 'outbound').length, incoming: calls.filter((c) => c.direction === 'inbound').length,
        connected: calls.filter((c) => c.answered).length, talkSec: calls.reduce((s, c) => s + c.talkSec, 0), uniqueLeads: new Set(calls.map((c) => c.leadId).filter(Boolean)).size,
        followUpsDone: followDone, followUpsDueToday: followDue, followUpsOverdue: overdue, leadsAdded: added, leadsWon: won,
        byDay: [...days.values()].sort((a, b) => a.day.localeCompare(b.day)),
        pipeline: openLeads.map((g) => ({ stageId: g.stageId, stage: stageById.get(g.stageId)?.name ?? '?', isWon: !!stageById.get(g.stageId)?.isWon, isLost: !!stageById.get(g.stageId)?.isLost, count: g._count._all }))
          .filter((p) => !p.isLost).sort((a, b) => b.count - a.count),
      };
    }));
  }
}

/** Routes of MobileCrmController (Express). */
export const MobileCrmRoutes = controller({ prefix: 'mobile/v1', create: (get) => new MobileCrmController(get(DbService)) }, (r, c) => {
  r.get('leads', {}, (req) => c.search(header(req, 'authorization'), query(req)));
  r.get('leads/:id', {}, (req) => c.detail(header(req, 'authorization'), param(req, 'id')));
  r.post('leads', { status: 200 }, (req) => c.create(header(req, 'authorization'), req.body));
  r.post('leads/:id/stage', { status: 200 }, (req) => c.stage(header(req, 'authorization'), param(req, 'id'), req.body));
  r.post('leads/:id/status', { status: 200 }, (req) => c.status(header(req, 'authorization'), param(req, 'id'), req.body));
  r.post('leads/:id/notes', { status: 200 }, (req) => c.note(header(req, 'authorization'), param(req, 'id'), req.body));
  r.post('leads/:id/follow-ups', { status: 200 }, (req) => c.followUp(header(req, 'authorization'), param(req, 'id'), req.body));
  r.post('follow-ups/:id/done', { status: 200 }, (req) => c.followUpDone(header(req, 'authorization'), param(req, 'id'), req.body));
  r.post('tasks/:id/done', { status: 200 }, (req) => c.taskDone(header(req, 'authorization'), param(req, 'id')));
  r.post('leads/:id/messages', { status: 200 }, (req) => c.message(header(req, 'authorization'), param(req, 'id'), req.body));
  r.post('numbers/match', { status: 200 }, (req) => c.match(header(req, 'authorization'), req.body));
  r.get('calls', {}, (req) => c.myCalls(header(req, 'authorization'), query(req)));
  r.get('stats', {}, (req) => c.stats(header(req, 'authorization'), query(req)));
});

const IST_MS = 330 * 60_000;
/** Start of the IST day `back` days ago (negative = days ahead: -1 is the start of tomorrow). */
export function istDayStart(back: number) {
  const ist = new Date(Date.now() + IST_MS);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() - back) - IST_MS);
}
function istDay(d: Date) { return new Date(d.getTime() + IST_MS).toISOString().slice(0, 10); }
