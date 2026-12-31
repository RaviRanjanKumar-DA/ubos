import { BadRequestException, ConflictException, HttpException } from '../../http/exceptions';
import {
  accessExpiry, applyCoupon, canSplit, CHECKOUT_LIMITS, checkoutTotals, couponCode, couponProblem, GST_RATES_BP, heldUntil, partDates, priceBeforeGst, renewedExpiry, splitParts, type CheckoutItem, type HeldAccess, type PricedItem,
} from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { decrypt, encrypt, randomToken, sha256 } from '../../auth/crypto';
import type { Mailer } from '../../auth/mailer';
import { commissionOnTicket } from '../../common/affiliates';
import { authFor } from '../../common/auth-for';
import { contextStore, ctx, tenantId } from '../../common/context';
import type { DbService } from '../../common/db.service';
import { activity } from '../../common/lead-ops';
import { Logger } from '../../common/logger';
import { notify } from '../../common/notify';
import { asWorkspace } from '../../common/per-workspace';
import { recordInvoicePayment } from '../finance/invoice-payments';
import { draftInvoice, issueInvoice, type InvoiceDraftInput } from '../finance/invoices.controller';
import { razorpay } from '../finance/payment-links';
import { readConfig } from '../integration-runtime';
import { orderUrl } from './order-access';
import { appBase, pagesBase } from '../../common/addresses';

