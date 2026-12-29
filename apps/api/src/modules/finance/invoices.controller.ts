import { BadRequestException, ConflictException, NotFoundException } from '../../http/exceptions';
import { z } from 'zod';
import { BASE_CURRENCY, formatMoney, toInrPaise, buyerGap, computeInvoice, financialYear, GST_RATES_BP, GST_STATES, validGstin } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { DbService } from '../../common/db.service';
import { auth, ctx, tenantId } from '../../common/context';
import { parse } from '../../common/errors';
import { istDate } from '../../common/ist';
import { noteOnLead } from '../../common/lead-ops';
import { recordInvoicePayment } from './invoice-payments';
import { invoiceScope, scopeFilter } from '../../common/scope';
import { controller, param, query } from '../../http/router';
import { lotsOnBill } from '../orders/lots';
import { printedTaxDocs, refuseIfRegistered } from '../tax-docs/tax-docs-core';

const VIEW = 'finance.invoice.view', WORK = 'finance.invoice.manage', ISSUE = 'finance.invoice.issue', SETUP = 'finance.settings';
const Gstin = z.string().trim().toUpperCase().refine(validGstin, 'That GSTIN is not valid');
const State = z.string().refine((s) => !!GST_STATES[s], 'Choose a state');
const Profile = z.object({
  legalName: z.string().trim().min(2).max(160), gstin: Gstin.nullable().optional(), stateCode: State, address: z.string().trim().min(5).max(500), email: z.string().trim().email().max(160).nullable().optional(), phone: z.string().trim().max(30).nullable().optional(),
  invoicePrefix: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,6}$/, 'Use up to 6 letters or digits').default('INV'), creditPrefix: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,6}$/, 'Use up to 6 letters or digits').default('CN'), debitPrefix: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,6}$/, 'Use up to 6 letters or digits').default('DN'), autoRemind: z.boolean().default(false), terms: z.string().trim().max(2000).nullable().optional(), bankDetails: z.string().trim().max(1000).nullable().optional(),
}).refine((p) => !p.gstin || p.gstin.slice(0, 2) === p.stateCode, { message: 'The GSTIN belongs to a different state', path: ['gstin'] }).refine((p) => new Set([p.invoicePrefix, p.creditPrefix, p.debitPrefix]).size === 3, { message: 'Invoices, credit notes and debit notes each need their own prefix', path: ['creditPrefix'] });
const Item = z.object({ description: z.string().trim().min(1).max(300), hsnSac: z.string().trim().regex(/^\d{4,8}$/, 'HSN or SAC is 4 to 8 digits').nullable().optional(), qty: z.number().int().min(1).max(100_000), unitPaise: z.number().int().min(0).max(1_000_000_000), discountPaise: z.number().int().min(0).default(0), gstBp: z.number().int().refine((n) => (GST_RATES_BP as readonly number[]).includes(n), 'Choose a GST rate') })
  .refine((i) => i.discountPaise <= i.qty * i.unitPaise, 'A discount cannot be more than the amount');
export const BillDetails = z.object({ items: z.array(Item).min(1).max(100), placeOfSupply: State.nullable().optional(), customerGstin: Gstin.nullable().optional(), customerAddress: z.string().trim().max(500).nullable().optional(), dueAt: z.coerce.date().nullable().optional(), notes: z.string().trim().max(2000).nullable().optional(), terms: z.string().trim().max(2000).nullable().optional() });
export const BillPayment = z.object({ amountPaise: z.number().int().min(1), mode: z.enum(['cash', 'upi', 'card', 'bank', 'cheque', 'online']).default('upi'), reference: z.string().trim().max(80).nullable().optional(), receivedAt: z.coerce.date().optional() });
const Reason = z.object({ reason: z.string().trim().min(3).max(500) });
const ListQ = z.object({ view: z.enum(['all', 'draft', 'unpaid', 'overdue', 'paid', 'cancelled']).default('all'), q: z.string().trim().max(80).optional() });
const RegQ = z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });

