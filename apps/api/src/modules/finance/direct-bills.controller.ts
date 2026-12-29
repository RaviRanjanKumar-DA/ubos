import { z } from 'zod';
import { GST_RATES_BP, GST_STATES, normalizeMobile, validGstin, WALK_IN_NAME } from '@ubos/shared';
import type { PermissionKey } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { BadRequestException, NotFoundException } from '../../http/exceptions';
import { controller, query } from '../../http/router';
import { auth, tenantId } from '../../common/context';
import { findCustomer, nextCustomerCode } from '../../common/customers';
import { DbService } from '../../common/db.service';
import { parse } from '../../common/errors';
import { contact, fieldAccess } from '../../common/field-access';
import { customerScope } from '../../common/scope';
import { BillDetails, BillPayment, draftInvoice, issueInvoice } from './invoices.controller';
import { recordInvoicePayment } from './invoice-payments';

const WORK = 'finance.invoice.manage', ISSUE = 'finance.invoice.issue';
const Buyer = z.object({ name: z.string().trim().max(120).default(''), mobile: z.string().trim().max(20).default(''), email: z.union([z.literal(''), z.string().trim().toLowerCase().email().max(160)]).default('') }).strict();
const Bill = z.object({ customerId: z.string().uuid().nullable().default(null), buyer: Buyer.nullable().default(null), issue: z.boolean().default(false), pay: BillPayment.nullable().default(null) }).merge(BillDetails)
  .refine((b) => !(b.customerId && b.buyer), { message: 'Choose a customer or type a new one', path: ['customerId'] }).refine((b) => !b.pay || b.issue, { message: 'Money can only be recorded on an issued bill', path: ['pay'] });
const Find = z.object({ q: z.string().trim().max(80).default(''), id: z.string().uuid().optional() });

/** The one record of the organization that bills without any contact details hang on. */
async function walkIn(tx: Tx) {
  const known = await tx.customer.findFirst({ where: { isWalkIn: true } });
  if (known) return known; // no lock, so that several counters can bill at the same moment
  const code = await nextCustomerCode(tx); // also the lock that keeps it one record
  return (await tx.customer.findFirst({ where: { isWalkIn: true } })) ?? tx.customer.create({ data: { tenantId: tenantId(), code, name: WALK_IN_NAME, isWalkIn: true } });
}

/** Customers that may be put on a bill by name: not merged, erased or the walk-in record, and in the person's scope. */
export async function billCustomers(tx: Tx, perm: PermissionKey): Promise<Prisma.CustomerWhereInput> {
  return { AND: [{ mergedIntoId: null, erasedAt: null, isWalkIn: false }, await customerScope(tx, perm)] };
}
export interface BuyerIn { customerId?: string | null; buyer?: { name: string; mobile: string; email: string } | null; customerGstin?: string | null; customerAddress?: string | null }

/** Who the bill is for. Somebody typed in who is already known (by mobile, email or GSTIN) is linked, not made twice; what is known about them is not shown. */
export async function billBuyer(db: DbService, tx: Tx, b: BuyerIn, from = 'direct bill') {
  if (b.customerId) {
    const c = await tx.customer.findFirst({ where: { AND: [{ id: b.customerId }, await billCustomers(tx, WORK)] }, select: { id: true } });
    if (!c) throw new NotFoundException({ code: 'CUSTOMER_NOT_FOUND', message: 'Customer not found' });
    return { customerId: c.id };
  }
  const typed = b.buyer ?? { name: '', mobile: '', email: '' };
  const mobile = typed.mobile ? normalizeMobile(typed.mobile) : null, email = typed.email || null, gstin = b.customerGstin ?? null;
  if (typed.mobile && !mobile) throw new BadRequestException({ code: 'INVALID_MOBILE', message: 'Enter a valid mobile number' });
  const own = { customerGstin: gstin, customerAddress: b.customerAddress ?? '' };
  if (!mobile && !email && !gstin) return { customerId: (await walkIn(tx)).id, name: typed.name || WALK_IN_NAME, ...own };
  if (typed.name.length < 2) throw new BadRequestException({ code: 'NAME_NEEDED', message: 'Enter the customer’s name' });
  const code = await nextCustomerCode(tx); // locked before looking, so two bills at once cannot make the same person twice
  const found = (await findCustomer(tx, { mobile, email }))?.customer ?? (gstin && !mobile && !email ? await tx.customer.findFirst({ where: { gstin, mergedIntoId: null, erasedAt: null, isWalkIn: false }, orderBy: { createdAt: 'asc' } }) : null);
  if (found) return { customerId: found.id, name: typed.name, ...own };
  const c = await tx.customer.create({ data: { tenantId: tenantId(), code, name: typed.name, mobile, email } });
  await db.audit(tx, { entity: 'customer', entityId: c.id, action: 'customer.created', newValue: { name: c.name, from } });
  return { customerId: c.id, name: typed.name, ...own };
}

