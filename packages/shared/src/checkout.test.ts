import { describe, expect, it } from 'vitest';
import { offerDiscountPaise, offerLabel, offerProblem, orderTotals, type OfferRule } from './checkout';

const now = new Date('2026-12-17T10:00:00Z');
const offer = (o: Partial<OfferRule> = {}): OfferRule => ({ code: 'X', name: 'X', kind: 'percent', value: 20, productCodes: [], cycles: [], minUsers: null, validUntil: null, maxUses: null, usedCount: 0, isActive: true, tenantId: null, ...o });
const lines = [{ productCode: 'lic-growth', kind: 'licence', quantity: 5, amountPaise: 5 * 5_988_00 }, { productCode: 'svc-setup', kind: 'service', quantity: 1, amountPaise: 10_000_00 }];
const ctx = { tenantId: 't1', cycle: 'annual', lines, now };

describe('checkout offers', () => {
  it('accepts a plain offer', () => expect(offerProblem(offer(), ctx)).toBeNull());
  it('refuses inactive, expired and used-up offers', () => {
    expect(offerProblem(offer({ isActive: false }), ctx)).toBe('OFFER_INACTIVE');
    expect(offerProblem(offer({ validUntil: new Date('2026-12-17T09:59:59Z') }), ctx)).toBe('OFFER_EXPIRED');
    expect(offerProblem(offer({ validUntil: '2026-12-18T00:00:00Z' }), ctx)).toBeNull();
    expect(offerProblem(offer({ maxUses: 3, usedCount: 3 }), ctx)).toBe('OFFER_USED_UP');
    expect(offerProblem(offer({ maxUses: 3, usedCount: 2 }), ctx)).toBeNull();
  });
  it('keeps an organization offer to that organization, and away from website visitors', () => {
    expect(offerProblem(offer({ tenantId: 't2' }), ctx)).toBe('OFFER_NOT_FOR_YOU');
    expect(offerProblem(offer({ tenantId: 't1' }), { ...ctx, tenantId: null })).toBe('OFFER_NOT_FOR_YOU');
    expect(offerProblem(offer({ tenantId: 't1' }), ctx)).toBeNull();
  });
  it('checks plan, period and minimum users', () => {
    expect(offerProblem(offer({ productCodes: ['lic-pro'] }), ctx)).toBe('OFFER_WRONG_PLAN');
    expect(offerProblem(offer({ cycles: ['quarterly'] }), ctx)).toBe('OFFER_WRONG_CYCLE');
    expect(offerProblem(offer({ minUsers: 6 }), ctx)).toBe('OFFER_MIN_USERS');
    expect(offerProblem(offer({ minUsers: 5 }), ctx)).toBeNull();
    expect(offerProblem(offer(), { ...ctx, lines: [lines[1]] })).toBe('OFFER_WRONG_PLAN'); // services only
  });
  it('discounts licence lines only, capped', () => {
    expect(offerDiscountPaise(offer({ value: 20 }), lines)).toBe(Math.round(5 * 5_988_00 * 0.2));
    expect(offerDiscountPaise(offer({ value: 99 }), lines)).toBe(Math.round(5 * 5_988_00 * 0.9)); // at most 90%
    expect(offerDiscountPaise(offer({ kind: 'amount', value: 1_000_00 }), lines)).toBe(1_000_00);
    expect(offerDiscountPaise(offer({ kind: 'amount', value: 99_999_999 }), lines)).toBe(5 * 5_988_00);
    expect(offerDiscountPaise(offer({ productCodes: ['lic-pro'] }), lines)).toBe(0);
  });
  it('adds GST after the discount', () => {
    const t = orderTotals(lines, 1_000_00, 18);
    expect(t).toEqual({ grossPaise: 39_940_00, discountPaise: 1_000_00, subtotalPaise: 38_940_00, gstPaise: 7_009_20, totalPaise: 45_949_20 });
    expect(orderTotals(lines, 99_999_999, 18).subtotalPaise).toBe(0);
  });
  it('labels offers', () => {
    expect(offerLabel({ kind: 'percent', value: 15 })).toBe('15% off');
    expect(offerLabel({ kind: 'amount', value: 50_000 })).toBe('₹500 off');
  });
});
