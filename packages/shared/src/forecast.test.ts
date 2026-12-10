import { describe, expect, it } from 'vitest';
import { attainment, forecastPeriod, rollUpForecast } from './forecast';

describe('forecast', () => {
  it('works out months and quarters in India time, quarters named by the financial year', () => {
    const now = new Date('2026-11-30T20:00:00Z'); // 1 Dec 01:30 IST
    const m = forecastPeriod('month', 0, now);
    expect(m.label).toBe('Dec 2026');
    expect(m.from.toISOString()).toBe('2026-11-30T18:30:00.000Z');
    expect(forecastPeriod('month', 1, now).key).toBe('M2027-01');
    const q = forecastPeriod('quarter', 0, new Date('2026-11-24T06:00:00Z'));
    expect(q.label).toBe('Oct–Dec 2026 (Q3 FY26-27)');
    expect(q.key).toBe('Q2026-3');
    expect(forecastPeriod('quarter', 1, new Date('2026-11-24T06:00:00Z')).label).toBe('Jan–Mar 2027 (Q4 FY26-27)');
    expect(forecastPeriod('quarter', 2, new Date('2026-11-24T06:00:00Z')).key).toBe('Q2027-1');
  });
  it('rolls deals up: each figure includes the one before; weighted uses stage probability', () => {
    const t = rollUpForecast([
      { valuePaise: 100, probability: 100, category: null, won: true },
      { valuePaise: 200, probability: 80, category: 'commit', won: false },
      { valuePaise: 300, probability: 50, category: 'best_case', won: false },
      { valuePaise: 400, probability: 10, category: null, won: false },
      { valuePaise: 999, probability: 90, category: 'omitted', won: false },
    ]);
    expect(t).toMatchObject({ won: 100, commit: 300, bestCase: 600, pipeline: 1000, weighted: 100 + 160 + 150 + 40, wonCount: 1, commitCount: 2, bestCaseCount: 3, pipelineCount: 4 });
  });
  it('gives attainment and the gap only with a quota', () => {
    expect(attainment(75, 100)).toEqual({ percent: 75, gapPaise: 25 });
    expect(attainment(150, 100)).toEqual({ percent: 150, gapPaise: 0 });
    expect(attainment(5, null)).toBeNull();
  });
});
