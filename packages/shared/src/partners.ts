/** Partner and dealer portal (slice 6.3): who partners are, how their commission is worked out, and its states. */

export const PARTNER_KINDS = { partner: 'Partner', dealer: 'Dealer', referral: 'Referral partner', affiliate: 'Affiliate' } as const;
export type PartnerKind = keyof typeof PARTNER_KINDS;
export const COMMISSION_STATUSES = { pending: 'Waiting for approval', approved: 'Approved', paid: 'Paid', cancelled: 'Cancelled' } as const;
export type CommissionStatus = keyof typeof COMMISSION_STATUSES;

export const PARTNER = {
  codeMinutes: 10,   // a sign-in code or link works this long
  maxAttempts: 5,    // wrong codes before the code stops working
  sessionDays: 30,   // a signed-in device stays signed in this long without use
  maxPct: 50,        // highest commission percentage
} as const;

/** Commission in paise: a percentage of the deal value plus a fixed amount per won lead. */
export function commissionFor(basePaise: number, pct: number, flatPaise = 0) {
  const base = Math.max(0, Math.round(basePaise));
  return Math.max(0, Math.round((base * Math.max(0, pct)) / 100) + Math.max(0, Math.round(flatPaise)));
}

/** Which way a commission may move. Paid and cancelled are final. */
export function commissionMove(from: string, to: string): boolean {
  const allowed: Record<string, string[]> = { pending: ['approved', 'cancelled'], approved: ['paid', 'cancelled', 'pending'] };
  return (allowed[from] ?? []).includes(to);
}

/** The next partner code: P0001, P0002… after the highest existing one. */
export function nextPartnerCode(existing: string[]) {
  const n = existing.map((c) => Number(/^P(\d+)$/.exec(c)?.[1] ?? 0)).reduce((a, b) => Math.max(a, b), 0);
  return `P${String(n + 1).padStart(4, '0')}`;
}

/** What a partner may see of a lead's progress: plain words, never internal notes or the owner's remarks. */
export function partnerLeadState(stage: { isWon?: boolean; isLost?: boolean } | null | undefined) {
  if (!stage) return 'In progress';
  return stage.isWon ? 'Won' : stage.isLost ? 'Closed' : 'In progress';
}
