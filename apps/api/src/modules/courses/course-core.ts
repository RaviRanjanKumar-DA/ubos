import { lessonDay, lessonStates, traineeOf, type LessonState } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';

/** Access that works now. */
export const liveAccess = (now: Date): Prisma.CustomerAccessWhereInput => ({ status: 'active', startsAt: { lte: now }, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] });

/** The products this learner may study now: what a customer has access to, or the courses given to a member of staff (8.30). */
export async function learnerAccess(tx: Tx, learner: string, now: Date, packageId?: string): Promise<{ packageId: string; startsAt: Date; expiresAt: Date | null }[]> {
  const userId = traineeOf(learner);
  if (!userId) return tx.customerAccess.findMany({ where: { AND: [{ customerId: learner }, liveAccess(now)], ...(packageId ? { packageId } : {}) }, select: { packageId: true, startsAt: true, expiresAt: true } });
  if (!(await tx.user.count({ where: { id: userId, isActive: true } }))) return [];
  const rows = await tx.trainingPerson.findMany({ where: { userId, removedAt: null, ...(packageId ? { course: { packageId } } : {}) }, select: { startsAt: true, course: { select: { packageId: true } } } });
  return rows.map((r) => ({ packageId: r.course.packageId, startsAt: r.startsAt, expiresAt: null }));
}

export const COURSE_INCLUDE = {
  package: { select: { name: true } },
  chapters: { where: { isArchived: false }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] },
  lessons: { where: { isArchived: false }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }], include: { video: true } },
} satisfies Prisma.CourseInclude;
export type FullCourse = Prisma.CourseGetPayload<{ include: typeof COURSE_INCLUDE }>;
export type FullLesson = FullCourse['lessons'][number];

/** Why students cannot see a lesson yet, or null when it is complete. */
export function lessonGap(c: { packageId: string }, l: FullLesson): 'text' | 'file' | 'video' | 'upload' | null {
  if (l.kind === 'text') return l.body ? null : 'text';
  if (l.kind === 'file') return l.fileKey ? null : 'file';
  if (!l.video || l.video.isArchived || l.video.packageId !== c.packageId) return 'video';
  return l.video.source === 'upload' && l.video.uploadStatus !== 'ready' ? 'upload' : null;
}

/** The lessons students get, in course order (chapter by chapter). */
export function lessonsOf(c: FullCourse): FullLesson[] {
  return c.chapters.flatMap((ch) => c.lessons.filter((l) => l.chapterId === ch.id && !lessonGap(c, l)));
}

export interface Steps { done: Set<string>; seen: Set<string>; lastAt: Date | null }
/** Which lessons each of these customers opened and finished. A video lesson follows its video. */
export async function stepsOf(tx: Tx, lessons: FullLesson[], customerIds: string[]): Promise<(customerId: string) => Steps> {
  const videos = new Map<string, string[]>();
  for (const l of lessons) if (l.kind === 'video') videos.set(l.videoId!, [...(videos.get(l.videoId!) ?? []), l.id]);
  const [rows, views] = customerIds.length ? await Promise.all([
    tx.lessonProgress.findMany({ where: { customerId: { in: customerIds }, lessonId: { in: lessons.filter((l) => l.kind !== 'video').map((l) => l.id) } } }),
    tx.videoView.findMany({ where: { customerId: { in: customerIds }, videoId: { in: [...videos.keys()] } }, select: { videoId: true, customerId: true, completedAt: true, lastAt: true } }),
  ]) : [[], []];
  const by = new Map<string, Steps>();
  const mark = (customerId: string, lessonId: string, done: boolean, at: Date) => {
    const s = by.get(customerId) ?? { done: new Set<string>(), seen: new Set<string>(), lastAt: null };
    s.seen.add(lessonId);
    if (done) s.done.add(lessonId);
    if (!s.lastAt || at > s.lastAt) s.lastAt = at;
    by.set(customerId, s);
  };
  for (const r of rows) mark(r.customerId, r.lessonId, !!r.doneAt, r.doneAt ?? r.firstAt);
  for (const v of views) for (const id of videos.get(v.videoId) ?? []) mark(v.customerId, id, !!v.completedAt, v.lastAt);
  return (id) => by.get(id) ?? { done: new Set(), seen: new Set(), lastAt: null };
}

/** Day 0 for each student: the first day of their access that was not taken back (a renewal does not start the course again). */
export async function startsOf(tx: Tx, packageId: string, customerIds: string[]): Promise<Map<string, Date>> {
  const rows = await tx.customerAccess.groupBy({ by: ['customerId'], where: { packageId, customerId: { in: customerIds }, status: 'active' }, _min: { startsAt: true } });
  return new Map(rows.map((r) => [r.customerId, r._min.startsAt!]));
}

export interface StudentCourse { course: FullCourse; lessons: FullLesson[]; states: Map<string, LessonState>; steps: Steps; accessUntil: Date | null }
/** The published courses this customer can study now, with every lesson open or shut. This one place decides it, also for the video stream. */
export async function studentCourses(tx: Tx, customerId: string, only: { packageId?: string; id?: string } = {}): Promise<StudentCourse[]> {
  const now = new Date();
  const access = await learnerAccess(tx, customerId, now, only.packageId), staff = traineeOf(customerId) !== null;
  if (!access.length) return [];
  const courses = await tx.course.findMany({ where: { isPublished: true, packageId: { in: access.map((a) => a.packageId) }, ...(only.id ? { id: only.id } : {}) }, include: COURSE_INCLUDE, orderBy: { createdAt: 'asc' } });
  return Promise.all(courses.map(async (course) => {
    const lessons = lessonsOf(course);
    const [steps, starts] = await Promise.all([stepsOf(tx, lessons, [customerId]), staff ? new Map(access.filter((a) => a.packageId === course.packageId).map((a) => [customerId, a.startsAt])) : startsOf(tx, course.packageId, [customerId])]);
    const mine = steps(customerId), ends = access.filter((a) => a.packageId === course.packageId).map((a) => a.expiresAt);
    return {
      course, lessons, steps: mine, states: lessonStates(course, lessons, mine.done, mine.seen, starts.get(customerId) ?? now, now),
      accessUntil: ends.some((e) => !e) ? null : new Date(Math.max(...ends.map((e) => e!.getTime()))),
    };
  }));
}

/** Once a course is published, its videos play only through a lesson that is open for this customer. */
export async function videoIsOpen(tx: Tx, customerId: string, v: { id: string; packageId: string }): Promise<boolean> {
  if (!(await tx.course.findFirst({ where: { packageId: v.packageId, isPublished: true }, select: { id: true } }))) return traineeOf(customerId) === null;
  const [c] = await studentCourses(tx, customerId, { packageId: v.packageId });
  return !!c?.lessons.some((l) => l.videoId === v.id && c.states.get(l.id)!.open);
}

/** The lessons that opened after `from` days and up to `to` days from the student's start. */
export const openedBetween = (c: FullCourse, lessons: FullLesson[], from: number, to: number) => lessons.filter((l, i) => { const d = lessonDay(c, l, i); return d > from && d <= to; });
