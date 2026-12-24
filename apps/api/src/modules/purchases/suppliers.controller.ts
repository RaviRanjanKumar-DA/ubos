import { z } from 'zod';
import { AGE_BUCKETS, ageBucket, billWarning, dayGap, GST_STATES, MSME_KINDS, normalizeMobile, toCsv, validGstin } from '@ubos/shared';
import type { AgeBucket } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { decrypt, encrypt } from '../../auth/crypto';
import { auth, tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { parse, parsePatch } from '../../common/errors';
import { BadRequestException, ConflictException, NotFoundException } from '../../http/exceptions';
import { controller, param, query } from '../../http/router';
import { advances, billOf, Day, Id, line, lines, lockSupplier, MANAGE, MAX_PAISE, money, notAfterToday, PAY, Reason, settle, supplierOf, Text, today, VIEW } from './purchase-core';

const blank = (v: unknown) => (typeof v === 'string' && !v.trim() ? null : v);
const Supplier = z.object({
  name: z.string().trim().min(2).max(160), contactName: Text(120), mobile: Text(20), email: z.preprocess(blank, z.string().trim().toLowerCase().email().max(160).nullable()).default(null),
  gstin: z.preprocess(blank, z.string().trim().toUpperCase().refine(validGstin, 'That GSTIN is not valid').nullable()).default(null), stateCode: z.preprocess(blank, z.string().refine((s) => !!GST_STATES[s], 'Choose a state').nullable()).default(null),
  address: Text(500), payDays: z.number().int().min(0).max(365).nullable().default(null), msme: z.enum(Object.keys(MSME_KINDS) as [string, ...string[]]).default('no'),
  udyam: z.preprocess(blank, z.string().trim().toUpperCase().regex(/^UDYAM-[A-Z]{2}-\d{2}-\d{7}$/, 'A Udyam number looks like UDYAM-MH-01-0000001').nullable()).default(null),
  upiId: z.preprocess(blank, z.string().trim().regex(/^[\w.-]{2,80}@[A-Za-z][\w.-]{1,40}$/, 'That UPI ID is not valid').nullable()).default(null),
  account: z.preprocess(blank, z.string().trim().regex(/^\d{6,20}$/, 'An account number is 6 to 20 digits').nullable()).optional(), // left out = unchanged
  ifsc: z.preprocess(blank, z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'That IFSC is not valid').nullable()).default(null),
  note: Text(1000), isArchived: z.boolean().default(false),
}).strict();
export const Given = z.object({ amountPaise: z.number().int().min(1).max(MAX_PAISE), tdsPaise: z.number().int().min(0).max(MAX_PAISE).default(0), mode: z.enum(['cash', 'upi', 'card', 'bank', 'cheque', 'online']), reference: Text(80), paidOn: Day.optional() }).strict();
const Payment = Given.extend({ billId: Id.nullable().default(null), kind: z.enum(['paid', 'refund']).default('paid'), note: Text(300) }).strict().refine((p) => p.kind === 'paid' || (!p.tdsPaise && !p.billId), { message: 'Money back has no bill and no TDS', path: ['kind'] });
const Opening = z.object({ amountPaise: z.number().int().min(1).max(MAX_PAISE), asOf: Day, dueOn: Day.nullable().default(null) }).strict();
const ListQ = z.object({ q: z.string().trim().max(80).default(''), archived: z.enum(['0', '1']).default('0') });

const SECRETS = ['upiId', 'account', 'ifsc'] as const; // where the money goes

/** Records money given to a supplier and shares it out. The caller holds the supplier's lock. */
export async function recordGiven(db: DbService, tx: Tx, s: { id: string; name: string }, workspaceId: string, p: z.infer<typeof Given> & { billId?: string | null; kind?: string; note?: string | null }) {
  const paidOn = p.paidOn ?? today();
  notAfterToday(paidOn);
  const row = await tx.supplierPayment.create({ data: { tenantId: tenantId(), workspaceId, supplierId: s.id, billId: p.billId ?? null, kind: p.kind ?? 'paid', amountPaise: p.amountPaise, tdsPaise: p.tdsPaise, mode: p.mode, reference: p.reference, paidOn, note: p.note ?? null, createdById: auth().userId } });
  const advancePaise = await settle(tx, workspaceId, s.id);
  await db.audit(tx, { workspaceId, entity: 'supplier_payment', entityId: row.id, action: `supplier_payment.${row.kind === 'refund' ? 'received_back' : 'recorded'}`, newValue: { supplier: s.name, amountPaise: row.amountPaise, tdsPaise: row.tdsPaise, mode: row.mode, reference: row.reference } });
  return { id: row.id, advancePaise };
}

