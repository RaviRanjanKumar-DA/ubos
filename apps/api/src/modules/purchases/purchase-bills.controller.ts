import type { Request, Response } from 'express';
import { z } from 'zod';
import { billDueOn, computePurchase, computeReturn, financialYear, MAX_ROUND_PAISE, msmePayBy, toCsv } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { auth, tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { parse } from '../../common/errors';
import { storage } from '../../common/storage';
import { BadRequestException, ConflictException, NotFoundException } from '../../http/exceptions';
import { controller, param, query } from '../../http/router';
import { sendPaper, storePaper } from '../business/papers';
import { lotsAt, LotsIn, LotsOut } from '../orders/lots';
import { changeStock } from '../orders/stock';
import { arrive, billOf, checkLocation, checkProducts, Day, Id, Line, line, lines, lockSupplier, MANAGE, MAX_PAISE, money, nextNumber, notAfterToday, orderOf, PAY, Reason, settle, supplierOf, Text, today, VIEW, within } from './purchase-core';
import { buyer, gstAllowed, inOwnState } from './purchase-orders.controller';
import { Given, recordGiven } from './suppliers.controller';

const Bill = z.object({
  supplierId: Id, orderId: Id.nullable().default(null), number: z.string().trim().min(1).max(40), billedOn: Day, dueOn: Day.nullable().optional(), // left out = from the agreed days
  items: z.array(Line.extend({ orderItemId: Id.nullable().default(null), lots: LotsIn }).strict().refine(within, 'A discount cannot be more than the amount')).min(1).max(100),
  reverseCharge: z.boolean().default(false), gstClaimable: z.boolean().default(true), totalPaise: z.number().int().min(1).max(MAX_PAISE).nullable().default(null), locationId: Id.nullable().default(null), arrived: z.boolean().default(false), // the goods of the order came with this bill
  note: Text(1000), pay: Given.nullable().default(null),
}).strict();
const Back = z.object({ reason: z.string().trim().min(3).max(300), returnedOn: Day.optional(), lines: z.array(z.object({ itemId: Id, qty: z.number().int().min(1).max(100_000), lots: LotsOut }).strict()).min(1).max(100).refine((l) => new Set(l.map((x) => x.itemId)).size === l.length, 'A line is there twice') }).strict();
const ListQ = z.object({ view: z.enum(['all', 'unpaid', 'cancelled']).default('all'), q: z.string().trim().max(80).default('') });
const Range = z.object({ from: Day, to: Day }).refine((r) => r.from <= r.to, 'The start date is after the end date');

/** Purchase bills (8.20): entered once, into stock if wanted, paid now or later, sent back in part, or cancelled with a reason. */
export class PurchaseBillsController {
  constructor(private db: DbService) {}

  list(q: unknown) {
    const f = parse(ListQ, q);
    return this.db.tenant(async (tx) => {
      const has = { contains: f.q, mode: 'insensitive' as const };
      const rows = await tx.purchaseBill.findMany({ where: { workspaceId: { in: lines() }, ...(f.view === 'unpaid' ? { status: 'open', duePaise: { gt: 0 } } : f.view === 'cancelled' ? { status: 'cancelled' } : { status: 'open' }), ...(f.q ? { OR: [{ number: has }, { supplier: { name: has } }] } : {}) }, orderBy: [{ billedOn: 'desc' }, { createdAt: 'desc' }], take: 300, include: { supplier: { select: { name: true } } } });
      return rows.map((b) => ({ id: b.id, kind: b.kind, number: b.number, status: b.status, supplier: b.supplier.name, billedOn: b.billedOn, dueOn: b.dueOn, late: b.duePaise > 0 && !!b.dueOn && b.dueOn < today(), totalPaise: b.totalPaise, duePaise: b.duePaise, hasFile: !!b.fileKey }));
    });
  }

  add(body: unknown) {
    const input = parse(Bill, body), workspaceId = line();
    if (input.pay && !auth().permissions[PAY]) throw new BadRequestException({ code: 'CANNOT_PAY', message: 'You can enter the bill; someone who may pay suppliers has to record the payment' });
    notAfterToday(input.billedOn);
    if (input.dueOn && input.dueOn < input.billedOn) throw new BadRequestException({ code: 'INVALID_RANGE', message: 'A bill cannot be due before its own date' });
    const fy = financialYear(new Date(`${input.billedOn}T12:00:00+05:30`));
    return this.db.tenant(async (tx) => {
      await lockSupplier(tx, input.supplierId);
      const s = await supplierOf(tx, input.supplierId, true), own = await buyer(tx, workspaceId);
      gstAllowed(s, input.items, input.reverseCharge);
      const twin = await tx.purchaseBill.findFirst({ where: { supplierId: s.id, fy, kind: 'bill', status: 'open', number: { equals: input.number, mode: 'insensitive' } }, select: { billedOn: true } });
      if (twin) throw new ConflictException({ code: 'DUPLICATE_BILL', message: `Bill ${input.number} of ${s.name} is already entered (${twin.billedOn})` });
      const sums = computePurchase(input.items, { intraState: inOwnState(own.stateCode, s), reverseCharge: input.reverseCharge, typedTotalPaise: input.totalPaise });
      if (!sums) throw new BadRequestException({ code: 'TOTAL_MISMATCH', message: `The total differs from the items by more than ${money(MAX_ROUND_PAISE)}. Check quantities, rates and GST.` });
      if (sums.totalPaise <= 0 || sums.totalPaise > MAX_PAISE) throw new BadRequestException({ code: 'ZERO_TOTAL', message: 'Check the amounts of this bill' });
      const counted = await checkProducts(tx, workspaceId, input.items.map((i) => i.packageId));
      if (input.locationId) await checkLocation(tx, workspaceId, input.locationId);

      // The lines that belong to an order count there as billed and, when the goods came with the bill, as arrived.
      const order = input.orderId ? await orderOf(tx, input.orderId) : null;
      if (order && (order.supplierId !== s.id || order.workspaceId !== workspaceId || order.status === 'cancelled')) throw new BadRequestException({ code: 'WRONG_ORDER', message: 'That order is not from this supplier, or it is cancelled' });
      const came = new Map<string, number>();
      for (const i of input.items) {
        if (!i.orderItemId) continue;
        const o = order?.items.find((x) => x.id === i.orderItemId);
        if (!o || came.has(o.id) || (o.packageId && o.packageId !== i.packageId)) throw new BadRequestException({ code: 'NOT_ON_ORDER', message: 'A line does not match the order' });
        came.set(o.id, Math.max(0, Math.min(i.qty, o.qty - o.receivedQty)));
        await tx.purchaseOrderItem.update({ where: { id: o.id }, data: { billedQty: { increment: i.qty } } });
      }
      const arriving = (input.locationId || input.arrived) && order && ['draft', 'sent', 'part'].includes(order.status) ? [...came].filter(([, qty]) => qty > 0) : [];
      const { lines: calc, ...head } = sums;
      const b = await tx.purchaseBill.create({
        data: { ...head, tenantId: tenantId(), workspaceId, supplierId: s.id, orderId: order?.id ?? null, number: input.number, fy, billedOn: input.billedOn, dueOn: input.dueOn === undefined ? billDueOn(input.billedOn, s) : input.dueOn, payBy: msmePayBy(input.billedOn, s.msme, s.payDays), supplierGstin: s.gstin, reverseCharge: input.reverseCharge, gstClaimable: input.gstClaimable && own.registered, locationId: input.locationId, note: input.note, createdById: auth().userId,
          items: { create: input.items.map(({ lots: _l, ...i }, position) => ({ ...i, ...calc[position], tenantId: tenantId(), position, arrivedQty: arriving.find(([id]) => id === i.orderItemId)?.[1] ?? 0, stockedQty: !input.locationId || !i.packageId || !counted.has(i.packageId) ? 0 : i.orderItemId ? arriving.find(([id]) => id === i.orderItemId)?.[1] ?? 0 : i.qty })) } },
        include: { items: true },
      });
      if (arriving.length) await arrive(tx, order!, arriving.map(([itemId, qty]) => ({ itemId, qty, lots: input.items.find((i) => i.orderItemId === itemId)?.lots })), input.locationId, b.id);
      for (const i of b.items) if (i.stockedQty && !i.orderItemId) await changeStock(tx, { workspaceId, packageId: i.packageId!, locationId: b.locationId!, kind: 'receive', onHand: i.stockedQty, note: `Purchase bill ${b.number}, ${s.name}`.slice(0, 200), sourceId: b.id, lotsIn: input.items[i.position].lots });
      await this.db.audit(tx, { workspaceId, entity: 'purchase_bill', entityId: b.id, action: 'purchase_bill.entered', newValue: { number: b.number, supplier: s.name, totalPaise: b.totalPaise, gstPaise: b.cgstPaise + b.sgstPaise + b.igstPaise } });
      if (input.pay) {
        if (input.pay.amountPaise + input.pay.tdsPaise > b.totalPaise) throw new BadRequestException({ code: 'TOO_MUCH', message: 'That is more than the bill' });
        await recordGiven(this.db, tx, s, workspaceId, { ...input.pay, billId: b.id });
      } else await settle(tx, workspaceId, s.id); // an advance pays it at once
      return { id: b.id };
    }).catch((e) => { if ((e as { code?: string }).code === 'P2002') throw new ConflictException({ code: 'DUPLICATE_BILL', message: 'This bill is already entered' }); throw e; });
  }

  one(id: string) {
    return this.db.tenant(async (tx) => {
      const { tenantId: _t, supplier: s, fileKey, createdById, ...b } = await billOf(tx, id);
      const [returns, payments, order, location, by] = await Promise.all([
        tx.purchaseReturn.findMany({ where: { billId: id }, orderBy: { createdAt: 'asc' }, select: { id: true, number: true, returnedOn: true, reason: true, totalPaise: true, lines: true } }),
        tx.supplierPayment.findMany({ where: { billId: id, isVoided: false }, orderBy: { createdAt: 'asc' }, select: { id: true, amountPaise: true, tdsPaise: true, mode: true, reference: true, paidOn: true } }),
        b.orderId ? tx.purchaseOrder.findUnique({ where: { id: b.orderId }, select: { id: true, number: true } }) : null,
        b.locationId ? tx.stockLocation.findUnique({ where: { id: b.locationId }, select: { name: true } }) : null,
        tx.user.findUnique({ where: { id: createdById }, select: { name: true } }),
      ]);
      // For sending goods back: which of this bill's batches and serial numbers are still where it put them (8.23).
      const kinds = new Map(b.locationId ? (await tx.package.findMany({ where: { id: { in: b.items.filter((i) => i.stockedQty).map((i) => i.packageId!) }, lotKind: { not: 'none' } }, select: { id: true, lotKind: true } })).map((p) => [p.id, p.lotKind]) : []);
      const came = new Set(kinds.size ? (await tx.stockLotMove.findMany({ where: { sourceId: id }, distinct: ['lotId'], select: { lotId: true } })).map((m) => m.lotId) : []);
      const items = [];
      for (const i of b.items) items.push({ ...i, lotKind: kinds.get(i.packageId ?? '') ?? 'none', lots: kinds.has(i.packageId ?? '') ? { loose: 0, lots: (await lotsAt(tx, i.packageId!, b.locationId!)).filter((l) => came.has(l.lotId)) } : null });
      return { ...b, items, hasFile: !!fileKey, supplier: { id: s.id, name: s.name, gstin: s.gstin, msme: s.msme }, returns, payments, order, location: location?.name ?? null, by: by?.name ?? null, canManage: !!auth().permissions[MANAGE], canPay: !!auth().permissions[PAY] };
    });
  }

  private async locked(tx: Tx, id: string) {
    await lockSupplier(tx, (await billOf(tx, id)).supplierId);
    const b = await billOf(tx, id);
    if (b.status !== 'open') throw new BadRequestException({ code: 'CANCELLED', message: 'This bill is cancelled' });
    return b;
  }

  /** Takes a wrong bill back: out of stock, off the order, and money given for it becomes an advance. */
  cancel(id: string, body: unknown) {
    const { reason } = parse(Reason, body);
    return this.db.tenant(async (tx) => {
      const b = await this.locked(tx, id);
      if (b.returnedPaise > 0 || b.items.some((i) => i.returnedQty)) throw new BadRequestException({ code: 'HAS_RETURN', message: 'Goods of this bill were sent back, so it cannot be cancelled any more' });
      for (const i of b.items) if (i.stockedQty) await changeStock(tx, { workspaceId: b.workspaceId, packageId: i.packageId!, locationId: b.locationId!, kind: 'adjust', onHand: -i.stockedQty, note: `Purchase bill ${b.number} cancelled`, sourceId: b.id });
      if (b.orderId) {
        for (const i of b.items) if (i.orderItemId) await tx.purchaseOrderItem.update({ where: { id: i.orderItemId }, data: { billedQty: { decrement: i.qty }, receivedQty: { decrement: i.arrivedQty } } });
        const o = await orderOf(tx, b.orderId);
        if (['sent', 'part', 'received'].includes(o.status)) await tx.purchaseOrder.update({ where: { id: o.id }, data: { status: o.items.some((i) => i.receivedQty) ? (o.items.every((i) => i.receivedQty >= i.qty) ? 'received' : 'part') : 'sent' } });
      }
      await tx.purchaseBill.update({ where: { id }, data: { status: 'cancelled', cancelReason: reason, paidPaise: 0 } });
      await settle(tx, b.workspaceId, b.supplierId);
      await this.db.audit(tx, { workspaceId: b.workspaceId, entity: 'purchase_bill', entityId: id, action: 'purchase_bill.cancelled', oldValue: { number: b.number, totalPaise: b.totalPaise }, newValue: { reason } });
      return { ok: true };
    });
  }

  /** Goods sent back: less is owed, and they leave the stock they went into. What was paid too much becomes an advance. */
  sendBack(id: string, body: unknown) {
    const input = parse(Back, body), returnedOn = input.returnedOn ?? today();
    notAfterToday(returnedOn);
    return this.db.tenant(async (tx) => {
      const b = await this.locked(tx, id);
      if (returnedOn < b.billedOn) throw new BadRequestException({ code: 'INVALID_RANGE', message: 'Goods cannot go back before they were bought' });
      const r = computeReturn(b.items, input.lines, { reverseCharge: b.reverseCharge, leftPaise: b.totalPaise - b.returnedPaise });
      if (!r) throw new BadRequestException({ code: 'TOO_MANY', message: 'That is more than was bought and not yet sent back' });
      const { lines: back, ...head } = r;
      const n = await tx.purchaseReturn.create({ data: { ...head, tenantId: tenantId(), workspaceId: b.workspaceId, billId: id, number: await nextNumber(tx, 'PR'), returnedOn, reason: input.reason, lines: back as unknown as Prisma.InputJsonValue, createdById: auth().userId } });
      for (const l of back) {
        const i = b.items.find((x) => x.id === l.itemId)!;
        await tx.purchaseBillItem.update({ where: { id: i.id }, data: { returnedQty: { increment: l.qty } } });
        const out = Math.min(l.qty, i.stockedQty - Math.min(i.returnedQty, i.stockedQty));
        if (out > 0) await changeStock(tx, { workspaceId: b.workspaceId, packageId: i.packageId!, locationId: b.locationId!, kind: 'sent_back', onHand: -out, note: `${n.number}: ${input.reason}`, sourceId: b.id, lots: input.lines.find((x) => x.itemId === l.itemId)?.lots });
      }
      await tx.purchaseBill.update({ where: { id }, data: { returnedPaise: { increment: n.totalPaise }, paidPaise: 0 } });
      const advancePaise = await settle(tx, b.workspaceId, b.supplierId);
      await this.db.audit(tx, { workspaceId: b.workspaceId, entity: 'purchase_bill', entityId: id, action: 'purchase_bill.sent_back', newValue: { bill: b.number, number: n.number, totalPaise: n.totalPaise, reason: n.reason } });
      return { id: n.id, number: n.number, totalPaise: n.totalPaise, advancePaise };
    });
  }

  /** The photo or PDF of the supplier's bill. A new one takes the place of the old. */
  async attach(id: string, q: unknown, req: Request) {
    const { name } = parse(z.object({ name: z.string().trim().min(1).max(200) }), q);
    await this.db.tenant((tx) => billOf(tx, id)); // before anything is read or stored
    const f = await storePaper(req, name);
    const old = await this.db.tenant(async (tx) => {
      const b = await billOf(tx, id);
      await tx.purchaseBill.update({ where: { id }, data: { fileKey: f.fileKey, fileName: f.fileName, mimeType: f.mimeType } });
      await this.db.audit(tx, { workspaceId: b.workspaceId, entity: 'purchase_bill', entityId: id, action: 'purchase_bill.file_added', newValue: { fileName: f.fileName, sha256: f.sha256 } });
      return b.fileKey;
    });
    if (old) await storage.remove(old);
    return { fileName: f.fileName };
  }

  async file(id: string, res: Response) {
    const b = await this.db.tenant((tx) => billOf(tx, id));
    if (!b.fileKey) throw new NotFoundException({ code: 'NO_FILE', message: 'No file is attached to this bill' });
    return sendPaper(res, { fileKey: b.fileKey, fileName: b.fileName!, mimeType: b.mimeType! });
  }

  /** Every bill and return of a period with its GST, for the accountant. */
  register(q: unknown) {
    const { from, to } = parse(Range, q);
    return this.db.tenant(async (tx) => {
      const where = { workspaceId: { in: lines() } }, span = { gte: from, lte: to };
      const [bills, returns] = await Promise.all([
        tx.purchaseBill.findMany({ where: { ...where, kind: 'bill', status: 'open', billedOn: span }, orderBy: [{ billedOn: 'asc' }, { createdAt: 'asc' }], take: 10_000, include: { supplier: { select: { name: true } } } }),
        tx.purchaseReturn.findMany({ where: { ...where, returnedOn: span }, orderBy: { returnedOn: 'asc' }, take: 10_000, include: { bill: { include: { supplier: { select: { name: true } } } } } }),
      ]);
      const r = (p: number) => p / 100;
      const row = (day: string, kind: string, number: string, b: { supplierGstin: string | null; reverseCharge: boolean; gstClaimable: boolean; supplier: { name: string } }, v: { taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number; roundOffPaise: number; totalPaise: number }, sign: number) =>
        [day, kind, number, b.supplier.name, b.supplierGstin, sign * r(v.taxablePaise), sign * r(v.cgstPaise), sign * r(v.sgstPaise), sign * r(v.igstPaise), sign * r(v.roundOffPaise), sign * r(v.totalPaise), b.reverseCharge ? 'yes' : '', b.gstClaimable ? 'yes' : ''];
      return '\ufeff' + toCsv([['Date', 'Type', 'Number', 'Supplier', 'GSTIN', 'Taxable value', 'CGST', 'SGST', 'IGST', 'Round off', 'Total', 'Reverse charge', 'GST credit claimed'],
        ...bills.map((b) => row(b.billedOn, 'Bill', b.number, b, b, 1)), ...returns.map((x) => row(x.returnedOn, 'Sent back', `${x.number} (${x.bill.number})`, x.bill, x, -1))] as never);
    });
  }
}

export const PurchaseBillsRoutes = controller({ prefix: 'api/v1/purchases', feature: 'svc.purchases', create: (get) => new PurchaseBillsController(get(DbService)) }, (r, c) => {
  r.get('bills', { perm: VIEW }, (req) => c.list(query(req)));
  r.get('register.csv', { perm: VIEW, headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="purchase-register.csv"', 'Cache-Control': 'no-store' } }, (req) => c.register(query(req)));
  r.post('bills', { perm: MANAGE }, (req) => c.add(req.body));
  r.get('bills/:id', { perm: VIEW }, (req) => c.one(param(req, 'id')));
  r.post('bills/:id/cancel', { perm: MANAGE, status: 200 }, (req) => c.cancel(param(req, 'id'), req.body));
  r.post('bills/:id/returns', { perm: MANAGE }, (req) => c.sendBack(param(req, 'id'), req.body));
  r.post('bills/:id/file', { perm: MANAGE, status: 200 }, (req) => c.attach(param(req, 'id'), query(req), req));
  r.get('bills/:id/file', { perm: VIEW }, (req, res) => c.file(param(req, 'id'), res));
});
