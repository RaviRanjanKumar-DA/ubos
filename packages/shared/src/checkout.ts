/**
 * Prices for a UBOS licence order: lines, a special offer, GST. The API, the website checkout and Billing all use this,
 * so the price a buyer sees is the price they pay.
 */
export interface OfferRule {
  code: string; name: string; kind: 'percent' | 'amount' | string; value: number;
  productCodes: string[]; cycles: string[]; minUsers: number | null; validUntil: Date | string | null;
  maxUses: number | null; usedCount: number; isActive: boolean; tenantId: string | null;
}
export interface CartLine { productCode: string; kind: string; quantity: number; amountPaise: number }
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
  if (o.minUsers && eligible.reduce((n, l) => n + l.quantity, 0) < o.minUsers) return 'OFFER_MIN_USERS';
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
