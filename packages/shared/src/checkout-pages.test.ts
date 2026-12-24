import { describe, expect, it } from 'vitest';
import { applyCoupon, canSplit, checkoutTotals, couponProblem, heldUntil, planDue, priceBeforeGst, splitParts, type CouponRule } from './checkout-pages';
import { computeInvoice } from './gst';

const now = new Date('2027-01-10T06:00:00Z');
const rule: CouponRule = { kind: 'percent', value: 10, maxOffPaise: null, minOrderPaise: 0, packageIds: [], startsAt: null, endsAt: null, maxUses: null, perCustomer: null, isActive: true };
const items = [{ packageId: 'a', name: 'Course', pricePaise: 499900 }, { packageId: 'b', name: 'Notes', pricePaise: 49900 }];
const day = (n: number) => new Date(now.getTime() + n * 86_400_000);

describe('coupons', () => {
  it('says why a coupon cannot be used', () => {
    const none = { all: 0, mine: 0 };
    expect(couponProblem(rule, items, none, now)).toBeNull();
    expect(couponProblem({ ...rule, isActive: false }, items, none, now)).toMatch(/not valid/);
    expect(couponProblem({ ...rule, startsAt: day(1) }, items, none, now)).toMatch(/not valid/);
    expect(couponProblem({ ...rule, endsAt: day(-1) }, items, none, now)).toMatch(/expired/);
    expect(couponProblem({ ...rule, maxUses: 5 }, items, { all: 5, mine: 0 }, now)).toMatch(/used up/);
    expect(couponProblem({ ...rule, perCustomer: 1 }, items, { all: 1, mine: 1 }, now)).toMatch(/already used/);
    expect(couponProblem({ ...rule, packageIds: ['z'] }, items, none, now)).toMatch(/not for this product/);
    expect(couponProblem({ ...rule, minOrderPaise: 1_000_000 }, items, none, now)).toMatch(/₹10,000/);
  });
  it('takes whole rupees off, shared over the items, and never more than the price', () => {
    const p = applyCoupon(items, rule);
    expect(checkoutTotals(p)).toEqual({ subtotalPaise: 549800, offPaise: 55000, totalPaise: 494800 });
    expect(p.every((i) => i.offPaise % 100 === 0)).toBe(true);
    expect(checkoutTotals(applyCoupon(items, { ...rule, maxOffPaise: 20000 })).offPaise).toBe(20000);
    expect(applyCoupon(items, { ...rule, packageIds: ['b'], value: 50 }).map((i) => i.offPaise)).toEqual([0, 25000]);
    expect(checkoutTotals(applyCoupon(items, { ...rule, kind: 'flat', value: 9_999_900 })).totalPaise).toBe(0);
  });
});

describe('bill', () => {
  it('comes to exactly the price asked for, with and without a coupon', () => {
    for (const intraState of [true, false]) for (const registered of [true, false]) for (const gstBp of [500, 1200, 1800]) for (const c of [null, rule]) {
      const p = applyCoupon(items, c);
      const lines = p.map((i) => { const unitPaise = priceBeforeGst(i.pricePaise, gstBp, registered); return { qty: 1, unitPaise, discountPaise: unitPaise - priceBeforeGst(i.pricePaise - i.offPaise, gstBp, registered), gstBp }; });
      expect(computeInvoice(lines, { intraState, registered }).totalPaise).toBe(checkoutTotals(p).totalPaise);
    }
  });
});

describe('payment in parts', () => {
  it('splits into whole rupees that add up', () => {
    expect(splitParts(499900, 3)).toEqual([166700, 166600, 166600]);
    expect(canSplit(100, 3)).toBe(false);
    expect(canSplit(499900, null)).toBe(false);
  });
  it('asks for everything that is late, or the next part', () => {
    const plan = [{ dueAt: day(-40), amountPaise: 100 }, { dueAt: day(-10), amountPaise: 100 }, { dueAt: day(20), amountPaise: 100 }];
    expect(planDue(plan, 0, now)).toEqual({ dueAt: day(-40), amountPaise: 200 });
    expect(planDue(plan, 150, now)).toEqual({ dueAt: day(-10), amountPaise: 50 });
    expect(planDue(plan, 200, now)).toEqual({ dueAt: day(20), amountPaise: 100 });
    expect(planDue(plan, 300, now)).toBeNull();
  });
  it('holds access to the next payment day, never below what the buyer had', () => {
    const until = day(365).toISOString();
    expect(heldUntil({ until, floor: null }, day(30), 3)).toEqual(day(33));
    expect(heldUntil({ until: null, floor: null }, day(30), 3)).toEqual(day(33));
    expect(heldUntil({ until, floor: day(60).toISOString() }, day(30), 3)).toEqual(day(60));
    expect(heldUntil({ until: day(10).toISOString(), floor: null }, day(30), 3)).toEqual(day(10));
    expect(heldUntil({ until, floor: null }, null, 3)).toEqual(new Date(until));
    expect(heldUntil({ until: null, floor: null }, null, 3)).toBeNull();
  });
});
