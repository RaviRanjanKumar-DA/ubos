import { BadRequestException, ForbiddenException, NotFoundException } from '../../http/exceptions';
import { Logger } from '../../common/logger';
import { z } from 'zod';
import type { Prisma, Tx } from '@ubos/database';
import type { PermissionKey } from '@ubos/shared';
import { DbService } from '../../common/db.service';
import { auth, ctx, tenantId } from '../../common/context';
import { parse } from '../../common/errors';
import { customerScope, scopeFilter, ticketScope } from '../../common/scope';
import { contact, fieldAccess } from '../../common/field-access';
import { notify } from '../../common/notify';
import { queueReviews } from '../../common/reviews';
import { queueSurveys } from '../../common/surveys';
import { Mailer } from '../../auth/mailer';
import { CALENDAR_CLOCK, slaClock, type SlaClock } from '../../common/support-clock';
import { intakeLead } from '../../common/lead-intake';
import { cleanWeekHours, DEFAULT_WEEK_HOURS, hoursSummary, type WeekHours } from '@ubos/shared';
import { controller, param, query } from '../../http/router';
import { putOnTicket, supportCall, ticketCalls } from './support-calls.controller';
import { pagesBase } from '../../common/addresses';

const PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;
export type Priority = (typeof PRIORITIES)[number];
export const DEFAULT_SLA: Record<Priority, { firstResponseMin: number; resolutionMin: number }> = {
  urgent: { firstResponseMin: 30, resolutionMin: 240 }, high: { firstResponseMin: 60, resolutionMin: 480 }, normal: { firstResponseMin: 240, resolutionMin: 1440 }, low: { firstResponseMin: 480, resolutionMin: 4320 },
};
const STATUS_LABEL: Record<string, string> = { open: 'Open', pending: 'Waiting on customer', resolved: 'Resolved', closed: 'Closed' };
const MIN = 60_000;

const Create = z.object({
  customerId: z.string().uuid(), callId: z.string().uuid().optional(), leadId: z.string().uuid().nullable().optional(), subject: z.string().trim().min(3).max(160), description: z.string().trim().max(5000).optional(),
  priority: z.enum(PRIORITIES).default('normal'), category: z.string().trim().max(60).optional(), source: z.enum(['manual', 'call', 'email', 'whatsapp', 'walk_in']).default('manual'), assigneeId: z.string().uuid().nullable().optional(),
});
const Update = z.object({ subject: z.string().trim().min(3).max(160).optional(), status: z.enum(['open', 'pending', 'resolved', 'closed']).optional(), priority: z.enum(PRIORITIES).optional(), category: z.string().trim().max(60).nullable().optional(), assigneeId: z.string().uuid().nullable().optional() });
const Message = z.object({ kind: z.enum(['reply', 'note']), body: z.string().trim().min(1).max(5000), email: z.boolean().default(true) });
const ListQuery = z.object({ view: z.enum(['open', 'mine', 'unassigned', 'overdue', 'all']).default('open'), status: z.enum(['open', 'pending', 'resolved', 'closed']).optional(), priority: z.enum(PRIORITIES).optional(), q: z.string().trim().max(100).optional(), customerId: z.string().uuid().optional() });
const Settings = z.object({
  businessHoursOnly: z.boolean().optional(), hours: z.record(z.string(), z.array(z.tuple([z.number().int(), z.number().int()])).max(3)).optional(), skipHolidays: z.boolean().optional(),
  helpCentre: z.boolean().optional(), helpTitle: z.string().trim().max(80).nullable().optional(), helpIntro: z.string().trim().max(500).nullable().optional(), ticketForm: z.boolean().optional(),
});
const Handoff = z.object({ workspaceId: z.string().uuid(), remark: z.string().trim().max(2000).optional() });
const Sla = z.object({ policies: z.array(z.object({ priority: z.enum(PRIORITIES), firstResponseMin: z.number().int().min(1).max(100_000), resolutionMin: z.number().int().min(1).max(200_000) })).min(1).max(4) });