/** Bills without a lead (8.18): a known customer, a new one, or nobody in particular. */
export class DirectBillsController {
  constructor(private db: DbService) {}

  private ws() {
    const w = auth().workspaceId;
    if (!w) throw new BadRequestException({ code: 'WORKSPACE_REQUIRED', message: 'Choose a business line first' });
    return w;
  }

  options() {
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      const [seller, products] = await Promise.all([
        tx.billingProfile.findUnique({ where: { workspaceId: ws }, select: { stateCode: true, gstin: true } }),
        tx.package.findMany({ where: { workspaceId: ws, isArchived: false }, orderBy: { name: 'asc' }, take: 1000, select: { id: true, name: true, code: true, mrpPaise: true, offerPaise: true, gstRate: true } }),
      ]);
      return { states: GST_STATES, rates: GST_RATES_BP, seller: seller && { stateCode: seller.stateCode, registered: !!seller.gstin }, canIssue: !!auth().permissions[ISSUE], products: products.map((p) => ({ id: p.id, name: p.name, code: p.code, unitPaise: p.offerPaise ?? p.mrpPaise, gstBp: Math.round(Number(p.gstRate) * 100) })) };
    });
  }

  customers(q: unknown) {
    const f = parse(Find, q);
    if (!f.id && f.q.length < 2) return Promise.resolve([]);
    return this.db.tenant(async (tx) => {
      const has = { contains: f.q, mode: 'insensitive' as const }, digits = f.q.replace(/\D/g, '');
      const match: Prisma.CustomerWhereInput = f.id ? { id: f.id } : { OR: [{ name: has }, { company: has }, { code: { equals: f.q.toUpperCase() } }, { gstin: { equals: f.q.toUpperCase() } }, ...(digits.length >= 4 ? [{ mobile: { contains: digits } }] : [])] };
      const [rows, fa] = await Promise.all([tx.customer.findMany({ where: { AND: [await billCustomers(tx, WORK), match] }, orderBy: { updatedAt: 'desc' }, take: 8, select: { id: true, name: true, code: true, mobile: true, gstin: true, billingAddress: true, stateCode: true } }), fieldAccess(tx)]);
      return rows.map((c) => ({ ...c, mobile: contact(fa, 'mobile', c.mobile) }));
    });
  }

  /** Makes the bill; with `issue` it gets its number at once, and with `pay` the money is recorded too. All of it or nothing. */
  create(body: unknown) {
    const input = parse(Bill, body), workspaceId = this.ws();
    if (input.issue && !auth().permissions[ISSUE]) throw new BadRequestException({ code: 'CANNOT_ISSUE', message: 'You can save a draft; someone who may issue invoices has to issue it' });
    return this.db.tenant(async (tx) => {
      const { customerId, name, ...own } = { name: undefined, ...(await billBuyer(this.db, tx, input)) };
      const { customerId: _c, buyer: _b, issue, pay, ...details } = input;
      const draft = await draftInvoice(this.db, tx, { id: null, workspaceId, customerId, name }, { ...details, ...own }, null);
      if (!issue) return { id: draft.id, number: null };
      const inv = await issueInvoice(this.db, tx, draft);
      if (pay) {
        if (pay.amountPaise > inv.totalPaise) throw new BadRequestException({ code: 'TOO_MUCH', message: 'That is more than the bill' });
        const p = await recordInvoicePayment(tx, inv, { amountPaise: pay.amountPaise, mode: pay.mode, reference: pay.reference ?? null, receivedAt: pay.receivedAt ?? new Date(), userId: auth().userId, source: 'invoice' });
        await this.db.audit(tx, { workspaceId, entity: 'payment', entityId: p.id, action: 'payment.recorded', newValue: { invoice: inv.number, amountPaise: p.amountPaise, mode: p.mode, reference: p.reference } });
      }
      return { id: inv.id, number: inv.number };
    });
  }
}

/** Routes of DirectBillsController (Express). */
export const DirectBillsRoutes = controller({ prefix: 'api/v1/direct-bills', feature: 'svc.invoices', create: (get) => new DirectBillsController(get(DbService)) }, (r, c) => {
  r.get('options', { perm: WORK }, () => c.options());
  r.get('customers', { perm: WORK }, (req) => c.customers(query(req)));
  r.post('', { perm: WORK }, (req) => c.create(req.body));
});
