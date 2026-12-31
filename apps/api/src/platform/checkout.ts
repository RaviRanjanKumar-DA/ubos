import type { Prisma, PrismaClient } from '@ubos/database';
import { licenceCyclePaise, modulesLabel, OFFER_MESSAGES, offerDiscountPaise, offerLabel, offerProblem, orderTotals, type AddUserMode, type BillingCycle, type CartLine } from '@ubos/shared';
import { BadRequestException, ConflictException } from '../http/exceptions';
import { GST_PCT } from '../modules/billing.controller';
import { apiBase } from '../modules/connected/providers';
import { Logger } from '../common/logger';
import { ADAPTERS, activeGateway, gatewayAccount, type Provider } from './gateways';
import { priceAdding, runningLicence } from './adding-users';
import { applyOrderPaid } from './billing-orders';
import { tenantMonthlyPaise } from './tenant-modules.controller';
import { appBase } from '../common/addresses';

type PTx = Prisma.TransactionClient | PrismaClient;
export interface CartInput { cycle: BillingCycle; items: { productCode: string; quantity: number }[]; offerCode?: string | null; adding?: AddUserMode; renewal?: boolean }
export interface OrderLine extends CartLine { name: string; planCode: string | null; unitPaise: number; upgrade?: true }

const istDate = (d: Date) => d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });
const normCode = (c?: string | null) => (c ?? '').trim().toUpperCase();

/**
 * Prices a cart from the live price list, with a special offer: the code typed, or else the organization's own
 * auto-applied offer. The platform client is used because offers and prices are platform data.
 */
export async function priceCart(p: PTx, input: CartInput, tenantId: string | null, now = new Date()) {
  const products = await p.platformProduct.findMany({ where: { code: { in: input.items.map((i) => i.productCode) }, isActive: true } });
  let lines: OrderLine[] = [];
  let monthlyPaise = 0;
  for (const i of input.items) {
    const prod = products.find((x) => x.code === i.productCode);
    if (!prod) throw new BadRequestException({ code: 'UNKNOWN_PRODUCT', message: `Unknown product ${i.productCode}` });
    let name = prod.name;
    let unitPaise = prod.priceOncePaise ?? 0;
    if (prod.kind === 'licence') {
      // A customer the owner gave only some modules pays for those modules (never more than the full price).
      const m = await tenantMonthlyPaise(p, tenantId, prod.priceMonthlyPaise ?? 0);
      unitPaise = licenceCyclePaise(m.monthlyPaise, input.cycle, prod);
      monthlyPaise = m.monthlyPaise;
      if (m.modules) name = `${prod.name} (${modulesLabel(m.modules)})`.slice(0, 200);
    }
    lines.push({ productCode: prod.code, name, kind: prod.kind, planCode: prod.planCode, quantity: i.quantity, unitPaise, amountPaise: unitPaise * i.quantity });
  }
  const plans = new Set(lines.filter((l) => l.kind === 'licence').map((l) => l.planCode));
  if (plans.size > 1) throw new BadRequestException({ code: 'ONE_PLAN', message: 'Choose one licence type per order' });
  let cycle: BillingCycle | 'one_time' = plans.size ? input.cycle : 'one_time';
  // More users on a running licence: every paid day is priced (licence-adding.ts). A renewal keeps the count and buys whole periods.
  const first = lines.find((l) => l.kind === 'licence');
  const running = first?.planCode && !input.renewal ? await runningLicence(p, tenantId, now) : null;
  const adding = running && first ? await priceAdding(p, running, {
    wanted: input.adding, cycle: input.cycle, planCode: first.planCode!, monthlyPaise, now, discounts: products.find((x) => x.code === first.productCode)!,
    add: lines.filter((l) => l.kind === 'licence').reduce((n, l) => n + l.quantity, 0),
  }) : null;
  if (adding && first) {
    cycle = adding.cycle;
    const day = istDate(adding.endsAt);
    lines = [
      ...adding.lines.map((l) => ({ productCode: first.productCode, kind: 'licence', planCode: first.planCode, name: l.upgrade ? `${first.name}: change of plan until ${day}` : l.until ? `${first.name}: new users until ${day}` : first.name, ...l })),
      ...lines.filter((l) => l.kind !== 'licence'),
    ];
  }

  const code = normCode(input.offerCode);
  let offer: Awaited<ReturnType<typeof p.platformOffer.findUnique>> = null;
  let offerError: { code: string; message: string } | null = null;
  const ctx = { tenantId, cycle, lines, now };
  if (code) {
    offer = await p.platformOffer.findUnique({ where: { code } });
    const problem = offer ? offerProblem(offer, ctx) : 'OFFER_INACTIVE';
    // Another organization's code answers exactly like a code that does not exist, so codes cannot be probed.
    if (problem) { const shown = problem === 'OFFER_NOT_FOR_YOU' ? 'OFFER_INACTIVE' : problem; offerError = { code: shown, message: OFFER_MESSAGES[shown] }; offer = null; }
  } else if (tenantId) {
    // The organization's special price: the best of its auto-applied offers that fits this order.
    const mine = await p.platformOffer.findMany({ where: { tenantId, autoApply: true, isActive: true } });
    offer = mine.filter((o) => !offerProblem(o, ctx)).sort((a, b) => offerDiscountPaise(b, lines) - offerDiscountPaise(a, lines))[0] ?? null;
  }
  const totals = orderTotals(lines, offer ? offerDiscountPaise(offer, lines) : 0, GST_PCT);
  return {
    cycle, lines, gstPct: GST_PCT, ...totals, offerError,
    adding: adding ? { mode: adding.mode, modes: adding.modes, licences: adding.licences, endsAt: adding.endsAt } : null,
    offer: offer && totals.discountPaise > 0 ? { id: offer.id, code: offer.code, name: offer.name, label: offerLabel(offer), auto: !code } : null,
  };
}
export type PricedCart = Awaited<ReturnType<typeof priceCart>>;

