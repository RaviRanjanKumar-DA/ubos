import { describe, expect, it } from 'vitest';
import { addBusinessMinutes, businessMinutesBetween, cleanWeekHours, DEFAULT_WEEK_HOURS, hoursSummary } from './business-hours';

const ist = (s: string) => new Date(`${s}+05:30`);
describe('business hours', () => {
  it('adds working minutes across evenings, Sundays and holidays', () => {
    // Fri 11 Dec 2026 18:00 IST + 120 min: 60 today, 60 on Saturday from 10:00.
    expect(addBusinessMinutes(ist('2026-12-11T18:00:00'), 120, DEFAULT_WEEK_HOURS).toISOString()).toBe(ist('2026-12-12T11:00:00').toISOString());
    // Sat 18:30 + 60: 30 on Saturday, Sunday closed, 30 on Monday.
    expect(addBusinessMinutes(ist('2026-12-12T18:30:00'), 60, DEFAULT_WEEK_HOURS).toISOString()).toBe(ist('2026-12-14T10:30:00').toISOString());
    // Before opening starts at opening; Monday a holiday moves to Tuesday.
    expect(addBusinessMinutes(ist('2026-12-14T07:00:00'), 30, DEFAULT_WEEK_HOURS, new Set(['2026-12-14'])).toISOString()).toBe(ist('2026-12-15T10:30:00').toISOString());
  });
  it('counts working minutes between moments', () => {
    expect(businessMinutesBetween(ist('2026-12-11T18:00:00'), ist('2026-12-14T11:00:00'), DEFAULT_WEEK_HOURS)).toBe(60 + 540 + 60);
    expect(businessMinutesBetween(ist('2026-12-13T09:00:00'), ist('2026-12-13T20:00:00'), DEFAULT_WEEK_HOURS)).toBe(0);
    expect(businessMinutesBetween(ist('2026-12-14T12:00:00'), ist('2026-12-14T11:00:00'), DEFAULT_WEEK_HOURS)).toBe(0);
  });
  it('checks and describes hours', () => {
    expect(() => cleanWeekHours({ 1: [[600, 500]] })).toThrow();
    expect(() => cleanWeekHours({ 1: [[600, 800], [700, 900]] })).toThrow();
    expect(() => cleanWeekHours({})).toThrow();
    expect(cleanWeekHours({ 1: [[840, 1080], [540, 780]] })['1']).toEqual([[540, 780], [840, 1080]]);
    expect(hoursSummary(DEFAULT_WEEK_HOURS)).toBe('Mon–Sat 10:00–19:00');
  });
});
