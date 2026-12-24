import { z } from 'zod';
import type { Prisma, Tx } from '@ubos/database';
import { inSupportView, isSupportCall, SUPPORT_CALL_VIEWS, supportCallCounts, type PermissionKey, type SupportCaller } from '@ubos/shared';
import { BadRequestException, ForbiddenException, NotFoundException } from '../../http/exceptions';
import { DbService } from '../../common/db.service';
import { auth, tenantId } from '../../common/context';
import { parse } from '../../common/errors';
import { scopedPeople, scopeFilter, ticketScope } from '../../common/scope';
import { contact, fieldAccess, type FieldAccess } from '../../common/field-access';
import { live } from '../../common/live';
import { controller, param, query } from '../../http/router';

type Call = NonNullable<Awaited<ReturnType<Tx['call']['findUnique']>>>;
const DAY = 86_400_000;
const LOOKED_AT = 5000, SHOWN = 200;
const ListQuery = z.object({ view: z.enum(SUPPORT_CALL_VIEWS).default('waiting'), days: z.coerce.number().int().min(1).max(90).default(30) });

/** Calls a person may see in the help desk: by the scope of their ticket right, and calls on tickets they see. */
async function callScope(tx: Tx, perm: PermissionKey): Promise<Prisma.CallWhereInput> {
  const a = auth();
  if (!a.permissions[perm]) return { id: '__none__' };
  const lines = a.workspaceId ? [a.workspaceId] : a.accessibleWorkspaceIds;
  const people = await scopedPeople(tx, a.permissions[perm]);
  if (!people) return { workspaceId: { in: lines } };
  const tickets = await tx.ticket.findMany({ where: await ticketScope(tx, perm), select: { id: true }, orderBy: { createdAt: 'desc' }, take: LOOKED_AT });
  return { workspaceId: { in: lines }, OR: [{ userId: { in: people } }, { ticketId: { in: tickets.map((t) => t.id) } }] };
}

/** What makes these customers' calls support calls: whether they bought, and their tickets. */
async function callers(tx: Tx, customerIds: string[]): Promise<Map<string, SupportCaller>> {
  const ids = [...new Set(customerIds)];
  const wonStages = await tx.leadStage.findMany({ where: { isWon: true }, select: { id: true } });
  const [won, tickets] = await Promise.all([
    tx.lead.findMany({ where: { customerId: { in: ids }, deletedAt: null, stageId: { in: wonStages.map((s) => s.id) } }, select: { customerId: true }, distinct: ['customerId'] }),
    tx.ticket.findMany({ where: { customerId: { in: ids } }, select: { customerId: true, status: true, assigneeId: true } }),
  ]);
  const out = new Map<string, SupportCaller>();
  const of = (id: string) => { const c = out.get(id) ?? { bought: false, tickets: [] }; out.set(id, c); return c; };
  for (const w of won) of(w.customerId).bought = true;
  for (const t of tickets) of(t.customerId).tickets.push({ open: t.status === 'open' || t.status === 'pending', assigneeId: t.assigneeId });
  return out;
}

const talked = (c: Call) => (c.answered ? `${Math.floor(c.talkSec / 60)} min ${c.talkSec % 60} s` : 'not answered');

/** One call as the help desk shows it. */
const row = (c: Call, fa: FieldAccess, userName: string | null) => ({
  id: c.id, direction: c.direction, phone: contact(fa, 'mobile', c.phone), startedAt: c.startedAt, talkSec: c.talkSec, answered: c.answered, isVoicemail: c.isVoicemail, remark: c.remark, aiSummary: c.aiSummary,
  userName, canListen: !!auth().permissions['crm.call.recording'] && ['ready', 'link'].includes(c.recordingStatus),
});
async function userNames(tx: Tx, calls: Call[]) {
  const users = await tx.user.findMany({ where: { id: { in: [...new Set(calls.flatMap((c) => c.userId ?? []))] } }, select: { id: true, name: true } });
  return new Map(users.map((u) => [u.id, u.name]));
}

