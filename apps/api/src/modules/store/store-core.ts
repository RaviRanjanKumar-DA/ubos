import type { Store } from '@prisma/client';
import {
  couponItems, courierPhone, creditNoteLastDay, GST_RATES_BP, GST_STATES, orderLines, parcelPaise, posBill, returnValue, servesPin, shelfPrice, STORE_LIMITS, STORE_PAYS, storeSum,
  type PermissionKey, type StoreLine, type StorePay, type StoreWay,
} from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { decrypt, encrypt, randomToken, sha256 } from '../../auth/crypto';
import type { Mailer } from '../../auth/mailer';
import { cancelTicketCommissions, commissionOnTicket } from '../../common/affiliates';
import { authFor } from '../../common/auth-for';
import { contextStore, ctx, tenantId } from '../../common/context';
import type { DbService } from '../../common/db.service';
import { istDate } from '../../common/ist';
import { noteOnLead } from '../../common/lead-ops';
import { Logger } from '../../common/logger';
import { notify } from '../../common/notify';
import { asWorkspace } from '../../common/per-workspace';
import { BadRequestException, ConflictException, HttpException, NotFoundException } from '../../http/exceptions';
import { findCoupon, gateway, lock, rupees } from '../checkout/checkout-core';
import { CreditNotesController } from '../finance/credit-notes.controller';
import { recordInvoicePayment } from '../finance/invoice-payments';
import { draftInvoice, issueInvoice, type InvoiceDraftInput } from '../finance/invoices.controller';
import { razorpay } from '../finance/payment-links';
import { OrdersController } from '../orders/orders.controller';
import type { Receiver } from '../orders/shiprocket';
import { changeStock, managersOf } from '../orders/stock';
import { pagesBase } from '../../common/addresses';

const log = new Logger('Store');
const bad = (code: string, message: string, details?: Record<string, unknown>): never => { throw new BadRequestException({ code, message, details }); };
export const WITH = { store: true, salesOrder: { include: { items: { orderBy: { position: 'asc' } }, dispatches: { orderBy: { createdAt: 'asc' } } } }, invoice: { include: { items: { orderBy: { position: 'asc' } } } }, returns: { orderBy: { createdAt: 'desc' } }, coupon: { select: { code: true } } } satisfies Prisma.StoreOrderInclude;
export type OrderRow = Prisma.StoreOrderGetPayload<{ include: typeof WITH }>;
export const linesOf = (o: { lines: Prisma.JsonValue }) => o.lines as unknown as StoreLine[];
export type ReturnItems = { line: number; qty: number }[];

// ── Addresses ──

/** The store's own address: on the business's domain when its website has one, else on UBOS. */
export async function storeHome(tx: Tx, s: Pick<Store, 'slug' | 'workspaceId'>) {
  const site = await tx.website.findFirst({ where: { workspaceId: s.workspaceId, isPublished: true }, select: { id: true } });
  const taken = site && (await tx.websitePage.findFirst({ where: { websiteId: site.id, slug: 'shop', isHidden: false }, select: { id: true } }));
  const domain = site && !taken ? await tx.siteDomain.findFirst({ where: { kind: 'website', targetId: site.id, status: 'live' }, orderBy: { liveAt: 'asc' }, select: { host: true } }) : null;
  return domain ? `https://${domain.host}/shop` : `${pagesBase()}/s/${encodeURIComponent(ctx().tenant!.slug)}/${s.slug}`;
}
export const orderLink = async (tx: Tx, o: { store: Store; tokenEnc: string }) => `${await storeHome(tx, o.store)}/o/${decrypt(o.tokenEnc)}`;

// ── What can be sold ──

const PRODUCT = { id: true, name: true, description: true, category: true, unit: true, mrpPaise: true, offerPaise: true, gstRate: true, hsnSac: true, trackStock: true, photoKey: true, updatedAt: true, variantGroup: true, variantName: true, madeIn: true, photos: { orderBy: [{ sort: 'asc' }, { createdAt: 'asc' }], select: { id: true } } } satisfies Prisma.PackageSelect;
export const forSale = (s: Store): Prisma.PackageWhereInput => ({ workspaceId: s.workspaceId, inStore: true, isArchived: false });
const isRegistered = async (tx: Tx, s: Store) => (await tx.billingProfile.findUnique({ where: { workspaceId: s.workspaceId }, select: { gstin: true, stateCode: true } })) ?? bad('NO_BILLING_PROFILE', 'This shop cannot take orders right now');
const gstOf = (p: { gstRate: Prisma.Decimal }) => Math.round(Number(p.gstRate) * 100);

/**
 * How many pieces of each counted product can still be promised: what is in stock and not reserved, less what sits in
 * orders that are being paid for right now, or wait for their reservation.
 */
export async function stockLeft(tx: Tx, s: Store, ids: string[]) {
  const locationId = s.locationId ?? (await new OrdersController(undefined as never).location(tx, s.workspaceId, null));
  // Orders first: one that gets its reservation in between is counted twice for a moment, never missed.
  const waiting = await tx.storeOrder.findMany({ where: { storeId: s.id, OR: [{ status: 'pending', payExpiresAt: { gt: new Date() } }, { status: 'placed', OR: [{ salesOrderId: null }, { salesOrder: { status: 'draft' } }] }] }, select: { lines: true } });
  const levels = locationId ? await tx.stockLevel.findMany({ where: { packageId: { in: ids }, locationId }, select: { packageId: true, onHand: true, reserved: true } }) : [];
  const left = new Map(ids.map((id) => [id, 0]));
  for (const l of levels) left.set(l.packageId, l.onHand - l.reserved);
  for (const o of waiting) for (const l of linesOf(o)) if (left.has(l.packageId)) left.set(l.packageId, left.get(l.packageId)! - l.qty);
  return left;
}

