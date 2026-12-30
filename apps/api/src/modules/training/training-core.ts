import type { Tx } from '@ubos/database';
import { traineeKey, traineeOf, trainingDone, type TrainingFor } from '@ubos/shared';
import { tenantId } from '../../common/context';
import { istDate } from '../../common/ist';
import { notify } from '../../common/notify';
import { COURSE_INCLUDE, lessonsOf, stepsOf, type FullCourse } from '../courses/course-core';

/** A day in India as the database keeps it, and back. */
export const dayIn = (day: string) => new Date(`${day}T00:00:00Z`);
export const dayOut = (d: Date | null) => d && d.toISOString().slice(0, 10);
export const dayAfter = (days: number) => dayIn(istDate(new Date(Date.now() + days * 86_400_000)));

/** Names of the staff among these learner keys, for lists that show customers. */
export async function staffNames(tx: Tx, learners: string[]): Promise<Map<string, string>> {
  const ids = [...new Set(learners.map(traineeOf).filter(Boolean) as string[])];
  return ids.length ? new Map((await tx.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((u) => [traineeKey(u.id), u.name])) : new Map();
}

export type StaffSteps = ReturnType<typeof trainingDone> & { started: boolean; lastAt: Date | null; tests: { passed: number; of: number; best: number | null } };
/** How far each of these people is in one course: its lessons, and every published test, passed once. */
export async function staffSteps(tx: Tx, c: FullCourse, userIds: string[]): Promise<(userId: string) => StaffSteps> {
  const lessons = lessonsOf(c), keys = userIds.map(traineeKey);
  const tests = (await tx.assessment.findMany({ where: { packageId: c.packageId, isPublished: true, isArchived: false, questions: { some: { isArchived: false } } }, select: { id: true } })).map((a) => a.id);
  const [steps, tries] = await Promise.all([stepsOf(tx, lessons, keys), tests.length ? tx.assessmentAttempt.findMany({ where: { assessmentId: { in: tests }, customerId: { in: keys } }, select: { assessmentId: true, customerId: true, passed: true, percent: true, startedAt: true } }) : []]);
  return (userId) => {
    const s = steps(traineeKey(userId)), mine = tries.filter((x) => x.customerId === traineeKey(userId)), pct = mine.flatMap((x) => (x.percent === null ? [] : [x.percent]));
    const passed = new Set(mine.filter((x) => x.passed).map((x) => x.assessmentId)).size, last = mine.reduce<Date | null>((m, x) => (!m || x.startedAt > m ? x.startedAt : m), s.lastAt);
    return { ...trainingDone({ done: lessons.filter((l) => s.done.has(l.id)).length, of: lessons.length }, { passed, of: tests.length }), started: s.seen.size > 0 || mine.length > 0, lastAt: last, tests: { passed, of: tests.length, best: pct.length ? Math.round(Math.max(...pct)) : null } };
  };
}

/** Writes down the day somebody finished a course. It stays, also when lessons are added later. */
export async function settle(tx: Tx, userId: string) {
  const rows = await tx.trainingPerson.findMany({ where: { userId, removedAt: null, finishedAt: null, course: { isPublished: true } }, include: { course: { include: COURSE_INCLUDE } } });
  if (!rows.length) return;
  const name = (await tx.user.findUnique({ where: { id: userId }, select: { name: true } }))?.name ?? '';
  for (const r of rows) {
    if (!(await staffSteps(tx, r.course, [userId]))(userId).finished) continue;
    if ((await tx.trainingPerson.updateMany({ where: { id: r.id, finishedAt: null }, data: { finishedAt: new Date() } })).count) await notify(tx, [r.assignedById], { type: 'reminder', title: `${name} finished the training: ${r.course.package.name}`, link: `/app/training/${r.courseId}` });
  }
}

/** The active people of a group today. */
export async function peopleIn(tx: Tx, r: { kind: string; refId: string | null }): Promise<string[]> {
  const now = new Date();
  const who = (r.kind as TrainingFor) === 'everyone' ? {} : r.kind === 'team' ? { teamId: r.refId! } : { roles: { some: { roleId: r.refId!, AND: [{ OR: [{ validFrom: null }, { validFrom: { lte: now } }] }, { OR: [{ validTo: null }, { validTo: { gte: now } }] }] } } };
  return (await tx.user.findMany({ where: { isActive: true, ...who }, select: { id: true }, take: 5_000 })).map((u) => u.id);
}

/** Gives a course to people who do not have it yet, and tells them. Whoever had it taken away gets it back only when `again` is set. */
export async function assign(tx: Tx, c: { id: string; package: { name: string } }, userIds: string[], by: string, dueOn: Date | null, again: boolean): Promise<number> {
  const known = await tx.trainingPerson.findMany({ where: { courseId: c.id, userId: { in: userIds } }, select: { userId: true, removedAt: true } }), had = new Map(known.map((k) => [k.userId, k.removedAt]));
  const fresh = userIds.filter((id) => !had.has(id)), back = again ? known.filter((k) => k.removedAt).map((k) => k.userId) : [];
  if (fresh.length) await tx.trainingPerson.createMany({ data: fresh.map((userId) => ({ tenantId: tenantId(), courseId: c.id, userId, assignedById: by, dueOn })), skipDuplicates: true });
  if (back.length) await tx.trainingPerson.updateMany({ where: { courseId: c.id, userId: { in: back } }, data: { removedAt: null, dueOn, told: 0, assignedById: by } });
  const people = [...fresh, ...back];
  await notify(tx, people, { type: 'assignment', title: `New training for you: ${c.package.name}`, body: dueOn ? `Please finish it by ${dayOut(dueOn)!.split('-').reverse().join('-')}.` : null, link: '/app/training' });
  return people.length;
}

/** Everybody who belongs to a group of this course and does not have it yet gets it. */
export async function applyRules(tx: Tx, courseId?: string): Promise<number> {
  const rules = await tx.trainingRule.findMany({ where: { course: { isPublished: true, ...(courseId ? { id: courseId } : {}) } }, include: { course: { select: { id: true, package: { select: { name: true } } } } }, orderBy: { createdAt: 'asc' } });
  let n = 0;
  for (const r of rules) n += await assign(tx, r.course, await peopleIn(tx, r), r.createdById, r.days ? dayAfter(r.days) : null, false);
  return n;
}
