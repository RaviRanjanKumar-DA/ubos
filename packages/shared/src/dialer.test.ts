import { describe, expect, it } from 'vitest';
import { abandonPct, afterAttempt, dialerHoursOk, dialerOpen, linesToDial, pickAgent } from './dialer';

const base = { ready: 2, dialing: 0, pacing: 2, answered: 0, attempts: 0, abandoned: 0, maxAbandonPct: 3 };

describe('predictive dialer', () => {
  it('dials the pacing ratio per ready caller until it has enough history', () => {
    expect(linesToDial(base)).toEqual({ lines: 4, perAgent: 2, safe: true });
    expect(linesToDial({ ...base, dialing: 3 }).lines).toBe(1);
    expect(linesToDial({ ...base, ready: 0 }).lines).toBe(0);
    expect(linesToDial({ ...base, ready: 0, answered: 10, abandoned: 5 })).toMatchObject({ lines: 0, perAgent: 1, safe: false });
  });
  it('follows the answer rate, capped by pacing and 3 lines', () => {
    expect(linesToDial({ ...base, attempts: 100, answered: 50 }).perAgent).toBe(2);
    expect(linesToDial({ ...base, attempts: 100, answered: 80 }).perAgent).toBe(1.25);
    expect(linesToDial({ ...base, pacing: 5, attempts: 100, answered: 10 }).perAgent).toBe(3);
  });
  it('falls back to one line per caller when the abandon rate reaches the limit', () => {
    const r = linesToDial({ ...base, attempts: 100, answered: 50, abandoned: 2 });
    expect(r).toEqual({ lines: 2, perAgent: 1, safe: false });
    expect(abandonPct(50, 2)).toBe(4);
    expect(abandonPct(0, 0)).toBe(0);
  });
  it('gives the call to the caller who waited longest', () => {
    const a = pickAgent([{ id: 'a', status: 'ready', since: '2026-12-16T10:05:00Z' }, { id: 'b', status: 'ready', since: '2026-12-16T10:01:00Z' }, { id: 'c', status: 'on_call', since: '2026-12-16T09:00:00Z' }]);
    expect(a?.id).toBe('b');
    expect(pickAgent([{ status: 'paused', since: new Date() }])).toBeNull();
  });
  it('keeps calling hours inside 9 AM–9 PM IST', () => {
    expect(dialerHoursOk(10, 19)).toBe(true);
    expect(dialerHoursOk(8, 19)).toBe(false);
    expect(dialerOpen(10, 19, new Date('2026-12-16T05:00:00Z'))).toBe(true);
    expect(dialerOpen(10, 19, new Date('2026-12-16T14:00:00Z'))).toBe(false);
  });
  it('retries after a missed attempt; an abandoned call keeps its attempt and comes back sooner', () => {
    const now = new Date('2026-12-16T10:00:00Z');
    expect(afterAttempt('no_answer', 0, 3, 60, now)).toEqual({ attempts: 1, status: 'pending', nextAt: new Date('2026-12-16T11:00:00Z') });
    expect(afterAttempt('busy', 2, 3, 60, now).status).toBe('done');
    expect(afterAttempt('abandoned', 1, 3, 60, now)).toEqual({ attempts: 1, status: 'pending', nextAt: new Date('2026-12-16T10:30:00Z') });
  });
});