export async function productsOf(tx: Tx, s: Store, where: Prisma.PackageWhereInput = {}) {
  const { gstin } = await isRegistered(tx, s);
  const rows = await tx.package.findMany({ where: { AND: [forSale(s), where] }, orderBy: [{ category: 'asc' }, { name: 'asc' }], take: STORE_LIMITS.products, select: PRODUCT });
  const left = await stockLeft(tx, s, rows.filter((p) => p.trackStock).map((p) => p.id));
  return rows.map((p) => {
    const price = (offerPaise: number | null) => shelfPrice({ mrpPaise: p.mrpPaise, offerPaise, gstBp: gstOf(p) }, { withGst: s.pricesWithGst, registered: !!gstin });
    return {
      id: p.id, name: p.name, description: p.description, group: p.variantGroup, variant: p.variantName, category: p.category, unit: p.unit, madeIn: p.madeIn, pricePaise: price(p.offerPaise), mrpPaise: price(null),
      left: p.trackStock ? Math.max(0, left.get(p.id) ?? 0) : null, photos: [...(p.photoKey ? [`${p.id}?v=${p.updatedAt.getTime()}`] : []), ...p.photos.map((x) => x.id)], gstBp: gstOf(p),
    };
  });
}

// ── The price ──

export interface CartPick { items: { id: string; qty: number }[]; coupon: string | null; way: StoreWay; pay: StorePay; pincode: string | null; stateCode: string | null }
/** Works out the cart at today's prices. Problems with single products are told by line, so that the buyer can put them right. */
export async function quoteCart(tx: Tx, s: Store, pick: CartPick, customerId?: string) {
  const seller = await isRegistered(tx, s), qty = new Map<string, number>();
  for (const i of pick.items) qty.set(i.id, (qty.get(i.id) ?? 0) + i.qty);
  const products = await productsOf(tx, s, { id: { in: [...qty.keys()] } });
  const gone = [...qty.keys()].filter((id) => !products.some((p) => p.id === id));
  const short = products.filter((p) => p.left !== null && p.left < qty.get(p.id)!).map((p) => ({ id: p.id, name: p.name, left: p.left! }));
  const lines: StoreLine[] = [...qty.keys()].flatMap((id) => { const p = products.find((x) => x.id === id); return p ? [{ packageId: id, name: [p.name, p.variant && !p.name.toLowerCase().includes(p.variant.toLowerCase()) ? p.variant : null].filter(Boolean).join(', '), qty: qty.get(id)!, unitPaise: p.pricePaise, offPaise: 0, gstBp: p.gstBp }] : []; });
  let coupon = null, couponProblem: string | null = null;
  if (pick.coupon && lines.length) try { coupon = await findCoupon(tx, s.workspaceId, pick.coupon, couponItems(lines), customerId); } catch (e) { if (customerId || !(e instanceof BadRequestException)) throw e; couponProblem = e.message; }
  // Goods are taxed where they are handed over: at the delivery address, or in the shop.
  const place = pick.way === 'pickup' ? seller.stateCode : pick.stateCode ?? seller.stateCode;
  const sum = lines.length ? storeSum(lines, { coupon, way: pick.way, pay: pick.pay, rule: s, registered: !!seller.gstin, intraState: place === seller.stateCode }) : null;
  const total = sum?.totalPaise ?? 0, goods = sum ? sum.goodsPaise - sum.offPaise : 0;
  const problem = goods < s.minOrderPaise ? { code: 'MIN_ORDER', message: `The smallest order is ${rupees(s.minOrderPaise)}` }
    : pick.way === 'ship' && pick.pincode && !servesPin(s.areas, pick.pincode) ? { code: 'PIN', message: `We do not deliver to ${pick.pincode}` }
    : pick.pay === 'cod' && s.codMaxPaise !== null && total > s.codMaxPaise ? { code: 'COD_LIMIT', message: `Cash on delivery is possible up to ${rupees(s.codMaxPaise)}` } : null;
  return { sum, place, coupon, couponProblem, gone, short, problem };
}

