import { describe, expect, it } from 'vitest';
import { formatMoney, fromInrPaise, rateOn, ratesFromFeed, toInrPaise, toMinor, validRate } from './currency';

describe('currency', () => {
  it('converts both ways', () => {
    expect(toInrPaise(100_00, 'USD', 83.25)).toBe(8325_00);
    expect(toInrPaise(5000, 'JPY', 0.56)).toBe(2800_00);
    expect(toInrPaise(1_000, 'KWD', 270)).toBe(270_00);
    expect(toInrPaise(12345, 'INR', 99)).toBe(12345);
    expect(fromInrPaise(8325_00, 'USD', 83.25)).toBe(100_00);
    expect(fromInrPaise(1_00, 'INR', 5)).toBe(100);
    expect(() => fromInrPaise(100, 'USD', 0)).toThrow();
  });
  it('formats and reads amounts', () => {
    expect(formatMoney(125050, 'USD')).toBe('$1,250.50');
    expect(formatMoney(12_50_000_00, 'INR', { decimals: false })).toBe('₹12,50,000');
    expect(formatMoney(5000, 'JPY')).toBe('¥5,000');
    expect(formatMoney(-150, 'EUR')).toBe('-€1.50');
    expect(toMinor('1250.5', 'USD')).toBe(125050);
    expect(toMinor('7', 'JPY')).toBe(7);
    expect(toMinor('', 'USD')).toBeNull();
  });
  it('picks rates', () => {
    const r = [{ effectiveOn: '2026-12-01', rate: 83 }, { effectiveOn: '2026-12-08', rate: 84 }];
    expect(rateOn(r, new Date('2026-12-05'))?.rate).toBe(83);
    expect(rateOn(r, new Date('2026-12-09'))?.rate).toBe(84);
    expect(rateOn(r, new Date('2026-11-01'))).toBeNull();
    expect(validRate(0)).toBe(false);
    expect(validRate(83.2)).toBe(true);
    expect(ratesFromFeed({ base: 'INR', rates: { USD: 0.012, EUR: 'x', GBP: 0.0095 } }, ['USD', 'EUR', 'GBP'])).toEqual({ USD: 83.3333, GBP: 105.2632 });
  });
});
