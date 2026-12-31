import { BadRequestException, ConflictException, NotFoundException } from '../http/exceptions';
import { z } from 'zod';
import { Prisma } from '@ubos/database';
import { tenantModules, tenantMonthlyPaise } from '../platform/tenant-modules.controller';
import { DbService } from '../common/db.service';
import { auth, tenantId } from '../common/context';
import { parse } from '../common/errors';
import { randomToken } from '../auth/crypto';
import { billingState, istClock, LICENCE_MODULES, type CycleDiscounts } from '@ubos/shared';
import { platformSettings, usageMonth } from '../platform/billing-lifecycle';
import { activeGateway, PROVIDER_INFO } from '../platform/gateways';
import { runningLicence } from '../platform/adding-users';
import { siteBase } from '../common/addresses';
import { openPayLink, priceCart, quoteView, type CartInput } from '../platform/checkout';
import { ADD_USER_MODES, BILLING_CYCLES, GST_STATES, amountInWords, cyclePrices, validGstin } from '@ubos/shared';
import { controller, param, query } from '../http/router';
import { rateLimit } from './integration-runtime';

export const GST_PCT = 18;
const Cycle = z.enum(BILLING_CYCLES);

const OrderBody = z.object({
  cycle: Cycle.default('annual'),
  items: z.array(z.object({ productCode: z.string().max(60), quantity: z.number().int().min(1).max(10_000) })).min(1).max(20),
  note: z.string().trim().max(300).optional(),
  offerCode: z.string().trim().max(30).optional().nullable(),
  adding: z.enum(ADD_USER_MODES).optional(), // users for a running licence: until its end date, or everybody extended
});
// A mobile number for the gateway's payment page (Cashfree needs one), when the profile has none.
const PayBody = z.object({ phone: z.string().trim().regex(/^(\+91)?[6-9]\d{9}$/, 'Enter a 10-digit mobile number').optional(), fromWebsite: z.boolean().optional() });
const RenewBody = z.object({ cycle: Cycle.default('annual'), offerCode: z.string().trim().max(30).optional().nullable() });
const Details = z.object({
  billingName: z.string().trim().min(2).max(160), gstin: z.string().trim().toUpperCase().refine((g) => !g || validGstin(g), 'Enter a valid GSTIN').nullable().optional(),
  billingStateCode: z.string().refine((c) => c in GST_STATES, 'Choose the state'), billingAddress: z.string().trim().min(5).max(500),
});
const OrdersQuery = z.object({
  status: z.enum(['pending', 'paid', 'cancelled']).optional(),
  cycle: z.enum([...BILLING_CYCLES, 'one_time']).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

/** An invoice as the print page needs it. */
export function invoiceView(inv: { id: string; number: string; fy: string; seller: Prisma.JsonValue; buyer: Prisma.JsonValue; items: Prisma.JsonValue; placeOfSupply: string | null; taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number; gstPaise: number; totalPaise: number; status: string; paymentRef: string | null; issuedAt: Date; paidAt: Date | null }) {
  return { ...inv, placeOfSupplyName: inv.placeOfSupply ? GST_STATES[inv.placeOfSupply] ?? inv.placeOfSupply : null, gstPct: GST_PCT, words: amountInWords(inv.totalPaise) };
}

/** What a price list says about one licence: the price per month and for each period, with the owner's discounts. */
export function licencePrices(monthlyPaise: number | null, d: CycleDiscounts) {
  const by = cyclePrices(monthlyPaise ?? 0, d);
  return { monthlyPaise, quarterlyPaise: by.quarterly, annualPaise: by.annual, quarterlyDiscountPct: d.quarterlyDiscountPct, annualDiscountPct: d.annualDiscountPct };
}

/** Billing & licences for an organization: catalogue, orders, transaction history. */
export class BillingController {
  constructor(private db: DbService) {}

  async catalog() {
    const out = await this.db.tenant(async (tx) => {
      const products = await tx.platformProduct.findMany({ where: { isActive: true }, orderBy: { position: 'asc' } });
      const plans = new Map((await tx.plan.findMany({ include: { features: true } })).map((p) => [p.code, p]));
      const sub = await tx.subscription.findFirst({ include: { plan: true }, orderBy: { currentPeriodEnd: 'desc' } });
      const used = await tx.user.count({ where: { isActive: true } });
      return {
        gstPct: GST_PCT,
        subscription: sub ? { plan: sub.plan.name, planCode: sub.plan.code, status: sub.status, licences: sub.licences, used, expiresAt: sub.currentPeriodEnd, trialEndsAt: sub.trialEndsAt } : null,
        licences: products.filter((p) => p.kind === 'licence').map((p) => ({
          code: p.code, name: p.name, description: p.description, planCode: p.planCode, ...licencePrices(p.priceMonthlyPaise, p),
          features: plans.get(p.planCode ?? '')?.features.map((f) => f.featureKey) ?? [],
          recordingRetentionDays: plans.get(p.planCode ?? '')?.recordingRetentionDays ?? 0,
        })),
        services: products.filter((p) => p.kind === 'service').map((p) => ({ code: p.code, name: p.name, description: p.description, pricePaise: p.priceOncePaise })),
      };
    });
    // Modules the owner gave this organization; with only some of them, licences cost what checkout will charge.
    const mods = await tenantModules(this.db.platform, tenantId());
    if (mods.custom) {
      for (const l of out.licences) {
        const m = await tenantMonthlyPaise(this.db.platform, tenantId(), l.monthlyPaise ?? 0);
        Object.assign(l, licencePrices(m.monthlyPaise, l));
      }
    }
    return { ...out, modules: mods.modules.map((k) => ({ key: k, label: LICENCE_MODULES.find((x) => x.key === k)?.label ?? k })), customModules: mods.custom };
  }

  /** Who UBOS invoices are made out to. */
  async details() {
    const t = await this.db.platform.tenant.findUniqueOrThrow({ where: { id: tenantId() } });
    const s = await platformSettings(this.db.platform);
    // Where to send a bank transfer or UPI payment for an order (UBOS's company profile in the Platform Console).
    const payTo = s.bankAccountNumber || s.upiId ? { name: s.bankAccountName || s.sellerName, bank: s.bankName, accountNumber: s.bankAccountNumber, ifsc: s.bankIfsc, upiId: s.upiId } : null;
    const g = await activeGateway(this.db.platform);
    return { billingName: t.billingName ?? t.name, gstin: t.gstin, billingStateCode: t.billingStateCode, billingAddress: t.billingAddress, onlinePay: !!g, gateway: g ? PROVIDER_INFO[g.provider].name : null, payTo };
  }

  async saveDetails(body: unknown) {
    const input = parse(Details, body);
    if (input.gstin && input.gstin.slice(0, 2) !== input.billingStateCode) throw new BadRequestException({ code: 'GSTIN_STATE', message: 'The GSTIN belongs to a different state' });
    const t = await this.db.platform.tenant.update({ where: { id: tenantId() }, data: { billingName: input.billingName, gstin: input.gstin || null, billingStateCode: input.billingStateCode, billingAddress: input.billingAddress } });
    await this.db.tenant((tx) => this.db.audit(tx, { entity: 'tenant', entityId: t.id, action: 'billing.details_saved', newValue: input }));
    return { ok: true };
  }

  /** Opens (or reuses) a payment link on UBOS's gateway for a pending order. Paying it applies the order on its own. */
  async pay(id: string, body?: unknown) {
    const { phone, fromWebsite } = parse(PayBody, body ?? {});
    const p = this.db.platform;
    const o = await p.tenantOrder.findFirst({ where: { id, tenantId: tenantId() } });
    if (!o) throw new NotFoundException({ code: 'ORDER_NOT_FOUND', message: 'Order not found' });
    // Priced up to an end date that has moved since: the price is no longer right.
    const until = (o.items as { until?: string }[]).find((i) => i.until)?.until;
    if (o.status === 'pending' && until && (await runningLicence(p, tenantId(), new Date()))?.currentPeriodEnd.toISOString() !== until) throw new ConflictException({ code: 'ORDER_OUTDATED', message: 'Your licence changed after this order was placed. Cancel it and add the users again to get the right price.' });
    const admin = await p.user.findUnique({ where: { id: auth().userId }, select: { name: true, email: true, mobile: true } });
    const r = await openPayLink(p, o, { name: admin?.name ?? '', email: admin?.email ?? null, phone: phone ?? admin?.mobile ?? null }, fromWebsite ? `${siteBase()}/welcome` : undefined);
    await this.db.tenant((tx) => this.db.audit(tx, { entity: 'order', entityId: o.id, action: 'billing.pay_link_opened', newValue: { number: o.number, totalPaise: o.totalPaise, gateway: r.gateway } }));
    return { url: r.url };
  }

  /** Prices a cart (with an offer code, or this organization's special price) without placing it. */
  async quote(body: unknown) {
    rateLimit(`billing-quote:${tenantId()}`, 60);
    const input = parse(OrderBody, body);
    return quoteView(await priceCart(this.db.platform, input, tenantId()));
  }

  /** What renewing costs: the current plan for the current number of licences, with any offer. */
  async renewQuote(body: unknown) {
    rateLimit(`billing-quote:${tenantId()}`, 60);
    const { cart } = await this.renewalCart(parse(RenewBody, body));
    return quoteView(await priceCart(this.db.platform, cart, tenantId()));
  }

  /** Places a renewal order for the current plan and licence count (validity is extended when it is paid). */
  async renew(body: unknown) {
    const input = parse(RenewBody, body);
    const { cart } = await this.renewalCart(input);
    return this.place(cart, null);
  }

  private async renewalCart(input: z.infer<typeof RenewBody>) {
    const p = this.db.platform;
    const sub = await p.subscription.findFirst({ where: { tenantId: tenantId() }, include: { plan: true }, orderBy: { currentPeriodEnd: 'desc' } });
    if (!sub || sub.status === 'trialing') throw new BadRequestException({ code: 'NOTHING_TO_RENEW', message: 'There is no paid licence to renew yet. Choose licences under Buy licences.' });
    const product = await p.platformProduct.findFirst({ where: { kind: 'licence', planCode: sub.plan.code, isActive: true }, orderBy: { position: 'asc' } });
    if (!product) throw new BadRequestException({ code: 'PLAN_NOT_SOLD', message: 'Your plan is no longer sold. Choose a plan under Buy licences.' });
    return { sub, cart: { cycle: input.cycle, items: [{ productCode: product.code, quantity: Math.max(1, sub.licences) }], offerCode: input.offerCode ?? null, renewal: true } };
  }

  invoices() {
    return this.db.platform.platformInvoice.findMany({ where: { tenantId: tenantId() }, orderBy: { issuedAt: 'desc' }, select: { id: true, number: true, totalPaise: true, issuedAt: true, status: true, orderId: true } });
  }

  async invoice(id: string) {
    const inv = await this.db.platform.platformInvoice.findFirst({ where: { id, tenantId: tenantId() } });
    if (!inv) throw new NotFoundException({ code: 'INVOICE_NOT_FOUND', message: 'Invoice not found' });
    return invoiceView(inv);
  }

  /** This month's usage against what the plan includes, and where the trial or subscription stands. */
  async usage(month?: string) {
    const m = month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : istClock(new Date()).day.slice(0, 7);
    const p = this.db.platform, tid = tenantId();
    const [sub, s] = await Promise.all([p.subscription.findFirst({ where: { tenantId: tid }, include: { plan: true }, orderBy: { currentPeriodEnd: 'desc' } }), platformSettings(p)]);
    return {
      month: m, usage: await usageMonth(p, tid, m),
      allowance: sub ? { users: sub.licences, storageMb: sub.plan.storageGbPerUser * sub.licences * 1024 } : null,
      billing: sub ? { ...billingState(sub, s.graceDays), status: sub.status } : null,
    };
  }

  /** Places an order (status "pending"), priced on the server. Paid online through the gateway, or marked paid by the Platform Owner. */
  async order(body: unknown) {
    const input = parse(OrderBody, body);
    return this.place(input, input.note ?? null);
  }

  private async place(cart: CartInput, note: string | null) {
    const q = await priceCart(this.db.platform, cart, tenantId());
    const purpose = cart.renewal ? 'renewal' : q.adding ? (q.adding.mode === 'extend' ? 'extend' : 'add_users') : 'buy';
    if (q.offerError) throw new BadRequestException({ code: q.offerError.code, message: q.offerError.message });
    if (q.totalPaise <= 0) throw new BadRequestException({ code: 'NOTHING_TO_PAY', message: 'This order has nothing to pay. Contact us to apply it.' });
    return this.db.tenant(async (tx) => {
      const items = q.lines.map((l) => ({ productCode: l.productCode, name: l.name, kind: l.kind, planCode: l.planCode, quantity: l.quantity, unitPaise: l.unitPaise, amountPaise: l.amountPaise, ...(l.until ? { until: l.until } : {}), ...(l.upgrade ? { upgrade: true } : {}) }));
      const now = new Date();
      const number = `UB-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}-${randomToken(4).toUpperCase().replace(/[^A-Z0-9]/g, 'X').slice(0, 5)}`;
      const o = await tx.tenantOrder.create({
        data: {
          tenantId: tenantId(), number, cycle: q.cycle, items: items as Prisma.InputJsonValue, purpose,
          // A typed code is kept on the order and invoice; an organization's own special price shows as "Special price".
          subtotalPaise: q.subtotalPaise, gstPaise: q.gstPaise, totalPaise: q.totalPaise, discountPaise: q.discountPaise, offerId: q.offer?.id ?? null, offerCode: q.offer && !q.offer.auto ? q.offer.code : null,
          createdById: auth().userId, note,
        },
      });
      await this.db.audit(tx, { entity: 'order', entityId: o.id, action: purpose === 'renewal' ? 'billing.renewal_placed' : 'billing.order_placed', newValue: { number, totalPaise: o.totalPaise, discountPaise: q.discountPaise, offer: q.offer?.code ?? null, items: items.map((i) => `${i.quantity} × ${i.name}`) } });
      return o;
    });
  }

  orders(query: unknown) {
    const q = parse(OrdersQuery, query);
    return this.db.tenant((tx) => tx.tenantOrder.findMany({
      where: {
        ...(q.status ? { status: q.status } : {}),
        ...(q.cycle ? { cycle: q.cycle } : {}),
        ...(q.from || q.to ? { createdAt: { ...(q.from ? { gte: new Date(`${q.from}T00:00:00`) } : {}), ...(q.to ? { lt: new Date(new Date(`${q.to}T00:00:00`).getTime() + 86_400_000) } : {}) } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    }));
  }

  cancel(id: string) {
    return this.db.tenant(async (tx) => {
      const o = await tx.tenantOrder.findUnique({ where: { id } });
      if (!o) throw new NotFoundException({ code: 'ORDER_NOT_FOUND', message: 'Order not found' });
      if (o.status !== 'pending') throw new ConflictException({ code: 'ORDER_NOT_PENDING', message: 'Only pending orders can be cancelled' });
      await tx.tenantOrder.update({ where: { id }, data: { status: 'cancelled' } });
      // The order may be the service charge of work asked from a partner (8.7): that request ends with it.
      await tx.serviceRequest.updateMany({ where: { orderId: id, status: 'awaiting_payment' }, data: { status: 'cancelled', closedAt: new Date() } });
      await this.db.audit(tx, { entity: 'order', entityId: id, action: 'billing.order_cancelled', oldValue: { status: 'pending' }, newValue: { status: 'cancelled' } });
      return { ok: true };
    });
  }
}

/** Routes of BillingController (Express). */
export const BillingRoutes = controller({ prefix: 'api/v1/billing', create: (get) => new BillingController(get(DbService)) }, (r, c) => {
  r.get('catalog', { perm: 'org.billing.manage', minScope: 'ORGANIZATION' }, () => c.catalog());
  r.get('details', { perm: 'org.billing.manage', minScope: 'ORGANIZATION' }, () => c.details());
  r.put('details', { perm: 'org.billing.manage', minScope: 'ORGANIZATION' }, (req) => c.saveDetails(req.body));
  r.post('quote', { perm: 'org.billing.manage', minScope: 'ORGANIZATION', status: 200 }, (req) => c.quote(req.body));
  r.post('renew/quote', { perm: 'org.billing.manage', minScope: 'ORGANIZATION', status: 200 }, (req) => c.renewQuote(req.body));
  r.post('renew', { perm: 'org.billing.manage', minScope: 'ORGANIZATION' }, (req) => c.renew(req.body));
  r.post('orders/:id/pay', { perm: 'org.billing.manage', minScope: 'ORGANIZATION', status: 200 }, (req) => c.pay(param(req, 'id'), req.body));
  r.get('invoices', { perm: 'org.billing.manage', minScope: 'ORGANIZATION' }, () => c.invoices());
  r.get('invoices/:id', { perm: 'org.billing.manage', minScope: 'ORGANIZATION' }, (req) => c.invoice(param(req, 'id')));
  r.get('usage', { perm: 'org.billing.manage', minScope: 'ORGANIZATION' }, (req) => c.usage(query(req, 'month')));
  r.post('orders', { perm: 'org.billing.manage', minScope: 'ORGANIZATION' }, (req) => c.order(req.body));
  r.get('orders', { perm: 'org.billing.manage', minScope: 'ORGANIZATION' }, (req) => c.orders(query(req)));
  r.post('orders/:id/cancel', { perm: 'org.billing.manage', minScope: 'ORGANIZATION', status: 200 }, (req) => c.cancel(param(req, 'id')));
});