const money = (p: number) => `₹${(p / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const cell = (v: unknown) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const rupees = (p: number) => (p / 100).toFixed(2);

export type InvoiceDraftInput = z.infer<typeof BillDetails>;

/** A draft GST invoice for a lead (also used by sales orders, 6.11) or a direct bill without one (8.18, `name` is what is printed). Needs the business line's billing details. */
export async function draftInvoice(db: DbService, tx: Tx, lead: { id: string | null; workspaceId: string; customerId: string; name?: string }, raw: InvoiceDraftInput, quoteId: string | null) {
  const input = parse(BillDetails, raw);
  const seller = await tx.billingProfile.findUnique({ where: { workspaceId: lead.workspaceId } });
  if (!seller) throw new BadRequestException({ code: 'NO_BILLING_PROFILE', message: 'Add your billing details first (Invoices → Billing details)' });
  const c = await tx.customer.findUniqueOrThrow({ where: { id: lead.customerId } });
  const gstin = input.customerGstin === undefined ? c.gstin : input.customerGstin;
  const placeOfSupply = input.placeOfSupply || (gstin ? gstin.slice(0, 2) : null) || c.stateCode || seller.stateCode;
  const calc = computeInvoice(input.items, { intraState: placeOfSupply === seller.stateCode, registered: !!seller.gstin });
  const { lines, ...head } = calc;
  const inv = await tx.invoice.create({
    data: { tenantId: tenantId(), workspaceId: lead.workspaceId, leadId: lead.id, customerId: lead.customerId, quoteId, placeOfSupply, customerName: lead.name ?? c.name, customerGstin: gstin ?? null, customerAddress: input.customerAddress ?? c.billingAddress, dueAt: input.dueAt ?? null, notes: input.notes ?? null, terms: input.terms ?? seller.terms, createdById: auth().userId, ...head,
      items: { create: input.items.map((i, position) => ({ tenantId: tenantId(), position, description: i.description, hsnSac: i.hsnSac ?? null, qty: i.qty, unitPaise: i.unitPaise, discountPaise: i.discountPaise, gstBp: i.gstBp, ...lines[position] })) } },
    include: { items: true },
  });
  await db.audit(tx, { workspaceId: lead.workspaceId, entity: 'invoice', entityId: inv.id, action: 'invoice.drafted', newValue: { totalPaise: inv.totalPaise, quoteId } });
  return inv;
}

/** Numbers run without gaps per series and financial year: taken under a lock that is held until the bill is saved. */
export async function nextInvoiceNumber(tx: Tx, prefix: string, fy: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`invoice:${tenantId()}:${prefix}:${fy}`}))`;
  const series = await tx.invoiceSeries.upsert({ where: { tenantId_prefix_fy: { tenantId: tenantId(), prefix, fy } }, create: { tenantId: tenantId(), prefix, fy, next: 2 }, update: { next: { increment: 1 } } });
  return `${prefix}/${fy}/${String(series.next - 1).padStart(4, '0')}`;
}