/** A support call this person may work on, that is not on a ticket yet. */
export async function supportCall(tx: Tx, id: string) {
  const c = await tx.call.findFirst({ where: { AND: [await callScope(tx, 'support.ticket.work'), { id, customerId: { not: null } }] } });
  if (!c || !isSupportCall(c, (await callers(tx, [c.customerId!])).get(c.customerId!))) throw new NotFoundException({ code: 'CALL_NOT_FOUND', message: 'Call not found' });
  if (c.ticketId) throw new BadRequestException({ code: 'ALREADY_ON_TICKET', message: 'This call is already on a ticket' });
  return c as Call & { customerId: string; workspaceId: string };
}

/** Puts a call on a ticket. A call that was picked up also answers the customer, so it meets the first response target. */
export async function putOnTicket(tx: Tx, c: Call, t: { id: string; firstRespondedAt: Date | null; createdAt: Date }) {
  // Only when nobody else did it in the meantime.
  const { count } = await tx.call.updateMany({ where: { id: c.id, ticketId: null }, data: { ticketId: t.id } });
  if (!count) throw new BadRequestException({ code: 'ALREADY_ON_TICKET', message: 'This call is already on a ticket' });
  if (c.answered && !t.firstRespondedAt) await tx.ticket.update({ where: { id: t.id }, data: { firstRespondedAt: c.startedAt > t.createdAt ? c.startedAt : t.createdAt } });
  await tx.ticketMessage.create({ data: { tenantId: tenantId(), ticketId: t.id, authorId: auth().userId, kind: 'event', body: `${c.direction === 'inbound' ? 'Call from the customer' : 'Call to the customer'} added (${talked(c)})` } });
}

/** For a ticket's page: its calls, and the lead through which this person can call the customer. */
export async function ticketCalls(tx: Tx, t: { id: string; customerId: string; leadId: string | null }, fa: FieldAccess) {
  if (!auth().features.has('module.followups')) return { calls: [], callLeadId: null };
  const calls = await tx.call.findMany({ where: { ticketId: t.id }, orderBy: { startedAt: 'desc' }, take: 50 });
  const names = await userNames(tx, calls);
  const leads = await tx.lead.findMany({ where: { AND: [await scopeFilter(tx, 'crm.lead.update'), { customerId: t.customerId }] }, select: { id: true }, orderBy: { updatedAt: 'desc' }, take: 50 });
  return { calls: calls.map((c) => row(c, fa, c.userId ? names.get(c.userId) ?? null : null)), callLeadId: (leads.find((l) => l.id === t.leadId) ?? leads[0])?.id ?? null };
}

/** Help desk → Support calls: calls about customers' queries, until each is on a ticket. */
export class SupportCallsController {
  constructor(private db: DbService) {}