export interface Buyer { customerId: string; leadId: string; partnerId: string | null; name: string; mobile: string; email: string | null; address: string | null; city: string | null; pincode: string | null; gstin: string | null; note: string | null }
/** Writes the order down. The buyer pays what the page showed, or is told what changed. */
export async function placeOrder(db: DbService, tx: Tx, s: Store, b: Buyer, pick: CartPick, seenPaise: number) {
  await lock(tx, `store:${s.id}`); // the last piece is sold once
  const old = await tx.storeOrder.findMany({ where: { storeId: s.id, customerId: b.customerId, status: 'pending' } });
  if (old.length) await tx.storeOrder.updateMany({ where: { id: { in: old.map((o) => o.id) }, status: 'pending' }, data: { status: 'replaced' } });
  const q = await quoteCart(tx, s, pick, b.customerId);
  if (q.gone.length) throw new ConflictException({ code: 'GONE', message: 'Something in your cart is no longer sold. Please check your cart.', details: { gone: q.gone } });
  if (q.short.length) throw new ConflictException({ code: 'SHORT', message: q.short.map((x) => (x.left > 0 ? `Only ${x.left} of ${x.name} left` : `${x.name} is sold out`)).join('. '), details: { short: q.short } });
  if (q.problem) return bad(q.problem.code, q.problem.message);
  const sum = q.sum!;
  if (sum.totalPaise !== seenPaise) throw new ConflictException({ code: 'PRICE_CHANGED', message: 'The price has changed. Please look at your cart again.' });
  if (pick.pay === 'cod' && (await tx.storeOrder.count({ where: { customerId: b.customerId, pay: 'cod', status: 'placed', OR: [{ salesOrderId: null }, { salesOrder: { status: { notIn: ['delivered', 'cancelled'] } } }] } })) >= STORE_LIMITS.openCod) bad('COD_OPEN', 'You already have orders with cash on delivery on their way. Please pay this one online, or wait until they have arrived.');
  const token = randomToken(24), now = new Date(), free = sum.totalPaise === 0, placed = pick.pay === 'cod' || free;
  const o = await tx.storeOrder.create({ data: {
    ...b, tenantId: tenantId(), workspaceId: s.workspaceId, storeId: s.id, couponId: q.coupon?.id ?? null, status: placed ? 'placed' : 'pending', placedAt: placed ? now : null, way: pick.way, pay: pick.pay, stateCode: q.place, lines: sum.lines as unknown as Prisma.InputJsonValue,
    goodsPaise: sum.goodsPaise, offPaise: sum.offPaise, shipPaise: sum.shipPaise, codPaise: sum.codPaise, totalPaise: sum.totalPaise, tokenHash: sha256(token), tokenEnc: encrypt(token), payExpiresAt: placed ? null : new Date(now.getTime() + STORE_LIMITS.holdMinutes * 60_000),
  } });
  await db.audit(tx, { workspaceId: s.workspaceId, entity: 'store_order', entityId: o.id, action: 'store_order.placed', newValue: { totalPaise: o.totalPaise, pay: o.pay, coupon: q.coupon?.code ?? null }, actorType: 'customer', actorId: b.customerId });
  return { order: o, token, home: await storeHome(tx, s), closed: old.map((x) => x.payLinkId).filter(Boolean) as string[] };
}

export async function openPayment(db: DbService, name: string, o: Prisma.StoreOrderGetPayload<object>, backTo: string, closed: string[]) {
  const cfg = await db.tenant(gateway);
  if (!cfg) return bad('GATEWAY_OFF', 'Online payment is not available right now. Please contact us.');
  for (const id of closed) await razorpay(cfg, `/v1/payment_links/${encodeURIComponent(id)}/cancel`).catch(() => undefined);
  const made = await razorpay<{ id: string; short_url: string }>(cfg, '/v1/payment_links', {
    amount: o.totalPaise, currency: 'INR', accept_partial: false, description: `Order at ${name}`.slice(0, 2048), reference_id: `ST-${o.id.slice(0, 8)}-${Date.now().toString(36)}`.slice(0, 40), expire_by: Math.floor(o.payExpiresAt!.getTime() / 1000),
    customer: { name: o.name, ...(o.mobile ? { contact: o.mobile } : {}), ...(o.email ? { email: o.email } : {}) }, notify: { sms: false, email: false }, reminder_enable: false, callback_url: backTo, callback_method: 'get', notes: { ubos_store_order_id: o.id },
  });
  await db.tenant((tx) => tx.storeOrder.update({ where: { id: o.id }, data: { payLinkId: made.id, payUrl: made.short_url } }));
  return made.short_url;
}

// ── Working on an order ──

const NEEDS: PermissionKey[] = ['crm.order.view', 'crm.order.manage', 'crm.order.dispatch', 'finance.invoice.view', 'finance.invoice.manage', 'finance.invoice.issue'];
/**
 * What an order sets off (sales order, bill, credit note) is the store's own work: done in the name of whoever is signed in
 * or, for a buyer or a payment, of the person who set the store up, with just the rights these steps need.
 */
export async function asStore<T>(db: DbService, o: { workspaceId: string; store: { createdById: string } }, fn: () => Promise<T>): Promise<T> {
  const c = ctx(), who = c.auth?.workspaceId === o.workspaceId ? c.auth : asWorkspace(c.auth ?? (await authFor(db, c.tenant!, o.store.createdById)), o.workspaceId);
  const permissions = { ...who.permissions };
  for (const k of NEEDS) if (permissions[k] !== 'ORGANIZATION') permissions[k] = 'WORKSPACE';
  return contextStore.run({ traceId: c.traceId, ip: c.ip, tenant: c.tenant, auth: { ...who, permissions } }, fn);
}
export async function storeOrder(tx: Tx, id: string, wait = true): Promise<OrderRow> {
  if (wait) await lock(tx, `store-order:${id}`);
  const o = await tx.storeOrder.findUnique({ where: { id }, include: WITH });
  if (!o) throw new NotFoundException({ code: 'ORDER_NOT_FOUND', message: 'Order not found' });
  return o;
}
const words = (e: unknown, doing: string) => { if (!(e instanceof HttpException)) log.error(e instanceof Error ? e.stack ?? e.message : String(e)); return (e instanceof HttpException ? e.message : `Something went wrong while ${doing}`).slice(0, 300); };
const fullAddress = (o: { address: string | null; city: string | null; stateCode: string; pincode: string | null }) => (o.address ? [o.address, o.city, GST_STATES[o.stateCode], o.pincode].filter(Boolean).join(', ') : '');
const liveInvoice = (o: OrderRow) => (o.invoice && o.invoice.status !== 'cancelled' ? o.invoice : null);