/** Gives a draft its number and freezes it. The caller has already checked who may issue it. `given`: a counter without internet has already printed the bill with a number of its own series (8.32). */
export async function issueInvoice(db: DbService, tx: Tx, inv: Prisma.InvoiceGetPayload<{ include: { items: true } }>, given?: { number: string; at: Date }) {
  if (inv.status !== 'draft') throw new BadRequestException({ code: 'NOT_DRAFT', message: 'This invoice has already been issued' });
  if (inv.totalPaise <= 0) throw new BadRequestException({ code: 'ZERO_TOTAL', message: 'An invoice needs an amount' });
  const seller = await tx.billingProfile.findUnique({ where: { workspaceId: inv.workspaceId } });
  if (!seller) throw new BadRequestException({ code: 'NO_BILLING_PROFILE', message: 'Add your billing details first (Invoices → Billing details)' });
  const direct = !inv.leadId;
  const gap = direct ? buyerGap({ registered: !!seller.gstin, name: inv.customerName, address: inv.customerAddress, gstin: inv.customerGstin, taxablePaise: inv.taxablePaise }) : null;
  if (gap) throw new BadRequestException({ code: 'BUYER_DETAILS', message: gap });
  const now = given?.at ?? new Date();
  const fy = financialYear(now);
  const number = given?.number ?? await nextInvoiceNumber(tx, seller.invoicePrefix, fy);
  // The bill is worked out again with today's billing details, then frozen.
  const items = inv.items.map((i) => ({ description: i.description, hsnSac: i.hsnSac, qty: i.qty, unitPaise: i.unitPaise, discountPaise: i.discountPaise, gstBp: i.gstBp }));
  const { lines, ...head } = computeInvoice(items, { intraState: inv.placeOfSupply === seller.stateCode, registered: !!seller.gstin });
  for (const [k, it] of inv.items.entries()) await tx.invoiceItem.update({ where: { id: it.id }, data: lines[k] });
  const sellerSnapshot = { legalName: seller.legalName, gstin: seller.gstin, stateCode: seller.stateCode, address: seller.address, email: seller.email, phone: seller.phone, bankDetails: seller.bankDetails };
  const out = await tx.invoice.update({ where: { id: inv.id }, data: { status: 'issued', number, fy, issuedAt: now, seller: sellerSnapshot, ...head }, include: { items: { orderBy: { position: 'asc' } } } });
  // A direct bill only adds to what is known about the customer, and nothing to the shared walk-in record.
  if (direct) await tx.customer.updateMany({ where: { id: inv.customerId, isWalkIn: false }, data: { ...(inv.customerGstin ? { gstin: inv.customerGstin, stateCode: inv.placeOfSupply } : {}), ...(inv.customerAddress ? { billingAddress: inv.customerAddress } : {}) } });
  else if (inv.customerGstin || inv.customerAddress) await tx.customer.update({ where: { id: inv.customerId }, data: { gstin: inv.customerGstin, billingAddress: inv.customerAddress, stateCode: inv.placeOfSupply } });
  await noteOnLead(tx, inv.leadId, auth().userId, { type: 'payment', remark: `Invoice ${number} issued: ${money(out.totalPaise)}`, data: { invoiceId: inv.id } });
  await db.audit(tx, { workspaceId: inv.workspaceId, entity: 'invoice', entityId: inv.id, action: 'invoice.issued', newValue: { number, totalPaise: out.totalPaise, cgst: out.cgstPaise, sgst: out.sgstPaise, igst: out.igstPaise } });
  return out;
}

/** GST invoices. Once issued an invoice cannot be edited; it can only be cancelled with a reason, and its number is never reused. */
export class InvoicesController {
  constructor(private db: DbService) {}

  private ws() {
    const w = auth().workspaceId;
    if (!w) throw new BadRequestException({ code: 'WORKSPACE_REQUIRED', message: 'Choose a business line first' });
    return w;
  }
  private profile(tx: Tx, workspaceId: string) { return tx.billingProfile.findUnique({ where: { workspaceId } }); }
  private async needProfile(tx: Tx, workspaceId: string) {
    const p = await this.profile(tx, workspaceId);
    if (!p) throw new BadRequestException({ code: 'NO_BILLING_PROFILE', message: 'Add your billing details first (Invoices → Billing details)' });
    return p;
  }
  private async find(tx: Tx, id: string, perm: string) {
    const inv = await tx.invoice.findFirst({ where: { AND: [{ id }, await invoiceScope(tx, perm as never)] }, include: { items: { orderBy: { position: 'asc' } } } });
    if (!inv) throw new NotFoundException({ code: 'INVOICE_NOT_FOUND', message: 'Invoice not found' });
    return inv;
  }

  getProfile() {
    const ws = this.ws();
    return this.db.tenant(async (tx) => ({ states: GST_STATES, rates: GST_RATES_BP, canEdit: !!auth().permissions[SETUP], profile: await this.profile(tx, ws) }));
  }