export type SlaRow = { status: string; firstResponseDueAt: Date; resolutionDueAt: Date; firstRespondedAt: Date | null; resolvedAt: Date | null; pausedAt: Date | null; createdAt: Date };

/** Status fields, stopping the clock while waiting on the customer and moving the targets on when it restarts. */
export function ticketStatusChange(t: SlaRow & { closedAt: Date | null }, to: string, clock: SlaClock = CALENDAR_CLOCK): Prisma.TicketUpdateInput {
  const now = new Date();
  const data: Prisma.TicketUpdateInput = { status: to };
  if (to === 'pending') data.pausedAt = now;
  if (t.status === 'pending' && t.pausedAt) {
    // The wait (in working minutes when the clock follows business hours) moves the targets on.
    const waited = clock.between(t.pausedAt, now);
    data.pausedAt = null;
    data.resolutionDueAt = clock.add(t.resolutionDueAt, waited);
    if (!t.firstRespondedAt) data.firstResponseDueAt = clock.add(t.firstResponseDueAt, waited);
  }
  if (to === 'resolved') data.resolvedAt = t.resolvedAt ?? now;
  if (to === 'closed') { data.closedAt = now; data.resolvedAt = t.resolvedAt ?? now; }
  if (to === 'open' || to === 'pending') { data.resolvedAt = null; data.closedAt = null; }
  return data;
}

/** Where a ticket stands against its targets. Waiting on the customer stops the clock. */
export function slaState(t: SlaRow, now = new Date()) {
  const first = t.firstRespondedAt ? (t.firstRespondedAt <= t.firstResponseDueAt ? 'met' : 'missed') : t.status === 'pending' ? 'paused' : now > t.firstResponseDueAt ? 'breached' : 'running';
  let resolution: string;
  if (t.resolvedAt) resolution = t.resolvedAt <= t.resolutionDueAt ? 'met' : 'missed';
  else if (t.status === 'pending') resolution = 'paused';
  else if (now > t.resolutionDueAt) resolution = 'breached';
  else resolution = t.resolutionDueAt.getTime() - now.getTime() < (t.resolutionDueAt.getTime() - t.createdAt.getTime()) * 0.25 ? 'at_risk' : 'running';
  return { first, resolution, overdue: first === 'breached' || resolution === 'breached' };
}

/** Tells the owner and the desk's managers once when a ticket passes its target. Runs from the scheduler. */
export async function notifyTicketBreaches(db: DbService) {
  return db.tenant(async (tx) => {
    const now = new Date();
    const late = await tx.ticket.findMany({ where: { status: 'open', breachNotifiedAt: null, OR: [{ resolutionDueAt: { lt: now } }, { firstRespondedAt: null, firstResponseDueAt: { lt: now } }] }, take: 200 });
    for (const t of late) {
      const managers = await tx.user.findMany({ where: { isActive: true, roles: { some: { OR: [{ workspaceId: t.workspaceId }, { workspaceId: null }], role: { permissions: { some: { isDeny: false, permission: { key: 'support.ticket.assign' } } } } } } }, select: { id: true } });
      await notify(tx, [...new Set([t.assigneeId ?? t.createdById, ...managers.map((m) => m.id)])], { type: 'sla', title: `Ticket #${t.number} is past its target`, body: t.subject, link: `/app/tickets/${t.id}` });
      await tx.ticket.update({ where: { id: t.id }, data: { breachNotifiedAt: now } });
    }
    return late.length;
  });
}

/** Help desk: tickets on the customer record, a conversation with internal notes, SLA targets and clocks. */
export class TicketsController {
  private readonly log = new Logger('Tickets');
  constructor(private db: DbService, private mailer: Mailer) {}