/** Gives a placed order its sales order, which reserves the stock. Returns why not, in plain words; the order itself is never lost. */
export async function acceptOrder(db: DbService, id: string): Promise<string | null> {
  const first = await db.tenant((tx) => storeOrder(tx, id, false)), orders = new OrdersController(db);
  if (first.status !== 'placed') return null;
  let why: string | null = null;
  try {
    await asStore(db, first, async () => {
      const so = await db.tenant(async (tx) => {
        const o = await storeOrder(tx, id);
        if (o.salesOrder) return o.salesOrder;
        const lines = linesOf(o), { gstin, stateCode } = await isRegistered(tx, o.store), bill = posBill(orderLines(lines, o.shipPaise, o.codPaise), 0, !!gstin, o.stateCode === stateCode);
        const made = await orders.write(tx, { id: o.leadId, workspaceId: o.workspaceId, customerId: o.customerId }, lines.map((l, position) => ({ packageId: l.packageId, name: l.name, qty: l.qty, gstRate: gstin ? l.gstBp / 100 : 0, pricePaise: Math.round(bill.lines[position].taxablePaise / l.qty), position })), {
          locationId: o.store.locationId, shipTo: o.way === 'pickup' ? 'Collects from the shop' : `${o.name}, ${fullAddress(o)}`.slice(0, 500), expectedAt: o.way === 'ship' ? new Date(o.placedAt!.getTime() + o.store.sendDays * 86_400_000) : null,
          notes: ['Online store', STORE_PAYS[o.pay as StorePay], o.note].filter(Boolean).join('\n'), subtotalPaise: bill.taxablePaise, taxPaise: bill.cgstPaise + bill.sgstPaise + bill.igstPaise, totalPaise: o.totalPaise,
        });
        await tx.storeOrder.update({ where: { id }, data: { salesOrderId: made.id } });
        return made;
      });
      if (so.status === 'draft') await db.tenant((tx) => orders.confirmIn(tx, so.id));
    });
  } catch (e) { why = words(e, 'taking the order on'); }
  await problem(db, first, why);
  return why;
}

async function problem(db: DbService, o: OrderRow, why: string | null) {
  await db.tenant(async (tx) => {
    const { count } = await tx.storeOrder.updateMany({ where: { id: o.id, ...(why ? { OR: [{ problem: null }, { problem: { not: why } }] } : { problem: { not: null } }) }, data: { problem: why } });
    if (count && why) await notify(tx, await team(tx, o), { type: 'reminder', title: `Look at an order in ${o.store.name}`, body: `${o.name}, ${rupees(o.totalPaise)}: ${why}`, link: `/app/store?order=${o.id}` });
  });
}
async function team(tx: Tx, o: { leadId: string; workspaceId: string }) {
  const lead = await tx.lead.findUnique({ where: { id: o.leadId }, select: { ownerId: true } });
  return [...new Set([lead?.ownerId, ...(await managersOf(tx, o.workspaceId, 'store.manage'))].filter((u): u is string => !!u))];
}

/** The GST bill of an order, with what was paid online. Returns why not, in plain words. */
export async function billOrder(db: DbService, id: string): Promise<string | null> {
  const first = await db.tenant((tx) => storeOrder(tx, id, false));
  if (liveInvoice(first) || first.status !== 'placed' || !first.totalPaise) return null;
  let why: string | null = null;
  try {
    await asStore(db, first, () => db.tenant(async (tx) => {
      const o = await storeOrder(tx, id);
      if (liveInvoice(o)) return;
      const lead = await tx.lead.findUniqueOrThrow({ where: { id: o.leadId }, select: { id: true } }), seller = await isRegistered(tx, o.store), lines = linesOf(o), all = orderLines(lines, o.shipPaise, o.codPaise);
      const odd = lines.find((l) => !(GST_RATES_BP as readonly number[]).includes(l.gstBp));
      if (odd) bad('GST_RATE', `The GST rate of ${odd.name} is not a valid rate`);
      const hsn = new Map((await tx.package.findMany({ where: { id: { in: lines.map((l) => l.packageId) } }, select: { id: true, hsnSac: true } })).map((p) => [p.id, p.hsnSac]));
      const bill = posBill(all, 0, !!seller.gstin, o.stateCode === seller.stateCode), before = await tx.customer.findUniqueOrThrow({ where: { id: o.customerId }, select: { gstin: true, billingAddress: true, stateCode: true } });
      const draft = {
        items: bill.items.map((it, i) => ({ ...it, description: all[i].name.slice(0, 300), hsnSac: i < lines.length ? hsn.get(lines[i].packageId) ?? null : null })), placeOfSupply: o.stateCode, customerGstin: o.gstin, customerAddress: fullAddress(o),
        notes: [o.salesOrder && `Order ${o.salesOrder.number}`, o.coupon && `Coupon ${o.coupon.code}: ${rupees(o.offPaise)} off, GST included`, o.pay === 'cod' ? 'Cash on delivery' : null].filter(Boolean).join('\n') || null,
      } as InvoiceDraftInput;
      const inv = await issueInvoice(db, tx, await draftInvoice(db, tx, { id: lead.id, workspaceId: o.workspaceId, customerId: o.customerId, name: o.name }, draft, null));
      // What a stranger typed on a public page is right for this bill, but never changes what we know about a customer.
      await tx.customer.update({ where: { id: o.customerId }, data: before });
      await tx.storeOrder.update({ where: { id }, data: { invoiceId: inv.id } });
      if (o.salesOrderId) await tx.salesOrder.update({ where: { id: o.salesOrderId }, data: { invoiceId: inv.id } });
      if (o.paidPaise) await recordInvoicePayment(tx, inv, { amountPaise: o.paidPaise, mode: 'online', reference: o.paymentRef, receivedAt: o.paidAt!, userId: null, source: 'gateway' });
    }));
  } catch (e) { why = words(e, 'making the bill'); }
  if (why || (first.salesOrder && first.salesOrder.status !== 'draft')) await problem(db, first, why);
  return why;
}