  saveProfile(body: unknown) {
    const input = parse(Profile, body);
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      const taken = [input.invoicePrefix, input.creditPrefix, input.debitPrefix];
      if (await tx.posCounter.count({ where: { code: { in: taken } } })) throw new BadRequestException({ code: 'PREFIX_TAKEN', message: 'A shop counter already begins its bill numbers with these letters' });
      const data = { legalName: input.legalName, gstin: input.gstin ?? null, stateCode: input.stateCode, address: input.address, email: input.email ?? null, phone: input.phone ?? null, invoicePrefix: input.invoicePrefix, creditPrefix: input.creditPrefix, debitPrefix: input.debitPrefix, autoRemind: input.autoRemind, terms: input.terms ?? null, bankDetails: input.bankDetails ?? null };
      const p = await tx.billingProfile.upsert({ where: { workspaceId: ws }, create: { ...data, tenantId: tenantId(), workspaceId: ws }, update: data });
      await this.db.audit(tx, { workspaceId: ws, entity: 'billing_profile', entityId: p.id, action: 'billing_profile.saved', newValue: { legalName: p.legalName, gstin: p.gstin, stateCode: p.stateCode } });
      return p;
    });
  }

  private place(inputPlace: string | null | undefined, gstin: string | null | undefined, customerState: string | null, sellerState: string) {
    return inputPlace || (gstin ? gstin.slice(0, 2) : null) || customerState || sellerState;
  }
  private totals(items: z.infer<typeof Item>[], place: string, seller: { stateCode: string; gstin: string | null }) {
    return computeInvoice(items, { intraState: place === seller.stateCode, registered: !!seller.gstin });
  }
  private itemRows(items: z.infer<typeof Item>[], calc: ReturnType<typeof computeInvoice>) {
    return items.map((i, position) => ({ tenantId: tenantId(), position, description: i.description, hsnSac: i.hsnSac ?? null, qty: i.qty, unitPaise: i.unitPaise, discountPaise: i.discountPaise, gstBp: i.gstBp, ...calc.lines[position] }));
  }
  private head(calc: ReturnType<typeof computeInvoice>) {
    const { lines: _l, ...t } = calc;
    return t;
  }

  private buildDraft(tx: Tx, lead: { id: string; workspaceId: string; customerId: string }, input: z.infer<typeof BillDetails>, quoteId: string | null) {
    return draftInvoice(this.db, tx, lead, input, quoteId);
  }

  create(body: unknown) {
    const { leadId, ...rest } = parse(z.object({ leadId: z.string().uuid() }).merge(BillDetails), body);
    return this.db.tenant(async (tx) => {
      const lead = await tx.lead.findFirst({ where: { AND: [{ id: leadId }, await scopeFilter(tx, WORK as never)] } });
      if (!lead) throw new NotFoundException({ code: 'LEAD_NOT_FOUND', message: 'Lead not found' });
      return this.buildDraft(tx, lead, rest, null);
    });
  }

  fromQuote(quoteId: string) {
    return this.db.tenant(async (tx) => {
      const q = await tx.quote.findUnique({ where: { id: quoteId }, include: { items: { orderBy: { position: 'asc' } } } });
      const lead = q ? await tx.lead.findFirst({ where: { AND: [{ id: q.leadId }, await scopeFilter(tx, WORK as never)] } }) : null;
      if (!q || !lead) throw new NotFoundException({ code: 'QUOTE_NOT_FOUND', message: 'Quote not found' });
      if (!['approved', 'sent', 'accepted'].includes(q.status)) throw new BadRequestException({ code: 'QUOTE_NOT_READY', message: 'Only an approved, sent or accepted quote can become an invoice' });
      const existing = await tx.invoice.findFirst({ where: { quoteId, status: { not: 'cancelled' } }, select: { id: true } });
      if (existing) throw new ConflictException({ code: 'ALREADY_INVOICED', message: 'This quote already has an invoice', id: existing.id } as object);
      // 6.5: GST invoices are in rupees. A quote in another currency is converted at the quote's own rate, and the
      // invoice notes say so (an export invoice also shows the foreign amount).
      const foreign = q.currency !== BASE_CURRENCY;
      const items = q.items.map((i) => ({ description: i.name, hsnSac: null, qty: i.qty, unitPaise: foreign ? toInrPaise(i.pricePaise, q.currency, q.fxRate) : i.pricePaise, discountPaise: 0, gstBp: Math.round(i.gstRate * 100) }));
      const fxNote = foreign ? `Quoted as ${formatMoney(q.totalPaise, q.currency)} at ₹${q.fxRate} per ${q.currency} (quote ${q.number}). Export of goods / services: zero-rated.` : null;
      return this.buildDraft(tx, lead, { items, notes: [fxNote, q.notes].filter(Boolean).join('\n') || null, terms: q.terms } as z.infer<typeof BillDetails>, q.id);
    });
  }

  update(id: string, body: unknown) {
    const input = parse(BillDetails, body);
    return this.db.tenant(async (tx) => {
      const inv = await this.find(tx, id, WORK);
      if (inv.status !== 'draft') throw new BadRequestException({ code: 'NOT_DRAFT', message: 'An issued invoice cannot be changed' });
      const seller = await this.needProfile(tx, inv.workspaceId);
      const c = await tx.customer.findUniqueOrThrow({ where: { id: inv.customerId } });
      const gstin = input.customerGstin === undefined ? inv.customerGstin : input.customerGstin;
      const placeOfSupply = this.place(input.placeOfSupply, gstin, c.stateCode, seller.stateCode);
      const calc = this.totals(input.items, placeOfSupply, seller);
      await tx.invoiceItem.deleteMany({ where: { invoiceId: id } });
      return tx.invoice.update({ where: { id }, data: { placeOfSupply, customerGstin: gstin ?? null, customerAddress: input.customerAddress ?? inv.customerAddress, dueAt: input.dueAt ?? null, notes: input.notes ?? null, terms: input.terms ?? null, ...this.head(calc), items: { create: this.itemRows(input.items, calc) } }, include: { items: { orderBy: { position: 'asc' } } } });
    });
  }

  /** Numbers run without gaps per prefix and financial year: taken under a lock, inside the same transaction as the issue. */
  issue(id: string) {
    return this.db.tenant(async (tx) => {
      const inv = await this.find(tx, id, ISSUE);
      return issueInvoice(this.db, tx, inv);
    });
  }

  cancel(id: string, body: unknown) {
    const { reason } = parse(Reason, body);
    return this.db.tenant(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`invoice-pay:${id}`}))`;
      const inv = await this.find(tx, id, ISSUE);
      if (inv.status === 'cancelled') throw new BadRequestException({ code: 'ALREADY_CANCELLED', message: 'This invoice is already cancelled' });
      if (await tx.posSale.count({ where: { invoiceId: id } })) throw new BadRequestException({ code: 'COUNTER_SALE', message: 'This bill was made at the shop counter. Take the goods back there instead, so that stock and drawer stay right.' });
      if (await tx.creditNote.count({ where: { invoiceId: id, status: 'issued' } })) throw new BadRequestException({ code: 'HAS_CREDIT_NOTES', message: 'Cancel the credit and debit notes on this invoice first' });
      await refuseIfRegistered(tx, 'INV', id);
      if (inv.paidPaise > 0) throw new BadRequestException({ code: 'HAS_PAYMENTS', message: 'Void the payments on this invoice first' });
      if (await tx.paymentLink.count({ where: { invoiceId: id, status: 'created' } })) throw new BadRequestException({ code: 'OPEN_LINK', message: 'Cancel the open payment link first, so the customer cannot pay a cancelled invoice' });
      await tx.invoice.update({ where: { id }, data: { status: 'cancelled', cancelReason: reason, cancelledAt: new Date() } });
      await this.db.audit(tx, { workspaceId: inv.workspaceId, entity: 'invoice', entityId: id, action: 'invoice.cancelled', newValue: { number: inv.number, reason } });
      return { ok: true };
    });
  }

  /** Records money against an issued invoice. It also counts towards any process running on the lead. */
  pay(id: string, body: unknown) {
    const input = parse(BillPayment, body);
    return this.db.tenant(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`invoice-pay:${id}`}))`;
      const inv = await this.find(tx, id, WORK);
      if (inv.status !== 'issued') throw new BadRequestException({ code: 'NOT_ISSUED', message: 'Payments can only be recorded on an issued invoice' });
      const due = Math.max(0, inv.duePaise);
      if (input.amountPaise > due) throw new BadRequestException({ code: 'TOO_MUCH', message: `Only ${money(due)} is due on this invoice` });
      const p = await recordInvoicePayment(tx, inv, { amountPaise: input.amountPaise, mode: input.mode, reference: input.reference ?? null, receivedAt: input.receivedAt ?? new Date(), userId: auth().userId, source: 'invoice' });
      await this.db.audit(tx, { workspaceId: inv.workspaceId, entity: 'payment', entityId: p.id, action: 'payment.recorded', newValue: { invoice: inv.number, amountPaise: p.amountPaise, mode: p.mode, reference: p.reference } });
      return p;
    });
  }

  private filter(view: string): Prisma.InvoiceWhereInput {
    const open = { status: 'issued' };
    if (view === 'draft') return { status: 'draft' };
    if (view === 'cancelled') return { status: 'cancelled' };
    if (view === 'unpaid') return { ...open, duePaise: { gt: 0 } };
    if (view === 'overdue') return { ...open, dueAt: { lt: new Date() }, duePaise: { gt: 0 } };
    if (view === 'paid') return { ...open, duePaise: { lte: 0 } };
    return {};
  }

  list(query: unknown) {
    const q = parse(ListQ, query);
    return this.db.tenant(async (tx) => {
      const scope = await invoiceScope(tx, VIEW as never);
      const search: Prisma.InvoiceWhereInput = q.q ? { OR: [{ number: { contains: q.q, mode: 'insensitive' } }, { customerName: { contains: q.q, mode: 'insensitive' } }] } : {};
      const rows = await tx.invoice.findMany({ where: { AND: [scope, this.filter(q.view), search] }, orderBy: { createdAt: 'desc' }, take: 300, select: { id: true, number: true, status: true, customerName: true, leadId: true, issuedAt: true, dueAt: true, totalPaise: true, paidPaise: true, creditedPaise: true, duePaise: true, createdAt: true } });
      const open = await tx.invoice.aggregate({ where: { AND: [scope, { status: 'issued' }] }, _sum: { totalPaise: true, paidPaise: true, creditedPaise: true, debitedPaise: true, refundedPaise: true }, _count: true });
      const overdue = await tx.invoice.aggregate({ where: { AND: [scope, this.filter('overdue')] }, _sum: { duePaise: true }, _count: true });
      return { rows, summary: { billedPaise: (open._sum.totalPaise ?? 0) + (open._sum.debitedPaise ?? 0) - (open._sum.creditedPaise ?? 0), collectedPaise: (open._sum.paidPaise ?? 0) - (open._sum.refundedPaise ?? 0), overduePaise: overdue._sum.duePaise ?? 0, overdueCount: overdue._count }, canCreate: !!auth().permissions[WORK], canIssue: !!auth().permissions[ISSUE] };
    });
  }

  register(query: unknown) {
    const q = parse(RegQ, query);
    return this.db.tenant(async (tx) => {
      const from = new Date(`${q.from}T00:00:00+05:30`), to = new Date(new Date(`${q.to}T00:00:00+05:30`).getTime() + 86_400_000);
      const rows = await tx.invoice.findMany({ where: { AND: [await invoiceScope(tx, VIEW as never), { status: { in: ['issued', 'cancelled'] }, issuedAt: { gte: from, lt: to } }] }, orderBy: { issuedAt: 'asc' }, take: 50_000 });
      const head = ['Invoice no', 'Date (IST)', 'Customer', 'Customer GSTIN', 'Place of supply', 'Taxable value', 'CGST', 'SGST', 'IGST', 'Round off', 'Invoice total', 'Status', 'Type', 'Against invoice'];
      const lines = rows.map((r) => { const off = r.status === 'cancelled'; const a = (p: number) => rupees(off ? 0 : p); return [r.number, istDate(r.issuedAt!), r.customerName, r.customerGstin, `${r.placeOfSupply}-${GST_STATES[r.placeOfSupply] ?? ''}`, a(r.taxablePaise), a(r.cgstPaise), a(r.sgstPaise), a(r.igstPaise), a(r.roundOffPaise), a(r.totalPaise), off ? 'Cancelled' : 'Issued', 'Invoice', ''].map(cell).join(','); });
      // Credit notes (minus figures) and debit notes come after the invoices, by their own date.
      const notes = await tx.creditNote.findMany({ where: { invoice: await invoiceScope(tx, VIEW as never), issuedAt: { gte: from, lt: to } }, include: { invoice: { select: { number: true, customerName: true, customerGstin: true, placeOfSupply: true } } }, orderBy: { issuedAt: 'asc' }, take: 50_000 });
      const credits = notes.map((r) => { const off = r.status === 'cancelled', i = r.invoice; const a = (p: number) => rupees(off || !p ? 0 : r.kind === 'debit' ? p : -p); return [...[r.number, istDate(r.issuedAt), i.customerName, i.customerGstin, `${i.placeOfSupply}-${GST_STATES[i.placeOfSupply] ?? ''}`].map(cell), ...[r.taxablePaise, r.cgstPaise, r.sgstPaise, r.igstPaise, r.roundOffPaise, r.totalPaise].map(a), ...[off ? 'Cancelled' : 'Issued', r.kind === 'debit' ? 'Debit note' : 'Credit note', i.number].map(cell)].join(','); });
      return [head.join(','), ...lines, ...credits].join('\n');
    });
  }

  one(id: string) {
    return this.db.tenant(async (tx) => {
      const inv = await this.find(tx, id, VIEW);
      const [draftSeller, payments, c, creditNotes] = await Promise.all([
        this.profile(tx, inv.workspaceId),
        tx.payment.findMany({ where: { invoiceId: id }, orderBy: { receivedAt: 'asc' }, select: { id: true, amountPaise: true, mode: true, reference: true, receivedAt: true, isVoided: true, voidReason: true, receiptNumber: true } }),
        tx.customer.findUniqueOrThrow({ where: { id: inv.customerId }, select: { id: true, code: true, mobile: true, email: true, stateCode: true, isWalkIn: true } }),
        tx.creditNote.findMany({ where: { invoiceId: id }, orderBy: { issuedAt: 'asc' }, include: { items: { orderBy: { position: 'asc' } } } }),
      ]);
      return { ...inv, sellerNow: inv.seller ?? draftSeller, payments, creditNotes, ...(await printedTaxDocs(tx, id)), lots: await lotsOnBill(tx, id), customer: c, organization: ctx().tenant?.name, states: GST_STATES, rates: GST_RATES_BP, canEdit: !!auth().permissions[WORK], canIssue: !!auth().permissions[ISSUE] };
    });
  }

  forLead(id: string) {
    return this.db.tenant(async (tx) => tx.invoice.findMany({ where: { AND: [{ leadId: id }, await invoiceScope(tx, VIEW as never)] }, orderBy: { createdAt: 'desc' }, select: { id: true, number: true, status: true, totalPaise: true, paidPaise: true, quoteId: true } }));
  }
}

