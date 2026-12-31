/**
 * Adding users to a running licence. The customer chooses: the new users run until the current end date (only that time
 * is paid), or everybody is extended by a whole period (that period is paid for everybody). Either way each day of each
 * licence is paid for, so nobody gets days for free and nobody loses any.
 */
import { addMonths, cycleDiscountPct, licenceCyclePaise, type BillingCycle, type CycleDiscounts } from './checkout';

export const ADD_USER_MODES = ['till_end', 'extend'] as const;
export type AddUserMode = (typeof ADD_USER_MODES)[number];
export const ADD_USER_MODE: Record<AddUserMode, { label: string; note: string }> = {
  till_end: { label: 'Until the current end date', note: 'You pay for the new users only, for the days that are left. The end date stays.' },
  extend: { label: 'Extend everybody', note: 'You pay the days that are left for the new users, and one more period for all users.' },
};
/** What the owner offers: both, or one of them. */
export const ADD_USER_OFFER = ['both', ...ADD_USER_MODES] as const;
export const offeredModes = (v: unknown): readonly AddUserMode[] => (v === 'till_end' || v === 'extend' ? [v] : ADD_USER_MODES);

const DAY = 86_400_000;
const daysTo = (end: Date, now: Date) => Math.max(0, Math.ceil((end.getTime() - now.getTime()) / DAY));
/** One licence for some days, before GST: the yearly worth of its monthly price ÷ 365 per day, with the discount of the period the customer pays by. */
export const licenceDaysPaise = (monthlyPaise: number, days: number, d: CycleDiscounts, period: BillingCycle) =>
  Math.round((monthlyPaise * 12 * days * (100 - cycleDiscountPct(d, period))) / 36_500);

/** A licence line as it is kept on the order. `until`: paid only up to that day; `upgrade`: the price difference for users who move to a dearer plan. */
export interface AddingLine { quantity: number; unitPaise: number; amountPaise: number; until?: string; upgrade?: true }
/** What adding `add` users to `licences` running ones costs. `oldMonthlyPaise`: the plan they have now, when it changes (null = unknown, no difference is charged). */
export function addingLines(i: {
  mode: AddUserMode; cycle: BillingCycle; period: BillingCycle; licences: number; add: number; end: Date; now: Date; monthlyPaise: number; oldMonthlyPaise: number | null; discounts: CycleDiscounts;
}): AddingLine[] {
  const days = daysTo(i.end, i.now), until = i.end.toISOString();
  const line = (quantity: number, unitPaise: number, more: Partial<AddingLine> = {}): AddingLine => ({ quantity, unitPaise, amountPaise: quantity * unitPaise, ...more });
  const lines = [line(i.add, licenceDaysPaise(i.monthlyPaise, days, i.discounts, i.period), { until })];
  const dearer = i.oldMonthlyPaise === null ? 0 : i.monthlyPaise - i.oldMonthlyPaise;
  if (dearer > 0 && i.licences > 0) lines.push(line(i.licences, licenceDaysPaise(dearer, days, i.discounts, i.period), { until, upgrade: true }));
  if (i.mode === 'extend') lines.push(line(i.licences + i.add, licenceCyclePaise(i.monthlyPaise, i.cycle, i.discounts)));
  return lines;
}

/**
 * The licence after such an order (or an older order for more users) is paid. If nothing changed since the order was
 * placed, the end date is the one it was priced for. Otherwise (renewed or enlarged in between, or an old order) all
 * paid days are shared among all users, so an old cheap order cannot stretch licences it did not pay for.
 * `oldWorth`: what a day on the old plan is worth on the new one (0 to 1), for users whose upgrade was not paid.
 */
export function licenceAfterAdding(i: { now: Date; end: Date; licences: number; months: number; lines: Pick<AddingLine, 'quantity' | 'until' | 'upgrade'>[]; oldWorth?: number; /** Users were added after the renewal was placed: they stay, the paid period is shared. */ renewal?: boolean }): { licences: number; end: Date } {
  const sum = (l: typeof i.lines) => l.reduce((n, x) => n + x.quantity, 0);
  const part = i.lines.filter((l) => l.until && !l.upgrade), whole = sum(i.lines.filter((l) => !l.until));
  const add = i.renewal ? 0 : part.length ? sum(part) : whole, licences = i.licences + add;
  const notUpgraded = i.oldWorth === undefined ? 0 : Math.max(0, i.licences - sum(i.lines.filter((l) => l.upgrade)));
  const until = part.length ? new Date(part[0].until!) : null;
  const next = addMonths(i.end, i.months);
  if (until && until.getTime() === i.end.getTime() && !notUpgraded && (!whole || whole === licences)) return { licences, end: whole ? next : i.end };
  const left = Math.max(0, i.end.getTime() - i.now.getTime());
  const paid = (i.licences - notUpgraded) * left + notUpgraded * left * (i.oldWorth ?? 1)
    + (until ? add * Math.max(0, until.getTime() - i.now.getTime()) : 0) + whole * (next.getTime() - i.end.getTime());
  return { licences, end: new Date(i.now.getTime() + Math.floor(paid / licences)) };
}
