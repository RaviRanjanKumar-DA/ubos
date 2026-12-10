import { describe, expect, it } from 'vitest';
import { commissionFor, commissionMove, nextPartnerCode, partnerLeadState } from './partners';

describe('partners', () => {
  it('works out commission from percentage and fixed amount', () => {
    expect(commissionFor(10_000_00, 10)).toBe(1_000_00);
    expect(commissionFor(10_000_00, 7.5, 500_00)).toBe(1_250_00);
    expect(commissionFor(0, 10, 200_00)).toBe(200_00);
    expect(commissionFor(-5, -1, -1)).toBe(0);
  });
  it('moves commissions only forward (approved can go back to pending)', () => {
    expect(commissionMove('pending', 'approved')).toBe(true);
    expect(commissionMove('pending', 'paid')).toBe(false);
    expect(commissionMove('approved', 'paid')).toBe(true);
    expect(commissionMove('paid', 'cancelled')).toBe(false);
    expect(commissionMove('cancelled', 'pending')).toBe(false);
  });
  it('numbers partners', () => {
    expect(nextPartnerCode([])).toBe('P0001');
    expect(nextPartnerCode(['P0001', 'P0009', 'X12'])).toBe('P0010');
  });
  it('shows partners plain progress only', () => {
    expect(partnerLeadState({ isWon: true })).toBe('Won');
    expect(partnerLeadState({ isLost: true })).toBe('Closed');
    expect(partnerLeadState({})).toBe('In progress');
  });
});
