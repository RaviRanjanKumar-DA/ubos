import { z } from 'zod';
import { type LotIn, arrivedStatus, financialYear, GST_RATES_BP, ORDER_OPEN, shareMoney } from '@ubos/shared';
import type { PurchaseOrderStatus } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { auth, tenantId } from '../../common/context';
import { istDate } from '../../common/ist';
import { BadRequestException, NotFoundException } from '../../http/exceptions';
import { changeStock } from '../orders/stock';

export const VIEW = 'purchase.view', MANAGE = 'purchase.manage', PAY = 'purchase.pay';
export const Id = z.string().uuid();
export const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a day').refine((d) => !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d), 'Choose a day');
export const Text = (max: number) => z.string().trim().max(max).nullable().default(null).transform((v) => v || null);
export const Reason = z.object({ reason: z.string().trim().min(3).max(300) }).strict();
export const Line = z.object({
  packageId: Id.nullable().default(null), description: z.string().trim().min(1).max(300), hsnSac: z.string().trim().regex(/^\d{4,8}$/, 'HSN or SAC is 4 to 8 digits').nullable().default(null),
  qty: z.number().int().min(1).max(100_000), unitPaise: z.number().int().min(0).max(1_000_000_000), discountPaise: z.number().int().min(0).default(0),
  gstBp: z.number().int().refine((n) => (GST_RATES_BP as readonly number[]).includes(n), 'Choose a GST rate'),
}).strict();
export const within = (i: { qty: number; unitPaise: number; discountPaise: number }) => i.discountPaise <= i.qty * i.unitPaise;
export const MAX_PAISE = 2_000_000_000;
export const money = (p: number) => `₹${(p / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
export const today = () => istDate(new Date());
export const notAfterToday = (day: string) => { if (day > today()) throw new BadRequestException({ code: 'FUTURE_DATE', message: 'The date cannot be in the future' }); };

/** Buying belongs to a business line: this one for writing … */
export function line() {
  const w = auth().workspaceId;
  if (!w) throw new BadRequestException({ code: 'WORKSPACE_REQUIRED', message: 'Choose a business line first' });
  return w;
}
/** … and this one, or every one the person may open, for reading. */
export const lines = () => (auth().workspaceId ? [auth().workspaceId!] : auth().accessibleWorkspaceIds);

const missing = (code: string, what: string) => new NotFoundException({ code, message: `${what} not found` });
export async function supplierOf(tx: Tx, id: string, usable = false) {
  const s = Id.safeParse(id).success ? await tx.supplier.findUnique({ where: { id } }) : null;
  if (!s) throw missing('SUPPLIER_NOT_FOUND', 'Supplier');
  if (usable && s.isArchived) throw new BadRequestException({ code: 'ARCHIVED', message: 'This supplier is archived' });
  return s;
}
export async function orderOf(tx: Tx, id: string) {
  const o = Id.safeParse(id).success ? await tx.purchaseOrder.findFirst({ where: { id, workspaceId: { in: lines() } }, include: { supplier: true, items: { orderBy: { position: 'asc' } } } }) : null;
  if (!o) throw missing('ORDER_NOT_FOUND', 'Purchase order');
  return o;
}
export async function billOf(tx: Tx, id: string) {
  const b = Id.safeParse(id).success ? await tx.purchaseBill.findFirst({ where: { id, workspaceId: { in: lines() } }, include: { supplier: true, items: { orderBy: { position: 'asc' } } } }) : null;
  if (!b) throw missing('BILL_NOT_FOUND', 'Purchase bill');
  return b;
}

/** Everything that changes what a supplier is owed, or what has arrived on their orders, waits here first. */
export const lockSupplier = (tx: Tx, supplierId: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`supplier:${supplierId}`}))`;

/** Shares the supplier's payments out over their open bills again. Call it, inside the lock, after any change to either. */
export async function settle(tx: Tx, workspaceId: string, supplierId: string) {
  const [bills, given] = await Promise.all([
    tx.purchaseBill.findMany({ where: { workspaceId, supplierId, status: 'open' }, orderBy: [{ billedOn: 'asc' }, { createdAt: 'asc' }], select: { id: true, billedOn: true, totalPaise: true, returnedPaise: true, paidPaise: true } }),
    tx.supplierPayment.findMany({ where: { workspaceId, supplierId, isVoided: false }, orderBy: { createdAt: 'asc' }, select: { billId: true, kind: true, amountPaise: true, tdsPaise: true } }),
  ]);
  const r = shareMoney(bills.map((b) => ({ id: b.id, billedOn: b.billedOn, owedPaise: b.totalPaise - b.returnedPaise })), given.map((g) => ({ billId: g.billId, kind: g.kind, paise: g.amountPaise + g.tdsPaise })));
  if (!r) throw new BadRequestException({ code: 'ADVANCE_USED', message: 'The supplier paid this money back already. Remove that entry first.' });
  for (const b of bills) if (r.paid.get(b.id) !== b.paidPaise) await tx.purchaseBill.update({ where: { id: b.id }, data: { paidPaise: r.paid.get(b.id) } });
  return r.advancePaise;
}