/** Offer details a buyer may see (never the owner's note, limits or the organization it belongs to). */
export function quoteView(q: PricedCart) {
  return {
    cycle: q.cycle, adding: q.adding, gstPct: q.gstPct, lines: q.lines.map((l) => ({ productCode: l.productCode, name: l.name, kind: l.kind, quantity: l.quantity, unitPaise: l.unitPaise, amountPaise: l.amountPaise })),
    grossPaise: q.grossPaise, discountPaise: q.discountPaise, subtotalPaise: q.subtotalPaise, gstPaise: q.gstPaise, totalPaise: q.totalPaise,
    offer: q.offer ? { code: q.offer.auto ? null : q.offer.code, name: q.offer.name, label: q.offer.label } : null, offerError: q.offerError,
  };
}

/**
 * Opens (or reuses) a payment link for a pending order on the gateway in use. Paying it applies the order on its own
 * through the webhook. The gateway secret stays on the server; the browser only gets the gateway's hosted page.
 */
export async function openPayLink(p: PrismaClient, order: { id: string; number: string; totalPaise: number; status: string; gateway: string | null; paymentLinkUrl: string | null; paymentLinkExpiresAt: Date | null },
  customer: { name: string; email: string | null; phone: string | null }, returnTo = `${appBase()}/app/billing`) {
  if (order.status !== 'pending') throw new ConflictException({ code: 'ORDER_NOT_PENDING', message: 'This order is already closed' });
  const g = await activeGateway(p);
  if (!g) throw new BadRequestException({ code: 'ONLINE_PAY_OFF', message: 'Online payment is not set up yet. Pay by bank transfer or UPI and we will confirm it.' });
  if (order.paymentLinkUrl && order.gateway === g.provider && order.paymentLinkExpiresAt && order.paymentLinkExpiresAt > new Date(Date.now() + 3_600_000)) return { url: order.paymentLinkUrl, gateway: g.provider };
  const expiresAt = new Date(Date.now() + 7 * 86_400_000);
  const made = await ADAPTERS[g.provider].createLink(g, {
    amountPaise: order.totalPaise, reference: order.number, orderId: order.id, description: `UBOS order ${order.number}`, expiresAt, customer,
    callbackUrl: `${returnTo}?paid=${encodeURIComponent(order.number)}`, notifyUrl: `${apiBase()}/public/v1/payments/${g.provider}/webhook`,
  });
  await p.tenantOrder.update({ where: { id: order.id }, data: { gateway: g.provider, paymentLinkId: made.id, paymentLinkUrl: made.url, paymentLinkExpiresAt: expiresAt } });
  return { url: made.url, gateway: g.provider };
}

const log = new Logger('Payments');

/**
 * A gateway's webhook: checks the signature over the exact bytes, then applies a paid order once. Repeats, other events
 * and links UBOS did not make change nothing. A short or non-INR payment is logged and not applied.
 */
export async function receiveGatewayWebhook(p: PrismaClient, provider: Provider, raw: Buffer | undefined, headers: Record<string, string | string[] | undefined>, body: unknown) {
  const g = await gatewayAccount(p, provider);
  if (!g || !raw || !ADAPTERS[provider].verify(g, raw, headers)) throw new BadRequestException({ code: 'BAD_SIGNATURE', message: 'Signature does not match' });
  const ev = ADAPTERS[provider].read(body);
  if (ev.kind === 'ignored') return { ok: true, ignored: true };
  const o = await p.tenantOrder.findUnique({ where: { paymentLinkId: ev.linkId } });
  if (!o || (o.gateway && o.gateway !== provider)) return { ok: true, ignored: true };
  if (ev.kind === 'closed') {
    await p.tenantOrder.updateMany({ where: { id: o.id, status: 'pending', paymentLinkId: ev.linkId }, data: { paymentLinkId: null, paymentLinkUrl: null, paymentLinkExpiresAt: null } });
    return { ok: true };
  }
  if (ev.currency !== 'INR' || ev.amountPaise < o.totalPaise) { log.warn(`Order ${o.number}: ${provider} paid ${ev.currency} ${ev.amountPaise} of ${o.totalPaise}; not applied`); return { ok: true, ignored: true }; }
  const r = await p.$transaction(async (tx) => {
    // The buyer paid a link that was still open after the order was cancelled: the money is in, so the order counts.
    if (o.status === 'cancelled') {
      await tx.tenantOrder.updateMany({ where: { id: o.id, status: 'cancelled', paymentLinkId: ev.linkId }, data: { status: 'pending' } });
      log.warn(`Order ${o.number} was cancelled but ${provider} payment ${ev.paymentRef} arrived; applied it`);
    }
    return applyOrderPaid(tx, o.id, { paymentRef: ev.paymentRef, via: 'online', actor: { type: 'system' } });
  });
  return { ok: true, applied: r.applied };
}