/** Suppliers, the money given to them, and who is owed how much (8.20). */
export class SuppliersController {
  constructor(private db: DbService) {}

  list(q: unknown) {
    const f = parse(ListQ, q);
    return this.db.tenant(async (tx) => {
      const has = { contains: f.q, mode: 'insensitive' as const };
      const rows = await tx.supplier.findMany({ where: { isArchived: f.archived === '1', ...(f.q ? { OR: [{ name: has }, { contactName: has }, { gstin: { equals: f.q.toUpperCase() } }, { mobile: { contains: f.q } }] } : {}) }, orderBy: { name: 'asc' }, take: 500, select: { id: true, name: true, contactName: true, mobile: true, gstin: true, stateCode: true, payDays: true, msme: true, isArchived: true } });
      const where = { workspaceId: { in: lines() } };
      const [due, adv] = await Promise.all([tx.purchaseBill.groupBy({ by: ['supplierId'], where: { ...where, status: 'open' }, _sum: { duePaise: true } }), advances(tx, where)]);
      const owed = new Map(due.map((d) => [d.supplierId, d._sum.duePaise ?? 0]));
      return rows.map((s) => ({ ...s, duePaise: owed.get(s.id) ?? 0, advancePaise: adv.get(s.id) ?? 0 }));
    });
  }

  private async taken(tx: Tx, gstin: string | null, except?: string) {
    const other = gstin ? await tx.supplier.findFirst({ where: { gstin, isArchived: false, ...(except ? { id: { not: except } } : {}) }, select: { name: true } }) : null;
    if (other) throw new ConflictException({ code: 'DUPLICATE', message: `${other.name} already has this GSTIN` });
  }

  private data(input: Partial<z.infer<typeof Supplier>>) {
    const { account, mobile, gstin, ...rest } = input;
    const phone = mobile ? normalizeMobile(mobile) : mobile;
    if (mobile && !phone) throw new BadRequestException({ code: 'INVALID_MOBILE', message: 'Enter a valid mobile number' });
    return { ...rest, ...(mobile !== undefined ? { mobile: phone } : {}), ...(gstin !== undefined ? { gstin, ...(gstin ? { stateCode: gstin.slice(0, 2) } : {}) } : {}), ...(account !== undefined ? { accountEnc: account && encrypt(account), accountLast4: account && account.slice(-4) } : {}) };
  }
  /** Changing where money goes is the classic way to steal it, so it takes the right to pay. */
  private mayBank(input: object) {
    if (SECRETS.some((k) => k in input && (input as Record<string, unknown>)[k]) && !auth().permissions[PAY]) throw new BadRequestException({ code: 'CANNOT_SET_BANK', message: 'Bank details can be changed only by someone who may pay suppliers' });
  }

  add(body: unknown) {
    const input = parse(Supplier, body);
    this.mayBank(input);
    return this.db.tenant(async (tx) => {
      await this.taken(tx, input.gstin);
      const s = await tx.supplier.create({ data: { ...(this.data(input) as Omit<Prisma.SupplierUncheckedCreateInput, 'tenantId' | 'createdById'>), tenantId: tenantId(), createdById: auth().userId } });
      await this.db.audit(tx, { entity: 'supplier', entityId: s.id, action: 'supplier.added', newValue: { name: s.name, gstin: s.gstin } });
      return { id: s.id };
    });
  }