/** A new order: the sales order, the bill when it is paid, and the news to everybody. */
export async function startOrder(db: DbService, mailer: Mailer, id: string, extra = '') {
  await acceptOrder(db, id);
  const o = await db.tenant((tx) => storeOrder(tx, id, false));
  if (o.pay === 'online') await billOrder(db, id);
  const { link, done } = await db.tenant(async (tx) => {
    const done = await storeOrder(tx, id, false), what = linesOf(done).map((l) => `${l.qty} × ${l.name}`).join(', ');
    await noteOnLead(tx, done.leadId, done.store.createdById, { type: 'note', remark: `Ordered in ${done.store.name}: ${what} for ${rupees(done.totalPaise)} (${STORE_PAYS[done.pay as StorePay].toLowerCase()})`, data: { storeOrderId: id } });
    await notify(tx, await team(tx, done), { type: 'order', title: `New order in ${done.store.name}: ${rupees(done.totalPaise)}`, body: `${done.name}: ${what}.${extra}`.slice(0, 500), link: `/app/store?order=${id}` });
    if (done.pay === 'online') await commissionOnTicket(tx, { title: done.store.name, workspaceId: done.workspaceId }, { id, tenantId: done.tenantId, leadId: done.leadId, partnerId: done.partnerId, amountPaise: done.totalPaise }, 'Online store');
    return { done, link: await orderLink(tx, done) };
  });
  await tell(mailer, done, `Your order${done.salesOrder ? ` ${done.salesOrder.number}` : ''} at ${done.store.name}`, [
    'Thank you for your order:', ...linesOf(done).map((l) => `- ${l.qty} × ${l.name}: ${rupees(l.qty * l.unitPaise)}`), ...(done.offPaise ? [`- Coupon: -${rupees(done.offPaise)}`] : []), ...(done.shipPaise ? [`- Delivery: ${rupees(done.shipPaise)}`] : []), ...(done.codPaise ? [`- Cash on delivery fee: ${rupees(done.codPaise)}`] : []), '',
    done.pay === 'cod' ? `Please keep ${rupees(done.totalPaise)} ready when it arrives.` : done.paidPaise ? `We received ${rupees(done.paidPaise)}.` : 'There is nothing to pay.', '', 'See where your order is, or cancel it:', link,
  ]);
}
async function tell(mailer: Mailer, o: { email: string | null; name: string; store: { name: string } }, subject: string, text: string[]) {
  if (o.email) await mailer.send(o.email, subject, [`Hello ${o.name},`, '', ...text, '', 'Thank you,', o.store.name].join('\n'), undefined, { fromName: o.store.name }).catch(() => undefined);
}

/** Razorpay says a payment link was paid. Null when it is not for the store. The same news twice changes nothing. */
export async function storePaymentReceived(db: DbService, mailer: Mailer, linkId: string, pay: { id: string; amount: number }) {
  const o = await db.tenant((tx) => tx.storeOrder.findFirst({ where: { payLinkId: linkId }, select: { id: true } }));
  if (!o) return null;
  const was = await db.tenant(async (tx) => {
    const x = await storeOrder(tx, o.id);
    if (x.paidAt) return null;
    const now = new Date(), cancelled = x.status === 'cancelled';
    await tx.storeOrder.update({ where: { id: x.id }, data: { paidAt: now, paidPaise: pay.amount, paymentRef: pay.id, ...(cancelled ? {} : { status: 'placed', placedAt: now }) } });
    await db.audit(tx, { workspaceId: x.workspaceId, entity: 'store_order', entityId: x.id, action: 'store_order.paid', newValue: { amountPaise: pay.amount, reference: pay.id }, actorType: 'customer', actorId: x.customerId });
    if (cancelled) await notify(tx, await team(tx, x), { type: 'reminder', title: `Paid after it was cancelled: ${x.store.name}`, body: `${x.name} paid ${rupees(pay.amount)} for an order that was cancelled. Pay it back.`, link: `/app/store?order=${x.id}` });
    return { ...x, cancelled };
  });
  if (!was) return { duplicate: true };
  if (!was.cancelled) await startOrder(db, mailer, o.id, pay.amount !== was.totalPaise ? ' The amount paid differs from the order; check this payment.' : was.status === 'replaced' ? ' They had started a second order; check that they did not pay twice.' : '');
  return {};
}

// ── Parcels ──

