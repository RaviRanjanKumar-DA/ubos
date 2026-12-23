import { describe, expect, it } from 'vitest';
import { callMinutes, istMonthStart, minutesUsedUp, numberKey } from './managed-calling';

describe('managed calling', () => {
  it('recognises one number in every way it is written', () => {
    for (const n of ['01204567890', '+91 120 456 7890', '911204567890', '1204567890', '0091-1204567890']) expect(numberKey(n)).toBe('1204567890');
    expect(numberKey('1800 123 4567')).toBe('18001234567');
    expect(numberKey('9198765432')).toBe('9198765432'); // a mobile that starts with 91 keeps its digits
    for (const n of ['', null, undefined, '123', 'abc', '1'.repeat(20)]) expect(numberKey(n)).toBeNull();
  });
  it('starts the month at midnight in India', () => {
    expect(istMonthStart(new Date('2026-12-22T10:00:00Z')).toISOString()).toBe('2026-11-30T18:30:00.000Z');
    expect(istMonthStart(new Date('2026-12-31T19:00:00Z')).toISOString()).toBe('2026-12-31T18:30:00.000Z');
  });
  it('counts started minutes and applies the limit', () => {
    expect([0, 1, 60, 61].map(callMinutes)).toEqual([0, 1, 1, 2]);
    expect([minutesUsedUp(5, null), minutesUsedUp(4, 5), minutesUsedUp(5, 5), minutesUsedUp(0, 0)]).toEqual([false, false, true, true]);
  });
});
