import { describe, expect, it } from 'vitest';
import { billingLines, budgetUsedPct, hoursLabel, validDay, weekDays, weekStart, workDateProblem } from './projects';

describe('dates', () => {
  it('valid days and weeks', () => {
    expect(validDay('2026-02-29')).toBe(false);
    expect(validDay('2028-02-29')).toBe(true);
    expect(weekStart('2026-12-13')).toBe('2026-12-07'); // Sunday → Monday before
    expect(weekStart('2026-12-07')).toBe('2026-12-07');
    expect(weekDays('2026-12-07')).toHaveLength(7);
    expect(weekDays('2026-12-28')[6]).toBe('2027-01-03');
  });
  it('work date window', () => {
    expect(workDateProblem('2026-12-12', '2026-12-11')).toMatch(/future/);
    expect(workDateProblem('2026-10-01', '2026-12-11')).toMatch(/older/);
    expect(workDateProblem('2026-12-01', '2026-12-11')).toBeNull();
    expect(workDateProblem('x', '2026-12-11')).toMatch(/valid/);
  });
});

describe('time', () => {
  it('labels and budget', () => {
    expect(hoursLabel(90)).toBe('1h 30m');
    expect(hoursLabel(120)).toBe('2h');
    expect(hoursLabel(15)).toBe('15m');
    expect(budgetUsedPct(600, 20)).toBe(50);
    expect(budgetUsedPct(600, null)).toBeNull();
  });
  it('billing lines group by person and rate', () => {
    const { lines, unpriced } = billingLines([
      { id: 'a', userId: 'u1', userName: 'Asha', minutes: 90, ratePaise: 100_000 },
      { id: 'b', userId: 'u1', userName: 'Asha', minutes: 30, ratePaise: 100_000 },
      { id: 'c', userId: 'u2', userName: 'Ravi', minutes: 45, ratePaise: 80_000 },
      { id: 'd', userId: 'u2', userName: 'Ravi', minutes: 45, ratePaise: 0 },
    ]);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ minutes: 120, amountPaise: 200_000, ids: ['a', 'b'] });
    expect(lines[1].amountPaise).toBe(60_000);
    expect(unpriced).toEqual(['d']);
  });
});
