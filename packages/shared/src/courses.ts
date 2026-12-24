// Course builder (8.11): when a lesson opens for one student, and how far they are. Pure, so the server, the portal and the
// editor all agree. A course belongs to a product; whoever has access to the product is a student.

export const COURSE_LIMITS = { chapters: 60, lessons: 400, textMax: 30_000, fileBytes: 20 * 1024 * 1024 } as const;
export const LESSON_KINDS = { video: 'Video', text: 'Text', file: 'PDF or picture' } as const;
export type LessonKind = keyof typeof LESSON_KINDS;
export const COURSE_PACES = { all: 'Everything at once', steady: 'A few lessons at a time', days: 'On the day I set for each lesson' } as const;
export type CoursePace = keyof typeof COURSE_PACES;

export interface PaceRules { pace: string; paceCount: number; paceEvery: number; inOrder: boolean }
export interface PacedLesson { id: string; openDay: number | null }

/** How many days after the start a lesson opens. `index` is its place in the whole course, from 0. */
export function lessonDay(r: PaceRules, l: PacedLesson, index: number): number {
  if (r.pace === 'steady') return Math.floor(index / Math.max(1, r.paceCount)) * Math.max(1, r.paceEvery);
  return r.pace === 'days' ? Math.max(0, l.openDay ?? 0) : 0;
}

const DAY = 86_400_000, IST = 5.5 * 3_600_000;
/** Midnight in India that many days after the day of `start` (day 0 is the start itself). */
export const opensAt = (start: Date, day: number): Date => (day <= 0 ? start : new Date(Math.floor((start.getTime() + IST) / DAY + day) * DAY - IST));
/** Whole days in India between two moments. */
export const daysSince = (start: Date, now: Date): number => Math.floor((now.getTime() + IST) / DAY) - Math.floor((start.getTime() + IST) / DAY);

export type LessonState = { open: true; done: boolean } | { open: false; done: false; opensAt: Date | null; needs: string | null };
/**
 * Every lesson for one student, in order. A lesson they opened before (`seen`) stays open, also when lessons are moved or added later.
 * `needs` is the lesson to finish first; `opensAt` is the day it opens.
 */
export function lessonStates(r: PaceRules, lessons: PacedLesson[], done: ReadonlySet<string>, seen: ReadonlySet<string>, start: Date, now: Date): Map<string, LessonState> {
  const out = new Map<string, LessonState>();
  let waiting: string | null = null;
  lessons.forEach((l, i) => {
    const at = opensAt(start, lessonDay(r, l, i));
    if (done.has(l.id)) out.set(l.id, { open: true, done: true });
    else if (seen.has(l.id)) out.set(l.id, { open: true, done: false });
    else if (at > now) out.set(l.id, { open: false, done: false, opensAt: at, needs: null });
    else if (r.inOrder && waiting) out.set(l.id, { open: false, done: false, opensAt: null, needs: waiting });
    else out.set(l.id, { open: true, done: false });
    if (!done.has(l.id)) waiting ??= l.id;
  });
  return out;
}

export function courseDone(lessonIds: string[], done: ReadonlySet<string>) {
  const n = lessonIds.filter((id) => done.has(id)).length;
  return { done: n, of: lessonIds.length, percent: lessonIds.length ? Math.round((n / lessonIds.length) * 100) : 0, finished: lessonIds.length > 0 && n === lessonIds.length };
}
/** The last day anything opens, so the owner sees how long the course runs. */
export const courseDays = (r: PaceRules, lessons: PacedLesson[]) => lessons.reduce((m, l, i) => Math.max(m, lessonDay(r, l, i)), 0);

/** Splits lesson text into plain pieces and https links. The page draws them, never as HTML. */
export function textPieces(text: string): { text: string; href?: string }[] {
  return text.split(/(https:\/\/[^\s<>"']+[^\s<>"'.,!?;:)\]।])/g).filter(Boolean).map((p) => (/^https:\/\//.test(p) ? { text: p, href: p } : { text: p }));
}
