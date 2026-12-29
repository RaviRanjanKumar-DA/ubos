import type { Request, Response } from 'express';
import { z } from 'zod';
import { traineeKey, TRAINING, TRAINING_FOR, trainingState, type TrainingFor } from '@ubos/shared';
import type { Tx } from '@ubos/database';
import { auth, ctx, tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { parse } from '../../common/errors';
import { istDate } from '../../common/ist';
import { notify } from '../../common/notify';
import { rateLimit } from '../../common/rate-limit';
import { storage } from '../../common/storage';
import { BadRequestException, ConflictException, NotFoundException } from '../../http/exceptions';
import { controller, param, query } from '../../http/router';
import * as tests from '../assessments/assessment-core';
import { COURSE_INCLUDE, lessonsOf, type FullCourse } from '../courses/course-core';
import { sendLessonFile } from '../courses/courses.controller';
import { finishLesson, myCourses, openLesson, playVideo, Progress, readLesson, videoProgress } from '../courses/learn';
import { applyRules, assign, dayIn, dayOut, peopleIn, settle, staffSteps } from './training-core';

const uuid = z.string().uuid(), Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(d)), 'Choose a day').nullable();
const New = z.object({ name: z.string().trim().min(2).max(160), about: z.string().trim().max(3000).default('') }).strict();
const People = z.object({ userIds: z.array(uuid).min(1, 'Choose at least one person').max(TRAINING.people), dueOn: Day.default(null) }).strict();
const Rules = z.object({ rules: z.array(z.object({ kind: z.enum(Object.keys(TRAINING_FOR) as [TrainingFor]), refId: uuid.nullable().default(null), days: z.number().int().min(1).max(TRAINING.maxDays).nullable().default(null) }).strict()).max(TRAINING.rules) }).strict();

/** What a member of staff studies (8.30). Same addresses below /my as in the customer portal, so both use the same screens. */
export class MyTrainingController {
  constructor(private db: DbService) {}

  private study<T>(fn: (tx: Tx, me: string) => Promise<T>) { return this.db.tenant((tx) => fn(tx, traineeKey(auth().userId))); }
  /** After a step that may have been the last one. */
  private async settled<T>(tx: Tx, r: T, maybe = true) { if (maybe) await settle(tx, auth().userId); return r; }

  courses() {
    const userId = auth().userId, today = istDate(new Date());
    return this.study(async (tx, me) => {
      const [courses, rows] = [await myCourses(tx, me), await tx.trainingPerson.findMany({ where: { userId, removedAt: null, course: { isPublished: true } }, include: { course: { include: COURSE_INCLUDE } } })];
      return Promise.all(courses.map(async (c) => {
        const r = rows.find((x) => x.courseId === c.id)!, s = (await staffSteps(tx, r.course, [userId]))(userId), dueOn = dayOut(r.dueOn);
        // The number on the page counts the tests too; "finished" is the day that was written down.
        return { ...c, done: s.done, of: s.of, percent: r.finishedAt ? 100 : s.percent, finished: !!r.finishedAt, dueOn, finishedAt: r.finishedAt, state: trainingState({ finished: !!r.finishedAt, dueOn, started: s.started }, today) };
      }));
    });
  }
  lesson(id: string, lessonId: string) { return this.study((tx, me) => readLesson(tx, me, id, lessonId)); }
  finish(id: string, lessonId: string) { return this.study(async (tx, me) => this.settled(tx, await finishLesson(tx, me, id, lessonId))); }
  async lessonFile(id: string, lessonId: string, res: Response) { return sendLessonFile(res, await this.study((tx, me) => openLesson(tx, me, id, lessonId))); }
  play(id: string, req: Request, res: Response) { return this.study((tx, me) => playVideo(tx, me, ctx().tenant!.slug, id, req, res)); }
  progress(id: string, body: unknown, req: Request) {
    const input = parse(Progress, body);
    return this.study(async (tx, me) => { const r = await videoProgress(tx, me, id, input, req); return this.settled(tx, r, r.completed); });
  }

