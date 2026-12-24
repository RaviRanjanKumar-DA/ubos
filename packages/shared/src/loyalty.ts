/** Loyalty points (8.6), shared by the API, the web app and tests. Money is whole paise, points are whole numbers. */

export const LOYALTY = { maxPoints: 1_000_000, maxPer100: 100, maxValuePaise: 100_00, maxMonths: 60 } as const;

export interface LoyaltyRules {
  earnPer100: number; // points for every ₹100 received
  valuePaise: number; // what one point is worth
  minRedeem: number; // the fewest points used at once
  maxPct: number; // the most of one invoice that points can pay
}

export const LOYALTY_KINDS = {
  earn: 'Earned on a payment',
  redeem: 'Used on an invoice',
  return: 'Given back',
  reverse: 'Taken back, payment cancelled',
  refund: 'Taken back, money refunded',
  adjust: 'Changed by the team',
} as const;
export type LoyaltyKind = keyof typeof LOYALTY_KINDS;

/** Points for money received. Parts of a point are dropped. */
export const pointsFor = (amountPaise: number, earnPer100: number) => Math.max(0, Math.floor((amountPaise * earnPer100) / 10_000));

/** The last moment a point given now can be used: the same day some months on, or the last day of a shorter month. */
export function pointsExpiry(from: Date, months: number | null) {
  if (!months) return null;
  const d = new Date(from), day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
  return d;
}

export interface PointLot { id: string; left: number; expiresAt: Date | string | null }
const live = (l: PointLot, now: Date) => l.left < 0 || !l.expiresAt || new Date(l.expiresAt) > now;

/** Points that can be used now. A lot below zero is points taken back after they were already used, so it counts against the rest. */
export const pointsBalance = (lots: PointLot[], now: Date) => lots.reduce((n, l) => n + (live(l, now) ? l.left : 0), 0);

/** Which lots pay for `points`: `first` (the lot being taken back), then the ones that expire soonest. `short` is what no lot could cover. */
export function takeFromLots(lots: PointLot[], points: number, now: Date, first?: string) {
  const at = (l: PointLot) => (l.id === first ? -Infinity : l.expiresAt ? new Date(l.expiresAt).getTime() : Infinity);
  const take: { id: string; points: number }[] = [];
  let short = points;
  for (const l of lots.filter((x) => x.left > 0 && (x.id === first || live(x, now))).sort((a, b) => (at(a) < at(b) ? -1 : at(a) > at(b) ? 1 : 0))) {
    if (!short) break;
    const n = Math.min(l.left, short);
    take.push({ id: l.id, points: n });
    short -= n;
  }
  return { take, short };
}

/**
 * The most points usable on an invoice. The value is always whole rupees, never more than what is due, than the owner's
 * share of the invoice, or than what earlier credit notes left on its lines.
 */
export function usablePoints(rules: LoyaltyRules, o: { balance: number; duePaise: number; totalPaise: number; usedPaise: number; leftPaise: number }) {
  const room = Math.min(o.duePaise, Math.floor((o.totalPaise * rules.maxPct) / 100) - o.usedPaise, o.leftPaise);
  const step = pointStep(rules.valuePaise);
  const points = Math.floor(Math.min(Math.max(0, o.balance), Math.floor(Math.max(0, room) / rules.valuePaise)) / step) * step;
  return points >= rules.minRedeem ? points : 0;
}

/** The fewest points that make whole rupees: 1 when a point is ₹1, 4 when it is 25 paise. */
export function pointStep(valuePaise: number) {
  let a = 100, b = valuePaise;
  while (b) [a, b] = [b, a % b];
  return 100 / a;
}

/** Spreads an amount over invoice lines, first line first, never more than is left on one. */
export function spreadOverLines(lines: { id: string; leftPaise: number }[], amountPaise: number) {
  let rest = amountPaise;
  return lines.flatMap((l) => {
    const taxablePaise = Math.min(rest, Math.max(0, l.leftPaise));
    rest -= taxablePaise;
    return taxablePaise ? [{ itemId: l.id, taxablePaise }] : [];
  });
}