/** Money given that no bill has used yet, per supplier. */
export async function advances(tx: Tx, where: { workspaceId: { in: string[] }; supplierId?: string }) {
  const [given, used] = await Promise.all([
    tx.supplierPayment.groupBy({ by: ['supplierId', 'kind'], where: { ...where, isVoided: false }, _sum: { amountPaise: true, tdsPaise: true } }),
    tx.purchaseBill.groupBy({ by: ['supplierId'], where: { ...where, status: 'open' }, _sum: { paidPaise: true } }),
  ]);
  const out = new Map<string, number>();
  const add = (id: string, n: number) => out.set(id, (out.get(id) ?? 0) + n);
  for (const g of given) add(g.supplierId, (g.kind === 'refund' ? -1 : 1) * ((g._sum.amountPaise ?? 0) + (g._sum.tdsPaise ?? 0)));
  for (const u of used) add(u.supplierId, -(u._sum.paidPaise ?? 0));
  return out;
}

/** The next number of a series, e.g. PO/26-27/0001. Numbers are never used again. */
export async function nextNumber(tx: Tx, prefix: 'PO' | 'PR') {
  const fy = financialYear(new Date()), key = `${prefix}-BUY`; // its own series, whatever prefix the invoices use
  const s = await tx.invoiceSeries.upsert({ where: { tenantId_prefix_fy: { tenantId: tenantId(), prefix: key, fy } }, create: { tenantId: tenantId(), prefix: key, fy, next: 2 }, update: { next: { increment: 1 } } });
  return `${prefix}/${fy}/${String(s.next - 1).padStart(4, '0')}`;
}

/** Products named on lines must be of this business line. */
export async function checkProducts(tx: Tx, workspaceId: string, ids: (string | null)[]) {
  const want = [...new Set(ids.filter((x): x is string => !!x))];
  const found = want.length ? await tx.package.findMany({ where: { id: { in: want }, workspaceId }, select: { id: true, trackStock: true } }) : [];
  if (found.length !== want.length) throw new BadRequestException({ code: 'PRODUCT_NOT_FOUND', message: 'A product is not in this business line' });
  return new Set(found.filter((p) => p.trackStock).map((p) => p.id));
}
export async function checkLocation(tx: Tx, workspaceId: string, id: string) {
  if (!auth().features.has('module.inventory')) throw new BadRequestException({ code: 'NO_INVENTORY', message: 'Inventory is not part of your plan' });
  if (!(await tx.stockLocation.findFirst({ where: { id, workspaceId, isArchived: false } }))) throw new BadRequestException({ code: 'LOCATION_NOT_FOUND', message: 'Choose a stock location of this business line' });
}

/** Rows of an order that can still get goods, with how many. */
export type ArrivedLine = { itemId: string; qty: number; lots?: LotIn[] };
type OrderWithItems = Prisma.PurchaseOrderGetPayload<{ include: { items: true } }>;
/** Marks pieces of an order as arrived and, with a location, puts the counted products into stock. Inside the supplier's lock. */
export async function arrive(tx: Tx, o: OrderWithItems, arrived: ArrivedLine[], locationId: string | null, billId?: string) {
  if (!ORDER_OPEN.includes(o.status as PurchaseOrderStatus)) throw new BadRequestException({ code: 'ORDER_CLOSED', message: 'Nothing more can arrive on this order' });
  if (locationId) await checkLocation(tx, o.workspaceId, locationId);
  const counted = await checkProducts(tx, o.workspaceId, o.items.map((i) => i.packageId));
  for (const l of arrived) {
    const i = o.items.find((x) => x.id === l.itemId);
    if (!i) throw new BadRequestException({ code: 'NOT_ON_ORDER', message: 'That line is not on this order' });
    if (i.receivedQty + l.qty > i.qty) throw new BadRequestException({ code: 'TOO_MANY', message: `Only ${i.qty - i.receivedQty} of “${i.description}” are still to come` });
    i.receivedQty += l.qty;
    await tx.purchaseOrderItem.update({ where: { id: i.id }, data: { receivedQty: i.receivedQty } });
    if (locationId && i.packageId && counted.has(i.packageId)) await changeStock(tx, { workspaceId: o.workspaceId, packageId: i.packageId, locationId, kind: 'receive', onHand: l.qty, note: `Purchase order ${o.number}`, lotsIn: l.lots, sourceId: billId ?? o.id });
  }
  await tx.purchaseOrder.update({ where: { id: o.id }, data: { status: arrivedStatus(o.items, o.status as PurchaseOrderStatus) } });
}
