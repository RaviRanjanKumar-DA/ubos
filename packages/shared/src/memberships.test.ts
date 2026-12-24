import { describe, expect, it } from 'vitest';
import { computeInvoice, GST_RATES_BP } from './gst';
import { beforeGst, membershipTerms, needsApprovalEachTime, nextMembershipStatus, paymentCount, perMonth } from './memberships';

const at = (m: number) => new Date(Date.UTC(2026, 11, 24, 10, m));

describe('memberships', () => {
  it('bills exactly what was collected, whatever the GST rate and state', () => {
    for (const gstBp of GST_RATES_BP) for (const registered of [true, false]) for (const intraState of [true, false]) for (const rupees of [1, 7, 99, 499, 999, 1180, 14_999, 100_003]) {
      const unitPaise = beforeGst(rupees * 100, gstBp, registered);
      const inv = computeInvoice([{ qty: 1, unitPaise, discountPaise: 0, gstBp }], { intraState, registered });
      expect(inv.totalPaise).toBe(rupees * 100);
    }
  });
  it('knows when the customer has to approve every payment', () => {
    expect(needsApprovalEachTime(1_500_000)).toBe(false);
    expect(needsApprovalEachTime(1_500_100)).toBe(true);
  });
  it('asks for ten years of payments when there is no end', () => {
    expect(paymentCount('monthly', null)).toBe(120);
    expect(paymentCount('yearly', null)).toBe(10);
    expect(paymentCount('monthly', 6)).toBe(6);
  });
  it('spreads a price over months', () => {
    expect(perMonth(120_000, 'yearly')).toBe(10_000);
    expect(perMonth(30_000, 'quarterly')).toBe(10_000);
    expect(perMonth(12_000, 'weekly')).toBe(52_000);
  });
  it('ignores old, repeated and unknown news, and never reopens a finished membership', () => {
    expect(nextMembershipStatus({ status: 'created', lastEventAt: null }, { status: 'active', at: at(1) })).toBe('active');
    expect(nextMembershipStatus({ status: 'active', lastEventAt: at(5) }, { status: 'pending', at: at(3) })).toBeNull();
    expect(nextMembershipStatus({ status: 'pending', lastEventAt: at(5) }, { status: 'active', at: at(5) })).toBe('active');
    expect(nextMembershipStatus({ status: 'cancelled', lastEventAt: at(1) }, { status: 'active', at: at(9) })).toBeNull();
    expect(nextMembershipStatus({ status: 'active', lastEventAt: null }, { status: 'weird', at: at(9) })).toBeNull();
  });
  it('says in plain words what will be taken', () => {
    expect(membershipTerms({ price: '₹499', every: 'monthly', cycles: null, trialDays: 0 })).toBe('₹499 is taken by itself every month, until you cancel. You can cancel at any time.');
    expect(membershipTerms({ price: '₹499', every: 'quarterly', cycles: 4, trialDays: 7 })).toBe('The first 7 days are free. After that, ₹499 is taken by itself every 3 months, 4 times. You can cancel at any time.');
  });
});
