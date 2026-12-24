import type { CheckoutStatus, CouponKind } from '@ubos/shared';
import { istDay } from './ist';

/** Shapes of the checkout API (8.15). */
export interface CheckoutProduct { id: string; name: string; accessKind: string; mrpPaise: number; offerPaise: number | null; trackStock: boolean }
export interface CheckoutPageRow {
  id: string; title: string; description: string | null; pricePaise: number; wasPaise: number | null; takesCoupons: boolean; parts: number | null; gapDays: number; holdAccess: boolean; graceDays: number; offerPaise: number | null; offerText: string | null; isOpen: boolean; url: string;
  package: { id: string; name: string; accessKind: string; isArchived: boolean }; offerPackage: { id: string; name: string; isArchived: boolean } | null; started: number; sold: number; soldPaise: number;
}
export interface CouponRow { id: string; code: string; kind: CouponKind; value: number; maxOffPaise: number | null; minOrderPaise: number; packageIds: string[]; startsAt: string | null; endsAt: string | null; maxUses: number | null; perCustomer: number | null; isActive: boolean; uses: number; offPaise: number; soldPaise: number }
export interface CheckoutData { pages: CheckoutPageRow[]; coupons: CouponRow[]; products: CheckoutProduct[]; connected: boolean; hasBilling: boolean; canEdit: boolean }
export interface OrderRow {
  id: string; page: string; coupon: string | null; leadId: string; name: string; mobile: string | null; email: string | null; items: string[]; totalPaise: number; offPaise: number; parts: number; paidPaise: number; status: CheckoutStatus;
  nextDueAt: string | null; invoice: { id: string; number: string } | null; problem: string | null; createdAt: string; paidAt: string | null;
}

export const dayText = (iso: string) => new Date(`${istDay(new Date(iso))}T00:00:00Z`).toLocaleDateString('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
/** The day an <input type="date"> shows for a moment, in India. */
export const dateValue = (iso: string | null) => (iso ? istDay(new Date(iso)) : '');