  options() {
    const ws = auth().workspaceId;
    return this.db.tenant(async (tx) => {
      const [users, cats] = await Promise.all([
        ws ? this.agents(tx, ws) : Promise.resolve([]),
        tx.ticket.findMany({ where: { category: { not: null }, ...(ws ? { workspaceId: ws } : {}) }, distinct: ['category'], select: { category: true }, take: 100 }),
      ]);
      return { canManage: !!ws && this.canManage(ws), canAssign: !!auth().permissions['support.ticket.assign'], canWork: !!auth().permissions['support.ticket.work'], me: auth().userId, users: users.map((u) => ({ value: u.id, label: u.name })), categories: cats.map((c) => c.category) };
    });
  }

  sla() {
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      const rows = await tx.ticketSla.findMany({ where: { workspaceId: ws } });
      return PRIORITIES.map((priority) => { const r = rows.find((x) => x.priority === priority); return { priority, firstResponseMin: r?.firstResponseMin ?? DEFAULT_SLA[priority].firstResponseMin, resolutionMin: r?.resolutionMin ?? DEFAULT_SLA[priority].resolutionMin }; });
    });
  }

  /** New targets apply to tickets raised from now on. */
  saveSla(body: unknown) {
    const input = parse(Sla, body);
    const ws = this.ws();
    this.assertManage(ws);
    if (input.policies.some((p) => p.resolutionMin < p.firstResponseMin)) throw new BadRequestException({ code: 'INVALID_SLA', message: 'The resolution target cannot be shorter than the first response target' });
    return this.db.tenant(async (tx) => {
      for (const p of input.policies) await tx.ticketSla.upsert({ where: { workspaceId_priority: { workspaceId: ws, priority: p.priority } }, create: { tenantId: tenantId(), workspaceId: ws, ...p }, update: { firstResponseMin: p.firstResponseMin, resolutionMin: p.resolutionMin } });
      await this.db.audit(tx, { workspaceId: ws, entity: 'ticket_sla', entityId: ws, action: 'ticket.sla_updated', newValue: input.policies });
      return { ok: true };
    });
  }

  /** 6.6: business hours for the SLA clock and the public help centre of this business line. */
  settings() {
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      const s = await tx.supportSetting.findUnique({ where: { workspaceId: ws } });
      const hours = (s?.hours ?? DEFAULT_WEEK_HOURS) as WeekHours;
      const holidays = await tx.holiday.count({ where: { isArchived: false, day: { gte: new Date().toISOString().slice(0, 10) } } });
      return {
        businessHoursOnly: s?.businessHoursOnly ?? false, hours, hoursText: hoursSummary(hours), skipHolidays: s?.skipHolidays ?? true, upcomingHolidays: holidays,
        helpCentre: s?.helpCentre ?? false, helpTitle: s?.helpTitle ?? null, helpIntro: s?.helpIntro ?? null, ticketForm: s?.ticketForm ?? true,
        helpUrl: `${pagesBase()}/help/${ctx().tenant!.slug}`, canManage: this.canManage(ws),
      };
    });
  }

  saveSettings(body: unknown) {
    const input = parse(Settings, body);
    const ws = this.ws();
    this.assertManage(ws);
    let hours: WeekHours | undefined;
    if (input.hours !== undefined) {
      try { hours = cleanWeekHours(input.hours); } catch (e) { throw new BadRequestException({ code: 'INVALID_HOURS', message: (e as Error).message }); }
    }
    return this.db.tenant(async (tx) => {
      const data = { ...input, ...(hours ? { hours: hours as Prisma.InputJsonValue } : {}), helpTitle: input.helpTitle === undefined ? undefined : input.helpTitle || null, helpIntro: input.helpIntro === undefined ? undefined : input.helpIntro || null };
      await tx.supportSetting.upsert({ where: { workspaceId: ws }, create: { tenantId: tenantId(), workspaceId: ws, ...data } as Prisma.SupportSettingUncheckedCreateInput, update: data as Prisma.SupportSettingUpdateInput });
      await this.db.audit(tx, { workspaceId: ws, entity: 'support_settings', entityId: ws, action: 'support.settings_updated', newValue: data as Prisma.InputJsonValue });
      return { ok: true };
    });
  }

  /** Business lines a ticket can be handed to as a sales lead (any active one of the organization). */
  handoffLines() {
    return this.db.tenant(async (tx) => (await tx.workspace.findMany({ where: { isArchived: false }, select: { id: true, name: true }, orderBy: { name: 'asc' } })));
  }

  summary() {
    return this.db.tenant(async (tx) => {
      const now = new Date();
      const scope = await this.scope(tx, 'support.ticket.view');
      const active = await tx.ticket.findMany({ where: { AND: [scope, { status: { in: ['open', 'pending'] } }] }, take: 5000 });
      const recent = await tx.ticket.findMany({ where: { AND: [scope, { resolvedAt: { gte: new Date(now.getTime() - 30 * 86_400_000) } }] }, select: { resolvedAt: true, resolutionDueAt: true }, take: 5000 });
      const met = recent.filter((t) => t.resolvedAt! <= t.resolutionDueAt).length;
      return {
        open: active.filter((t) => t.status === 'open').length, waiting: active.filter((t) => t.status === 'pending').length, unassigned: active.filter((t) => !t.assigneeId).length,
        overdue: active.filter((t) => slaState(t, now).overdue).length, resolved30d: recent.length, slaMetPct: recent.length ? Math.round((met / recent.length) * 100) : null,
      };
    });
  }

  list(query: unknown) {
    const q = parse(ListQuery, query);
    return this.db.tenant(async (tx) => {
      const now = new Date();
      const a = auth();
      const and: Prisma.TicketWhereInput[] = [await this.scope(tx, 'support.ticket.view')];
      if (q.customerId) {
        // Tickets stay on the original record when customers are merged, so a merge can be undone cleanly.
        and.push({ customerId: { in: await this.mergedIds(tx, q.customerId) } });
      } else if (q.status) and.push({ status: q.status });
      else if (q.view !== 'all') and.push({ status: { in: q.view === 'overdue' ? ['open'] : ['open', 'pending'] } });
      if (q.view === 'mine') and.push({ assigneeId: a.userId });
      if (q.view === 'unassigned') and.push({ assigneeId: null });
      if (q.view === 'overdue') and.push({ OR: [{ resolutionDueAt: { lt: now } }, { firstRespondedAt: null, firstResponseDueAt: { lt: now } }] });
      if (q.priority) and.push({ priority: q.priority });
      if (q.q) {
        const n = /^#?\d+$/.test(q.q) ? Number(q.q.replace('#', '')) : null;
        and.push({ OR: [{ subject: { contains: q.q, mode: 'insensitive' } }, { customer: { name: { contains: q.q, mode: 'insensitive' } } }, ...(n !== null && n < 2_000_000_000 ? [{ number: n }] : [])] });
      }
      const rows = await tx.ticket.findMany({ where: { AND: and }, include: { customer: { select: { id: true, name: true } } }, orderBy: [{ createdAt: 'desc' }], take: 200 });
      const names = await this.names(tx, rows.map((r) => r.assigneeId));
      return rows.map((t) => ({ id: t.id, number: t.number, subject: t.subject, status: t.status, priority: t.priority, category: t.category, customerId: t.customer.id, customerName: t.customer.name, assigneeId: t.assigneeId, assignee: t.assigneeId ? names.get(t.assigneeId) ?? '' : null, sla: slaState(t, now), resolutionDueAt: t.resolutionDueAt, createdAt: t.createdAt }));
    });
  }

  create(body: unknown) {
    const input = parse(Create, body);
    return this.db.tenant(async (tx) => {
      // From Support calls: the call's customer and business line. Seeing the call is enough to raise its ticket.
      const call = input.callId ? await supportCall(tx, input.callId) : null;
      const ws = call?.workspaceId ?? this.ws();
      // Otherwise only customers this person can already see, the same rule as Customer 360.
      const customer = call ? (call.customerId === input.customerId ? { id: call.customerId } : null) : await tx.customer.findFirst({ where: { id: input.customerId, mergedIntoId: null, ...(await customerScope(tx, 'crm.customer.view')) }, select: { id: true } });
      if (!customer) throw new NotFoundException({ code: 'CUSTOMER_NOT_FOUND', message: 'Customer not found' });
      if (input.leadId) {
        const lead = await tx.lead.findFirst({ where: { AND: [await scopeFilter(tx, 'crm.lead.view'), { id: input.leadId, customerId: input.customerId }] }, select: { id: true } });
        if (!lead) throw new NotFoundException({ code: 'LEAD_NOT_FOUND', message: 'Lead not found for this customer' });
      }
      if (input.assigneeId && input.assigneeId !== auth().userId) this.assertAssign();
      if (input.assigneeId) await this.assertAgent(tx, ws, input.assigneeId);
      const target = await this.target(tx, ws, input.priority);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('ticket-number:' || current_setting('app.tenant_id')))`;
      const number = ((await tx.ticket.aggregate({ _max: { number: true } }))._max.number ?? 0) + 1;
      const now = new Date();
      const clock = await slaClock(tx, ws);
      const t = await tx.ticket.create({
        data: {
          tenantId: tenantId(), workspaceId: ws, number, customerId: input.customerId, leadId: input.leadId ?? null, subject: input.subject, description: input.description ?? null, priority: input.priority, category: input.category || null, source: call ? 'call' : input.source,
          assigneeId: input.assigneeId ?? null, createdById: auth().userId, firstResponseDueAt: clock.add(now, target.firstResponseMin), resolutionDueAt: clock.add(now, target.resolutionMin),
        },
      });
      if (call) await putOnTicket(tx, call, t);
      await this.db.audit(tx, { workspaceId: ws, entity: 'ticket', entityId: t.id, action: 'ticket.created', newValue: { number, priority: t.priority, customerId: t.customerId, ...(call ? { callId: call.id } : {}) } });
      if (t.assigneeId && t.assigneeId !== auth().userId) await notify(tx, [t.assigneeId], { type: 'assignment', title: `Ticket #${number} assigned to you`, body: t.subject, link: `/app/tickets/${t.id}` });
      return { id: t.id, number };
    });
  }

  detail(id: string) {
    return this.db.tenant(async (tx) => {
      const t = await this.ticket(tx, id, 'support.ticket.view');
      const [fa, messages, customer] = await Promise.all([fieldAccess(tx), tx.ticketMessage.findMany({ where: { ticketId: id }, orderBy: { createdAt: 'asc' }, take: 500 }), tx.customer.findUniqueOrThrow({ where: { id: t.customerId } })]);
      const names = await this.names(tx, [t.assigneeId, t.createdById, ...messages.map((m) => m.authorId)]);
      const canWork = !!(await tx.ticket.findFirst({ where: { AND: [await this.scope(tx, 'support.ticket.work'), { id }] }, select: { id: true } }));
      return {
        ...(await ticketCalls(tx, t, fa)),
        id: t.id, number: t.number, subject: t.subject, description: t.description, status: t.status, priority: t.priority, category: t.category, source: t.source, workspaceId: t.workspaceId, leadId: t.leadId, assigneeId: t.assigneeId, assignee: t.assigneeId ? names.get(t.assigneeId) ?? '' : null, createdBy: t.source === 'portal' ? `${customer.name} (portal)` : names.get(t.createdById) ?? '',
        handoffLeadId: t.handoffLeadId,
        createdAt: t.createdAt, firstResponseDueAt: t.firstResponseDueAt, resolutionDueAt: t.resolutionDueAt, firstRespondedAt: t.firstRespondedAt, resolvedAt: t.resolvedAt, sla: slaState(t), canWork,
        customer: { id: customer.id, code: customer.code, name: customer.name, mobile: contact(fa, 'mobile', customer.mobile), email: contact(fa, 'email', customer.email), hasEmail: !!customer.email },
        messages: messages.map((m) => ({ id: m.id, kind: m.kind, body: m.body, emailStatus: m.emailStatus, createdAt: m.createdAt, author: m.kind === 'customer' ? customer.name : m.authorId ? names.get(m.authorId) ?? '' : 'System' })),
      };
    });
  }

  update(id: string, body: unknown) {
    const input = parse(Update, body);
    return this.db.tenant(async (tx) => {
      const t = await this.ticket(tx, id, 'support.ticket.work');
      const me = auth().userId;
      const data: Prisma.TicketUpdateInput = {};
      const events: string[] = [];
      if (input.subject && input.subject !== t.subject) data.subject = input.subject;
      if (input.category !== undefined && (input.category || null) !== t.category) { data.category = input.category || null; }
      if (input.assigneeId !== undefined && input.assigneeId !== t.assigneeId) {
        const takingUnassigned = input.assigneeId === me && !t.assigneeId;
        if (!takingUnassigned) this.assertAssign();
        if (input.assigneeId) await this.assertAgent(tx, t.workspaceId, input.assigneeId);
        data.assigneeId = input.assigneeId;
        const name = input.assigneeId ? (await this.names(tx, [input.assigneeId])).get(input.assigneeId) : null;
        events.push(name ? `Assigned to ${name}` : 'Unassigned');
        if (input.assigneeId && input.assigneeId !== me) await notify(tx, [input.assigneeId], { type: 'assignment', title: `Ticket #${t.number} assigned to you`, body: t.subject, link: `/app/tickets/${t.id}` });
      }
      if (input.priority && input.priority !== t.priority) {
        const target = await this.target(tx, t.workspaceId, input.priority);
        // New targets count from when the ticket was raised, keeping any time it spent waiting on the customer.
        const clock = await slaClock(tx, t.workspaceId);
        const shift = Math.max(0, clock.between(t.createdAt, t.resolutionDueAt) - (await this.target(tx, t.workspaceId, t.priority as Priority)).resolutionMin);
        data.priority = input.priority;
        data.resolutionDueAt = clock.add(t.createdAt, target.resolutionMin + shift);
        if (!t.firstRespondedAt) data.firstResponseDueAt = clock.add(t.createdAt, target.firstResponseMin + shift);
        data.breachNotifiedAt = null;
        events.push(`Priority set to ${input.priority}`);
      }
      if (input.status && input.status !== t.status) Object.assign(data, ticketStatusChange(t, input.status, await slaClock(tx, t.workspaceId)));
      if (input.status && input.status !== t.status) events.push(`Status set to ${STATUS_LABEL[input.status]}`);
      if (!Object.keys(data).length) return { ok: true };
      await tx.ticket.update({ where: { id }, data });
      const done = (s: string) => s === 'resolved' || s === 'closed';
      if (input.status && done(input.status) && !done(t.status)) {
        await queueSurveys(tx, 'ticket', { workspaceId: t.workspaceId, customerId: t.customerId, leadId: t.leadId, ticketId: id });
        await queueReviews(tx, 'ticket', { workspaceId: t.workspaceId, customerId: t.customerId });
      }
      for (const e of events) await tx.ticketMessage.create({ data: { tenantId: tenantId(), ticketId: id, authorId: me, kind: 'event', body: e } });
      await this.db.audit(tx, { workspaceId: t.workspaceId, entity: 'ticket', entityId: id, action: 'ticket.updated', oldValue: { status: t.status, priority: t.priority, assigneeId: t.assigneeId }, newValue: input });
      return { ok: true };
    });
  }

  /** A reply to the customer (emailed when asked) or an internal note. A reply meets the first response target. */
  async addMessage(id: string, body: unknown) {
    const input = parse(Message, body);
    const org = ctx().tenant!.name;
    const r = await this.db.tenant(async (tx) => {
      const t = await this.ticket(tx, id, 'support.ticket.work');
      if (t.status === 'closed') throw new BadRequestException({ code: 'TICKET_CLOSED', message: 'This ticket is closed. Reopen it to add to it.' });
      const customer = await tx.customer.findUniqueOrThrow({ where: { id: t.customerId }, select: { email: true } });
      const sendTo = input.kind === 'reply' && input.email ? customer.email : null;
      const m = await tx.ticketMessage.create({ data: { tenantId: tenantId(), ticketId: id, authorId: auth().userId, kind: input.kind, body: input.body, emailStatus: sendTo ? 'sending' : 'none' } });
      if (input.kind === 'reply' && !t.firstRespondedAt) await tx.ticket.update({ where: { id }, data: { firstRespondedAt: new Date() } });
      await this.db.audit(tx, { workspaceId: t.workspaceId, entity: 'ticket', entityId: id, action: input.kind === 'reply' ? 'ticket.replied' : 'ticket.noted', newValue: { messageId: m.id, emailed: !!sendTo } });
      return { messageId: m.id, sendTo, number: t.number, subject: t.subject };
    });
    if (!r.sendTo) return { id: r.messageId, emailStatus: 'none' };
    // Sent after saving, so a mail server problem never loses the reply; the person sees that it failed.
    let emailStatus = 'sent';
    try { await this.mailer.send(r.sendTo, `[Ticket #${r.number}] ${r.subject}`, `${input.body}\n\n${org} support`); } catch (e) { emailStatus = 'failed'; this.log.warn(`Ticket reply email failed: ${e instanceof Error ? e.message : e}`); }
    await this.db.tenant((tx) => tx.ticketMessage.update({ where: { id: r.messageId }, data: { emailStatus } }));
    return { id: r.messageId, emailStatus };
  }

  /**
   * 6.6: the customer on this ticket wants to buy something. Makes (or adds to) a lead in a sales business line through
   * the usual lead intake (its assignment rules pick the owner), and notes it on the ticket and the lead.
   */
  handoff(id: string, body: unknown) {
    const input = parse(Handoff, body);
    return this.db.tenant(async (tx) => {
      const t = await this.ticket(tx, id, 'support.ticket.work');
      const ws = await tx.workspace.findFirst({ where: { id: input.workspaceId, isArchived: false }, select: { id: true, name: true } });
      if (!ws) throw new BadRequestException({ code: 'INVALID_WORKSPACE', message: 'Choose an active business line' });
      const c = await tx.customer.findUniqueOrThrow({ where: { id: t.customerId } });
      const me = auth();
      const remark = `From support ticket #${t.number} (${t.subject}), passed on by ${me.name}${input.remark ? `: ${input.remark}` : ''}`;
      const out = await intakeLead(tx, tenantId(), ws.id, { name: c.name, mobile: c.mobile, email: c.email, city: c.city, source: 'support_handoff', remark }, 'add_remark', `support ticket #${t.number}`);
      if (out.outcome === 'rejected' || !out.leadId) throw new BadRequestException({ code: 'HANDOFF_FAILED', message: out.errors.join('. ') || 'The lead could not be made' });
      await tx.ticket.update({ where: { id }, data: { handoffLeadId: out.leadId } });
      await tx.ticketMessage.create({ data: { tenantId: tenantId(), ticketId: id, authorId: me.userId, kind: 'event', body: `Passed to sales (${ws.name})${input.remark ? `: ${input.remark}` : ''}` } });
      await this.db.audit(tx, { workspaceId: t.workspaceId, entity: 'ticket', entityId: id, action: 'ticket.handed_off', newValue: { leadId: out.leadId, workspaceId: ws.id, outcome: out.outcome } });
      return { leadId: out.leadId, outcome: out.outcome, workspace: ws.name };
    });
  }

  // ── Helpers ──

  private async target(tx: Tx, ws: string, priority: Priority) {
    return (await tx.ticketSla.findUnique({ where: { workspaceId_priority: { workspaceId: ws, priority } } })) ?? DEFAULT_SLA[priority];
  }

  /** Assigned to me or a colleague in my scope, or nobody's yet (so the queue can be picked up). */
  private scope(tx: Tx, perm: PermissionKey): Promise<Prisma.TicketWhereInput> {
    return ticketScope(tx, perm);
  }

  private async ticket(tx: Tx, id: string, perm: PermissionKey) {
    const t = await tx.ticket.findFirst({ where: { AND: [await this.scope(tx, perm), { id }] } });
    if (!t) throw new NotFoundException({ code: 'TICKET_NOT_FOUND', message: 'Ticket not found' });
    return t;
  }

  private async mergedIds(tx: Tx, id: string) {
    const ids = [id];
    let frontier = [id];
    for (let depth = 0; depth < 5 && frontier.length; depth++) {
      frontier = (await tx.customer.findMany({ where: { mergedIntoId: { in: frontier } }, select: { id: true } })).map((c) => c.id);
      ids.push(...frontier);
    }
    return ids;
  }

  private async names(tx: Tx, ids: (string | null)[]) {
    const rows = await tx.user.findMany({ where: { id: { in: [...new Set(ids.filter(Boolean) as string[])] } }, select: { id: true, name: true } });
    return new Map(rows.map((u) => [u.id, u.name]));
  }

  private agents(tx: Tx, ws: string) {
    return tx.user.findMany({ where: { isActive: true, roles: { some: { OR: [{ workspaceId: ws }, { workspaceId: null }], role: { permissions: { some: { isDeny: false, permission: { key: 'support.ticket.work' } } } } } } }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
  }
  private async assertAgent(tx: Tx, ws: string, userId: string) {
    if (!(await this.agents(tx, ws)).some((u) => u.id === userId)) throw new BadRequestException({ code: 'INVALID_ASSIGNEE', message: 'This person cannot work on tickets in this business line' });
  }
  private assertAssign() {
    if (!auth().permissions['support.ticket.assign']) throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'You cannot assign tickets to other people' });
  }
  private ws() {
    const ws = auth().workspaceId;
    if (!ws) throw new BadRequestException({ code: 'WORKSPACE_REQUIRED', message: 'Choose a business line first' });
    return ws;
  }
  private canManage(ws: string) {
    const s = auth().permissions['support.manage'];
    return s === 'ORGANIZATION' || (!!s && auth().workspaceId === ws);
  }
  private assertManage(ws: string) {
    if (!this.canManage(ws)) throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'Only this business line’s managers can change this' });
  }
}

