import { describe, expect, it } from 'vitest';
import { isOpen, ivrProblem, pickAgents } from './ivr';

describe('IVR', () => {
  it('checks hours, holidays and the menu', () => {
    expect(ivrProblem({ hours: [{ day: 1, open: '09:30', close: '19:00' }], holidays: ['2026-11-08'], menu: [{ digit: '1', label: 'Sales', action: 'queue' }] })).toBeNull();
    expect(ivrProblem({ hours: [{ day: 1, open: '19:00', close: '09:00' }], holidays: [], menu: [] })).toMatch(/after opening/);
    expect(ivrProblem({ hours: [], holidays: [], menu: [{ digit: '1', label: 'A', action: 'queue' }, { digit: '1', label: 'B', action: 'queue' }] })).toMatch(/twice/);
    expect(ivrProblem({ hours: [], holidays: [], menu: [{ digit: '2', label: 'Boss', action: 'person' }] })).toMatch(/person/);
  });
  it('knows when the office is open (India time) and closes on holidays', () => {
    const hours = [{ day: 1, open: '09:30', close: '19:00' }];
    expect(isOpen(hours, [], new Date('2026-11-30T05:00:00Z'))).toBe(true); // Monday 10:30 IST
    expect(isOpen(hours, [], new Date('2026-11-30T14:00:00Z'))).toBe(false); // Monday 19:30 IST
    expect(isOpen(hours, [], new Date('2026-11-29T05:00:00Z'))).toBe(false); // Sunday
    expect(isOpen(hours, ['2026-11-30'], new Date('2026-11-30T05:00:00Z'))).toBe(false); // holiday
    expect(isOpen([], [], new Date())).toBe(true);
  });
  it('picks who to ring: owner first, in turn, skipping people away', () => {
    const team = ['a', 'b', 'c'];
    const free = (id: string) => id !== 'b';
    expect(pickAgents('owner_first', team, free, 'c', 0)).toEqual({ order: ['c', 'a'], cursor: 0 });
    expect(pickAgents('owner_first', team, free, 'b', 0)).toEqual({ order: ['a', 'c'], cursor: 1 });
    expect(pickAgents('round_robin', team, () => true, null, 1)).toEqual({ order: ['b', 'c', 'a'], cursor: 2 });
    expect(pickAgents('round_robin', team, () => true, null, 3)).toEqual({ order: ['a', 'b', 'c'], cursor: 1 });
    expect(pickAgents('ring_all', team, free, null, 5)).toEqual({ order: ['c', 'a'], cursor: 5 });
    expect(pickAgents('round_robin', team, () => false, null, 0)).toEqual({ order: [], cursor: 0 });
  });
});
