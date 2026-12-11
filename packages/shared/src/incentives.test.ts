import { describe, expect, it } from 'vitest';
import { incentiveFor, monthRange, planProblems, type IncentivePlanCalc } from './incentives';

const R = (n: number) => n * 100;
const slabs = [
  { fromPct: 0, rateBp: 0, perUnitPaise: 0, bonusPaise: 0 },
  { fromPct: 80, rateBp: 100, perUnitPaise: 0, bonusPaise: 0 },
  { fromPct: 100, rateBp: 200, perUnitPaise: 0, bonusPaise: R(1000) },
];
const whole: IncentivePlanCalc = { metric: 'won_value', mode: 'whole', slabs, capPaise: null };

describe('incentives', () => {
  it('whole mode: highest slab reached pays on everything', () => {
    expect(incentiveFor(whole, R(70000), R(100000)).amountPaise).toBe(0);
    expect(incentiveFor(whole, R(90000), R(100000)).amountPaise).toBe(R(900));
    const r = incentiveFor(whole, R(120000), R(100000));
    expect(r.achievementPct).toBe(120);
    expect(r.amountPaise).toBe(R(2400 + 1000));
  });
  it('step mode pays each band at its rate, cap applies', () => {
    const step = { ...whole, mode: 'step' as const };
    // 0-80k: 0, 80-100k: 1% of 20k = 200, 100-120k: 2% of 20k = 400 + 1000 bonus
    expect(incentiveFor(step, R(120000), R(100000)).amountPaise).toBe(R(200 + 400 + 1000));
    const capped = incentiveFor({ ...step, capPaise: R(1000) }, R(120000), R(100000));
    expect(capped.capped).toBe(true);
    expect(capped.amountPaise).toBe(R(1000));
  });
  it('count plans pay per deal; no target uses the first slab', () => {
    const count: IncentivePlanCalc = { metric: 'won_count', mode: 'whole', slabs: [{ fromPct: 0, rateBp: 0, perUnitPaise: R(500), bonusPaise: 0 }], capPaise: null };
    expect(incentiveFor(count, 7, 0)).toMatchObject({ achievementPct: null, amountPaise: R(3500) });
  });
  it('plan checks and month range', () => {
    expect(planProblems({ ...whole, slabs: [{ ...slabs[1] }] })).toContain('The first slab must start at 0%');
    expect(planProblems({ ...whole, slabs: [slabs[0], slabs[2], slabs[1]] })).toContain('Slabs must go up in achievement %');
    expect(planProblems(whole)).toEqual([]);
    expect(monthRange('2026-12').to.toISOString()).toBe('2026-12-31T18:30:00.000Z');
  });
});
