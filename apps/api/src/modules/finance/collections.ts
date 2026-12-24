import { BadRequestException, NotFoundException } from '../../http/exceptions';
import { z } from 'zod';
import { ageBucket, AGE_BUCKETS, daysPastDue, nextInstalmentDue, planDue, reminderStageFor } from '@ubos/shared';
import type { Tx } from '@ubos/database';
import { DbService } from '../../common/db.service';
import { auth, ctx, tenantId } from '../../common/context';
import { parse } from '../../common/errors';
import { istDate, istText } from '../../common/ist';
import { activity, noteOnLead } from '../../common/lead-ops';
import { notify } from '../../common/notify';
import { holdOrderAccess, orderLinkFor } from '../checkout/order-access';
import { invoiceScope, scopeFilter } from '../../common/scope';
import { Mailer } from '../../auth/mailer';
import { controller, param } from '../../http/router';

const VIEW = 'finance.invoice.view', WORK = 'finance.invoice.manage';
const Plan = z.object({ instalments: z.array(z.object({ dueAt: z.coerce.date(), amountPaise: z.number().int().min(100) })).max(36) });
const money = (p: number) => `₹${(p / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const rupees = (p: number) => (p / 100).toFixed(2);
const cell = (v: unknown) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const IST_TIME = 'Asia/Kolkata';

/** Moves the invoice's due date to the first instalment not yet paid. Called whenever the plan or the amount paid changes. */
export async function refreshInvoiceDue(tx: Tx, invoiceId: string) {
  const inv = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId }, select: { dueAt: true, paidPaise: true, creditedPaise: true, refundedPaise: true } });
  const plan = await tx.invoiceInstalment.findMany({ where: { invoiceId } });
  const next = nextInstalmentDue(plan, inv.paidPaise + inv.creditedPaise - inv.refundedPaise);
  await holdOrderAccess(tx, invoiceId, next);
  if (!plan.length) return;
  if (next && next.getTime() !== inv.dueAt?.getTime()) await tx.invoice.update({ where: { id: invoiceId }, data: { dueAt: next, reminderStage: 0 } });
}

async function reminderEmail(tx: Tx, inv: { id: string; number: string | null; duePaise: number; paidPaise: number; creditedPaise: number; refundedPaise: number; dueAt: Date | null; customerId: string; workspaceId: string }, org: string) {
  const c = await tx.customer.findUniqueOrThrow({ where: { id: inv.customerId }, select: { name: true, email: true, emailOptOut: true } });
  if (!c.email || c.emailOptOut) return null;
  const link = await tx.paymentLink.findFirst({ where: { invoiceId: inv.id, status: 'created' }, select: { url: true } });
  // Paid in parts: only the part whose day has come (or comes next), not the whole bill.
  const plan = await tx.invoiceInstalment.findMany({ where: { invoiceId: inv.id } });
  const part = planDue(plan, inv.paidPaise + inv.creditedPaise - inv.refundedPaise, new Date());
  const due = Math.min(inv.duePaise, part?.amountPaise ?? inv.duePaise);
  const order = await orderLinkFor(tx, inv.id);
  const when = inv.dueAt ? inv.dueAt.toLocaleDateString('en-IN', { timeZone: IST_TIME, day: 'numeric', month: 'short', year: 'numeric' }) : null;
  return { to: c.email, subject: `Payment reminder: invoice ${inv.number}`, text: [`Hello ${c.name},`, '', `This is a reminder that ${money(due)} is due on invoice ${inv.number}${when ? `, due ${when}` : ''}.`, order || link ? `You can pay here: ${order ?? link!.url}` : '', '', `Thank you,`, org].filter((x, i, a) => x || a[i - 1]).join('\n') };
}

export class CollectionsReminders {
  constructor(private db: DbService, private mailer: Mailer) {}

  /** Each invoice moves through the reminder days once. Runs in the morning; "Run now" ignores the hour. */
  async run(tenantName: string, force: boolean) {
    const now = new Date();
    const hour = Number(now.toLocaleString('en-GB', { timeZone: IST_TIME, hour: '2-digit', hour12: false }));
    if (!force && hour < 9) return 0;
    const open = await this.db.tenant((tx) => tx.invoice.findMany({ where: { status: 'issued', dueAt: { not: null }, duePaise: { gt: 0 } }, take: 2000 }));
    let sent = 0;
    for (const inv of open) {
      if (!inv.dueAt) continue;
      const days = daysPastDue(inv.dueAt, now);
      const stage = reminderStageFor(days);
      if (stage <= inv.reminderStage) continue;
      const mail = await this.db.tenant(async (tx) => {
        // Claimed first, so two runs can never remind twice.
        const claimed = await tx.invoice.updateMany({ where: { id: inv.id, reminderStage: inv.reminderStage }, data: { reminderStage: stage, lastReminderAt: now } });
        if (!claimed.count) return null;
        const lead = await (inv.leadId ? tx.lead.findUnique({ where: { id: inv.leadId } }) : null);
        const ids = [...new Set([lead?.ownerId, inv.createdById].filter(Boolean) as string[])];
        const due = inv.duePaise;
        await notify(tx, ids, { type: 'reminder', title: days > 0 ? `Invoice ${inv.number} is ${days} ${days === 1 ? 'day' : 'days'} overdue` : days === 0 ? `Invoice ${inv.number} is due today` : `Invoice ${inv.number} is due in ${-days} days`, body: `${inv.customerName}: ${money(due)} due`, link: `/app/invoices/${inv.id}` });
        const profile = await tx.billingProfile.findUnique({ where: { workspaceId: inv.workspaceId }, select: { autoRemind: true, legalName: true } });
        // Whoever chose to pay in parts on a checkout page (8.15) is always reminded.
        if (!profile?.autoRemind && !(await orderLinkFor(tx, inv.id))) return null;
        const m = await reminderEmail(tx, inv, profile?.legalName || tenantName);
        if (m && lead) await tx.leadActivity.create({ data: activity(lead, null, { type: 'message', remark: `Payment reminder emailed for invoice ${inv.number}`, data: { invoiceId: inv.id, channel: 'email' } }) });
        return m;
      });
      sent++;
      if (mail) await this.mailer.send(mail.to, mail.subject, mail.text).catch(() => undefined);
    }
    return sent;
  }
}

/** Who owes what: ageing, instalment plans, reminders and the customer ledger. */
export class CollectionsController {
  constructor(private db: DbService, private mailer: Mailer) {}

  private async invoice(tx: Tx, id: string, perm: string) {
    const inv = await tx.invoice.findFirst({ where: { AND: [{ id }, await invoiceScope(tx, perm as never)] }, include: { instalments: { orderBy: { dueAt: 'asc' } } } });
    if (!inv) throw new NotFoundException({ code: 'INVOICE_NOT_FOUND', message: 'Invoice not found' });
    return inv;
  }

  private async open(tx: Tx) {
    return tx.invoice.findMany({ where: { AND: [await invoiceScope(tx, VIEW as never), { status: 'issued', duePaise: { gt: 0 } }] }, orderBy: [{ dueAt: 'asc' }], take: 5000, select: { id: true, number: true, customerId: true, customerName: true, leadId: true, dueAt: true, issuedAt: true, totalPaise: true, paidPaise: true, creditedPaise: true, debitedPaise: true, duePaise: true, lastReminderAt: true } });
  }

  collections() {
    return this.db.tenant(async (tx) => {
      const now = new Date();
      const rows = await this.open(tx);
      const ageing = Object.fromEntries(AGE_BUCKETS.map((b) => [b, 0])) as Record<(typeof AGE_BUCKETS)[number], number>;
      const out = rows.map((r) => {
        const due = r.duePaise;
        const bucket = ageBucket(r.dueAt, now);
        ageing[bucket] += due;
        return { ...r, duePaise: due, bucket, daysPast: r.dueAt ? daysPastDue(r.dueAt, now) : null };
      });
      const byCustomer = [...out.reduce((m, r) => { const e = m.get(r.customerId) ?? { customerId: r.customerId, name: r.customerName, duePaise: 0, invoices: 0 }; e.duePaise += r.duePaise; e.invoices++; return m.set(r.customerId, e); }, new Map<string, { customerId: string; name: string; duePaise: number; invoices: number }>()).values()].sort((a, b) => b.duePaise - a.duePaise).slice(0, 10);
      return { rows: out.sort((a, b) => (b.daysPast ?? -9999) - (a.daysPast ?? -9999)), ageing, totalPaise: out.reduce((s, r) => s + r.duePaise, 0), byCustomer, canWork: !!auth().permissions[WORK] };
    });
  }

  csv() {
    return this.db.tenant(async (tx) => {
      const now = new Date();
      const lines = (await this.open(tx)).map((r) => [r.number, r.customerName, r.issuedAt ? istDate(r.issuedAt) : '', r.dueAt ? istDate(r.dueAt) : '', r.dueAt ? Math.max(0, daysPastDue(r.dueAt, now)) : 0, rupees(r.totalPaise), rupees(r.paidPaise), rupees(r.creditedPaise - r.debitedPaise), rupees(r.duePaise)].map(cell).join(','));
      return [['Invoice no', 'Customer', 'Invoice date (IST)', 'Due date (IST)', 'Days overdue', 'Invoice total', 'Paid', 'Credit less debit notes', 'Due'].join(','), ...lines].join('\n');
    });
  }

  plan(id: string) {
    return this.db.tenant(async (tx) => (await this.invoice(tx, id, VIEW)).instalments);
  }

  /** Replaces the plan. An empty list removes it. The amounts must add up to the invoice total. */
  savePlan(id: string, body: unknown) {
    const { instalments } = parse(Plan, body);
    return this.db.tenant(async (tx) => {
      const inv = await this.invoice(tx, id, WORK);
      if (inv.status === 'cancelled') throw new BadRequestException({ code: 'CANCELLED', message: 'This invoice is cancelled' });
      const sum = instalments.reduce((s, i) => s + i.amountPaise, 0);
      if (instalments.length && sum !== inv.totalPaise) throw new BadRequestException({ code: 'PLAN_TOTAL', message: `The instalments add up to ${money(sum)}, but the invoice is ${money(inv.totalPaise)}` });
      await tx.invoiceInstalment.deleteMany({ where: { invoiceId: id } });
      if (instalments.length) await tx.invoiceInstalment.createMany({ data: instalments.map((i, position) => ({ tenantId: tenantId(), invoiceId: id, position, dueAt: i.dueAt, amountPaise: i.amountPaise })) });
      await refreshInvoiceDue(tx, id);
      await this.db.audit(tx, { workspaceId: inv.workspaceId, entity: 'invoice', entityId: id, action: 'invoice.plan_changed', newValue: { number: inv.number, instalments: instalments.length } });
      return tx.invoiceInstalment.findMany({ where: { invoiceId: id }, orderBy: { dueAt: 'asc' } });
    });
  }

  async remind(id: string) {
    const mail = await this.db.tenant(async (tx) => {
      const inv = await this.invoice(tx, id, WORK);
      if (inv.status !== 'issued' || inv.duePaise <= 0) throw new BadRequestException({ code: 'NOTHING_DUE', message: 'Nothing is due on this invoice' });
      const c = await tx.customer.findUniqueOrThrow({ where: { id: inv.customerId }, select: { email: true, emailOptOut: true, name: true } });
      if (!c.email) throw new BadRequestException({ code: 'NO_ADDRESS', message: `${c.name} has no email address` });
      if (c.emailOptOut) throw new BadRequestException({ code: 'OPTED_OUT', message: `${c.name} opted out of email` });
      const profile = await tx.billingProfile.findUnique({ where: { workspaceId: inv.workspaceId }, select: { legalName: true } });
      const m = await reminderEmail(tx, inv, profile?.legalName ?? ctx().tenant!.name);
      await tx.invoice.update({ where: { id }, data: { lastReminderAt: new Date() } });
      await noteOnLead(tx, inv.leadId, auth().userId, { type: 'message', remark: `Payment reminder emailed for invoice ${inv.number}`, data: { invoiceId: id, channel: 'email' } });
      return m!;
    });
    await this.mailer.send(mail.to, mail.subject, mail.text);
    return { ok: true, at: istText(new Date()) };
  }

  /** Every invoice and payment for one customer, oldest first, with a running balance. Limited to the leads and direct bills the person can see. */
  ledger(id: string) {
    return this.db.tenant(async (tx) => {
      const scope = await scopeFilter(tx, VIEW as never);
      const c = await tx.customer.findUnique({ where: { id }, select: { id: true, name: true, code: true, mergedIntoId: true } });
      const merged = (await tx.customer.findMany({ where: { mergedIntoId: id }, select: { id: true } })).map((x) => x.id);
      const leads = c ? await tx.lead.findMany({ where: { AND: [scope, { customerId: { in: [id, ...merged] } }] }, select: { id: true } }) : [];
      const direct = c ? (await tx.invoice.findMany({ where: { AND: [await invoiceScope(tx, VIEW as never), { leadId: null, customerId: { in: [id, ...merged] } }] }, select: { id: true } })).map((i) => i.id) : [];
      if (!c || !(leads.length || direct.length)) throw new NotFoundException({ code: 'CUSTOMER_NOT_FOUND', message: 'Customer not found' });
      const leadIds = leads.map((l) => l.id);
      const bills = { OR: [{ leadId: { in: leadIds } }, { id: { in: direct } }] };
      const [invoices, payments, notes] = await Promise.all([
        tx.invoice.findMany({ where: { ...bills, status: 'issued' }, select: { id: true, number: true, issuedAt: true, totalPaise: true } }),
        tx.payment.findMany({ where: { OR: [{ leadId: { in: leadIds } }, { invoiceId: { in: direct } }], isVoided: false }, select: { id: true, invoiceId: true, receiptNumber: true, amountPaise: true, mode: true, reference: true, receivedAt: true } }),
        tx.creditNote.findMany({ where: { invoice: bills, status: 'issued' }, select: { id: true, kind: true, number: true, issuedAt: true, totalPaise: true, refundPaise: true, refundedAt: true, refundMode: true, invoice: { select: { number: true } } } }),
      ]);
      const entries = [
        ...invoices.map((i) => ({ at: i.issuedAt!, kind: 'invoice', ref: i.number, id: i.id, debitPaise: i.totalPaise, creditPaise: 0, note: 'Invoice' })),
        ...payments.map((p) => ({ at: p.receivedAt, kind: 'payment', ref: p.receiptNumber ?? p.reference, id: p.id, debitPaise: 0, creditPaise: p.amountPaise, note: `Payment (${p.mode})${p.invoiceId ? '' : ' not on an invoice'}` })),
        ...notes.map((c) => ({ at: c.issuedAt, kind: c.kind === 'debit' ? 'debit_note' : 'credit_note', ref: c.number, id: c.id, debitPaise: c.kind === 'debit' ? c.totalPaise : 0, creditPaise: c.kind === 'debit' ? 0 : c.totalPaise, note: `${c.kind === 'debit' ? 'Debit' : 'Credit'} note on ${c.invoice.number}` })),
        ...notes.filter((c) => c.refundPaise > 0).map((c) => ({ at: c.refundedAt!, kind: 'refund', ref: c.number, id: c.id, debitPaise: c.refundPaise, creditPaise: 0, note: `Refund paid (${c.refundMode})` })),
      ].sort((a, b) => a.at.getTime() - b.at.getTime() || (a.kind === 'invoice' ? -1 : 1));
      let balance = 0;
      const rows = entries.map((e) => { balance += e.debitPaise - e.creditPaise; return { ...e, balancePaise: balance }; });
      return { customer: { id: c.id, name: c.name, code: c.code }, rows, balancePaise: balance, billedPaise: invoices.reduce((s, i) => s + i.totalPaise, 0) - notes.reduce((s, c) => s + (c.kind === 'debit' ? -c.totalPaise : c.totalPaise), 0), receivedPaise: payments.reduce((s, p) => s + p.amountPaise, 0) - notes.reduce((s, c) => s + c.refundPaise, 0) };
    });
  }
}

/** Routes of CollectionsController (Express). */
export const CollectionsRoutes = controller({ prefix: 'api/v1', feature: 'svc.invoices', create: (get) => new CollectionsController(get(DbService), get(Mailer)) }, (r, c) => {
  r.get('collections', { perm: VIEW }, () => c.collections());
  r.get('collections.csv', { perm: VIEW, headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="money-due.csv"' } }, () => c.csv());
  r.get('invoices/:id/instalments', { perm: VIEW }, (req) => c.plan(param(req, 'id')));
  r.put('invoices/:id/instalments', { perm: WORK }, (req) => c.savePlan(param(req, 'id'), req.body));
  r.post('invoices/:id/remind', { perm: WORK, status: 200 }, (req) => c.remind(param(req, 'id')));
  r.get('customers/:id/ledger', { perm: VIEW }, (req) => c.ledger(param(req, 'id')));
});
