import { z } from 'zod';
import { availableQty, computePurchase, GST_RATES_BP, GST_STATES, isLowStock, ORDER_OPEN, orderText, reorderQty, amountInWords } from '@ubos/shared';
import type { PurchaseOrderStatus } from '@ubos/shared';
import type { Tx } from '@ubos/database';
import { Mailer } from '../../auth/mailer';
import { auth, ctx, tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { parse } from '../../common/errors';
import { rateLimit } from '../../common/rate-limit';
import { BadRequestException } from '../../http/exceptions';
import { controller, param, query } from '../../http/router';
import { LotsIn } from '../orders/lots';
import { arrive, checkProducts, Day, Id, Line, line, lines, lockSupplier, MANAGE, money, nextNumber, orderOf, PAY, Reason, supplierOf, Text, today, VIEW, within } from './purchase-core';

const Order = z.object({ supplierId: Id, orderedOn: Day.optional(), expectedOn: Day.nullable().default(null), items: z.array(Line.refine(within, 'A discount cannot be more than the amount')).min(1).max(100), note: Text(1000) }).strict();
const ListQ = z.object({ view: z.enum(['open', 'all']).default('open'), q: z.string().trim().max(80).default('') });
const Arrived = z.object({ locationId: Id.nullable().default(null), lines: z.array(z.object({ itemId: Id, qty: z.number().int().min(1).max(100_000), lots: LotsIn }).strict()).min(1).max(100).refine((l) => new Set(l.map((x) => x.itemId)).size === l.length, 'A line is there twice') }).strict();

/** Where the business is, for the GST split. Without billing details everything counts as bought in the own state. */
export async function buyer(tx: Tx, workspaceId: string) {
  const p = await tx.billingProfile.findUnique({ where: { workspaceId } });
  return { stateCode: p?.stateCode ?? null, registered: !!p?.gstin, profile: p };
}
export const inOwnState = (own: string | null, supplier: { stateCode: string | null }) => !own || !supplier.stateCode || own === supplier.stateCode;
/** Only a supplier with a GSTIN can charge GST; on reverse charge the buyer pays it instead. */
export function gstAllowed(supplier: { gstin: string | null }, items: { gstBp: number }[], reverseCharge = false) {
  if (!supplier.gstin && !reverseCharge && items.some((i) => i.gstBp)) throw new BadRequestException({ code: 'NO_GSTIN', message: 'This supplier has no GSTIN, so they cannot charge GST. Set GST to 0% or add their GSTIN.' });
}

/** Says for each line whether its pieces have batch or serial numbers (8.23). */
async function withLots<O extends { items: { packageId: string | null }[] }>(tx: Tx, orders: O[]) {
  const ids = orders.flatMap((o) => o.items.map((i) => i.packageId)).filter((x): x is string => !!x);
  const kinds = new Map(auth().features.has('svc.lots') && ids.length ? (await tx.package.findMany({ where: { id: { in: ids }, trackStock: true, lotKind: { not: 'none' } }, select: { id: true, lotKind: true } })).map((p) => [p.id, p.lotKind]) : []);
  return orders.map((o) => ({ ...o, items: o.items.map((i) => ({ ...i, lotKind: kinds.get(i.packageId ?? '') ?? 'none' })) }));
}

/** Purchase orders (8.20): what was asked for, sent to the supplier, and what has arrived of it. */
export class PurchaseOrdersController {
  constructor(private db: DbService, private mailer: Mailer) {}

  /** What the order and bill forms need: products with the price last paid, what is running low, stock locations. */
  options() {
    const ws = line(), stock = auth().features.has('module.inventory');
    return this.db.tenant(async (tx) => {
      const [own, products, last, locations, levels] = await Promise.all([
        buyer(tx, ws),
        tx.package.findMany({ where: { workspaceId: ws, isArchived: false }, orderBy: { name: 'asc' }, take: 1000, select: { id: true, name: true, code: true, gstRate: true, trackStock: true, lotKind: true, reorderLevel: true } }),
        tx.$queryRaw<{ packageId: string; unitPaise: number }[]>`SELECT DISTINCT ON (i."packageId") i."packageId", i."unitPaise" FROM "PurchaseBillItem" i JOIN "PurchaseBill" b ON b.id = i."billId" WHERE b."workspaceId" = ${ws} AND b.status = 'open' AND i."packageId" IS NOT NULL ORDER BY i."packageId", b."billedOn" DESC, b."createdAt" DESC`,
        stock ? tx.stockLocation.findMany({ where: { workspaceId: ws, isArchived: false }, orderBy: [{ isDefault: 'desc' }, { name: 'asc' }], select: { id: true, name: true } }) : [],
        stock ? tx.stockLevel.groupBy({ by: ['packageId'], where: { workspaceId: ws }, _sum: { onHand: true, reserved: true } }) : [],
      ]);
      const paid = new Map(last.map((l) => [l.packageId, l.unitPaise])), have = new Map(levels.map((l) => [l.packageId, { onHand: l._sum.onHand ?? 0, reserved: l._sum.reserved ?? 0 }]));
      return {
        states: GST_STATES, rates: GST_RATES_BP, own: { stateCode: own.stateCode, registered: own.registered }, locations, canPay: !!auth().permissions[PAY],
        products: products.map((p) => {
          const s = have.get(p.id) ?? { onHand: 0, reserved: 0 };
          return { id: p.id, name: p.name, code: p.code, unitPaise: paid.get(p.id) ?? null, gstBp: Math.round(Number(p.gstRate) * 100), counted: stock && p.trackStock, lotKind: stock && p.trackStock && auth().features.has('svc.lots') ? p.lotKind : 'none', lowQty: stock && p.trackStock && isLowStock(s, p.reorderLevel) ? reorderQty(availableQty(s), p.reorderLevel!) : 0 };
        }),
      };
    });
  }

  list(q: unknown) {
    const f = parse(ListQ, q);
    return this.db.tenant(async (tx) => {
      const has = { contains: f.q, mode: 'insensitive' as const };
      const rows = await tx.purchaseOrder.findMany({ where: { workspaceId: { in: lines() }, ...(f.view === 'open' ? { status: { in: ORDER_OPEN } } : {}), ...(f.q ? { OR: [{ number: has }, { supplier: { name: has } }] } : {}) }, orderBy: { createdAt: 'desc' }, take: 300, include: { supplier: { select: { name: true } }, items: { select: { qty: true, receivedQty: true } } } });
      return rows.map((o) => ({ id: o.id, number: o.number, status: o.status, supplier: o.supplier.name, orderedOn: o.orderedOn, expectedOn: o.expectedOn, late: !!o.expectedOn && o.expectedOn < today() && ORDER_OPEN.includes(o.status as PurchaseOrderStatus), totalPaise: o.totalPaise, qty: o.items.reduce((n, i) => n + i.qty, 0), arrived: o.items.reduce((n, i) => n + i.receivedQty, 0) }));
    });
  }

  private async sums(tx: Tx, ws: string, input: z.infer<typeof Order>) {
    const s = await supplierOf(tx, input.supplierId, true);
    if (input.expectedOn && input.expectedOn < (input.orderedOn ?? today())) throw new BadRequestException({ code: 'INVALID_RANGE', message: 'The goods cannot be expected before they are ordered' });
    gstAllowed(s, input.items);
    await checkProducts(tx, ws, input.items.map((i) => i.packageId));
    const { lines: _l, ...head } = computePurchase(input.items, { intraState: inOwnState((await buyer(tx, ws)).stateCode, s) })!;
    return { s, head: { ...head, supplierId: s.id, orderedOn: input.orderedOn ?? today(), expectedOn: input.expectedOn, note: input.note }, items: input.items.map((i, position) => ({ ...i, tenantId: tenantId(), position })) };
  }

  add(body: unknown) {
    const input = parse(Order, body), workspaceId = line();
    return this.db.tenant(async (tx) => {
      const { s, head, items } = await this.sums(tx, workspaceId, input);
      const o = await tx.purchaseOrder.create({ data: { ...head, tenantId: tenantId(), workspaceId, number: await nextNumber(tx, 'PO'), createdById: auth().userId, items: { create: items } } });
      await this.db.audit(tx, { workspaceId, entity: 'purchase_order', entityId: o.id, action: 'purchase_order.made', newValue: { number: o.number, supplier: s.name, totalPaise: o.totalPaise } });
      return { id: o.id, number: o.number };
    });
  }

  /** An order can be changed until it is sent. */
  edit(id: string, body: unknown) {
    const input = parse(Order, body);
    return this.db.tenant(async (tx) => {
      const old = await orderOf(tx, id);
      await lockSupplier(tx, old.supplierId);
      if ((await orderOf(tx, id)).status !== 'draft') throw new BadRequestException({ code: 'NOT_DRAFT', message: 'This order was already sent. Cancel it and make a new one.' });
      const { head, items } = await this.sums(tx, old.workspaceId, input);
      await tx.purchaseOrderItem.deleteMany({ where: { orderId: id } });
      const o = await tx.purchaseOrder.update({ where: { id }, data: { ...head, items: { create: items } } });
      await this.db.audit(tx, { workspaceId: o.workspaceId, entity: 'purchase_order', entityId: id, action: 'purchase_order.changed', oldValue: { totalPaise: old.totalPaise }, newValue: { totalPaise: o.totalPaise } });
      return { id };
    });
  }

  private async sheet(tx: Tx, id: string) {
    const { tenantId: _t, supplier: s, ...o } = await orderOf(tx, id);
    const { profile: p } = await buyer(tx, o.workspaceId);
    const from = { legalName: p?.legalName ?? ctx().tenant!.name, gstin: p?.gstin ?? null, address: p?.address ?? null, stateCode: p?.stateCode ?? null, phone: p?.phone ?? null, email: p?.email ?? null };
    const text = orderText({ number: o.number, buyer: from.legalName, supplier: s.contactName ?? s.name, expected: o.expectedOn, address: from.address, note: o.note, total: money(o.totalPaise), items: o.items.map((i) => ({ description: i.description, qty: i.qty, rate: money(i.unitPaise) })) });
    return { o, s, from, text };
  }

  one(id: string) {
    return this.db.tenant(async (tx) => {
      const { o, s, from, text } = await this.sheet(tx, id);
      const bills = await tx.purchaseBill.findMany({ where: { orderId: id }, orderBy: { createdAt: 'asc' }, select: { id: true, number: true, status: true, billedOn: true, totalPaise: true, duePaise: true } });
      return { ...(await withLots(tx, [o]))[0], buyer: from, text, words: amountInWords(o.totalPaise), supplier: { id: s.id, name: s.name, contactName: s.contactName, mobile: s.mobile, email: s.email, gstin: s.gstin, address: s.address, stateCode: s.stateCode }, bills, canManage: !!auth().permissions[MANAGE], canStock: auth().features.has('module.inventory') };
    });
  }

  private async markSent(tx: Tx, id: string, how: string) {
    const o = await orderOf(tx, id);
    if (!ORDER_OPEN.includes(o.status as PurchaseOrderStatus)) throw new BadRequestException({ code: 'ORDER_CLOSED', message: 'This order is closed' });
    await tx.purchaseOrder.updateMany({ where: { id, status: 'draft' }, data: { status: 'sent' } });
    await tx.purchaseOrder.update({ where: { id }, data: { sentAt: new Date() } });
    await this.db.audit(tx, { workspaceId: o.workspaceId, entity: 'purchase_order', entityId: id, action: 'purchase_order.sent', newValue: { number: o.number, how } });
  }
  sent(id: string) { return this.db.tenant(async (tx) => { await this.markSent(tx, id, 'by hand'); return { ok: true }; }); }

  async email(id: string) {
    rateLimit(`po-mail:${tenantId()}`, 30);
    const { o, s, from, text } = await this.db.tenant((tx) => this.sheet(tx, id));
    if (!s.email) throw new BadRequestException({ code: 'NO_ADDRESS', message: `${s.name} has no email address` });
    if (!ORDER_OPEN.includes(o.status as PurchaseOrderStatus)) throw new BadRequestException({ code: 'ORDER_CLOSED', message: 'This order is closed' });
    await this.mailer.send(s.email, `Purchase order ${o.number} from ${from.legalName}`, text, undefined, { fromName: from.legalName });
    await this.db.tenant((tx) => this.markSent(tx, id, 'email'));
    return { ok: true, to: s.email };
  }

  received(id: string, body: unknown) {
    const input = parse(Arrived, body);
    return this.db.tenant(async (tx) => {
      const first = await orderOf(tx, id);
      await lockSupplier(tx, first.supplierId);
      const o = await orderOf(tx, id);
      await arrive(tx, o, input.lines, input.locationId);
      await this.db.audit(tx, { workspaceId: o.workspaceId, entity: 'purchase_order', entityId: id, action: 'purchase_order.arrived', newValue: { number: o.number, pieces: input.lines.reduce((n, l) => n + l.qty, 0), stocked: !!input.locationId } });
      return { ok: true };
    });
  }

  /** The rest will not come: close it. Nothing came at all: cancel it. */
  stop(id: string, body: unknown) {
    const { reason } = parse(Reason, body);
    return this.db.tenant(async (tx) => {
      const first = await orderOf(tx, id);
      await lockSupplier(tx, first.supplierId);
      const o = await orderOf(tx, id);
      if (!ORDER_OPEN.includes(o.status as PurchaseOrderStatus)) throw new BadRequestException({ code: 'ORDER_CLOSED', message: 'This order is closed' });
      const status = o.items.some((i) => i.receivedQty || i.billedQty) ? 'closed' : 'cancelled';
      await tx.purchaseOrder.update({ where: { id }, data: { status, closeReason: reason } });
      await this.db.audit(tx, { workspaceId: o.workspaceId, entity: 'purchase_order', entityId: id, action: `purchase_order.${status}`, newValue: { number: o.number, reason } });
      return { status };
    });
  }

  /** For whoever works in the store: what is on its way, without prices. */
  incoming() {
    return this.db.tenant(async (tx) => withLots(tx, (await tx.purchaseOrder.findMany({ where: { workspaceId: { in: lines() }, status: { in: ['sent', 'part'] } }, orderBy: [{ expectedOn: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }], take: 200, select: { id: true, number: true, expectedOn: true, supplier: { select: { name: true } }, items: { orderBy: { position: 'asc' }, select: { id: true, packageId: true, description: true, qty: true, receivedQty: true } } } })).map((o) => ({ ...o, supplier: o.supplier.name }))));
  }
}

export const PurchaseOrdersRoutes = controller({ prefix: 'api/v1/purchases', feature: 'svc.purchases', create: (get) => new PurchaseOrdersController(get(DbService), get(Mailer)) }, (r, c) => {
  r.get('options', { perm: MANAGE }, () => c.options());
  r.get('orders', { perm: VIEW }, (req) => c.list(query(req)));
  r.post('orders', { perm: MANAGE }, (req) => c.add(req.body));
  r.get('orders/:id', { perm: VIEW }, (req) => c.one(param(req, 'id')));
  r.put('orders/:id', { perm: MANAGE }, (req) => c.edit(param(req, 'id'), req.body));
  r.post('orders/:id/sent', { perm: MANAGE, status: 200 }, (req) => c.sent(param(req, 'id')));
  r.post('orders/:id/email', { perm: MANAGE, status: 200 }, (req) => c.email(param(req, 'id')));
  r.post('orders/:id/received', { perm: MANAGE, status: 200 }, (req) => c.received(param(req, 'id'), req.body));
  r.post('orders/:id/stop', { perm: MANAGE, status: 200 }, (req) => c.stop(param(req, 'id'), req.body));
  r.get('incoming', { perm: 'inventory.manage' }, () => c.incoming());
  r.post('incoming/:id', { perm: 'inventory.manage', status: 200 }, (req) => c.received(param(req, 'id'), req.body));
});
