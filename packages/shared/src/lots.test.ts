import { describe, expect, it } from 'vitest';
import { freshness, lotProblem, pickLots, readSerials } from './lots';

const today = '2026-12-24';
const have = [{ lotId: 'late', qty: 5, expiresOn: '2027-06-01' }, { lotId: 'old', qty: 4, expiresOn: '2026-12-01' }, { lotId: 'next', qty: 3, expiresOn: '2027-01-05' }, { lotId: 'open', qty: 2, expiresOn: null }];

describe('batches and serial numbers', () => {
  it('knows what is nearly over', () => {
    expect([freshness(null, today), freshness('2026-12-23', today), freshness(today, today), freshness('2027-01-23', today), freshness('2027-01-24', today), freshness('2027-01-24', today, 60)]).toEqual(['none', 'expired', 'soon', 'soon', 'fresh', 'soon']);
  });
  it('sends what ends first, never what has ended', () => {
    expect(pickLots(have, 1, 4, { today, expiredToo: false })).toEqual({ take: [{ lotId: 'next', qty: 3 }, { lotId: 'late', qty: 1 }], loose: 0, short: 0 });
    expect(pickLots(have, 1, 12, { today, expiredToo: false })).toMatchObject({ loose: 1, short: 1 });
  });
  it('lets expired goods go back, and the goods of one bill first', () => {
    expect(pickLots(have, 0, 5, { today, expiredToo: true }).take).toEqual([{ lotId: 'old', qty: 4 }, { lotId: 'next', qty: 1 }]);
    expect(pickLots(have, 0, 2, { today, expiredToo: true, first: ['late'] }).take).toEqual([{ lotId: 'late', qty: 2 }]);
  });
  it('checks what was typed', () => {
    expect(lotProblem('batch', [{ code: 'a', qty: 3 }], 2)).toBe('TOO_MANY');
    expect(lotProblem('batch', [{ code: 'a1', qty: 1 }, { code: ' A1 ', qty: 1 }], 2)).toBe('TWICE');
    expect(lotProblem('serial', [{ code: 'x', qty: 2 }], 2)).toBe('SERIAL_QTY');
    expect(lotProblem('batch', [{ code: 'x', qty: 2, mfgOn: '2026-02-01', expiresOn: '2026-01-01' }], 2)).toBe('DATES');
    expect(lotProblem('batch', [{ code: 'x', qty: 1 }], 2)).toBeNull();
    expect(readSerials(' sn1\nSN2, sn2\t\tsn3\r\n')).toEqual(['SN1', 'SN2', 'SN3']);
  });
});
