import { describe, expect, it } from 'vitest';
import { pointsBalance, pointsExpiry, pointsFor, pointStep, spreadOverLines, takeFromLots, usablePoints } from './loyalty';

const now = new Date('2026-12-24T06:00:00Z');
const lot = (id: string, left: number, expiresAt: string | null = null) => ({ id, left, expiresAt });

describe('loyalty points', () => {
  it('gives whole points for money received', () => {
    expect(pointsFor(11_800_00, 1)).toBe(118);
    expect(pointsFor(199_99, 1)).toBe(1);
    expect(pointsFor(150_00, 5)).toBe(7);
    expect(pointsFor(50_00, 1)).toBe(0);
  });
  it('expires on the same day, or the last day of a shorter month', () => {
    expect(pointsExpiry(new Date('2026-08-31T10:00:00Z'), 6)!.toISOString()).toBe('2027-02-28T10:00:00.000Z');
    expect(pointsExpiry(now, 12)!.toISOString()).toBe('2027-12-24T06:00:00.000Z');
    expect(pointsExpiry(now, null)).toBeNull();
  });
  it('leaves expired points out and counts what is owed', () => {
    expect(pointsBalance([lot('a', 50, '2026-12-01T00:00:00Z'), lot('b', 30, '2027-01-01T00:00:00Z'), lot('c', -10), lot('d', 5)], now)).toBe(25);
  });
  it('uses the points that expire soonest first', () => {
    const lots = [lot('never', 100), lot('late', 20, '2027-06-01T00:00:00Z'), lot('soon', 10, '2027-01-01T00:00:00Z'), lot('gone', 99, '2026-01-01T00:00:00Z')];
    expect(takeFromLots(lots, 40, now)).toEqual({ take: [{ id: 'soon', points: 10 }, { id: 'late', points: 20 }, { id: 'never', points: 10 }], short: 0 });
    expect(takeFromLots(lots, 500, now).short).toBe(370);
  });
  it('takes a cancelled payment’s own points back first, even expired ones', () => {
    expect(takeFromLots([lot('soon', 10, '2027-01-01T00:00:00Z'), lot('gone', 5, '2026-01-01T00:00:00Z')], 8, now, 'gone')).toEqual({ take: [{ id: 'gone', points: 5 }, { id: 'soon', points: 3 }], short: 0 });
  });
  it('limits points to the due, the share of the invoice and the lines', () => {
    const rules = { earnPer100: 1, valuePaise: 100, minRedeem: 50, maxPct: 20 };
    const inv = { balance: 1000, duePaise: 1000_00, totalPaise: 1000_00, usedPaise: 0, leftPaise: 847_00 };
    expect(usablePoints(rules, inv)).toBe(200);
    expect(usablePoints(rules, { ...inv, usedPaise: 120_00 })).toBe(80);
    expect(usablePoints(rules, { ...inv, usedPaise: 160_00 })).toBe(0); // 40 left is under the smallest use
    expect(usablePoints(rules, { ...inv, duePaise: 75_50 })).toBe(75);
    expect(usablePoints(rules, { ...inv, balance: -5 })).toBe(0);
    expect(usablePoints({ ...rules, maxPct: 100 }, inv)).toBe(847);
  });
  it('keeps the value in whole rupees', () => {
    expect([100, 50, 25, 10, 30, 250].map(pointStep)).toEqual([1, 2, 4, 10, 10, 2]);
    expect(usablePoints({ earnPer100: 1, valuePaise: 25, minRedeem: 1, maxPct: 100 }, { balance: 103, duePaise: 900_00, totalPaise: 900_00, usedPaise: 0, leftPaise: 900_00 })).toBe(100);
  });
  it('spreads the value over the lines', () => {
    expect(spreadOverLines([{ id: 'a', leftPaise: 0 }, { id: 'b', leftPaise: 70 }, { id: 'c', leftPaise: 90 }], 100)).toEqual([{ itemId: 'b', taxablePaise: 70 }, { itemId: 'c', taxablePaise: 30 }]);
  });
});
