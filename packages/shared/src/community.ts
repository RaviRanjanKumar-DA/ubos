/** Community (8.31): a place where the customers of a business talk, keep a streak and take part in challenges. */
export const COMMUNITY = { textMax: 5000, commentMax: 2000, photoBytes: 8 * 1024 * 1024, page: 20, board: 20, hideAfterReports: 3, maxDays: 365, nameMax: 40 } as const;

/** What brings points, and how often a day: talking a lot must not beat learning. Ref is what it was for, so nothing counts twice. */
export const COMMUNITY_POINTS = {
  lesson: { points: 10, perDay: 10 },
  test: { points: 20, perDay: 5 },
  checkin: { points: 5, perDay: 5 },
  challenge: { points: 50, perDay: 5 },
  post: { points: 5, perDay: 2 },
  comment: { points: 2, perDay: 5 },
  like: { points: 1, perDay: 10 },
} as const;
export type CommunityPointKind = keyof typeof COMMUNITY_POINTS;

/** Days are days in India, YYYY-MM-DD. */
export const dayPlus = (day: string, n: number) => new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10);

export interface Streak { days: number; best: number; lastDay: string | null }
/** The streak after something was done today. */
export function streakAfter(s: Streak, today: string): Streak {
  if (s.lastDay && s.lastDay >= today) return s;
  const days = s.lastDay === dayPlus(today, -1) ? s.days + 1 : 1;
  return { days, best: Math.max(s.best, days), lastDay: today };
}
/** What to show now: a streak still stands until the end of the day after. */
export const streakNow = (s: Streak, today: string) => (s.lastDay && s.lastDay >= dayPlus(today, -1) ? s.days : 0);

export const BOARD_PERIODS = { week: 'This week', month: 'This month', all: 'All time' } as const;
export type BoardPeriod = keyof typeof BOARD_PERIODS;
/** The first day that counts; weeks begin on Monday. */
export function boardFrom(p: BoardPeriod, today: string): string | null {
  if (p === 'all') return null;
  return p === 'month' ? `${today.slice(0, 8)}01` : dayPlus(today, -((new Date(today).getUTCDay() + 6) % 7));
}

export const challengeEnd = (c: { startsOn: string; days: number }) => dayPlus(c.startsOn, c.days - 1);
export function challengeState(c: { startsOn: string; days: number; closed: boolean }, today: string): 'soon' | 'running' | 'over' {
  if (c.closed || challengeEnd(c) < today) return 'over';
  return c.startsOn > today ? 'soon' : 'running';
}

/** How others see a member at first: the first name and one letter, never the full name. */
export function memberName(name: string): string {
  const w = name.trim().split(/\s+/).filter(Boolean);
  return ((w.length > 1 ? `${w[0]} ${[...w[w.length - 1]][0].toUpperCase()}.` : w[0]) || 'Member').slice(0, COMMUNITY.nameMax);
}
/** A chosen name must be no contact and no address, so that nobody advertises with it. */
export const memberNameFits = (n: string) => n.trim().length >= 2 && n.trim().length <= COMMUNITY.nameMax && !/[@/<>]|\d{5,}|www\.|\.(com|in|org|net)\b/i.test(n);

/**
 * A photo taken with a phone carries the place where it was taken. Everything but the picture itself is cut out of the
 * JPEG before others see it. Null when it is no JPEG that can be read.
 */
export function bareJpeg(b: Uint8Array): Uint8Array | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  const parts = [b.subarray(0, 2)];
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1];
    if (m === 0xff) { i++; continue; }
    // The picture begins here. What stands behind its end (a second picture, a film) is dropped.
    if (m === 0xda) {
      for (let e = b.length - 2; e > i; e--) if (b[e] === 0xff && b[e + 1] === 0xd9) { parts.push(b.subarray(i, firstEnd(b, i, e))); const n = parts.reduce((s, p) => s + p.length, 0), out = new Uint8Array(n); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; }
      return null;
    }
    const len = (b[i + 2] << 8) | b[i + 3], end = i + 2 + len;
    if (len < 2 || end > b.length) return null;
    // APP1 to APP15 and comments hold place, camera and notes. APP2 (colours) and APP14 (how colours are stored) are needed.
    if (!((m >= 0xe1 && m <= 0xef && m !== 0xe2 && m !== 0xee) || m === 0xfe)) parts.push(b.subarray(i, end));
    i = end;
  }
  return null;
}
/** Where the picture that starts at `from` ends: the first end mark that a new picture follows, else the last one. */
function firstEnd(b: Uint8Array, from: number, last: number): number {
  for (let e = from; e < last; e++) if (b[e] === 0xff && b[e + 1] === 0xd9) return e + 2;
  return last + 2;
}
