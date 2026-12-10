import { describe, expect, it } from 'vitest';
import { winChance, type WinFacts } from './ai';

const base: WinFacts = { stageProb: 40, isWon: false, isLost: false, sourceWinRate: null, daysOpen: 10, daysSinceActivity: 2, openFollowUp: true, overdueFollowUp: false, answeredCalls: 1, customerReplied: false, expectedClosePassed: false, hasMobile: true };

describe('winChance', () => {
  it('won and lost are certain', () => {
    expect(winChance({ ...base, isWon: true }).percent).toBe(100);
    expect(winChance({ ...base, isLost: true }).percent).toBe(0);
  });
  it('recent work and conversations lift the stage chance; neglect lowers it', () => {
    const good = winChance(base).percent;
    const cold = winChance({ ...base, daysSinceActivity: 45, openFollowUp: false, answeredCalls: 0 }).percent;
    expect(good).toBeGreaterThan(40);
    expect(cold).toBeLessThan(20);
    expect(winChance({ ...base, daysSinceActivity: 45 }).factors.some((f) => f.effect === 'down' && /45 days/.test(f.text))).toBe(true);
  });
  it('the source history pulls the chance toward it', () => {
    expect(winChance({ ...base, sourceWinRate: 0.9 }).percent).toBeGreaterThan(winChance(base).percent);
    expect(winChance({ ...base, sourceWinRate: 0.05 }).percent).toBeLessThan(winChance(base).percent);
  });
  it('picks one next best action', () => {
    expect(winChance({ ...base, overdueFollowUp: true }).nextAction).toMatch(/overdue/);
    expect(winChance({ ...base, answeredCalls: 0 }).nextAction).toMatch(/^Call/);
    expect(winChance({ ...base, openFollowUp: false }).nextAction).toMatch(/Plan/);
  });
});