  edit(id: string, body: unknown) {
    const input = parsePatch(Supplier.partial(), body);
    return this.db.tenant(async (tx) => {
      const old = await supplierOf(tx, id);
      const same = { upiId: old.upiId, ifsc: old.ifsc } as Record<string, unknown>;
      const bank = SECRETS.filter((k) => input[k] !== undefined && (k === 'account' ? !!input.account || !!old.accountEnc : input[k] !== same[k]));
      if (bank.length && !auth().permissions[PAY]) throw new BadRequestException({ code: 'CANNOT_SET_BANK', message: 'Bank details can be changed only by someone who may pay suppliers' });
      if (input.gstin && input.gstin !== old.gstin) await this.taken(tx, input.gstin, id);
      const s = await tx.supplier.update({ where: { id }, data: this.data(input) });
      await this.db.audit(tx, { entity: 'supplier', entityId: id, action: bank.length ? 'supplier.bank_changed' : 'supplier.changed', oldValue: { name: old.name, gstin: old.gstin, payDays: old.payDays, msme: old.msme, isArchived: old.isArchived, account: old.accountLast4, upiId: old.upiId }, newValue: { name: s.name, gstin: s.gstin, payDays: s.payDays, msme: s.msme, isArchived: s.isArchived, account: s.accountLast4, upiId: s.upiId } });
      return { ok: true };
    });
  }

