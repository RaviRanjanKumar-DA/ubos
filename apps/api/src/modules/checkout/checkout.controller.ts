import { BadRequestException, ConflictException, NotFoundException } from '../../http/exceptions';
import { z } from 'zod';
import { canSplit, CHECKOUT_LIMITS, checkoutStatus, COUPON_CODE, COUPON_KINDS, couponCode, GST_RATES_BP, GST_STATES, planDue, slugify, splitParts, validGstin, type PricedItem } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { randomToken, sha256 } from '../../auth/crypto';
import { Mailer } from '../../auth/mailer';
import { linkPartner } from '../../common/affiliates';
import { checkHuman } from '../../common/bot-guard';
import { auth, ctx, tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { parse, parsePatch } from '../../common/errors';
import { intakeLead } from '../../common/lead-intake';
import { scopeFilter } from '../../common/scope';
import { controller, param, query } from '../../http/router';
import { portalPaymentLink } from '../finance/payment-links';
import { asTenantWith, rateLimit } from '../integration-runtime';
import { billOrder, checkoutUrl, gateway, offerOf, openPayment, placeOrder, portalUrl, quote, settleOrder, WITH_PRODUCTS, type PageRow } from './checkout-core';
import { orderUrl } from './order-access';

const VIEW = 'finance.invoice.view', ISSUE = 'finance.invoice.issue';
const L = CHECKOUT_LIMITS;
const Rupees = z.number().int().min(L.minPaise).max(L.maxPaise).refine((n) => n % 100 === 0, 'Use whole rupees');
const PageFields = z.object({
  packageId: z.string().uuid(), title: z.string().trim().min(2).max(120), description: z.string().trim().max(5000).nullable().optional(), pricePaise: Rupees, wasPaise: Rupees.nullable().optional(), takesCoupons: z.boolean().default(true),
  parts: z.number().int().min(L.minParts).max(L.maxParts).nullable().optional(), gapDays: z.number().int().min(L.minGapDays).max(L.maxGapDays).default(30), holdAccess: z.boolean().default(true), graceDays: z.number().int().min(0).max(L.maxGraceDays).default(3),
  offerPackageId: z.string().uuid().nullable().optional(), offerPaise: Rupees.nullable().optional(), offerText: z.string().trim().max(500).nullable().optional(), isOpen: z.boolean().default(false),
}).strict();
const CouponFields = z.object({
  code: z.string().transform(couponCode).pipe(z.string().regex(COUPON_CODE, 'Use 3 to 30 letters and digits')), kind: z.enum(COUPON_KINDS).default('percent'), value: z.number().int().min(1).max(L.maxPaise), maxOffPaise: Rupees.nullable().optional(), minOrderPaise: z.number().int().min(0).max(L.maxPaise).default(0),
  packageIds: z.array(z.string().uuid()).max(200).default([]), startsAt: z.coerce.date().nullable().optional(), endsAt: z.coerce.date().nullable().optional(), maxUses: z.number().int().min(1).max(1_000_000).nullable().optional(), perCustomer: z.number().int().min(1).max(1000).nullable().default(1), isActive: z.boolean().default(true),
}).strict();
const OrdersQ = z.object({ pageId: z.string().uuid().optional(), couponId: z.string().uuid().optional(), state: z.enum(['paid', 'parts', 'pending', 'left']).optional(), q: z.string().trim().max(80).optional() });
const Pick = z.object({ offer: z.boolean().default(false), coupon: z.string().trim().max(40).nullable().optional() });
const Order = Pick.extend({
  name: z.string().trim().min(2).max(120), mobile: z.string().trim().min(8).max(20), email: z.string().trim().toLowerCase().email().max(160), stateCode: z.string().refine((s) => !!GST_STATES[s], 'Choose your state'),
  gstin: z.string().trim().toUpperCase().max(15).optional().refine((g) => !g || validGstin(g), 'That GSTIN is not valid'), address: z.string().trim().max(500).optional(), inParts: z.boolean().default(false), seenPaise: z.number().int().min(0), website: z.string().max(200).optional(),
}).refine((o) => !o.gstin || (o.address ?? '').length >= 5, { message: 'A bill with GSTIN needs the address too', path: ['address'] });

/** Checkout pages, coupons and orders of a business line. Orders follow the lead rules of invoices. */
export class CheckoutController {
  constructor(private db: DbService) {}

  private ws() {
    const w = auth().workspaceId;
    if (!w) throw new BadRequestException({ code: 'WORKSPACE_REQUIRED', message: 'Choose a business line first' });
    return w;
  }

  // ── Pages ──

  private pageView({ package: pk, offerPackage: of, createdById: _c, tenantId: _t, ...p }: PageRow) {
    return { ...p, package: { id: pk.id, name: pk.name, accessKind: pk.accessKind, isArchived: pk.isArchived }, offerPackage: of && { id: of.id, name: of.name, isArchived: of.isArchived }, url: checkoutUrl(ctx().tenant!.slug, p.slug) };
  }
  private async page(tx: Tx, id: string) {
    const p = await tx.checkoutPage.findFirst({ where: { id, workspaceId: this.ws(), isArchived: false }, include: WITH_PRODUCTS });
    if (!p) throw new NotFoundException({ code: 'PAGE_NOT_FOUND', message: 'Checkout page not found' });
    return p;
  }
  private async product(tx: Tx, id: string) {
    const p = await tx.package.findFirst({ where: { id, workspaceId: this.ws(), isArchived: false } });
    if (!p) throw new BadRequestException({ code: 'INVALID_PRODUCT', message: 'Choose a product of this business line' });
    if (!(GST_RATES_BP as readonly number[]).includes(Math.round(Number(p.gstRate) * 100))) throw new BadRequestException({ code: 'GST_RATE', message: 'The GST rate of the product is not a valid rate' });
  }
  /** The rules that need more than one field, checked on the page as it would be saved. */
  private async check(tx: Tx, p: { packageId: string; pricePaise: number; wasPaise?: number | null; parts?: number | null; offerPackageId?: string | null; offerPaise?: number | null; isOpen: boolean }, changed: { product: boolean; offer: boolean }) {
    if (changed.product) await this.product(tx, p.packageId);
    if (changed.offer && p.offerPackageId) await this.product(tx, p.offerPackageId);
    if (p.wasPaise && p.wasPaise <= p.pricePaise) throw new BadRequestException({ code: 'WAS_TOO_LOW', message: 'The usual price must be above the price' });
    if (p.offerPackageId && !p.offerPaise) throw new BadRequestException({ code: 'OFFER_PRICE', message: 'Enter the price of the second offer' });
    if (p.offerPackageId === p.packageId) throw new BadRequestException({ code: 'SAME_PRODUCT', message: 'Choose another product as the second offer' });
    if (p.parts && !canSplit(p.pricePaise, p.parts)) throw new BadRequestException({ code: 'PARTS_TOO_SMALL', message: 'The price is too low for that many parts' });
    if (!(await tx.billingProfile.findUnique({ where: { workspaceId: this.ws() }, select: { id: true } }))) throw new BadRequestException({ code: 'NO_BILLING_PROFILE', message: 'Add your billing details first (Invoices → Billing details)' });
    if (p.isOpen && !(await gateway(tx))) throw new BadRequestException({ code: 'GATEWAY_OFF', message: 'Razorpay is not connected (Integrations → Razorpay)' });
  }

  list() {
    const workspaceId = this.ws();
    return this.db.tenant(async (tx) => {
      const [pages, coupons, products, billing, sold, used, open] = await Promise.all([
        tx.checkoutPage.findMany({ where: { workspaceId, isArchived: false }, include: WITH_PRODUCTS, orderBy: { createdAt: 'desc' } }),
        tx.coupon.findMany({ where: { workspaceId, isArchived: false }, orderBy: { createdAt: 'desc' } }),
        tx.package.findMany({ where: { workspaceId, isArchived: false }, orderBy: { name: 'asc' }, select: { id: true, name: true, accessKind: true, mrpPaise: true, offerPaise: true, trackStock: true } }),
        tx.billingProfile.findUnique({ where: { workspaceId }, select: { id: true } }),
        tx.checkoutOrder.groupBy({ by: ['pageId', 'status'], where: { workspaceId }, _count: true, _sum: { totalPaise: true } }),
        tx.checkoutOrder.groupBy({ by: ['couponId'], where: { workspaceId, couponId: { not: null }, status: 'paid' }, _count: true, _sum: { offPaise: true, totalPaise: true } }),
        gateway(tx),
      ]);
      const inStore = new Map((await tx.storeOrder.groupBy({ by: ['couponId'], where: { workspaceId, couponId: { not: null }, status: 'placed' }, _count: true, _sum: { offPaise: true, totalPaise: true } })).map((u) => [u.couponId, u]));
      const uses = new Map(used.map((u) => [u.couponId, u]));
      return {
        pages: pages.map((p) => {
          const mine = sold.filter((s) => s.pageId === p.id), paid = mine.find((s) => s.status === 'paid');
          return { ...this.pageView(p), started: mine.reduce((n, s) => n + (s.status === 'replaced' ? 0 : s._count), 0), sold: paid?._count ?? 0, soldPaise: paid?._sum.totalPaise ?? 0 };
        }),
        coupons: coupons.map(({ createdById: _c, tenantId: _t, ...c }) => ({ ...c, uses: (uses.get(c.id)?._count ?? 0) + (inStore.get(c.id)?._count ?? 0), offPaise: (uses.get(c.id)?._sum.offPaise ?? 0) + (inStore.get(c.id)?._sum.offPaise ?? 0), soldPaise: (uses.get(c.id)?._sum.totalPaise ?? 0) + (inStore.get(c.id)?._sum.totalPaise ?? 0) })),
        products, connected: !!open, hasBilling: !!billing, canEdit: !!auth().permissions[ISSUE],
      };
    });
  }

  createPage(body: unknown) {
    const input = parse(PageFields, body);
    const workspaceId = this.ws();
    return this.db.tenant(async (tx) => {
      await this.check(tx, input, { product: true, offer: true });
      if ((await tx.checkoutPage.count({ where: { workspaceId, isArchived: false } })) >= L.pages) throw new BadRequestException({ code: 'TOO_MANY', message: 'Remove a page you no longer use first' });
      const slug = `${slugify(input.title).slice(0, 40) || 'buy'}-${randomToken(4).toLowerCase().replace(/[^a-z0-9]/g, '')}`;
      const p = await tx.checkoutPage.create({ data: { ...input, tenantId: tenantId(), workspaceId, slug, createdById: auth().userId }, include: WITH_PRODUCTS });
      await this.db.audit(tx, { workspaceId, entity: 'checkout_page', entityId: p.id, action: 'checkout_page.created', newValue: input });
      return this.pageView(p);
    });
  }

  /** Changes count for new orders. An order keeps the prices, parts and items it was made with. */
  updatePage(id: string, body: unknown) {
    const input = parsePatch(PageFields.partial(), body);
    return this.db.tenant(async (tx) => {
      const before = await this.page(tx, id);
      await this.check(tx, { ...before, ...input }, { product: !!input.packageId && input.packageId !== before.packageId, offer: !!input.offerPackageId && input.offerPackageId !== before.offerPackageId });
      const p = await tx.checkoutPage.update({ where: { id }, data: input, include: WITH_PRODUCTS });
      await this.db.audit(tx, { workspaceId: p.workspaceId, entity: 'checkout_page', entityId: id, action: 'checkout_page.updated', oldValue: Object.fromEntries(Object.keys(input).map((k) => [k, before[k as keyof typeof before]])), newValue: input });
      return this.pageView(p);
    });
  }

  archivePage(id: string) {
    return this.db.tenant(async (tx) => {
      const p = await this.page(tx, id);
      await tx.checkoutPage.update({ where: { id }, data: { isArchived: true, isOpen: false } });
      await this.db.audit(tx, { workspaceId: p.workspaceId, entity: 'checkout_page', entityId: id, action: 'checkout_page.archived', newValue: { title: p.title } });
      return { ok: true };
    });
  }

  // ── Coupons ──

  private async coupon(tx: Tx, id: string) {
    const c = await tx.coupon.findFirst({ where: { id, workspaceId: this.ws(), isArchived: false } });
    if (!c) throw new NotFoundException({ code: 'COUPON_NOT_FOUND', message: 'Coupon not found' });
    return c;
  }
  private async checkCoupon(tx: Tx, c: { code: string; kind: string; value: number; packageIds: string[]; startsAt?: Date | null; endsAt?: Date | null }, exceptId?: string) {
    if (c.kind === 'percent' ? c.value > 100 : c.value % 100) throw new BadRequestException({ code: 'COUPON_VALUE', message: c.kind === 'percent' ? 'A coupon can take off up to 100%' : 'Use whole rupees' });
    if (c.startsAt && c.endsAt && c.endsAt <= c.startsAt) throw new BadRequestException({ code: 'INVALID_RANGE', message: 'The end is before the start' });
    if (c.packageIds.length && (await tx.package.count({ where: { id: { in: c.packageIds }, workspaceId: this.ws() } })) !== new Set(c.packageIds).size) throw new BadRequestException({ code: 'INVALID_PRODUCT', message: 'Choose a product of this business line' });
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`coupon-code:${this.ws()}`}))`;
    if (await tx.coupon.findFirst({ where: { workspaceId: this.ws(), code: c.code, isArchived: false, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true } })) throw new ConflictException({ code: 'CODE_TAKEN', message: 'You already have a coupon with this code' });
  }

  createCoupon(body: unknown) {
    const input = parse(CouponFields, body);
    const workspaceId = this.ws();
    return this.db.tenant(async (tx) => {
      await this.checkCoupon(tx, input);
      if ((await tx.coupon.count({ where: { workspaceId, isArchived: false } })) >= L.coupons) throw new BadRequestException({ code: 'TOO_MANY', message: 'Remove a coupon you no longer use first' });
      const c = await tx.coupon.create({ data: { ...input, tenantId: tenantId(), workspaceId, createdById: auth().userId } });
      await this.db.audit(tx, { workspaceId, entity: 'coupon', entityId: c.id, action: 'coupon.created', newValue: input });
      return { id: c.id, code: c.code };
    });
  }

  updateCoupon(id: string, body: unknown) {
    const input = parsePatch(CouponFields.partial(), body);
    return this.db.tenant(async (tx) => {
      const before = await this.coupon(tx, id);
      await this.checkCoupon(tx, { ...before, ...input }, id);
      const c = await tx.coupon.update({ where: { id }, data: input });
      await this.db.audit(tx, { workspaceId: c.workspaceId, entity: 'coupon', entityId: id, action: 'coupon.updated', oldValue: Object.fromEntries(Object.keys(input).map((k) => [k, before[k as keyof typeof before]])), newValue: input });
      return { id: c.id, code: c.code };
    });
  }

  archiveCoupon(id: string) {
    return this.db.tenant(async (tx) => {
      const c = await this.coupon(tx, id);
      await tx.coupon.update({ where: { id }, data: { isArchived: true, isActive: false } });
      await this.db.audit(tx, { workspaceId: c.workspaceId, entity: 'coupon', entityId: id, action: 'coupon.archived', newValue: { code: c.code } });
      return { ok: true };
    });
  }

  // ── Orders ──

  orders(raw: unknown) {
    const f = parse(OrdersQ, raw);
    const workspaceId = this.ws();
    return this.db.tenant(async (tx) => {
      const now = new Date();
      const text = f.q ? { OR: [{ name: { contains: f.q, mode: 'insensitive' as const } }, { email: { contains: f.q, mode: 'insensitive' as const } }, { mobile: { contains: f.q } }] } : {};
      const open = { payExpiresAt: { gt: now } };
      const state: Prisma.CheckoutOrderWhereInput = !f.state ? {} : f.state === 'paid' ? { status: 'paid', settledAt: { not: null } } : f.state === 'parts' ? { status: 'paid', settledAt: null } : f.state === 'pending' ? { status: 'pending', ...open } : { status: 'pending', NOT: open };
      const all = await tx.checkoutOrder.findMany({ where: { AND: [{ workspaceId, status: { not: 'replaced' }, ...(f.pageId ? { pageId: f.pageId } : {}), ...(f.couponId ? { couponId: f.couponId } : {}) }, state, text] }, orderBy: { createdAt: 'desc' }, take: 1000, include: { page: { select: { title: true } }, coupon: { select: { code: true } } } });
      const leads = new Set((await tx.lead.findMany({ where: { AND: [{ id: { in: [...new Set(all.map((o) => o.leadId))] } }, await scopeFilter(tx, VIEW as never)] }, select: { id: true } })).map((l) => l.id));
      const rows = all.filter((o) => leads.has(o.leadId)).slice(0, 500);
      const bills = new Map((await tx.invoice.findMany({ where: { id: { in: rows.map((o) => o.invoiceId).filter(Boolean) as string[] } }, select: { id: true, number: true, paidPaise: true, duePaise: true, dueAt: true } })).map((i) => [i.id, i]));
      return rows.map((o) => {
        const inv = o.invoiceId ? bills.get(o.invoiceId) : undefined;
        return {
          id: o.id, page: o.page.title, coupon: o.coupon?.code ?? null, leadId: o.leadId, name: o.name, mobile: o.mobile, email: o.email, items: (o.items as unknown as PricedItem[]).map((i) => i.name), totalPaise: o.totalPaise, offPaise: o.offPaise, parts: o.parts,
          paidPaise: inv?.paidPaise ?? o.paidPaise, status: checkoutStatus(o, now), nextDueAt: inv && inv.duePaise > 0 ? inv.dueAt : null, invoice: inv ? { id: inv.id, number: inv.number } : null, problem: o.problem, createdAt: o.createdAt, paidAt: o.paidAt,
        };
      });
    });
  }

  async bill(id: string) {
    await this.db.tenant(async (tx) => {
      const o = await tx.checkoutOrder.findFirst({ where: { id, workspaceId: this.ws(), status: 'paid', paidPaise: { gt: 0 } }, select: { leadId: true } });
      if (!o || !(await tx.lead.findFirst({ where: { AND: [{ id: o.leadId }, await scopeFilter(tx, ISSUE as never)] }, select: { id: true } }))) throw new NotFoundException({ code: 'ORDER_NOT_FOUND', message: 'Order not found' });
    });
    const why = await billOrder(this.db, id);
    if (why) throw new BadRequestException({ code: 'NOT_BILLED', message: why });
    return { ok: true };
  }
}

/** Routes of CheckoutController (Express). */
export const CheckoutPagesRoutes = controller({ prefix: 'api/v1/checkout', feature: 'svc.checkout', create: (get) => new CheckoutController(get(DbService)) }, (r, c) => {
  r.get('', { perm: VIEW }, () => c.list());
  r.post('pages', { perm: ISSUE }, (req) => c.createPage(req.body));
  r.patch('pages/:id', { perm: ISSUE }, (req) => c.updatePage(param(req, 'id'), req.body));
  r.post('pages/:id/archive', { perm: ISSUE, status: 200 }, (req) => c.archivePage(param(req, 'id')));
  r.post('coupons', { perm: ISSUE }, (req) => c.createCoupon(req.body));
  r.patch('coupons/:id', { perm: ISSUE }, (req) => c.updateCoupon(param(req, 'id'), req.body));
  r.post('coupons/:id/archive', { perm: ISSUE, status: 200 }, (req) => c.archiveCoupon(param(req, 'id')));
  r.get('orders', { perm: VIEW }, (req) => c.orders(query(req)));
  r.post('orders/:id/bill', { perm: ISSUE, status: 200 }, (req) => c.bill(param(req, 'id')));
});

/** The public checkout page (/pay/<org>/<page>) and the buyer's own order (/pay/<org>/o/<token>). */
export class PublicCheckoutController {
  constructor(private db: DbService, private mailer: Mailer) {}

  private async open(tx: Tx, slug: string) {
    const p = await tx.checkoutPage.findFirst({ where: { slug, isArchived: false, isOpen: true, package: { isArchived: false } }, include: WITH_PRODUCTS });
    if (!p || !(await gateway(tx))) throw new NotFoundException({ code: 'PAGE_NOT_FOUND', message: 'This page is not available' });
    return p;
  }

  page(org: string, slug: string) {
    return asTenantWith('svc.checkout', this.db, org, (t) => this.db.tenant(async (tx) => {
      const p = await this.open(tx, slug), offer = offerOf(p);
      return { organization: t.name, title: p.title, description: p.description, product: p.package.name, pricePaise: p.pricePaise, wasPaise: p.wasPaise, takesCoupons: p.takesCoupons, parts: p.parts, gapDays: p.gapDays, holdsAccess: p.holdAccess && p.package.accessKind !== 'none', offer: offer && { name: offer.package.name, text: p.offerText, pricePaise: offer.pricePaise } };
    }));
  }

  price(org: string, slug: string, body: unknown, ip: string) {
    const pick = parse(Pick, body);
    return asTenantWith('svc.checkout', this.db, org, (t) => {
      rateLimit(`checkout-price:${t.id}:${ip}`, 20); // codes are not to be guessed
      return this.db.tenant(async (tx) => {
        const q = await quote(tx, await this.open(tx, slug), pick);
        return { coupon: q.coupon?.code ?? null, subtotalPaise: q.subtotalPaise, offPaise: q.offPaise, totalPaise: q.totalPaise };
      });
    });
  }

  order(org: string, slug: string, body: unknown, ip: string) {
    const input = parse(Order, body);
    return asTenantWith('svc.checkout', this.db, org, async (t) => {
      rateLimit(`checkout:${t.id}:${ip}`, 10);
      if (input.website || (await checkHuman(body, ip, `checkout:${t.id}`)) === 'bot') return { ok: true, message: 'Thank you' }; // a bot: hidden field filled or sent too fast
      const step = await this.db.tenant(async (tx) => {
        const p = await this.open(tx, slug);
        const lead = await intakeLead(tx, t.id, p.workspaceId, { name: input.name, mobile: input.mobile, email: input.email, source: 'checkout', remark: `Started to buy ${p.title}` }, 'add_remark', 'checkout page');
        if (lead.errors.length || !lead.leadId || !lead.customerId) throw new BadRequestException({ code: 'INVALID_DETAILS', message: lead.errors.join('; ') || 'Please check your details and try again.' });
        rateLimit(`checkout:${t.id}:${lead.customerId}`, 10);
        const partner = await linkPartner(tx, p.workspaceId, { customerId: lead.customerId, mobile: input.mobile, email: input.email });
        const buyer = { customerId: lead.customerId, leadId: lead.leadId, partnerId: partner?.id ?? null, name: input.name, mobile: input.mobile, email: input.email, stateCode: input.gstin ? input.gstin.slice(0, 2) : input.stateCode, gstin: input.gstin || null, address: input.gstin ? input.address! : null };
        return { p, ...(await placeOrder(this.db, tx, p, buyer, { offer: input.offer, coupon: input.coupon || null, inParts: input.inParts, seenPaise: input.seenPaise })) };
      });
      if (step.order.totalPaise > 0) return { ok: true, payUrl: await openPayment(this.db, step.p.title, step.order, step.token, step.closed) };
      await settleOrder(this.db, this.mailer, step.order.id, null);
      return { ok: true, payUrl: orderUrl(t.slug, step.token) };
    });
  }

  private async mine(tx: Tx, token: string) {
    const o = await tx.checkoutOrder.findUnique({ where: { tokenHash: sha256(token) }, include: { page: { select: { title: true, slug: true, isOpen: true } } } });
    if (!o) throw new NotFoundException({ code: 'ORDER_NOT_FOUND', message: 'Order not found' });
    const inv = o.invoiceId ? await tx.invoice.findUnique({ where: { id: o.invoiceId }, include: { instalments: { orderBy: { dueAt: 'asc' } } } }) : null;
    const settled = inv ? inv.paidPaise + inv.creditedPaise - inv.refundedPaise : o.paidPaise;
    const due = inv?.status === 'issued' && inv.duePaise > 0 ? planDue(inv.instalments, settled, new Date()) ?? { dueAt: inv.dueAt, amountPaise: inv.duePaise } : null;
    return { o, inv, settled, due: due && { ...due, amountPaise: Math.min(due.amountPaise, inv!.duePaise) } };
  }

  /** What the holder of the link sees: the purchase and its payments. Never the name, contact or tax details typed in. */
  status(org: string, token: string) {
    return asTenantWith('svc.checkout', this.db, org, (t) => this.db.tenant(async (tx) => {
      const { o, inv, settled, due } = await this.mine(tx, token);
      let covered = 0;
      return {
        organization: t.name, title: o.page.title, status: checkoutStatus(o, new Date()), items: (o.items as unknown as PricedItem[]).map(({ name, pricePaise, offPaise }) => ({ name, pricePaise, offPaise })), offPaise: o.offPaise, totalPaise: o.totalPaise,
        firstPaise: splitParts(o.totalPaise, o.parts)[0], paidPaise: o.status === 'paid' ? settled : 0, payUrl: o.status === 'pending' && o.payExpiresAt && o.payExpiresAt > new Date() ? o.payUrl : null, again: o.page.isOpen ? checkoutUrl(t.slug, o.page.slug) : null,
        plan: (inv?.instalments ?? []).map((i) => { covered += i.amountPaise; return { dueAt: i.dueAt, amountPaise: i.amountPaise, paid: covered <= settled }; }), due, portal: o.status === 'paid' ? await portalUrl(tx) : null,
      };
    }));
  }

  payPart(org: string, token: string, ip: string) {
    return asTenantWith('svc.checkout', this.db, org, async (t) => {
      rateLimit(`checkout-pay:${t.id}:${ip}`, 5);
      const { inv, due } = await this.db.tenant((tx) => this.mine(tx, token));
      if (!inv || !due) throw new BadRequestException({ code: 'NOTHING_DUE', message: 'Nothing is due on this order' });
      return { payUrl: (await portalPaymentLink(this.db, inv.id, { part: due.amountPaise, callbackUrl: orderUrl(t.slug, token) })).url };
    });
  }
}

/** Routes of PublicCheckoutController (Express). */
export const PublicCheckoutPagesRoutes = controller({ prefix: 'public/checkout', create: (get) => new PublicCheckoutController(get(DbService), get(Mailer)) }, (r, c) => {
  r.get(':org/:slug', {}, (req) => c.page(param(req, 'org'), param(req, 'slug')));
  r.post(':org/:slug/price', { status: 200 }, (req) => c.price(param(req, 'org'), param(req, 'slug'), req.body, req.ip as string));
  r.post(':org/:slug/order', { status: 200 }, (req) => c.order(param(req, 'org'), param(req, 'slug'), req.body, req.ip as string));
  r.get(':org/o/:token', {}, (req) => c.status(param(req, 'org'), param(req, 'token')));
  r.post(':org/o/:token/pay', { status: 200 }, (req) => c.payPart(param(req, 'org'), param(req, 'token'), req.ip as string));
});
