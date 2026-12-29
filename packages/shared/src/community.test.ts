import { describe, expect, it } from 'vitest';
import { bareJpeg, boardFrom, challengeState, memberName, memberNameFits, streakAfter, streakNow } from './community';

describe('community', () => {
  it('keeps a streak from day to day', () => {
    let s = streakAfter({ days: 0, best: 0, lastDay: null }, '2026-12-30');
    expect(s.days).toBe(1);
    s = streakAfter(streakAfter(s, '2026-12-31'), '2026-12-31');
    s = streakAfter(s, '2027-01-01');
    expect(s).toEqual({ days: 3, best: 3, lastDay: '2027-01-01' });
    expect(streakNow(s, '2027-01-02')).toBe(3);
    expect(streakNow(s, '2027-01-03')).toBe(0);
    expect(streakAfter(s, '2027-01-04')).toEqual({ days: 1, best: 3, lastDay: '2027-01-04' });
  });
  it('knows where the week and the month begin', () => {
    expect(boardFrom('week', '2026-12-29')).toBe('2026-12-28');
    expect(boardFrom('week', '2027-01-03')).toBe('2026-12-28');
    expect(boardFrom('week', '2026-12-28')).toBe('2026-12-28');
    expect(boardFrom('month', '2026-12-29')).toBe('2026-12-01');
    expect(boardFrom('all', '2026-12-29')).toBeNull();
  });
  it('a challenge runs from its first to its last day', () => {
    const c = { startsOn: '2026-12-29', days: 7, closed: false };
    expect(['2026-12-28', '2026-12-29', '2027-01-04', '2027-01-05'].map((d) => challengeState(c, d))).toEqual(['soon', 'running', 'running', 'over']);
    expect(challengeState({ ...c, closed: true }, '2026-12-30')).toBe('over');
  });
  it('never shows a full name by itself and refuses contacts as a name', () => {
    expect(memberName('Riya Sharma')).toBe('Riya S.');
    expect(memberName(' Kabir ')).toBe('Kabir');
    expect(memberName('रिया शर्मा')).toBe('रिया श.');
    expect(memberName('')).toBe('Member');
    expect(['Riya', 'Yoga fan 21'].every(memberNameFits)).toBe(true);
    expect(['x', 'me@x.in', 'call 9876543210', 'shop.com', '<b>'].some(memberNameFits)).toBe(false);
  });
  it('cuts the place and notes out of a photo and keeps the picture', () => {
    const seg = (m: number, text: string) => [0xff, m, 0, text.length + 2, ...Buffer.from(text)];
    const scan = [0xff, 0xda, 0, 2, 1, 2, 0xff, 0, 3, 0xff, 0xd9];
    const out = Buffer.from(bareJpeg(new Uint8Array([0xff, 0xd8, ...seg(0xe0, 'JFIF'), ...seg(0xe1, 'GPS-HOME'), ...seg(0xfe, 'NOTE'), ...seg(0xdb, 'TABLE'), ...scan, ...Buffer.from('HIDDEN FILM')]))!).toString('latin1');
    expect(out).toContain('JFIF'); expect(out).toContain('TABLE');
    expect(/GPS|NOTE|HIDDEN/.test(out)).toBe(false);
    expect(out.endsWith('\xff\xd9')).toBe(true);
    expect(bareJpeg(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull();
    expect(bareJpeg(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff, 1]))).toBeNull();
  });
});