  tests() { return this.study((tx, me) => tests.studentTests(tx, me)); }
  start(id: string) { return this.study((tx, me) => tests.startTry(tx, me, id)); }
  paper(id: string) { return this.study((tx, me) => tests.studentPaper(tx, me, id)); }
  answer(id: string, questionId: string, body: unknown) { const a = parse(tests.parseAnswer, body); return this.study((tx, me) => tests.saveAnswer(tx, me, id, questionId, a)); }
  handIn(id: string) { return this.study(async (tx, me) => this.settled(tx, await tests.handIn(tx, me, id))); }
  async addFile(id: string, questionId: string, name: string | undefined, req: Request) {
    await this.study((tx, me) => { rateLimit(`training-test-file:${me}`, 30); return tests.canAddFile(tx, me, id, questionId); });
    const f = await tests.takeFile(req, name);
    return this.study((tx, me) => tests.addFile(tx, me, id, questionId, f));
  }
  async dropFile(id: string, fileId: string) { await storage.remove(await this.study((tx, me) => tests.dropFile(tx, me, id, fileId))).catch(() => undefined); return { ok: true }; }
  async file(id: string, fileId: string, res: Response) { return tests.sendFile(res, await this.study((tx, me) => tests.studentFile(tx, me, id, fileId))); }
}

/** Who learns what, by when, and how far they are. Courses themselves are built in the course builder. */
export class TrainingController {
  constructor(private db: DbService) {}

  list() {
    const ws = this.ws(), today = istDate(new Date());
    return this.db.tenant(async (tx) => {
      const courses = await tx.course.findMany({ where: { workspaceId: ws }, include: COURSE_INCLUDE, orderBy: { createdAt: 'desc' } });
      const people = await tx.trainingPerson.findMany({ where: { courseId: { in: courses.map((c) => c.id) }, removedAt: null }, select: { courseId: true, userId: true, dueOn: true, finishedAt: true } }), active = await this.active(tx, people.map((p) => p.userId));
      return courses.map((c) => {
        const mine = people.filter((p) => p.courseId === c.id && active.has(p.userId));
        return { id: c.id, name: c.package.name, forStaff: c.forStaff, isPublished: c.isPublished, lessons: lessonsOf(c).length, people: mine.length, finished: mine.filter((p) => p.finishedAt).length, late: mine.filter((p) => trainingState({ finished: !!p.finishedAt, dueOn: dayOut(p.dueOn), started: false }, today) === 'late').length };
      });
    });
  }

  /** A course that is never sold: its product is made here and stays archived. */
  create(body: unknown) {
    const i = parse(New, body), ws = this.ws();
    return this.db.tenant(async (tx) => {
      if (await tx.package.count({ where: { workspaceId: ws, name: { equals: i.name, mode: 'insensitive' }, OR: [{ isArchived: false }, { course: { forStaff: true } }] } })) throw new ConflictException({ code: 'NAME_TAKEN', message: 'There is already a course or product with this name' });
      const t = tenantId(), p = await tx.package.create({ data: { tenantId: t, workspaceId: ws, name: i.name, mrpPaise: 0, gstRate: 0, accessKind: 'course', isArchived: true } });
      const c = await tx.course.create({ data: { tenantId: t, workspaceId: ws, packageId: p.id, about: i.about, forStaff: true, createdById: auth().userId, chapters: { create: { tenantId: t, title: 'Chapter 1' } } } });
      await this.note(tx, c, 'training.course_created', { name: i.name });
      return { id: c.id };
    });
  }