  list(q: unknown) {
    const { view, days } = parse(ListQuery, q);
    this.assertCalling();
    return this.db.tenant(async (tx) => {
      const found = await tx.call.findMany({
        where: { AND: [await callScope(tx, 'support.ticket.view'), { startedAt: { gte: new Date(Date.now() - days * DAY) }, customerId: { not: null }, OR: [{ support: null }, { support: true }, { ticketId: { not: null } }] }] },
        orderBy: { startedAt: 'desc' }, take: LOOKED_AT,
      });
      const who = await callers(tx, found.map((c) => c.customerId!));
      const calls = found.filter((c) => isSupportCall(c, who.get(c.customerId!)));
      const rows = calls.filter((c) => inSupportView(c, view)).slice(0, SHOWN);
      const ids = [...new Set(rows.map((c) => c.customerId!))];
      const [fa, names, customers, tickets] = await Promise.all([
        fieldAccess(tx), userNames(tx, rows), tx.customer.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }),
        // The tickets of these calls, and open ones a call could go on; only those this person sees.
        tx.ticket.findMany({ where: { AND: [await ticketScope(tx, 'support.ticket.view'), { OR: [{ id: { in: rows.flatMap((c) => c.ticketId ?? []) } }, { customerId: { in: ids }, status: { in: ['open', 'pending'] } }] }] }, select: { id: true, number: true, subject: true, status: true, customerId: true }, orderBy: { createdAt: 'desc' } }),
      ]);
      const brief = (t: (typeof tickets)[number]) => ({ id: t.id, number: t.number, subject: t.subject, status: t.status });
      return {
        canWork: !!auth().permissions['support.ticket.work'], canOpenCustomer: !!auth().permissions['crm.customer.view'], counts: supportCallCounts(calls),
        rows: rows.map((c) => ({
          ...row(c, fa, c.userId ? names.get(c.userId) ?? null : null), customerId: c.customerId!, customerName: customers.find((x) => x.id === c.customerId)?.name ?? '', onTicket: !!c.ticketId,
          ticket: tickets.filter((t) => t.id === c.ticketId).map(brief)[0] ?? null,
          openTickets: c.ticketId ? [] : tickets.filter((t) => t.customerId === c.customerId && (t.status === 'open' || t.status === 'pending')).slice(0, 5).map(brief),
        })),
      };
    });
  }

  /** Puts the call on one of the customer's tickets. */
  link(id: string, body: unknown) {
    const { ticketId } = parse(z.object({ ticketId: z.string().uuid() }), body);
    this.assertCalling();
    return this.db.tenant(async (tx) => {
      const c = await supportCall(tx, id);
      const t = await tx.ticket.findFirst({ where: { AND: [await ticketScope(tx, 'support.ticket.work'), { id: ticketId, customerId: c.customerId }] } });
      if (!t) throw new NotFoundException({ code: 'TICKET_NOT_FOUND', message: 'Ticket not found for this customer' });
      if (t.status === 'closed') throw new BadRequestException({ code: 'TICKET_CLOSED', message: 'This ticket is closed. Reopen it to add to it.' });
      await putOnTicket(tx, c, t);
      await this.db.audit(tx, { workspaceId: t.workspaceId, entity: 'ticket', entityId: t.id, action: 'ticket.call_added', newValue: { callId: id } });
      return { ok: true };
    });
  }

  /** "Not a support call": leaves this list. It stays in Calls and on the lead. */
  dismiss(id: string) {
    this.assertCalling();
    return this.db.tenant(async (tx) => {
      const c = await supportCall(tx, id);
      await tx.call.update({ where: { id }, data: { support: false } });
      await this.db.audit(tx, { workspaceId: c.workspaceId, entity: 'call', entityId: id, action: 'call.support_removed' });
      return { ok: true };
    });
  }

  /** From the Calls page: this caller had a query, so the support team should see the call. */
  send(id: string) {
    this.assertCalling();
    return this.db.tenant(async (tx) => {
      const c = await tx.call.findUnique({ where: { id } });
      const lead = c?.leadId ? await tx.lead.findFirst({ where: { AND: [await scopeFilter(tx, 'crm.lead.view'), { id: c.leadId }] }, select: { id: true } }) : null;
      if (!c || (!lead && (c.leadId || c.userId !== auth().userId))) throw new NotFoundException({ code: 'CALL_NOT_FOUND', message: 'Call not found' });
      if (!c.customerId) throw new BadRequestException({ code: 'NO_CUSTOMER', message: 'Put this call on a lead first' });
      await tx.call.update({ where: { id }, data: { support: true } });
      await this.db.audit(tx, { workspaceId: c.workspaceId, entity: 'call', entityId: id, action: 'call.sent_to_support' });
      live.publish(tenantId(), { type: 'call.updated', leadId: c.leadId, userId: c.userId, callId: id });
      return { ok: true };
    });
  }

  /** Calls come with Follow-ups & Calling; the help desk alone has none. */
  private assertCalling() {
    if (!auth().features.has('module.followups')) throw new ForbiddenException({ code: 'FEATURE_DISABLED', message: 'Support calls need the Follow-ups & Calling module' });
  }
}

/** Routes of SupportCallsController (Express). */
export const SupportCallsRoutes = controller({ prefix: 'api/v1', feature: 'module.support', create: (get) => new SupportCallsController(get(DbService)) }, (r, c) => {
  r.get('support-calls', { perm: 'support.ticket.view' }, (req) => c.list(query(req)));
  r.post('support-calls/:id/ticket', { perm: 'support.ticket.work' }, (req) => c.link(param(req, 'id'), req.body));
  r.post('support-calls/:id/dismiss', { perm: 'support.ticket.work' }, (req) => c.dismiss(param(req, 'id')));
  r.post('calls/:id/support', { perm: 'crm.lead.view' }, (req) => c.send(param(req, 'id')));
});