const sentBefore = (o: OrderRow, d: { id: string; createdAt: Date }) => o.salesOrder!.dispatches.filter((x) => x.id !== d.id && x.status !== 'returned' && x.createdAt < d.createdAt);
const qtyOf = (o: OrderRow, list: { items: Prisma.JsonValue }[]) => o.salesOrder!.items.map((i) => list.reduce((n, d) => n + ((d.items as { itemId: string; qty: number }[]).find((x) => x.itemId === i.id)?.qty ?? 0), 0));
/** What the courier has to know about the parcel of a store order: where it goes, what it is worth and what to collect. Null for any other order. */
export async function storeParcel(tx: Tx, d: { id: string; orderId: string; createdAt: Date; items: Prisma.JsonValue }) {
  const found = await tx.storeOrder.findUnique({ where: { salesOrderId: d.orderId }, include: WITH });
  if (!found) return null;
  const to: Receiver | null = found.address ? { name: found.name, phone: courierPhone(found.mobile) ?? '', email: found.email, address: found.address.replace(/\s+/g, ' ').slice(0, 180), city: found.city ?? '', state: GST_STATES[found.stateCode] ?? '', pincode: found.pincode ?? '' } : null;
  return { valuePaise: parcelPaise({ lines: linesOf(found), totalPaise: found.totalPaise }, qtyOf(found, [d]), qtyOf(found, sentBefore(found, d))), cod: found.pay === 'cod' && (found.invoice ? found.invoice.duePaise > 0 : true), to };
}
/** Something of an order left the shop. Its bill has to exist by now, and the buyer hears of it. */
export async function storeOrderSent(db: DbService, mailer: Mailer, salesOrderId: string) {
  const found = await db.tenant((tx) => tx.storeOrder.findUnique({ where: { salesOrderId }, select: { id: true } }));
  if (!found) return;
  await billOrder(db, found.id);
  const { o, link } = await db.tenant(async (tx) => { const o = await storeOrder(tx, found.id, false); return { o, link: await orderLink(tx, o) }; });
  await tell(mailer, o, o.way === 'pickup' ? `Your order ${o.salesOrder!.number} is ready` : `Your order ${o.salesOrder!.number} is on its way`, [o.salesOrder!.status === 'partially_dispatched' ? 'The first part of your order has left our shop.' : o.way === 'pickup' ? 'Your order has been handed over.' : 'Your order has left our shop.', ...(o.pay === 'cod' && o.way === 'ship' ? ['Please keep the amount ready for the courier.'] : []), '', 'Follow it here:', link]);
}

// ── Money back ──

/** What the shop owes the buyer right now. */
export const owedPaise = (o: OrderRow) => { const inv = liveInvoice(o); return inv ? Math.max(0, -inv.duePaise) : o.status === 'cancelled' ? Math.max(0, o.paidPaise - o.refundPaise) : 0; };

/** Cancels an order that has not left: the stock is free again, the bill gets a credit note, and what was paid is owed back. */
export async function cancelOrder(db: DbService, mailer: Mailer, id: string, by: 'buyer' | 'team', reason: string) {
  const first = await db.tenant((tx) => storeOrder(tx, id, false)), orders = new OrdersController(db), notes = new CreditNotesController(db);
  await asStore(db, first, () => db.tenant(async (tx) => {
    const o = await storeOrder(tx, id);
    if (o.status !== 'placed') bad('CANNOT_CANCEL', 'This order cannot be cancelled now');
    if (o.salesOrder?.dispatches.some((d) => d.status !== 'returned')) bad('ALREADY_SENT', by === 'buyer' ? 'Your order is already on its way. You can send it back once it has arrived.' : 'Part of this order has been sent. Mark those dispatches returned first.');
    if (o.salesOrder && o.salesOrder.status !== 'cancelled') await orders.cancelIn(tx, o.salesOrder.id, reason);
    const inv = liveInvoice(o);
    if (inv) {
      const had = await tx.creditNoteItem.groupBy({ by: ['itemId'], where: { creditNote: { invoiceId: inv.id, status: 'issued', kind: 'credit' } }, _sum: { taxablePaise: true } });
      const lines = inv.items.map((i) => ({ itemId: i.id, taxablePaise: i.taxablePaise - (had.find((h) => h.itemId === i.id)?._sum.taxablePaise ?? 0), qty: i.qty })).filter((l) => l.taxablePaise > 0);
      if (lines.length) await notes.issue(tx, inv.id, { kind: 'credit', reason: 'other', note: `Order cancelled: ${reason}`.slice(0, 500), withGst: istDate(new Date()) <= creditNoteLastDay(istDate(inv.issuedAt!)), lines }, 'finance.invoice.issue');
    }
    await tx.storeOrder.update({ where: { id }, data: { status: 'cancelled', cancelledAt: new Date(), cancelledBy: by, cancelReason: reason.slice(0, 500), problem: null } });
    await cancelTicketCommissions(tx, [id], 'The order was cancelled');
    await tx.storeReturn.updateMany({ where: { orderId: id, status: { in: ['asked', 'agreed'] } }, data: { status: 'refused', reply: 'The order was cancelled', answeredAt: new Date() } });
    await db.audit(tx, { workspaceId: o.workspaceId, entity: 'store_order', entityId: id, action: 'store_order.cancelled', newValue: { by, reason }, ...(by === 'buyer' ? { actorType: 'customer' as const, actorId: o.customerId } : {}) });
    if (by === 'buyer') await notify(tx, await team(tx, o), { type: 'order', title: `Order cancelled by the customer: ${o.salesOrder?.number ?? o.store.name}`, body: `${o.name}, ${rupees(o.totalPaise)}.${o.paidPaise ? ' The money has to be paid back.' : ''}`, link: `/app/store?order=${id}` });
  }));
  const { o, link } = await db.tenant(async (tx) => { const o = await storeOrder(tx, id, false); return { o, link: await orderLink(tx, o) }; });
  await tell(mailer, o, `Your order ${o.salesOrder?.number ?? ''} was cancelled`.replace('  ', ' '), [by === 'team' ? `We had to cancel your order. ${reason}` : 'Your order is cancelled, as you asked.', ...(owedPaise(o) ? [`You will get ${rupees(owedPaise(o))} back.`] : []), '', link]);
  return { owedPaise: owedPaise(o) };
}