  one(id: string) {
    const today = istDate(new Date());
    return this.db.tenant(async (tx) => {
      const c = await this.course(tx, id);
      const [rows, rules, users, teams, roles] = await Promise.all([tx.trainingPerson.findMany({ where: { courseId: id, removedAt: null } }), tx.trainingRule.findMany({ where: { courseId: id }, orderBy: { createdAt: 'asc' }, select: { kind: true, refId: true, days: true } }), tx.user.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: 'asc' }, take: 5_000 }), tx.team.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }), tx.role.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } })]);
      const name = new Map(users.map((u) => [u.id, u.name])), steps = await staffSteps(tx, c, rows.map((r) => r.userId));
      return {
        id, name: c.package.name, forStaff: c.forStaff, isPublished: c.isPublished, lessons: lessonsOf(c).length, rules, users, teams, roles,
        people: rows.filter((r) => name.has(r.userId)).map((r) => { const s = steps(r.userId), dueOn = dayOut(r.dueOn); return { id: r.id, userId: r.userId, name: name.get(r.userId)!, dueOn, finishedAt: r.finishedAt, percent: r.finishedAt ? 100 : s.percent, done: s.done, of: s.of, tests: s.tests, lastAt: s.lastAt, state: trainingState({ finished: !!r.finishedAt, dueOn, started: s.started }, today) }; }).sort((a, b) => a.name.localeCompare(b.name)),
      };
    });
  }

  give(id: string, body: unknown) {
    const i = parse(People, body);
    return this.db.tenant(async (tx) => {
      const c = await this.ready(tx, id), ids = [...new Set(i.userIds)];
      if ((await this.active(tx, ids)).size !== ids.length) throw new BadRequestException({ code: 'NOT_FOUND', message: 'Somebody in the list was not found' });
      if (i.dueOn && i.dueOn < istDate(new Date())) throw new BadRequestException({ code: 'DAY_OVER', message: 'The last day is already over' });
      const added = await assign(tx, c, ids, auth().userId, i.dueOn ? dayIn(i.dueOn) : null, true);
      await this.note(tx, c, 'training.given', { people: added, dueOn: i.dueOn });
      return { added };
    });
  }
  /** Groups whose present and later people get the course. Taking a group off leaves the course with whoever has it. */
  rules(id: string, body: unknown) {
    const { rules } = parse(Rules, body), refs = (k: string) => [...new Set(rules.filter((r) => r.kind === k).map((r) => r.refId ?? ''))];
    if (new Set(rules.map((r) => r.kind + (r.refId ?? ''))).size !== rules.length) throw new BadRequestException({ code: 'TWICE', message: 'A group is in the list twice' });
    return this.db.tenant(async (tx) => {
      const c = await this.ready(tx, id);
      if ((await tx.team.count({ where: { id: { in: refs('team') } } })) !== refs('team').length || (await tx.role.count({ where: { id: { in: refs('role') } } })) !== refs('role').length || rules.some((r) => r.kind === 'everyone' && r.refId)) throw new BadRequestException({ code: 'NOT_FOUND', message: 'Somebody in the list was not found' });
      const old = await tx.trainingRule.findMany({ where: { courseId: id }, select: { kind: true, refId: true, days: true } });
      await tx.trainingRule.deleteMany({ where: { courseId: id } });
      await tx.trainingRule.createMany({ data: rules.map((r) => ({ ...r, tenantId: tenantId(), courseId: id, createdById: auth().userId })) });
      const added = await applyRules(tx, id);
      await this.note(tx, c, 'training.groups_changed', { rules, added }, { rules: old });
      return { added };
    });
  }
  /** How many people a group has, before it is saved. */
  count(q: { kind?: string; refId?: string }) {
    const r = parse(z.object({ kind: z.enum(Object.keys(TRAINING_FOR) as [TrainingFor]), refId: uuid.optional() }), q);
    if (r.kind !== 'everyone' && !r.refId) throw new BadRequestException({ code: 'NOT_FOUND', message: 'Choose a group' });
    return this.db.tenant(async (tx) => ({ people: (await peopleIn(tx, { kind: r.kind, refId: r.refId ?? null })).length }));
  }
  day(personId: string, body: unknown) {
    const { dueOn } = parse(z.object({ dueOn: Day }).strict(), body);
    return this.db.tenant(async (tx) => {
      const p = await this.person(tx, personId);
      await tx.trainingPerson.update({ where: { id: p.id }, data: { dueOn: dueOn ? dayIn(dueOn) : null, told: 0 } });
      await this.note(tx, p.course, 'training.day_changed', { userId: p.userId, dueOn }, { dueOn: dayOut(p.dueOn) });
      return { ok: true };
    });
  }
  /** What they studied stays, should they get the course again. */
  take(personId: string) {
    return this.db.tenant(async (tx) => {
      const p = await this.person(tx, personId);
      await tx.trainingPerson.update({ where: { id: p.id }, data: { removedAt: new Date() } });
      await this.note(tx, p.course, 'training.taken_away', { userId: p.userId });
      return { ok: true };
    });
  }
  remind(id: string) {
    return this.db.tenant(async (tx) => {
      const c = await this.ready(tx, id);
      rateLimit(`training-remind:${id}`, 2);
      const open = await tx.trainingPerson.findMany({ where: { courseId: id, removedAt: null, finishedAt: null }, select: { userId: true } });
      return { told: (await notify(tx, open.map((o) => o.userId), { type: 'reminder', title: `Please finish your training: ${c.package.name}`, link: '/app/training' })).length };
    });
  }

  // ── Helpers ──
  private ws() {
    const ws = auth().workspaceId;
    if (!ws) throw new BadRequestException({ code: 'WORKSPACE_REQUIRED', message: 'Choose a business line first' });
    return ws;
  }
  private async active(tx: Tx, ids: string[]) { return new Set((await tx.user.findMany({ where: { id: { in: ids }, isActive: true }, select: { id: true } })).map((u) => u.id)); }
  private async course(tx: Tx, id: string): Promise<FullCourse> {
    const c = uuid.safeParse(id).success ? await tx.course.findFirst({ where: { id, workspaceId: this.ws() }, include: COURSE_INCLUDE }) : null;
    if (!c) throw new NotFoundException({ code: 'COURSE_NOT_FOUND', message: 'Course not found' });
    return c;
  }
  private async ready(tx: Tx, id: string) {
    const c = await this.course(tx, id);
    if (!c.isPublished) throw new BadRequestException({ code: 'NOT_PUBLISHED', message: 'Publish the course first' });
    return c;
  }
  private async person(tx: Tx, id: string) {
    const p = uuid.safeParse(id).success ? await tx.trainingPerson.findFirst({ where: { id, removedAt: null, course: { workspaceId: this.ws() } }, include: { course: true } }) : null;
    if (!p) throw new NotFoundException({ code: 'NOT_FOUND', message: 'This person does not have the course' });
    return p;
  }
  private note(tx: Tx, c: { id: string; workspaceId: string }, action: string, newValue: object, oldValue?: object) { return this.db.audit(tx, { workspaceId: c.workspaceId, entity: 'course', entityId: c.id, action, oldValue: oldValue as never, newValue: newValue as never }); }
}

