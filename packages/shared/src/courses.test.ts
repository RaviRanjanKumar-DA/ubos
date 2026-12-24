import { describe, expect, it } from 'vitest';
import { courseDays, courseDone, daysSince, lessonDay, lessonStates, opensAt, textPieces } from './courses';

const L = (n: number, day: number | null = null) => Array.from({ length: n }, (_, i) => ({ id: `l${i}`, openDay: day }));
const rules = (x = {}) => ({ pace: 'all', paceCount: 1, paceEvery: 1, inOrder: false, ...x });
const start = new Date('2026-12-24T18:00:00+05:30');
const at = (s: string) => new Date(`${s}+05:30`);

describe('courses', () => {
  it('opens on days in India, whatever hour the student joined', () => {
    expect(opensAt(start, 0)).toEqual(start);
    expect(opensAt(start, 1).toISOString()).toBe(at('2026-12-25T00:00:00').toISOString());
    expect(opensAt(at('2026-12-24T00:30:00'), 1).toISOString()).toBe(at('2026-12-25T00:00:00').toISOString());
    expect(daysSince(start, at('2026-12-24T23:59:00'))).toBe(0);
    expect(daysSince(start, at('2026-12-26T00:00:00'))).toBe(2);
  });
  it('counts the day of each lesson', () => {
    const r = rules({ pace: 'steady', paceCount: 2, paceEvery: 3 });
    expect(L(5).map((l, i) => lessonDay(r, l, i))).toEqual([0, 0, 3, 3, 6]);
    expect(courseDays(r, L(5))).toBe(6);
    expect(lessonDay(rules({ pace: 'days' }), { id: 'a', openDay: 7 }, 0)).toBe(7);
    expect(lessonDay(rules({ pace: 'days' }), { id: 'a', openDay: null }, 4)).toBe(0);
    expect(lessonDay(rules(), { id: 'a', openDay: 7 }, 4)).toBe(0);
  });
  it('shuts what is not due and says when it opens', () => {
    const s = lessonStates(rules({ pace: 'steady' }), L(3), new Set(), new Set(), start, at('2026-12-25T08:00:00'));
    expect([...s.values()].map((x) => x.open)).toEqual([true, true, false]);
    const last = s.get('l2')!;
    expect(!last.open && last.opensAt?.toISOString()).toBe(at('2026-12-26T00:00:00').toISOString());
  });
  it('one after the other: the next opens when the one before is finished', () => {
    const r = rules({ inOrder: true });
    expect([...lessonStates(r, L(3), new Set(), new Set(), start, start).values()].map((x) => x.open)).toEqual([true, false, false]);
    const two = lessonStates(r, L(3), new Set(['l0']), new Set(), start, start);
    expect([...two.values()].map((x) => x.open)).toEqual([true, true, false]);
    const l2 = two.get('l2')!;
    expect(!l2.open && l2.needs).toBe('l1');
  });
  it('never shuts a lesson that was finished or opened', () => {
    expect(lessonStates(rules({ pace: 'days', inOrder: true }), [{ id: 'a', openDay: 0 }, { id: 'b', openDay: 30 }], new Set(['b']), new Set(), start, start).get('b')).toEqual({ open: true, done: true });
    expect(lessonStates(rules({ pace: 'days' }), [{ id: 'b', openDay: 30 }], new Set(), new Set(['b']), start, start).get('b')).toEqual({ open: true, done: false });
  });
  it('adds up progress', () => {
    expect(courseDone(['a', 'b', 'c'], new Set(['a', 'x']))).toEqual({ done: 1, of: 3, percent: 33, finished: false });
    expect(courseDone([], new Set()).finished).toBe(false);
  });
  it('finds only https links in text', () => {
    expect(textPieces('See https://a.in/x. Then javascript:alert(1)')).toEqual([{ text: 'See ' }, { text: 'https://a.in/x', href: 'https://a.in/x' }, { text: '. Then javascript:alert(1)' }]);
  });
});