/** How many pieces of each line came back already. */
export const backQty = (o: OrderRow) => linesOf(o).map((_, i) => o.returns.filter((r) => r.status === 'done').reduce((n, r) => n + ((r.items as ReturnItems).find((x) => x.line === i)?.qty ?? 0), 0));
/** Pieces that can still come back: what arrived, less what came back already. */
export const canComeBack = (o: OrderRow) => { const back = backQty(o), there = o.salesOrder ? qtyOf(o, o.salesOrder.dispatches.filter((d) => d.status === 'delivered')) : []; return linesOf(o).map((_, i) => Math.max(0, (there[i] ?? 0) - back[i])); };
export function checkBack(o: OrderRow, items: ReturnItems) {
  const can = canComeBack(o), lines = linesOf(o);
  if (new Set(items.map((i) => i.line)).size !== items.length) bad('TWICE', 'A line is there twice');
  for (const i of items) if (!lines[i.line] || i.qty > can[i.line]) bad('TOO_MANY', `${lines[i.line]?.name ?? 'That line'}: only ${can[i.line] ?? 0} can come back`);
}

/** Goods that arrived back: a credit note for them, and the pieces into the stock if they can be sold again. */
export async function goodsBack(db: DbService, returnId: string, input: { items: (ReturnItems[number] & { toStock: boolean })[]; withDelivery: boolean }) {
  const { orderId } = await db.tenant((tx) => tx.storeReturn.findUniqueOrThrow({ where: { id: returnId }, select: { orderId: true } }));
  const first = await db.tenant((tx) => storeOrder(tx, orderId, false)), notes = new CreditNotesController(db);
  return asStore(db, first, () => db.tenant(async (tx) => {
    const o = await storeOrder(tx, orderId), r = o.returns.find((x) => x.id === returnId)!, inv = liveInvoice(o), lines = linesOf(o);
    if (r.status !== 'asked' && r.status !== 'agreed') return bad('RETURN_ENDED', 'This return has already ended');
    if (!inv) return bad('NO_BILL', 'Make the bill of this order first');
    checkBack(o, input.items);
    const back = backQty(o), had = await tx.creditNoteItem.groupBy({ by: ['itemId'], where: { creditNote: { invoiceId: inv.id, status: 'issued', kind: 'credit' } }, _sum: { taxablePaise: true } });
    const credited = (itemId: string) => had.find((h) => h.itemId === itemId)?._sum.taxablePaise ?? 0;
    const credit = [
      ...input.items.map((i) => { const it = inv.items[i.line]; return { itemId: it.id, qty: i.qty as number | null, taxablePaise: returnValue({ taxablePaise: it.taxablePaise, qty: lines[i.line].qty, returnedQty: back[i.line], creditedPaise: credited(it.id) }, i.qty) }; }),
      ...(input.withDelivery ? inv.items.slice(lines.length).map((it) => ({ itemId: it.id, qty: null, taxablePaise: it.taxablePaise - credited(it.id) })) : []),
    ].filter((l) => l.taxablePaise > 0);
    const note = credit.length ? await notes.issue(tx, inv.id, { kind: 'credit', reason: 'return', note: r.note, withGst: istDate(new Date()) <= creditNoteLastDay(istDate(inv.issuedAt!)), lines: credit }, 'finance.invoice.issue') : null;
    const so = o.salesOrder!;
    for (const i of [...input.items].sort((a, b) => lines[a.line].packageId.localeCompare(lines[b.line].packageId))) {
      const item = so.items[i.line];
      if (!i.toStock || !item.trackStock || !item.packageId || !so.locationId) continue;
      let left = i.qty; // batches and serial numbers go back to the parcels they left with
      for (const d of so.dispatches.filter((x) => x.status === 'delivered')) {
        const qty = Math.min(left, (d.items as { itemId: string; qty: number }[]).find((x) => x.itemId === item.id)?.qty ?? 0);
        if (!qty) continue;
        left -= qty;
        await changeStock(tx, { workspaceId: o.workspaceId, packageId: item.packageId, locationId: so.locationId, kind: 'return', onHand: qty, orderId: so.id, dispatchId: d.id, note: `${so.number}: sent back`, back: true });
      }
    }
    await tx.storeReturn.update({ where: { id: r.id }, data: { status: 'done', doneAt: new Date(), items: input.items.map(({ line, qty }) => ({ line, qty })), creditNoteId: note?.id ?? null, creditPaise: note?.totalPaise ?? 0 } });
    await db.audit(tx, { workspaceId: o.workspaceId, entity: 'store_order', entityId: o.id, action: 'store_order.goods_back', newValue: { creditNote: note?.number ?? null, totalPaise: note?.totalPaise ?? 0, items: input.items } });
    return { number: note?.number ?? null, totalPaise: note?.totalPaise ?? 0, owedPaise: owedPaise(await storeOrder(tx, o.id, false)) };
  }));
}