/** Routes of InvoicesController (Express). */
export const InvoicesRoutes = controller({ prefix: 'api/v1', feature: 'svc.invoices', create: (get) => new InvoicesController(get(DbService)) }, (r, c) => {
  r.get('billing-profile', { perm: VIEW }, () => c.getProfile());
  r.put('billing-profile', { perm: SETUP }, (req) => c.saveProfile(req.body));
  r.post('invoices', { perm: WORK }, (req) => c.create(req.body));
  r.post('invoices/from-quote/:quoteId', { perm: WORK }, (req) => c.fromQuote(param(req, 'quoteId')));
  r.put('invoices/:id', { perm: WORK }, (req) => c.update(param(req, 'id'), req.body));
  r.post('invoices/:id/issue', { perm: ISSUE, status: 200 }, (req) => c.issue(param(req, 'id')));
  r.post('invoices/:id/cancel', { perm: ISSUE, status: 200 }, (req) => c.cancel(param(req, 'id'), req.body));
  r.post('invoices/:id/payments', { perm: WORK }, (req) => c.pay(param(req, 'id'), req.body));
  r.get('invoices', { perm: VIEW }, (req) => c.list(query(req)));
  r.get('invoices/register.csv', { perm: VIEW, headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="sales-register.csv"' } }, (req) => c.register(query(req)));
  r.get('invoices/:id', { perm: VIEW }, (req) => c.one(param(req, 'id')));
  r.get('leads/:id/invoices', { perm: VIEW }, (req) => c.forLead(param(req, 'id')));
});
