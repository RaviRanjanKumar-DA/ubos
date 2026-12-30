import { z } from 'zod';
import { amountInWords, computeCredit, computeDebit, CREDIT_REASONS, creditNoteLastDay, DEBIT_REASONS, financialYear, GST_STATES, noteReason } from '@ubos/shared';
import type { PermissionKey } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { auth, tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { parse } from '../../common/errors';
import { istDate } from '../../common/ist';
import { noteOnLead } from '../../common/lead-ops';
import { invoiceScope } from '../../common/scope';
import { BadRequestException, NotFoundException } from '../../http/exceptions';
import { refuseIfRegistered, printedTaxDocs } from '../tax-docs/tax-docs-core';
import { controller, param, query } from '../../http/router';
import { refreshInvoiceDue } from './collections';
import { givePointsBack, takePointsForRefund, undoPointsForRefund } from './loyalty';

const VIEW = 'finance.invoice.view', ISSUE = 'finance.invoice.issue';
const Make = z.object({
  kind: z.enum(['credit', 'debit']).default('credit'),
  reason: z.string(),
  note: z.string().trim().max(500).nullable().optional(),
  withGst: z.boolean().default(true),
  lines: z.array(z.object({ itemId: z.string().uuid(), taxablePaise: z.number().int().min(1).max(2_000_000_000), qty: z.number().int().min(1).max(100_000).nullable().optional() }).strict()).min(1).max(100),
}).strict().refine((v) => v.reason in (v.kind === 'debit' ? DEBIT_REASONS : CREDIT_REASONS), { message: 'Choose a reason', path: ['reason'] }).refine((v) => v.reason !== 'other' || (v.note ?? '').length >= 3, { message: 'Write the reason', path: ['note'] });
const Refund = z.object({ amountPaise: z.number().int().min(1).max(2_000_000_000), mode: z.enum(['cash', 'upi', 'card', 'bank', 'cheque', 'online']), reference: z.string().trim().max(80).nullable().optional(), refundedAt: z.coerce.date().optional() }).strict();
const Reason = z.object({ reason: z.string().trim().min(3).max(500) }).strict();
const ListQ = z.object({ q: z.string().trim().max(80).optional() });
const money = (p: number) => `₹${(p / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/** Everything the printed credit note needs. Also used by the customer portal, with its own `where`. */
export async function printableCreditNote(tx: Tx, where: Prisma.CreditNoteWhereInput) {
  const n = await tx.creditNote.findFirst({ where, include: { items: { orderBy: { position: 'asc' } }, invoice: true } });
  if (!n) return null;
  const i = n.invoice;
  const customer = await tx.customer.findUniqueOrThrow({ where: { id: i.customerId }, select: { code: true, mobile: true, email: true } });
  const { invoice: _i, createdById: _c, tenantId: _t, workspaceId: _w, ...safe } = n;
  return {
    ...safe, words: amountInWords(n.totalPaise), reasonText: noteReason(n.reason), seller: i.seller, placeOfSupply: i.placeOfSupply, stateName: GST_STATES[i.placeOfSupply] ?? '',
    ...(await printedTaxDocs(tx, i.id, n.kind === 'debit' ? 'DBN' : 'CRN', n.id)),
    customerName: i.customerName, customerGstin: i.customerGstin, customerAddress: i.customerAddress, customer, invoice: { id: i.id, number: i.number, issuedAt: i.issuedAt },
  };
}

/** Credit and debit notes (8.2): take value and its GST off an issued invoice or add some, and record money paid back. Same lock as payments, so the two never cross. */
export class CreditNotesController {
  constructor(private db: DbService) {}

  lock(tx: Tx, invoiceId: string) { return tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`invoice-pay:${invoiceId}`}))`; }

  private async invoice(tx: Tx, id: string, perm: PermissionKey) {
    const inv = await tx.invoice.findFirst({ where: { AND: [{ id }, await invoiceScope(tx, perm)] }, include: { items: { orderBy: { position: 'asc' } } } });
    if (!inv) throw new NotFoundException({ code: 'INVOICE_NOT_FOUND', message: 'Invoice not found' });
    return inv;
  }

  /** Finds the note, waits for its invoice's lock, then reads both again. */
  private async locked(tx: Tx, id: string, perm: PermissionKey = ISSUE) {
    const where = { AND: [{ id }, { invoice: await invoiceScope(tx, perm) }] };
    const first = await tx.creditNote.findFirst({ where, select: { invoiceId: true } });
    if (!first) throw new NotFoundException({ code: 'CREDIT_NOTE_NOT_FOUND', message: 'Credit note not found' });
    await this.lock(tx, first.invoiceId);
    return tx.creditNote.findUniqueOrThrow({ where: { id }, include: { invoice: true } });
  }

  private async log(tx: Tx, inv: { leadId: string | null; id: string }, noteId: string, remark: string) {
    await noteOnLead(tx, inv.leadId, auth().userId, { type: 'payment', remark, data: { invoiceId: inv.id, creditNoteId: noteId } });
  }

  create(invoiceId: string, body: unknown) {
    const input = parse(Make, body);
    return this.db.tenant((tx) => this.issue(tx, invoiceId, input, ISSUE));
  }

  /** Makes the note inside the caller's transaction. Loyalty points come through here too, with their own reason. */
  async issue(tx: Tx, invoiceId: string, input: z.infer<typeof Make>, perm: PermissionKey) {
    await this.lock(tx, invoiceId);
    const inv = await this.invoice(tx, invoiceId, perm);
    if (inv.status !== 'issued') throw new BadRequestException({ code: 'NOT_ISSUED', message: 'A credit or debit note can only be made on an issued invoice' });
    const seller = await tx.billingProfile.findUniqueOrThrow({ where: { workspaceId: inv.workspaceId } });
    const now = new Date();
    const debit = input.kind === 'debit';
    const lastDay = creditNoteLastDay(istDate(inv.issuedAt!));
    const hasGst = inv.cgstPaise + inv.sgstPaise + inv.igstPaise > 0;
    const withGst = hasGst && (debit || input.withGst); // a debit note always charges the line's GST
    if (!debit && withGst && istDate(now) > lastDay) throw new BadRequestException({ code: 'GST_TOO_LATE', message: `GST on this invoice could be reduced only until ${lastDay}. Make the credit note without GST.` });
    const before = await tx.creditNoteItem.findMany({ where: { creditNote: { invoiceId, status: 'issued', kind: 'credit' } } });
    const calc = debit ? computeDebit(inv.items, input.lines, { intraState: !inv.igstPaise, registered: hasGst }) : computeCredit(inv, before, input.lines, withGst);
    if (!calc.ok) {
      const over = calc.code === 'TOO_MUCH' ? calc : null;
      const item = inv.items.find((i) => i.id === over?.itemId);
      throw new BadRequestException({ code: calc.code, message: over ? `Only ${money(over.leftPaise ?? 0)} is left to credit on "${item?.description}"` : calc.code === 'NOTHING' ? 'Enter an amount' : 'That line is not on this invoice' });
    }
    if (calc.totalPaise <= 0) throw new BadRequestException({ code: 'NOTHING', message: 'The amount is too small' });
    if (debit && inv.totalPaise + inv.debitedPaise + calc.totalPaise > 2_000_000_000) throw new BadRequestException({ code: 'TOO_MUCH', message: 'That is more than one invoice can hold' });
    if (!debit) for (const l of input.lines) if (l.qty && l.qty > inv.items.find((i) => i.id === l.itemId)!.qty) throw new BadRequestException({ code: 'TOO_MANY', message: 'More pieces than were on the invoice' });
    const newDue = inv.duePaise - calc.totalPaise;
    if (!debit && await tx.paymentLink.count({ where: { invoiceId, status: 'created', amountPaise: { gt: Math.max(0, newDue) } } })) throw new BadRequestException({ code: 'OPEN_LINK', message: 'Cancel the open payment link first: it asks for more than will be due' });

    const fy = financialYear(now), prefix = debit ? seller.debitPrefix : seller.creditPrefix;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`invoice:${tenantId()}:${prefix}:${fy}`}))`;
    const series = await tx.invoiceSeries.upsert({ where: { tenantId_prefix_fy: { tenantId: tenantId(), prefix, fy } }, create: { tenantId: tenantId(), prefix, fy, next: 2 }, update: { next: { increment: 1 } } });
    const number = `${prefix}/${fy}/${String(series.next - 1).padStart(4, '0')}`;
    const { ok: _ok, lines, ...head } = calc;
    const n = await tx.creditNote.create({
      data: { tenantId: tenantId(), workspaceId: inv.workspaceId, invoiceId, kind: input.kind, number, reason: input.reason, note: input.note || null, withGst, issuedAt: now, createdById: auth().userId, ...head,
        items: { create: lines.map((l, position) => { const i = inv.items.find((x) => x.id === l.itemId)!; return { tenantId: tenantId(), position, description: i.description, hsnSac: i.hsnSac, qty: input.lines.find((x) => x.itemId === l.itemId)?.qty ?? null, gstBp: i.gstBp, ...l }; }) } },
    });
    const after = await tx.invoice.update({ where: { id: invoiceId }, data: debit ? { debitedPaise: { increment: n.totalPaise } } : { creditedPaise: { increment: n.totalPaise } }, select: { duePaise: true } });
    await refreshInvoiceDue(tx, invoiceId);
    await this.log(tx, inv, n.id, `${debit ? 'Debit' : 'Credit'} note ${number} of ${money(n.totalPaise)} on invoice ${inv.number}`);
    await this.db.audit(tx, { workspaceId: inv.workspaceId, entity: 'credit_note', entityId: n.id, action: `${input.kind}_note.issued`, newValue: { number, invoice: inv.number, reason: n.reason, totalPaise: n.totalPaise, cgst: n.cgstPaise, sgst: n.sgstPaise, igst: n.igstPaise } });
    return { id: n.id, number, totalPaise: n.totalPaise, duePaise: after.duePaise };
  }

  /** A wrong note is cancelled, never deleted, and its number is not used again. */
  cancel(id: string, body: unknown) {
    const { reason } = parse(Reason, body);
    return this.db.tenant(async (tx) => {
      const n = await this.locked(tx, id);
      if (n.status !== 'issued') throw new BadRequestException({ code: 'ALREADY_CANCELLED', message: 'This note is already cancelled' });
      await refuseIfRegistered(tx, n.kind === 'debit' ? 'DBN' : 'CRN', id);
      if (n.refundPaise > 0) throw new BadRequestException({ code: 'HAS_REFUND', message: 'Remove the refund on this credit note first' });
      const debit = n.kind === 'debit';
      const others = debit ? null : await tx.invoice.findUniqueOrThrow({ where: { id: n.invoiceId }, select: { refundedPaise: true, paidPaise: true, creditedPaise: true, debitedPaise: true, totalPaise: true } });
      if (others && others.refundedPaise > Math.max(0, others.paidPaise + others.creditedPaise - n.totalPaise - others.totalPaise - others.debitedPaise)) throw new BadRequestException({ code: 'HAS_REFUND', message: 'Money was already paid back because of this credit note. Remove that refund first.' });
      if (debit && await tx.paymentLink.count({ where: { invoiceId: n.invoiceId, status: 'created', amountPaise: { gt: Math.max(0, n.invoice.duePaise - n.totalPaise) } } })) throw new BadRequestException({ code: 'OPEN_LINK', message: 'Cancel the open payment link first: it asks for more than will be due' });
      await tx.creditNote.update({ where: { id }, data: { status: 'cancelled', cancelReason: reason, cancelledAt: new Date() } });
      await tx.invoice.update({ where: { id: n.invoiceId }, data: debit ? { debitedPaise: { decrement: n.totalPaise } } : { creditedPaise: { decrement: n.totalPaise } } });
      await refreshInvoiceDue(tx, n.invoiceId);
      if (n.reason === 'points') await givePointsBack(tx, id);
      await this.log(tx, n.invoice, id, `${debit ? 'Debit' : 'Credit'} note ${n.number} cancelled: ${reason}`);
      await this.db.audit(tx, { workspaceId: n.workspaceId, entity: 'credit_note', entityId: id, action: `${n.kind}_note.cancelled`, newValue: { number: n.number, reason } });
      return { ok: true };
    });
  }

  /** Notes that money was paid back (UBOS does not send the money). Never more than is owed to the customer. */
  refund(id: string, body: unknown) {
    const input = parse(Refund, body);
    return this.db.tenant((tx) => this.payBack(tx, id, input, ISSUE));
  }

  /** The same inside the caller's transaction (the shop counter gives money back with the goods). */
  async payBack(tx: Tx, id: string, input: z.infer<typeof Refund>, perm: PermissionKey) {
    const at = input.refundedAt ?? new Date();
    if (istDate(at) > istDate(new Date())) throw new BadRequestException({ code: 'FUTURE_DATE', message: 'The refund date cannot be in the future' });
    const n = await this.locked(tx, id, perm);
    if (n.status !== 'issued') throw new BadRequestException({ code: 'ALREADY_CANCELLED', message: 'This credit note is cancelled' });
    if (n.kind === 'debit') throw new BadRequestException({ code: 'DEBIT_NOTE', message: 'Money is paid back on a credit note, not a debit note' });
    if (n.refundPaise > 0) throw new BadRequestException({ code: 'HAS_REFUND', message: 'A refund is already recorded on this credit note' });
    const most = Math.min(n.totalPaise, Math.max(0, -n.invoice.duePaise));
    if (input.amountPaise > most) throw new BadRequestException({ code: 'TOO_MUCH', message: most ? `At most ${money(most)} can be paid back` : 'Nothing is owed to the customer on this invoice' });
    await tx.creditNote.update({ where: { id }, data: { refundPaise: input.amountPaise, refundMode: input.mode, refundReference: input.reference || null, refundedAt: at } });
    await tx.invoice.update({ where: { id: n.invoiceId }, data: { refundedPaise: { increment: input.amountPaise } } });
    await takePointsForRefund(tx, n.invoice, id, input.amountPaise);
    await this.log(tx, n.invoice, id, `${money(input.amountPaise)} paid back on credit note ${n.number} (${input.mode})`);
    await this.db.audit(tx, { workspaceId: n.workspaceId, entity: 'credit_note', entityId: id, action: 'credit_note.refunded', newValue: { number: n.number, amountPaise: input.amountPaise, mode: input.mode, reference: input.reference ?? null } });
    return { ok: true };
  }

  undoRefund(id: string, body: unknown) {
    const { reason } = parse(Reason, body);
    return this.db.tenant(async (tx) => {
      const n = await this.locked(tx, id);
      if (!n.refundPaise) throw new BadRequestException({ code: 'NO_REFUND', message: 'No refund is recorded on this credit note' });
      if (await tx.accountingRecord.count({ where: { entity: 'refund', entityId: id, state: 'synced' } })) throw new BadRequestException({ code: 'IN_ACCOUNTS', message: 'This refund is already in Tally. Correct it there.' });
      await tx.creditNote.update({ where: { id }, data: { refundPaise: 0, refundMode: null, refundReference: null, refundedAt: null } });
      await tx.invoice.update({ where: { id: n.invoiceId }, data: { refundedPaise: { decrement: n.refundPaise } } });
      await undoPointsForRefund(tx, id);
      await this.log(tx, n.invoice, id, `Refund of ${money(n.refundPaise)} on credit note ${n.number} removed: ${reason}`);
      await this.db.audit(tx, { workspaceId: n.workspaceId, entity: 'credit_note', entityId: id, action: 'credit_note.refund_removed', oldValue: { amountPaise: n.refundPaise, mode: n.refundMode, reference: n.refundReference }, newValue: { reason } });
      return { ok: true };
    });
  }

  list(q: unknown) {
    const { q: text } = parse(ListQ, q);
    return this.db.tenant(async (tx) => {
      const has = text ? { contains: text, mode: 'insensitive' as const } : undefined;
      const rows = await tx.creditNote.findMany({
        where: { AND: [{ invoice: await invoiceScope(tx, VIEW as never) }, has ? { OR: [{ number: has }, { invoice: { number: has } }, { invoice: { customerName: has } }] } : {}] },
        orderBy: { issuedAt: 'desc' }, take: 300,
        select: { id: true, kind: true, number: true, status: true, reason: true, issuedAt: true, totalPaise: true, refundPaise: true, invoice: { select: { id: true, number: true, customerName: true } } },
      });
      return { rows };
    });
  }

  one(id: string) {
    return this.db.tenant(async (tx) => {
      const n = await printableCreditNote(tx, { AND: [{ id }, { invoice: await invoiceScope(tx, VIEW as never) }] });
      if (!n) throw new NotFoundException({ code: 'CREDIT_NOTE_NOT_FOUND', message: 'Credit note not found' });
      return n;
    });
  }
}

/** Routes of CreditNotesController (Express). */
export const CreditNotesRoutes = controller({ prefix: 'api/v1', feature: 'svc.invoices', create: (get) => new CreditNotesController(get(DbService)) }, (r, c) => {
  r.post('invoices/:id/credit-notes', { perm: ISSUE }, (req) => c.create(param(req, 'id'), req.body));
  r.get('credit-notes', { perm: VIEW }, (req) => c.list(query(req)));
  r.get('credit-notes/:id', { perm: VIEW }, (req) => c.one(param(req, 'id')));
  r.post('credit-notes/:id/cancel', { perm: ISSUE, status: 200 }, (req) => c.cancel(param(req, 'id'), req.body));
  r.post('credit-notes/:id/refund', { perm: ISSUE, status: 200 }, (req) => c.refund(param(req, 'id'), req.body));
  r.post('credit-notes/:id/refund/undo', { perm: ISSUE, status: 200 }, (req) => c.undoRefund(param(req, 'id'), req.body));
});