export type RefundMode = 'razorpay' | 'cash' | 'upi' | 'bank';
/** Pays back what is owed: through Razorpay to where it came from, or by hand and written down here. */
export async function refundOrder(db: DbService, mailer: Mailer, id: string, input: { mode: RefundMode; reference: string | null; amountPaise: number }) {
  const o = await db.tenant((tx) => storeOrder(tx, id, false)), amount = owedPaise(o);
  if (!amount) bad('NOTHING', 'Nothing is owed to the customer on this order');
  if (amount !== input.amountPaise) throw new ConflictException({ code: 'CHANGED', message: `${rupees(amount)} is owed now. Please look at the order again.` });
  let reference = input.reference;
  if (input.mode === 'razorpay') {
    if (!o.paymentRef) bad('NOT_ONLINE', 'This order was not paid online');
    const cfg = await db.tenant(gateway);
    if (!cfg) return bad('GATEWAY_OFF', 'Razorpay is not connected (Integrations → Razorpay)');
    // The same key for the same step: pressed twice, or tried again after a lost answer, Razorpay pays back once.
    const already = liveInvoice(o)?.refundedPaise ?? o.refundPaise;
    const made = await razorpay<{ id: string; status?: string }>(cfg, `/v1/payments/${encodeURIComponent(o.paymentRef!)}/refund`, { amount, speed: 'normal', notes: { ubos_store_order_id: o.id } }, 'POST', { 'X-Refund-Idempotency': `ubos-${o.id}-${already}-${amount}` });
    if (made.status === 'failed') bad('REFUND_FAILED', 'Razorpay could not pay this back. Look at the payment in your Razorpay dashboard.');
    reference = made.id;
  }
  const notes = new CreditNotesController(db), mode = input.mode === 'razorpay' ? 'online' as const : input.mode;
  await asStore(db, o, () => db.tenant(async (tx) => {
    const now = await storeOrder(tx, id), inv = liveInvoice(now);
    if (owedPaise(now) < amount) throw new ConflictException({ code: 'CHANGED', message: 'This was paid back already' });
    if (!inv) await tx.storeOrder.update({ where: { id }, data: { refundPaise: { increment: amount }, refundRef: reference } });
    else {
      let left = amount;
      for (const n of await tx.creditNote.findMany({ where: { invoiceId: inv.id, status: 'issued', kind: 'credit', refundPaise: 0 }, orderBy: { issuedAt: 'asc' } })) {
        const part = Math.min(left, n.totalPaise);
        if (part) await notes.payBack(tx, n.id, { amountPaise: part, mode, reference }, 'finance.invoice.issue');
        left -= part;
      }
      if (left) bad('NO_NOTE', 'There is no credit note for this amount. Record the refund in Credit notes.');
      await tx.storeOrder.update({ where: { id }, data: { refundRef: reference } });
    }
    await db.audit(tx, { workspaceId: now.workspaceId, entity: 'store_order', entityId: id, action: 'store_order.refunded', newValue: { amountPaise: amount, mode: input.mode, reference } });
  }));
  await tell(mailer, o, `${rupees(amount)} paid back: ${o.salesOrder?.number ?? o.store.name}`, [`We have paid ${rupees(amount)} back to you${input.mode === 'razorpay' ? '. It reaches the account you paid with in 5 to 7 working days' : ''}.`]);
  return { ok: true, amountPaise: amount, reference };
}

/** Cash on delivery that has reached the shop, from the courier or by hand. */
export async function codReceived(db: DbService, id: string, input: { mode: 'cash' | 'bank' | 'upi'; reference: string | null; receivedAt: Date }) {
  const why = await billOrder(db, id);
  if (why) bad('NO_BILL', why);
  const first = await db.tenant((tx) => storeOrder(tx, id, false));
  return asStore(db, first, () => db.tenant(async (tx) => {
    const o = await storeOrder(tx, id), at = liveInvoice(o);
    if (o.pay !== 'cod' || !at) return bad('NOT_COD', 'This order is not waiting for cash on delivery');
    await new CreditNotesController(db).lock(tx, at.id); // the same lock every payment takes
    const inv = await tx.invoice.findUniqueOrThrow({ where: { id: at.id } });
    if (inv.duePaise <= 0) return bad('NOTHING_DUE', 'Nothing is open on this order');
    await recordInvoicePayment(tx, inv, { amountPaise: inv.duePaise, mode: input.mode, reference: input.reference, receivedAt: input.receivedAt, userId: ctx().auth!.userId, source: 'invoice' });
    await commissionOnTicket(tx, { title: o.store.name, workspaceId: o.workspaceId }, { id, tenantId: o.tenantId, leadId: o.leadId, partnerId: o.partnerId, amountPaise: inv.duePaise }, 'Online store');
    await db.audit(tx, { workspaceId: o.workspaceId, entity: 'store_order', entityId: id, action: 'store_order.cod_received', newValue: { amountPaise: inv.duePaise, mode: input.mode, reference: input.reference } });
    return inv.duePaise;
  }));
}