  /** The supplier with everything bought, paid and still owed. */
  one(id: string) {
    return this.db.tenant(async (tx) => {
      const { accountEnc, tenantId: _t, createdById: _c, ...s } = await supplierOf(tx, id);
      const where = { workspaceId: { in: lines() }, supplierId: id }, perms = auth().permissions;
      const [bills, orders, payments, adv] = await Promise.all([
        tx.purchaseBill.findMany({ where, orderBy: [{ billedOn: 'desc' }, { createdAt: 'desc' }], take: 200, select: { id: true, kind: true, number: true, status: true, billedOn: true, dueOn: true, totalPaise: true, returnedPaise: true, duePaise: true } }),
        tx.purchaseOrder.findMany({ where, orderBy: { createdAt: 'desc' }, take: 100, select: { id: true, number: true, status: true, orderedOn: true, totalPaise: true } }),
        tx.supplierPayment.findMany({ where, orderBy: [{ paidOn: 'desc' }, { createdAt: 'desc' }], take: 200 }),
        advances(tx, where),
      ]);
      const due = await tx.purchaseBill.aggregate({ where: { ...where, status: 'open' }, _sum: { duePaise: true } });
      const names = new Map((await tx.user.findMany({ where: { id: { in: [...new Set(payments.map((p) => p.createdById))] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
      const mayPay = !!perms[PAY];
      return {
        ...s, ...(mayPay ? {} : { upiId: null, ifsc: null, accountLast4: null }), hasAccount: mayPay && !!accountEnc, canManage: !!perms[MANAGE], canPay: mayPay, duePaise: due._sum.duePaise ?? 0, advancePaise: adv.get(id) ?? 0, bills, orders,
        payments: payments.map((p) => ({ id: p.id, billId: p.billId, kind: p.kind, amountPaise: p.amountPaise, tdsPaise: p.tdsPaise, mode: p.mode, reference: p.reference, paidOn: p.paidOn, note: p.note, isVoided: p.isVoided, voidReason: p.voidReason, by: names.get(p.createdById) ?? null })),
      };
    });
  }

  account(id: string) {
    return this.db.tenant(async (tx) => {
      const s = await supplierOf(tx, id);
      await this.db.audit(tx, { entity: 'supplier', entityId: id, action: 'supplier.account_seen', newValue: { name: s.name } });
      return { account: s.accountEnc ? decrypt(s.accountEnc) : null };
    });
  }

  /** What was owed before UBOS. Once per supplier and business line. */
  opening(id: string, body: unknown) {
    const input = parse(Opening, body), workspaceId = line();
    notAfterToday(input.asOf);
    return this.db.tenant(async (tx) => {
      await lockSupplier(tx, id);
      const s = await supplierOf(tx, id, true);
      if (await tx.purchaseBill.count({ where: { workspaceId, supplierId: id, kind: 'opening', status: 'open' } })) throw new ConflictException({ code: 'HAS_OPENING', message: 'The old balance is already entered. Cancel it to enter another.' });
      const b = await tx.purchaseBill.create({ data: { tenantId: tenantId(), workspaceId, supplierId: id, kind: 'opening', number: 'Old balance', fy: '', billedOn: input.asOf, dueOn: input.dueOn, totalPaise: input.amountPaise, createdById: auth().userId } });
      await settle(tx, workspaceId, id);
      await this.db.audit(tx, { workspaceId, entity: 'purchase_bill', entityId: b.id, action: 'purchase_bill.old_balance', newValue: { supplier: s.name, totalPaise: b.totalPaise } });
      return { id: b.id };
    });
  }

  pay(id: string, body: unknown) {
    const input = parse(Payment, body), workspaceId = line();
    return this.db.tenant(async (tx) => {
      await lockSupplier(tx, id);
      const s = await supplierOf(tx, id);
      if (input.billId) {
        const b = await billOf(tx, input.billId);
        if (b.supplierId !== id || b.workspaceId !== workspaceId || b.status !== 'open') throw new BadRequestException({ code: 'BILL_NOT_OPEN', message: 'That bill cannot be paid' });
        if (input.amountPaise + input.tdsPaise > b.duePaise) throw new BadRequestException({ code: 'TOO_MUCH', message: `Only ${money(b.duePaise)} is due on this bill` });
      }
      if (input.kind === 'refund') {
        const left = (await advances(tx, { workspaceId: { in: [workspaceId] }, supplierId: id })).get(id) ?? 0;
        if (input.amountPaise > left) throw new BadRequestException({ code: 'TOO_MUCH', message: left ? `The supplier holds only ${money(left)} of yours` : 'The supplier holds no money of yours' });
      }
      return recordGiven(this.db, tx, s, workspaceId, input);
    });
  }

  voidPayment(id: string, body: unknown) {
    const { reason } = parse(Reason, body);
    return this.db.tenant(async (tx) => {
      const find = () => tx.supplierPayment.findFirst({ where: { id: Id.safeParse(id).success ? id : '', workspaceId: { in: lines() } }, include: { supplier: { select: { name: true } } } });
      const first = await find();
      if (!first) throw new NotFoundException({ code: 'PAYMENT_NOT_FOUND', message: 'Payment not found' });
      await lockSupplier(tx, first.supplierId);
      const p = (await find())!;
      if (p.isVoided) throw new BadRequestException({ code: 'ALREADY_VOIDED', message: 'This entry is already removed' });
      await tx.supplierPayment.update({ where: { id }, data: { isVoided: true, voidReason: reason } });
      await settle(tx, p.workspaceId, p.supplierId);
      await this.db.audit(tx, { workspaceId: p.workspaceId, entity: 'supplier_payment', entityId: id, action: 'supplier_payment.voided', oldValue: { supplier: p.supplier.name, amountPaise: p.amountPaise }, newValue: { reason } });
      return { ok: true };
    });
  }

  private async owed(tx: Tx) {
    const day = today(), now = new Date();
    const rows = await tx.purchaseBill.findMany({ where: { workspaceId: { in: lines() }, status: 'open', duePaise: { gt: 0 } }, orderBy: [{ dueOn: { sort: 'asc', nulls: 'last' } }, { billedOn: 'asc' }], take: 5000, include: { supplier: { select: { name: true, msme: true } } } });
    return rows.map((b) => ({
      id: b.id, number: b.number, kind: b.kind, supplierId: b.supplierId, supplier: b.supplier.name, billedOn: b.billedOn, dueOn: b.dueOn, totalPaise: b.totalPaise, returnedPaise: b.returnedPaise, paidPaise: b.paidPaise, duePaise: b.duePaise,
      late: b.dueOn ? Math.max(0, dayGap(b.dueOn, day)) : 0, bucket: ageBucket(b.dueOn ? new Date(`${b.dueOn}T12:00:00+05:30`) : null, now), warning: billWarning({ ...b, gstPaise: b.cgstPaise + b.sgstPaise + b.igstPaise }, day),
    }));
  }

  /** Who is owed how much, and what to pay first. */
  payables() {
    return this.db.tenant(async (tx) => {
      const rows = await this.owed(tx), day = today();
      const ageing = Object.fromEntries(AGE_BUCKETS.map((b) => [b, 0])) as Record<AgeBucket, number>;
      const by = new Map<string, { supplierId: string; name: string; duePaise: number; latePaise: number; bills: number; nextDue: string | null; advancePaise: number }>();
      const sum = (f: (r: (typeof rows)[number]) => boolean) => rows.filter(f).reduce((n, r) => n + r.duePaise, 0);
      for (const r of rows) {
        ageing[r.bucket] += r.duePaise;
        const s = by.get(r.supplierId) ?? { supplierId: r.supplierId, name: r.supplier, duePaise: 0, latePaise: 0, bills: 0, nextDue: null, advancePaise: 0 };
        s.duePaise += r.duePaise; s.bills++; if (r.late) s.latePaise += r.duePaise;
        if (r.dueOn && (!s.nextDue || r.dueOn < s.nextDue)) s.nextDue = r.dueOn;
        by.set(r.supplierId, s);
      }
      const adv = [...await advances(tx, { workspaceId: { in: lines() } })].filter(([, n]) => n > 0);
      const names = new Map((await tx.supplier.findMany({ where: { id: { in: adv.map(([id]) => id) } }, select: { id: true, name: true } })).map((s) => [s.id, s.name]));
      for (const [id, n] of adv) by.set(id, { ...(by.get(id) ?? { supplierId: id, name: names.get(id) ?? '', duePaise: 0, latePaise: 0, bills: 0, nextDue: null }), advancePaise: n });
      return { rows, ageing, totalPaise: sum(() => true), latePaise: sum((r) => r.late > 0), weekPaise: sum((r) => !!r.dueOn && !r.late && dayGap(day, r.dueOn) <= 7), advancePaise: adv.reduce((n, [, x]) => n + x, 0), suppliers: [...by.values()].sort((a, b) => b.duePaise - a.duePaise || a.name.localeCompare(b.name)), canPay: !!auth().permissions[PAY], canManage: !!auth().permissions[MANAGE] };
    });
  }

  payablesCsv() {
    return this.db.tenant(async (tx) => '\ufeff' + toCsv([['Supplier', 'Bill', 'Bill date', 'Due date', 'Days late', 'Total', 'Sent back', 'Paid', 'Due', 'Small supplier: pay by'],
      ...(await this.owed(tx)).map((r) => [r.supplier, r.number, r.billedOn, r.dueOn, r.late, r.totalPaise / 100, r.returnedPaise / 100, r.paidPaise / 100, r.duePaise / 100, r.warning?.kind === 'msme' ? r.warning.day : null])] as never));
  }
}

const csv = (name: string) => ({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' });
export const SuppliersRoutes = controller({ prefix: 'api/v1/purchases', feature: 'svc.purchases', create: (get) => new SuppliersController(get(DbService)) }, (r, c) => {
  r.get('payables', { perm: VIEW }, () => c.payables());
  r.get('payables.csv', { perm: VIEW, headers: csv('to-pay.csv') }, () => c.payablesCsv());
  r.get('suppliers', { perm: VIEW }, (req) => c.list(query(req)));
  r.post('suppliers', { perm: MANAGE }, (req) => c.add(req.body));
  r.get('suppliers/:id', { perm: VIEW }, (req) => c.one(param(req, 'id')));
  r.patch('suppliers/:id', { perm: MANAGE }, (req) => c.edit(param(req, 'id'), req.body));
  r.get('suppliers/:id/account', { perm: PAY }, (req) => c.account(param(req, 'id')));
  r.post('suppliers/:id/opening', { perm: MANAGE }, (req) => c.opening(param(req, 'id'), req.body));
  r.post('suppliers/:id/payments', { perm: PAY }, (req) => c.pay(param(req, 'id'), req.body));
  r.post('payments/:id/void', { perm: PAY, status: 200 }, (req) => c.voidPayment(param(req, 'id'), req.body));
});
