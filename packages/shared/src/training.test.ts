import { describe, expect, it } from 'vitest';
import { traineeKey, traineeOf, trainingDone, trainingReminder, trainingState } from './training';

describe('staff training', () => {
  it('keeps staff and customers apart', () => {
    expect(traineeOf(traineeKey('u1'))).toBe('u1');
    expect(traineeOf('0b1f9a52-0000-4000-8000-000000000000')).toBeNull();
    expect(traineeKey('u1').startsWith('staff:')).toBe(false);
  });
  it('is late only after the last day', () => {
    const p = { finished: false, started: false, dueOn: '2026-12-30' };
    expect(trainingState(p, '2026-12-30')).toBe('new');
    expect(trainingState({ ...p, started: true }, '2026-12-30')).toBe('started');
    expect(trainingState(p, '2026-12-31')).toBe('late');
    expect(trainingState({ ...p, finished: true }, '2027-01-31')).toBe('done');
    expect(trainingState({ ...p, dueOn: null }, '2027-01-31')).toBe('new');
  });
  it('counts lessons and passed tests, and never rounds up to 100', () => {
    expect(trainingDone({ done: 3, of: 3 }, { passed: 0, of: 1 })).toEqual({ done: 3, of: 4, percent: 75, finished: false });
    expect(trainingDone({ done: 299, of: 300 }, { passed: 0, of: 0 }).percent).toBe(99);
    expect(trainingDone({ done: 0, of: 0 }, { passed: 0, of: 0 }).finished).toBe(false);
  });
  it('reminds once before the day and once after it', () => {
    expect(trainingReminder(null, 0, '2026-12-29')).toBe(0);
    expect(trainingReminder('2027-01-02', 0, '2026-12-29')).toBe(0);
    expect(trainingReminder('2027-01-01', 0, '2026-12-29')).toBe(1);
    expect(trainingReminder('2027-01-01', 1, '2027-01-01')).toBe(0);
    expect(trainingReminder('2027-01-01', 1, '2027-01-02')).toBe(2);
    expect(trainingReminder('2027-01-01', 0, '2027-01-05')).toBe(2);
    expect(trainingReminder('2027-01-01', 2, '2027-01-05')).toBe(0);
  });
});
