import type { MembershipEvery, MembershipStatus } from '@ubos/shared';
import { istDay } from './ist';

/** Shapes of the memberships API (8.14). */
export interface Plan {
  id: string; name: string; description: string | null; pricePaise: number; every: MembershipEvery; cycles: number | null; trialDays: number; graceDays: number; isOpen: boolean; joinUrl: string; members: number;
  package: { id: string; name: string; accessKind: string; gstRate: string; isArchived: boolean };
}
export interface PlanList { plans: Plan[]; products: { id: string; name: string; accessKind: string; gstRate: string }[]; connected: boolean; hasBilling: boolean; canEdit: boolean; canWork: boolean }
export interface Person { id: string; code: string; name: string; mobile: string | null; email: string | null }
export interface MemberRow { id: string; plan: string; customer: Person | null; status: MembershipStatus; pricePaise: number; every: MembershipEvery; paidCount: number; nextChargeAt: string | null; paidUntil: string | null; createdAt: string }
export interface MemberList { stats: { running: number; perMonthPaise: number; failing: number; leftIn30Days: number }; rows: MemberRow[] }
export interface MemberCharge { id: string; amountPaise: number; paymentId: string; periodStart: string; periodEnd: string; paidAt: string; invoiceId: string | null; invoiceNumber: string | null; problem: string | null }
export interface Member {
  id: string; plan: { id: string; name: string }; customer: Person; leadId: string; status: MembershipStatus; pricePaise: number; every: MembershipEvery; cycles: number | null; trialDays: number; source: string; consentAt: string | null; startedAt: string | null;
  paidUntil: string | null; nextChargeAt: string | null; paidCount: number; failedAt: string | null; endedAt: string | null; endedBy: string | null; endReason: string | null; createdAt: string; url: string | null; urlUntil: string | null;
  access: { status: string; expiresAt: string | null } | null; charges: MemberCharge[]; canWork: boolean; canBill: boolean;
}

export const dayOf = (iso: string) => new Date(`${istDay(new Date(iso))}T00:00:00Z`).toLocaleDateString('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
