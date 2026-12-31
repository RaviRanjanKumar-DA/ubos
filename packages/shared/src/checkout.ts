/**
 * Prices for a UBOS licence order: lines, a special offer, GST. The API, the website checkout and Billing all use this,
 * so the price a buyer sees is the price they pay.
 */
export interface OfferRule {
  code: string; name: string; kind: 'percent' | 'amount' | string; value: number;
  productCodes: string[]; cycles: string[]; minUsers: number | null; validUntil: Date | string | null;
  maxUses: number | null; usedCount: number; isActive: boolean; tenantId: string | null;
}
/** The periods a licence is sold for. */
export const BILLING_CYCLES = ['monthly', 'quarterly', 'annual'] as const;
export type BillingCycle = (typeof BILLING_CYCLES)[number];
export const BILLING_CYCLE: Record<BillingCycle, { label: string; months: number; every: string; per: string }> = {
  monthly: { label: 'Monthly', months: 1, every: 'every month', per: 'month' },
  quarterly: { label: 'Quarterly', months: 3, every: 'every 3 months', per: '3 months' },
  annual: { label: 'Yearly', months: 12, every: 'every year', per: 'year' },
};
export const isBillingCycle = (v: unknown): v is BillingCycle => (BILLING_CYCLES as readonly unknown[]).includes(v);
/** How an order's period reads, also for orders with services only. */
export const cycleLabel = (v: string) => (isBillingCycle(v) ? BILLING_CYCLE[v].label : 'One-time');

/** What the owner takes off when a customer pays for a longer period at once. */
export interface CycleDiscounts { quarterlyDiscountPct: number; annualDiscountPct: number }
export const cycleDiscountPct = (d: CycleDiscounts, cycle: BillingCycle) => (cycle === 'annual' ? d.annualDiscountPct : cycle === 'quarterly' ? d.quarterlyDiscountPct : 0);

/** Price of one licence for a whole period, before GST: monthly price × months, less the owner's discount for that period. */
export const licenceCyclePaise = (monthlyPaise: number, cycle: BillingCycle, d: CycleDiscounts) =>
  Math.round((monthlyPaise * BILLING_CYCLE[cycle].months * (100 - cycleDiscountPct(d, cycle))) / 100);
/** The three prices of a licence, as every price list sends them. */
export const cyclePrices = (monthlyPaise: number, d: CycleDiscounts) => ({ monthly: licenceCyclePaise(monthlyPaise, 'monthly', d), quarterly: licenceCyclePaise(monthlyPaise, 'quarterly', d), annual: licenceCyclePaise(monthlyPaise, 'annual', d) });
/** The same day some months later; the last day of the month when that day does not exist (31 Jan + 1 month = 28 Feb). */
export function addMonths(from: Date, months: number): Date {
  const d = new Date(from), day = d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + months);
  d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
  return d;
}
/** `until`: paid only up to that day, for users added to a running licence (licence-adding.ts). */
export interface CartLine { productCode: string; kind: string; quantity: number; amountPaise: number; until?: string }
export type OfferProblem = 'OFFER_INACTIVE' | 'OFFER_EXPIRED' | 'OFFER_USED_UP' | 'OFFER_NOT_FOR_YOU' | 'OFFER_WRONG_PLAN' | 'OFFER_WRONG_CYCLE' | 'OFFER_MIN_USERS';

export const OFFER_MESSAGES: Record<OfferProblem, string> = {
  OFFER_INACTIVE: 'This offer code is not valid',
  OFFER_EXPIRED: 'This offer has ended',
  OFFER_USED_UP: 'This offer has been fully used',
  OFFER_NOT_FOR_YOU: 'This offer code is not valid',
  OFFER_WRONG_PLAN: 'This offer does not apply to the chosen plan',
  OFFER_WRONG_CYCLE: 'This offer does not apply to this billing period',
  OFFER_MIN_USERS: 'This offer needs more users',
};
export const OFFER_CODE_RE = /^[A-Z0-9][A-Z0-9_-]{2,29}$/;
export const MAX_OFFER_PCT = 90;

/** Why an offer cannot be used on this order, or null when it can. A code tied to another organization reads as "not valid". */
export function offerProblem(o: OfferRule, ctx: { tenantId: string | null; cycle: string; lines: CartLine[]; now: Date }): OfferProblem | null {
  if (!o.isActive) return 'OFFER_INACTIVE';
  if (o.tenantId && o.tenantId !== ctx.tenantId) return 'OFFER_NOT_FOR_YOU';
  if (o.validUntil && new Date(o.validUntil).getTime() < ctx.now.getTime()) return 'OFFER_EXPIRED';
  if (o.maxUses !== null && o.usedCount >= o.maxUses) return 'OFFER_USED_UP';
  const licences = ctx.lines.filter((l) => l.kind === 'licence');
  const eligible = licences.filter((l) => !o.productCodes.length || o.productCodes.includes(l.productCode));
  if (!eligible.length) return 'OFFER_WRONG_PLAN';
  if (o.cycles.length && !o.cycles.includes(ctx.cycle)) return 'OFFER_WRONG_CYCLE';
  // Users added for part of a period: an amount off is meant for a whole order, and nobody is counted twice.
  const whole = eligible.filter((l) => !l.until);
  if (!whole.length && o.kind === 'amount') return 'OFFER_WRONG_CYCLE';
  if (o.minUsers && (whole.length ? whole : eligible).reduce((n, l) => n + l.quantity, 0) < o.minUsers) return 'OFFER_MIN_USERS';
  return null;
}

/** Paise taken off: a percent of the eligible licence lines, or a fixed amount, never more than those lines (services are never discounted). */
export function offerDiscountPaise(o: Pick<OfferRule, 'kind' | 'value' | 'productCodes'>, lines: CartLine[]): number {
  const base = lines.filter((l) => l.kind === 'licence' && (!o.productCodes.length || o.productCodes.includes(l.productCode))).reduce((n, l) => n + l.amountPaise, 0);
  if (base <= 0 || o.value <= 0) return 0;
  const off = o.kind === 'percent' ? Math.round((base * Math.min(o.value, MAX_OFFER_PCT)) / 100) : o.value;
  return Math.max(0, Math.min(off, base));
}

/** Totals for an order: gross of the lines, discount, taxable subtotal, GST on the taxable amount, total. */
export function orderTotals(lines: CartLine[], discountPaise: number, gstPct: number) {
  const gross = lines.reduce((n, l) => n + l.amountPaise, 0);
  const discount = Math.max(0, Math.min(discountPaise, gross));
  const subtotal = gross - discount;
  const gst = Math.round((subtotal * gstPct) / 100);
  return { grossPaise: gross, discountPaise: discount, subtotalPaise: subtotal, gstPaise: gst, totalPaise: subtotal + gst };
}

/** How an offer reads to a buyer: "20% off" or "₹1,000 off". */
export function offerLabel(o: Pick<OfferRule, 'kind' | 'value'>): string {
  return o.kind === 'percent' ? `${o.value}% off` : `₹${(o.value / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })} off`;
}