/** Routes of TicketsController (Express). */
export const TicketsRoutes = controller({ prefix: 'api/v1', feature: 'module.support', create: (get) => new TicketsController(get(DbService), get(Mailer)) }, (r, c) => {
  r.get('tickets/options', { perm: 'support.ticket.view' }, () => c.options());
  r.get('tickets/sla', { perm: 'support.ticket.view' }, () => c.sla());
  r.put('tickets/sla', { perm: 'support.manage' }, (req) => c.saveSla(req.body));
  r.get('tickets/settings', { perm: 'support.ticket.view' }, () => c.settings());
  r.put('tickets/settings', { perm: 'support.manage' }, (req) => c.saveSettings(req.body));
  r.get('tickets/handoff-lines', { perm: 'support.ticket.work' }, () => c.handoffLines());
  r.get('tickets/summary', { perm: 'support.ticket.view' }, () => c.summary());
  r.get('tickets', { perm: 'support.ticket.view' }, (req) => c.list(query(req)));
  r.post('tickets', { perm: 'support.ticket.work' }, (req) => c.create(req.body));
  r.get('tickets/:id', { perm: 'support.ticket.view' }, (req) => c.detail(param(req, 'id')));
  r.patch('tickets/:id', { perm: 'support.ticket.work' }, (req) => c.update(param(req, 'id'), req.body));
  r.post('tickets/:id/messages', { perm: 'support.ticket.work' }, (req) => c.addMessage(param(req, 'id'), req.body));
  r.post('tickets/:id/handoff', { perm: 'support.ticket.work' }, (req) => c.handoff(param(req, 'id'), req.body));
});
