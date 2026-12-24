/** Memberships (8.14): a price the customer approves once and that is then collected by itself, through Razorpay Subscriptions. */

export const MEMBERSHIP_EVERY = {
  weekly: { label: 'Every week', per: 'week', period: 'weekly', interval: 1, perYear: 52 },
  monthly: { label: 'Every month', per: 'month', period: 'monthly', interval: 1, perYear: 12 },
  quarterly: { label: 'Every 3 months', per: '3 months', period: 'monthly', interval: 3, perYear: 4 },
  half_yearly: { label: 'Every 6 months', per: '6 months', period: 'monthly', interval: 6, perYear: 2 },
  yearly: { label: 'Every year', per: 'year', period: 'yearly', interval: 1, perYear: 1 },
} as const;
export type MembershipEvery = keyof typeof MEMBERSHIP_EVERY;
export const MEMBERSHIP_EVERIES = Object.keys(MEMBERSHIP_EVERY) as [MembershipEvery, ...MembershipEvery[]];

/** The states of a Razorpay subscription, plus "new" (made here, not yet at Razorpay). */
export const MEMBERSHIP_STATUSES = {
  new: { label: 'Waiting for approval', tone: 'grey' }, created: { label: 'Waiting for approval', tone: 'grey' }, authenticated: { label: 'Approved, first payment to come', tone: 'brand' },
  active: { label: 'Active', tone: 'ok' }, pending: { label: 'Payment failed, trying again', tone: 'warn' }, halted: { label: 'Payment stopped', tone: 'bad' }, paused: { label: 'Paused', tone: 'warn' },
  cancelled: { label: 'Cancelled', tone: 'grey' }, completed: { label: 'All payments done', tone: 'grey' }, expired: { label: 'Not approved in time', tone: 'grey' },
} as const;
export type MembershipStatus = keyof typeof MEMBERSHIP_STATUSES;
/** Approved by the customer and still running, also while a payment is failing. */
export const MEMBERSHIP_LIVE: MembershipStatus[] = ['authenticated', 'active', 'pending', 'halted', 'paused'];
const ENDED: MembershipStatus[] = ['cancelled', 'completed', 'expired'];
export const membershipEnded = (s: string) => ENDED.includes(s as MembershipStatus);
export const isMembershipStatus = (s: unknown): s is MembershipStatus => typeof s === 'string' && s in MEMBERSHIP_STATUSES;

export const MEMBERSHIP_LIMITS = { minPaise: 100, maxPaise: 100_000_000, maxTrialDays: 90, maxGraceDays: 30, plans: 100, linkDays: 7 } as const;

/** RBI e-mandate framework, 21 April 2026, clause 8(a): above this the customer has to approve every single payment. */
export const AUTOPAY_LIMIT_PAISE = 1_500_000;
export const needsApprovalEachTime = (paise: number) => paise > AUTOPAY_LIMIT_PAISE;

/** How many payments are asked for: what the plan says, or ten years when it runs until it is cancelled. */
export const paymentCount = (every: MembershipEvery, cycles: number | null) => cycles ?? MEMBERSHIP_EVERY[every].perYear * 10;

/** The price before GST of an amount that already contains it, so that the bill comes to exactly what was collected. */
export function beforeGst(totalPaise: number, gstBp: number, registered: boolean) {
  return registered ? Math.round((totalPaise * 10_000) / (10_000 + gstBp)) : totalPaise;
}

/** What a membership brings in per month on average, for the "per month" total. */
export const perMonth = (paise: number, every: MembershipEvery) => Math.round((paise * MEMBERSHIP_EVERY[every].perYear) / 12);

/**
 * News from the gateway can arrive late or twice. A finished membership stays finished, and older news never
 * overwrites newer news.
 */
export function nextMembershipStatus(now: { status: string; lastEventAt: Date | null }, news: { status: unknown; at: Date }): MembershipStatus | null {
  if (!isMembershipStatus(news.status) || membershipEnded(now.status) || news.status === now.status) return null;
  if (now.lastEventAt && news.at < now.lastEventAt) return null;
  return news.status;
}

/** The sentence the customer agrees to before going to the payment page. */
export function membershipTerms(p: { price: string; every: MembershipEvery; cycles: number | null; trialDays: number }) {
  const e = MEMBERSHIP_EVERY[p.every];
  const start = p.trialDays ? `The first ${p.trialDays} days are free. After that, ${p.price}` : p.price;
  return `${start} is taken by itself every ${e.per}, ${p.cycles ? `${p.cycles} times` : 'until you cancel'}. You can cancel at any time.`;
}