const log = new Logger('Checkout');
export const rupees = (p: number) => `₹${(p / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const longDate = (d: Date) => d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });
export const checkoutUrl = (org: string, slug: string) => `${pagesBase()}/pay/${encodeURIComponent(org)}/${slug}`;
export const lock = (tx: Tx, key: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;

export const WITH_PRODUCTS = { package: true, offerPackage: true } satisfies Prisma.CheckoutPageInclude;
export type PageRow = Prisma.CheckoutPageGetPayload<{ include: typeof WITH_PRODUCTS }>;
type OrderRow = Prisma.CheckoutOrderGetPayload<{ include: { page: true } }>;

export async function gateway(tx: Tx) {
  const conn = await tx.integrationConnection.findFirst({ where: { key: 'razorpay', workspaceId: null, status: 'active' } });
  return conn ? readConfig(conn.configEncrypted) : null;
}

/** The second offer of a page, while its product is still sold. */
export const offerOf = (p: PageRow) => (p.offerPackage && !p.offerPackage.isArchived && p.offerPaise ? { package: p.offerPackage, pricePaise: p.offerPaise } : null);
export function itemsOf(p: PageRow, withOffer: boolean): CheckoutItem[] {
  const o = withOffer ? offerOf(p) : null;
  return [{ packageId: p.packageId, name: p.package.name, pricePaise: p.pricePaise }, ...(o ? [{ packageId: o.package.id, name: o.package.name, pricePaise: o.pricePaise }] : [])];
}

/** Uses of a coupon: paid orders, and unpaid ones whose payment page is still open. */
export const usesOf = (couponId: string, now = new Date()): Prisma.CheckoutOrderWhereInput => ({ couponId, OR: [{ status: 'paid' }, { status: 'pending', payExpiresAt: { gt: now } }] });

const storeUsesOf = (couponId: string, now = new Date()): Prisma.StoreOrderWhereInput => ({ couponId, OR: [{ status: 'placed' }, { status: 'pending', payExpiresAt: { gt: now } }] });
/** How often a coupon was used, on checkout pages and in the online store together. */
export async function couponUses(tx: Tx, couponId: string, customerId?: string) {
  const count = async (who: object) => (await tx.checkoutOrder.count({ where: { ...usesOf(couponId), ...who } })) + (await tx.storeOrder.count({ where: { ...storeUsesOf(couponId), ...who } }));
  return { all: await count({}), mine: customerId ? await count({ customerId }) : 0 };
}
/** A coupon by its code. With a customer it is locked, so its limit holds when two people order at once. */
export async function findCoupon(tx: Tx, workspaceId: string, raw: string, items: CheckoutItem[], customerId?: string) {
  const coupon = await tx.coupon.findFirst({ where: { workspaceId, code: couponCode(raw), isArchived: false } });
  if (coupon && customerId) await lock(tx, `coupon:${coupon.id}`);
  const why = coupon ? couponProblem(coupon, items, await couponUses(tx, coupon.id, customerId), new Date()) : 'This coupon is not valid';
  if (!coupon || why) throw new BadRequestException({ code: 'COUPON', message: why });
  return coupon;
}

/** The price of what the buyer picked. With a customer, the coupon is locked, so its limit holds when two people order at once. */
export async function quote(tx: Tx, p: PageRow, pick: { offer: boolean; coupon?: string | null }, customerId?: string) {
  const items = itemsOf(p, pick.offer);
  let coupon: Prisma.CouponGetPayload<object> | null = null;
  if (pick.coupon) {
    if (!p.takesCoupons) throw new BadRequestException({ code: 'COUPON', message: 'This coupon is not valid' });
    coupon = await findCoupon(tx, p.workspaceId, pick.coupon, items, customerId);
  }
  const priced = applyCoupon(items, coupon);
  return { items: priced, coupon, ...checkoutTotals(priced) };
}

export interface Buyer { customerId: string; leadId: string; partnerId: string | null; name: string; mobile: string; email: string; stateCode: string; gstin: string | null; address: string | null }
export interface Pick { offer: boolean; coupon: string | null; inParts: boolean; seenPaise: number }

/** Writes the order down at today's prices. The buyer pays what the page showed them, or is told that it changed. */
export async function placeOrder(db: DbService, tx: Tx, p: PageRow, b: Buyer, pick: Pick) {
  // The same person starting again: the earlier page is closed, and its coupon is free again.
  const old = await tx.checkoutOrder.findMany({ where: { pageId: p.id, customerId: b.customerId, email: b.email, status: 'pending' } });
  if (old.length) await tx.checkoutOrder.updateMany({ where: { id: { in: old.map((o) => o.id) }, status: 'pending' }, data: { status: 'replaced' } });
  const q = await quote(tx, p, pick, b.customerId);
  if (q.totalPaise !== pick.seenPaise) throw new ConflictException({ code: 'PRICE_CHANGED', message: 'The price has changed. Please load the page again.' });
  if (pick.inParts && !canSplit(q.totalPaise, p.parts)) throw new BadRequestException({ code: 'NO_PARTS', message: 'Payment in parts is not possible for this order' });
  const token = randomToken(24);
  const order = await tx.checkoutOrder.create({ data: {
    ...b, tenantId: tenantId(), workspaceId: p.workspaceId, pageId: p.id, couponId: q.coupon?.id ?? null, items: q.items as unknown as Prisma.InputJsonValue, offPaise: q.offPaise, totalPaise: q.totalPaise,
    parts: pick.inParts ? p.parts! : 1, gapDays: p.gapDays, tokenHash: sha256(token), tokenEnc: encrypt(token), payExpiresAt: new Date(Date.now() + CHECKOUT_LIMITS.holdMinutes * 60_000),
  } });
  await db.audit(tx, { workspaceId: p.workspaceId, entity: 'checkout_order', entityId: order.id, action: 'checkout_order.placed', newValue: { page: p.title, totalPaise: q.totalPaise, parts: order.parts, coupon: q.coupon?.code ?? null }, actorType: 'customer', actorId: b.customerId });
  return { order, token, closed: old.map((o) => o.payLinkId).filter(Boolean) as string[] };
}

/** The Razorpay page for the first payment. The buyer returns to their order. */
export async function openPayment(db: DbService, title: string, o: Prisma.CheckoutOrderGetPayload<object>, token: string, closed: string[]) {
  const cfg = await db.tenant(gateway);
  if (!cfg) throw new BadRequestException({ code: 'GATEWAY_OFF', message: 'Online payment is not available right now. Please contact us.' });
  for (const id of closed) await razorpay(cfg, `/v1/payment_links/${encodeURIComponent(id)}/cancel`).catch(() => undefined);
  const amount = splitParts(o.totalPaise, o.parts)[0];
  const made = await razorpay<{ id: string; short_url: string }>(cfg, '/v1/payment_links', {
    amount, currency: 'INR', accept_partial: false, description: `${title}${o.parts > 1 ? ` (payment 1 of ${o.parts})` : ''}`.slice(0, 2048), reference_id: `CO-${o.id.slice(0, 8)}-${Date.now().toString(36)}`.slice(0, 40),
    expire_by: Math.floor(o.payExpiresAt!.getTime() / 1000), customer: { name: o.name, ...(o.mobile ? { contact: o.mobile } : {}), ...(o.email ? { email: o.email } : {}) },
    notify: { sms: false, email: false }, reminder_enable: false, callback_url: orderUrl(ctx().tenant!.slug, token), callback_method: 'get', notes: { ubos_checkout_order_id: o.id },
  });
  await db.tenant((tx) => tx.checkoutOrder.update({ where: { id: o.id }, data: { payLinkId: made.id, payUrl: made.short_url } }));
  return made.short_url;
}

// ── Paid ──

/** Razorpay says a payment link was paid. Null when it is not for a checkout order. The same news twice changes nothing. */
export async function checkoutPaymentReceived(db: DbService, mailer: Mailer, linkId: string, pay: { id: string; amount: number }) {
  const o = await db.tenant((tx) => tx.checkoutOrder.findFirst({ where: { payLinkId: linkId }, select: { id: true } }));
  if (!o) return null;
  return (await settleOrder(db, mailer, o.id, pay)) ? {} : { duplicate: true };
}

/** The first payment is in (or nothing had to be paid): access at once, then the bill, then the emails. A bill that cannot be made never loses the sale. */
export async function settleOrder(db: DbService, mailer: Mailer, id: string, pay: { id: string; amount: number } | null) {
  const o = await db.tenant(async (tx) => {
    await lock(tx, `checkout:${id}`);
    const o = await tx.checkoutOrder.findUniqueOrThrow({ where: { id }, include: { page: true } });
    if (o.status === 'paid') return null;
    const now = new Date();
    const asked = splitParts(o.totalPaise, o.parts)[0];
    const accesses = await giveAccess(tx, o, now);
    const out = await tx.checkoutOrder.update({ where: { id }, include: { page: true }, data: { status: 'paid', paidAt: now, paidPaise: pay?.amount ?? 0, paymentRef: pay?.id ?? null, settledAt: o.parts > 1 ? null : now, accesses: accesses as unknown as Prisma.InputJsonValue } });
    await db.audit(tx, { workspaceId: o.workspaceId, entity: 'checkout_order', entityId: id, action: 'checkout_order.paid', newValue: { amountPaise: out.paidPaise, reference: out.paymentRef, parts: o.parts }, actorType: 'customer', actorId: o.customerId });
    const what = (o.items as unknown as PricedItem[]).map((i) => i.name).join(' + ');
    const lead = await tx.lead.findUnique({ where: { id: o.leadId } });
    if (lead) await tx.leadActivity.create({ data: activity(lead, null, { type: 'note', remark: `Bought on ${o.page.title}: ${what} for ${rupees(o.totalPaise)}${o.parts > 1 ? ` in ${o.parts} parts` : ''}`, data: { checkoutOrderId: id } }) });
    const odd = pay && pay.amount !== asked ? ' The amount differs from what was asked; check this payment.' : o.status === 'replaced' ? ' They had started a second order; check that they did not pay twice.' : '';
    await notify(tx, [...new Set([lead?.ownerId, o.page.createdById].filter(Boolean) as string[])], { type: 'assignment', title: `Sold: ${o.page.title}`, body: `${o.name}: ${what} for ${rupees(o.totalPaise)}${o.parts > 1 ? ` in ${o.parts} parts, ${rupees(out.paidPaise)} paid` : ''}.${odd}`, link: '/app/checkout?tab=orders' });
    await commissionOnTicket(tx, { title: o.page.title, workspaceId: o.workspaceId }, { id, tenantId: o.tenantId, leadId: o.leadId, partnerId: o.partnerId, amountPaise: o.totalPaise }, 'Checkout');
    return out;
  });
  if (!o) return false;
  if (o.paidPaise) await billOrder(db, id);
  await sendOrder(db, mailer, id);
  return true;
}

async function giveAccess(tx: Tx, o: OrderRow, now: Date): Promise<HeldAccess[]> {
  const next = o.parts > 1 && o.page.holdAccess ? partDates(now, o.parts, o.gapDays)[1] : null;
  const out: HeldAccess[] = [];
  for (const i of o.items as unknown as PricedItem[]) {
    const p = await tx.package.findUniqueOrThrow({ where: { id: i.packageId } });
    if (p.accessKind === 'none') continue;
    const had = await tx.customerAccess.findFirst({ where: { customerId: o.customerId, packageId: p.id, status: 'active' }, orderBy: { createdAt: 'desc' } });
    if (had && !had.expiresAt) continue; // no end date already: nothing to add
    const until = p.validityDays ? (had ? renewedExpiry(had.expiresAt, p.validityDays, now) : accessExpiry(now, p.validityDays)) : null;
    const held = { until: until?.toISOString() ?? null, floor: had?.expiresAt?.toISOString() ?? null };
    const expiresAt = heldUntil(held, next, o.page.graceDays);
    const a = had
      ? await tx.customerAccess.update({ where: { id: had.id }, data: { expiresAt, renewedAt: now, reminderStage: 0, renewalLeadId: null } })
      : await tx.customerAccess.create({ data: { tenantId: o.tenantId, workspaceId: o.workspaceId, customerId: o.customerId, packageId: p.id, leadId: o.leadId, startsAt: now, expiresAt, notes: `Bought on ${o.page.title}`.slice(0, 500), createdById: o.page.createdById } });
    out.push({ id: a.id, ...held });
  }
  return out;
}

/** The GST bill for the whole order, with the first payment on it and a plan for the rest. Made in the name of whoever made the page. Returns why not, in plain words. */
export async function billOrder(db: DbService, id: string): Promise<string | null> {
  const org = ctx().tenant!;
  const o = await db.tenant((tx) => tx.checkoutOrder.findUniqueOrThrow({ where: { id }, include: { page: true, coupon: { select: { code: true } } } }));
  if (o.invoiceId) return null;
  let why: string;
  try {
    const who = ctx().auth ?? asWorkspace(await authFor(db, org, o.page.createdById), o.workspaceId);
    await contextStore.run({ traceId: `checkout-bill-${id}`, ip: null, tenant: org, auth: who }, () => db.tenant(async (tx) => {
      await lock(tx, `checkout-bill:${id}`);
      if ((await tx.checkoutOrder.findUniqueOrThrow({ where: { id }, select: { invoiceId: true } })).invoiceId) return;
      const lead = await tx.lead.findUniqueOrThrow({ where: { id: o.leadId } });
      const seller = await tx.billingProfile.findUnique({ where: { workspaceId: o.workspaceId } });
      const before = await tx.customer.findUniqueOrThrow({ where: { id: o.customerId }, select: { gstin: true, billingAddress: true, stateCode: true } });
      const items = [];
      for (const i of o.items as unknown as PricedItem[]) {
        const gstBp = Math.round(Number((await tx.package.findUniqueOrThrow({ where: { id: i.packageId }, select: { gstRate: true } })).gstRate) * 100);
        if (!(GST_RATES_BP as readonly number[]).includes(gstBp)) throw new BadRequestException({ code: 'GST_RATE', message: 'The GST rate of the product is not a valid rate' });
        const unitPaise = priceBeforeGst(i.pricePaise, gstBp, !!seller?.gstin);
        items.push({ description: i.name.slice(0, 300), hsnSac: null, qty: 1, unitPaise, discountPaise: unitPaise - priceBeforeGst(i.pricePaise - i.offPaise, gstBp, !!seller?.gstin), gstBp });
      }
      const draft = { items, placeOfSupply: o.stateCode, customerGstin: o.gstin, customerAddress: o.address ?? '', notes: o.coupon ? `Coupon ${o.coupon.code}: ${rupees(o.offPaise)} off, GST included` : null } as InvoiceDraftInput;
      const inv = await issueInvoice(db, tx, await draftInvoice(db, tx, { ...lead, customerId: o.customerId }, draft, null));
      // What a stranger typed on a public page is right for this bill, but never changes what we know about a customer.
      await tx.customer.update({ where: { id: o.customerId }, data: before });
      if (o.parts > 1) {
        const dates = partDates(o.paidAt!, o.parts, o.gapDays);
        await tx.invoiceInstalment.createMany({ data: splitParts(o.totalPaise, o.parts).map((amountPaise, position) => ({ tenantId: tenantId(), invoiceId: inv.id, position, dueAt: dates[position], amountPaise })) });
      }
      await tx.checkoutOrder.update({ where: { id }, data: { invoiceId: inv.id, problem: null } });
      await recordInvoicePayment(tx, inv, { amountPaise: o.paidPaise, mode: 'online', reference: o.paymentRef, receivedAt: o.paidAt!, userId: null, source: 'gateway' });
    }));
    return null;
  } catch (e) {
    if (!(e instanceof HttpException)) log.error(e instanceof Error ? e.message : String(e));
    why = e instanceof HttpException ? e.message : 'Something went wrong while making the bill';
  }
  await db.tenant(async (tx) => {
    await tx.checkoutOrder.update({ where: { id }, data: { problem: why.slice(0, 300) } });
    if (o.problem !== why) await notify(tx, [o.page.createdById], { type: 'reminder', title: `The bill for a sale was not made: ${o.page.title}`, body: why, link: '/app/checkout?tab=orders' });
  });
  return why;
}

/** Tells the buyer what they bought, what is still to pay and when, and where to find it. */
async function sendOrder(db: DbService, mailer: Mailer, id: string) {
  const org = ctx().tenant!;
  const { o, portal } = await db.tenant(async (tx) => ({ o: await tx.checkoutOrder.findUniqueOrThrow({ where: { id }, include: { page: true } }), portal: await portalUrl(tx) }));
  if (!o.email) return;
  const amounts = splitParts(o.totalPaise, o.parts), dates = partDates(o.paidAt!, o.parts, o.gapDays);
  const rest = amounts.slice(1).map((a, i) => `- ${rupees(a)} on ${longDate(dates[i + 1])}`);
  await mailer.send(o.email, `Your order: ${o.page.title}`, [
    `Hello ${o.name},`, '', 'Thank you for your order:', ...(o.items as unknown as PricedItem[]).map((i) => `- ${i.name}: ${rupees(i.pricePaise - i.offPaise)}`), '',
    o.paidPaise ? `We received ${rupees(o.paidPaise)}.` : 'There is nothing to pay.', ...(rest.length ? ['Still to pay:', ...rest, 'We remind you by email before each date.'] : []), '',
    'Your order:', orderUrl(org.slug, decrypt(o.tokenEnc)), ...(portal ? ['', `Sign in with this mobile number or email to see your bill and what you bought: ${portal}`] : []), '', 'Thank you,', org.name,
  ].join('\n')).catch(() => undefined);
}

export async function portalUrl(tx: Tx) {
  return (await tx.portalSetting.findFirst({ select: { isEnabled: true } }))?.isEnabled ? `${appBase()}/portal/${ctx().tenant!.slug}` : null;
}