const MANAGE = { perm: 'training.manage' } as const, OK = { status: 200 } as const;
/** Everybody signed in may study what was given to them. */
export const MyTrainingRoutes = controller({ prefix: 'api/v1/training/my', feature: 'svc.training', create: (get) => new MyTrainingController(get(DbService)) }, (r, c) => {
  r.get('courses', {}, () => c.courses());
  r.get('courses/:id/lessons/:lessonId', {}, (req) => c.lesson(param(req, 'id'), param(req, 'lessonId')));
  r.post('courses/:id/lessons/:lessonId/done', OK, (req) => c.finish(param(req, 'id'), param(req, 'lessonId')));
  r.get('courses/:id/lessons/:lessonId/file', {}, (req, res) => c.lessonFile(param(req, 'id'), param(req, 'lessonId'), res));
  r.post('videos/:id/play', OK, (req, res) => c.play(param(req, 'id'), req, res));
  r.post('videos/:id/progress', OK, (req) => c.progress(param(req, 'id'), req.body, req));
  r.get('tests', {}, () => c.tests());
  r.post('tests/:id/start', OK, (req) => c.start(param(req, 'id')));
  r.get('tries/:id', {}, (req) => c.paper(param(req, 'id')));
  r.put('tries/:id/answers/:questionId', {}, (req) => c.answer(param(req, 'id'), param(req, 'questionId'), req.body));
  r.post('tries/:id/hand-in', OK, (req) => c.handIn(param(req, 'id')));
  r.post('tries/:id/answers/:questionId/files', {}, (req) => c.addFile(param(req, 'id'), param(req, 'questionId'), query(req, 'name'), req));
  r.delete('tries/:id/files/:fileId', {}, (req) => c.dropFile(param(req, 'id'), param(req, 'fileId')));
  r.get('tries/:id/files/:fileId', {}, (req, res) => c.file(param(req, 'id'), param(req, 'fileId'), res));
});
export const TrainingRoutes = controller({ prefix: 'api/v1/training', feature: 'svc.training', create: (get) => new TrainingController(get(DbService)) }, (r, c) => {
  r.get('', MANAGE, () => c.list());
  r.post('', { perm: 'events.manage' }, (req) => c.create(req.body));
  r.get('group', MANAGE, (req) => c.count({ kind: query(req, 'kind'), refId: query(req, 'refId') }));
  r.get(':id', MANAGE, (req) => c.one(param(req, 'id')));
  r.post(':id/people', { ...MANAGE, status: 200 }, (req) => c.give(param(req, 'id'), req.body));
  r.put(':id/groups', MANAGE, (req) => c.rules(param(req, 'id'), req.body));
  r.post(':id/remind', { ...MANAGE, status: 200 }, (req) => c.remind(param(req, 'id')));
  r.patch('people/:id', MANAGE, (req) => c.day(param(req, 'id'), req.body));
  r.delete('people/:id', MANAGE, (req) => c.take(param(req, 'id')));
});
