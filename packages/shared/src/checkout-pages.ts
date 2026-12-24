/** Checkout pages (8.15): a product sold on its own page, with coupons, payment in parts and a second offer. Prices include GST. */

export const CHECKOUT_LIMITS = { minPaise: 100, maxPaise: 1_000_000_000, minParts: 2, maxParts: 12, minGapDays: 7, maxGapDays: 90, maxGraceDays: 30, pages: 200, coupons: 500, holdMinutes: 30 } as const;
const DAY = 86_400_000, RUPEE = 100;

export const CHECKOUT_STATUSES = {
  pending: { label: 'Not paid yet', tone: 'grey' }, left: { label: 'Left without paying', tone: 'grey' }, parts: { label: 'Paying in parts', tone: 'warn' }, paid: { label: 'Paid', tone: 'ok' },
} as const;
export type CheckoutStatus = keyof typeof CHECKOUT_STATUSES;
/** What staff see: an unpaid order counts as left once its payment page has closed. */
export function checkoutStatus(o: { status: string; settledAt: Date | null; payExpiresAt: Date | null }, now: Date): CheckoutStatus {
  if (o.status === 'paid') return o.settledAt ? 'paid' : 'parts';
  return o.status === 'pending' && o.payExpiresAt && o.payExpiresAt > now ? 'pending' : 'left';
}

// ── Coupons ──

export const COUPON_KINDS = ['percent', 'flat'] as const;
export type CouponKind = (typeof COUPON_KINDS)[number];
export const couponCode = (raw: string) => raw.trim().toUpperCase().replace(/\s+/g, '');
export const COUPON_CODE = /^[A-Z0-9][A-Z0-9_-]{2,29}$/;

/** `value` is a percentage for "percent" and paise for "flat". No products = every product. */
export interface CouponRule { kind: string; value: number; maxOffPaise: number | null; minOrderPaise: number; packageIds: string[]; startsAt: Date | null; endsAt: Date | null; maxUses: number | null; perCustomer: number | null; isActive: boolean }
export interface CheckoutItem { packageId: string; name: string; pricePaise: number }
export interface PricedItem extends CheckoutItem { offPaise: number }

const counts = (c: Pick<CouponRule, 'packageIds'>, i: CheckoutItem) => !c.packageIds.length || c.packageIds.includes(i.packageId);
const sum = (items: { pricePaise: number }[]) => items.reduce((n, i) => n + i.pricePaise, 0);

/** Why a coupon cannot be used, in the words the buyer reads, or null when it can. */
export function couponProblem(c: CouponRule, items: CheckoutItem[], used: { all: number; mine: number }, now: Date): string | null {
  if (!c.isActive || (c.startsAt && c.startsAt > now)) return 'This coupon is not valid';
  if (c.endsAt && c.endsAt < now) return 'This coupon has expired';
  if (c.maxUses !== null && used.all >= c.maxUses) return 'This coupon has been used up';
  if (c.perCustomer !== null && used.mine >= c.perCustomer) return 'You have already used this coupon';
  if (!items.some((i) => counts(c, i))) return 'This coupon is not for this product';
  if (sum(items) < c.minOrderPaise) return `This coupon needs an order of at least ₹${(c.minOrderPaise / RUPEE).toLocaleString('en-IN')}`;
  return null;
}

/** Takes the coupon off the items it is for, in whole rupees, shared by price. An item never goes below zero. */
export function applyCoupon(items: CheckoutItem[], c: Pick<CouponRule, 'kind' | 'value' | 'maxOffPaise' | 'packageIds'> | null): PricedItem[] {
  const out = items.map((i) => ({ ...i, offPaise: 0 }));
  if (!c) return out;
  const mine = out.filter((i) => counts(c, i)), base = sum(mine);
  if (!base) return out;
  const wanted = c.kind === 'percent' ? Math.round((base * c.value) / 100 / RUPEE) * RUPEE : c.value;
  let left = Math.min(wanted, c.maxOffPaise ?? wanted, base);
  const off = left;
  for (const i of mine) { i.offPaise = Math.floor((off * i.pricePaise) / base / RUPEE) * RUPEE; left -= i.offPaise; }
  for (const i of mine) { const more = Math.min(left, i.pricePaise - i.offPaise); i.offPaise += more; left -= more; }
  return out;
}

export function checkoutTotals(items: PricedItem[]) {
  const offPaise = items.reduce((n, i) => n + i.offPaise, 0);
  return { subtotalPaise: sum(items), offPaise, totalPaise: sum(items) - offPaise };
}

/** The price before GST of an amount that already contains it, so that the bill comes to exactly what was asked for. */
export const priceBeforeGst = (paise: number, gstBp: number, registered: boolean) => (registered ? Math.round((paise * 10_000) / (10_000 + gstBp)) : paise);

// ── Payment in parts ──

/** Equal parts in whole rupees; what is left over goes on the first. */
export function splitParts(totalPaise: number, parts: number): number[] {
  const each = Math.floor(totalPaise / parts / RUPEE) * RUPEE;
  return Array.from({ length: parts }, (_, i) => (i ? each : totalPaise - each * (parts - 1)));
}
/** Parts make sense only when every one of them is an amount that can be paid. */
export const canSplit = (totalPaise: number, parts: number | null): parts is number => !!parts && parts >= CHECKOUT_LIMITS.minParts && totalPaise >= parts * CHECKOUT_LIMITS.minPaise;
export const partDates = (from: Date, parts: number, gapDays: number) => Array.from({ length: parts }, (_, i) => new Date(from.getTime() + i * gapDays * DAY));

/** What to pay now on a plan: every part whose day has come, or else the next one. Null when all is paid. */
export function planDue(plan: { dueAt: Date; amountPaise: number }[], paidPaise: number, now: Date): { dueAt: Date; amountPaise: number } | null {
  let covered = 0, dueAt: Date | null = null, upTo = 0;
  for (const p of [...plan].sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime())) {
    covered += p.amountPaise;
    if (covered <= paidPaise) continue;
    if (dueAt && p.dueAt > now) break;
    dueAt ??= p.dueAt; upTo = covered;
  }
  return dueAt && { dueAt, amountPaise: upTo - paidPaise };
}

/** Access given for an order: `until` is what was bought (null = no end), `floor` what the buyer already had before. */
export interface HeldAccess { id: string; until: string | null; floor: string | null }
/** While parts are still to be paid, access runs to the next payment day plus the days of grace, never less than before the order. */
export function heldUntil(a: Pick<HeldAccess, 'until' | 'floor'>, nextDueAt: Date | null, graceDays: number): Date | null {
  const until = a.until ? new Date(a.until) : null;
  if (!nextDueAt) return until;
  const hold = Math.max(nextDueAt.getTime() + graceDays * DAY, a.floor ? new Date(a.floor).getTime() : 0);
  return until && until.getTime() < hold ? until : new Date(hold);
}
