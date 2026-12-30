import type { Request, Response } from 'express';
import { z } from 'zod';
import { COURSE_LIMITS, COURSE_PACES, courseDays, courseDone, LESSON_KINDS, portalDocType, safeDocName } from '@ubos/shared';
import type { Tx } from '@ubos/database';
import { randomToken } from '../../auth/crypto';
import { auth, tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { parse, parsePatch } from '../../common/errors';
import { storage } from '../../common/storage';
import { BadRequestException, ConflictException, NotFoundException } from '../../http/exceptions';
import { controller, param, query } from '../../http/router';
import { StreamableFile } from '../../http/streamable';
import { COURSE_INCLUDE, lessonGap, lessonsOf, startsOf, stepsOf, type FullCourse, type FullLesson } from './course-core';

const MANAGE = 'events.manage';
const Title = z.string().trim().min(2).max(160);
const Settings = z.object({
  about: z.string().trim().max(3000), pace: z.enum(Object.keys(COURSE_PACES) as [string, ...string[]]), paceCount: z.number().int().min(1).max(50), paceEvery: z.number().int().min(1).max(90),
  inOrder: z.boolean(), emailNew: z.boolean(), isPublished: z.boolean(),
}).strict();
const LessonBody = { title: Title, body: z.string().trim().max(COURSE_LIMITS.textMax), openDay: z.number().int().min(0).max(1000).nullable() };
const NewLesson = z.object({ ...LessonBody, chapterId: z.string().uuid(), kind: z.enum(Object.keys(LESSON_KINDS) as [string, ...string[]]), videoId: z.string().uuid().nullable().default(null), body: LessonBody.body.default(''), openDay: LessonBody.openDay.default(null) }).strict();
const EditLesson = z.object({ ...LessonBody, videoId: z.string().uuid() }).strict();
const Order = z.object({ chapters: z.array(z.object({ id: z.string().uuid(), lessons: z.array(z.string().uuid()).max(COURSE_LIMITS.lessons) }).strict()).max(COURSE_LIMITS.chapters) }).strict();
const sameSet = (a: string[], b: string[]) => a.length === b.length && new Set(a).size === a.length && b.every((x) => a.includes(x));

/** Sends a lesson's file so that it opens in the browser and is never run or cached by others. */
export async function sendLessonFile(res: Response, l: { fileKey: string | null; fileName: string | null; fileType: string | null }) {
  if (!l.fileKey) throw new NotFoundException({ code: 'NO_FILE', message: 'File not found' });
  res.setHeader('Content-Type', l.fileType!);
  res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(l.fileName!)}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  return new StreamableFile(await storage.get(l.fileKey!));
}

function readFile(req: Request): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > COURSE_LIMITS.fileBytes) { req.destroy(); reject(new BadRequestException({ code: 'FILE_TOO_LARGE', message: 'Choose a file under 20 MB' })); return; }
      parts.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(parts)));
    req.on('error', reject);
  });
}

/** Course builder (8.11): chapters and lessons inside a course product, when they open, and how far each student is. Nothing is deleted, only archived. */
export class CoursesController {
  constructor(private db: DbService) {}

  /** Every course product of this business line, built or not. */
  list() {
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      const packages = await tx.package.findMany({ where: { workspaceId: ws, OR: [{ isArchived: false, accessKind: 'course' }, { isArchived: false, course: { isNot: null } }, { course: { forStaff: true } }] }, orderBy: { name: 'asc' }, select: { id: true, name: true, course: { include: COURSE_INCLUDE }, videos: { where: { isArchived: false }, select: { id: true } } } });
      const students = await tx.customerAccess.findMany({ where: { packageId: { in: packages.map((p) => p.id) }, status: 'active', customer: { erasedAt: null } }, distinct: ['packageId', 'customerId'], select: { packageId: true } });
      return packages.map((p) => ({ packageId: p.id, name: p.name, videos: p.videos.length, students: students.filter((s) => s.packageId === p.id).length, course: p.course && { id: p.course.id, forStaff: p.course.forStaff, isPublished: p.course.isPublished, chapters: p.course.chapters.length, lessons: lessonsOf(p.course).length } }));
    });
  }

  /** Starts the course of a product. Its class videos can come in as the first chapter. */
  create(body: unknown) {
    const input = parse(z.object({ packageId: z.string().uuid(), withVideos: z.boolean().default(false) }).strict(), body);
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      const p = await tx.package.findFirst({ where: { id: input.packageId, workspaceId: ws, isArchived: false, accessKind: 'course' }, include: { course: { select: { id: true } }, videos: { where: { isArchived: false }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }], take: COURSE_LIMITS.lessons } } });
      if (!p) throw new NotFoundException({ code: 'PACKAGE_NOT_FOUND', message: 'That course is not in this business line' });
      if (p.course) throw new ConflictException({ code: 'COURSE_EXISTS', message: 'This course is already being built' });
      const t = tenantId();
      const c = await tx.course.create({ data: { tenantId: t, workspaceId: ws, packageId: p.id, createdById: auth().userId } });
      const ch = await tx.courseChapter.create({ data: { tenantId: t, courseId: c.id, title: 'Chapter 1' } });
      if (input.withVideos && p.videos.length) await tx.courseLesson.createMany({ data: p.videos.map((v, i) => ({ tenantId: t, courseId: c.id, chapterId: ch.id, title: v.title, kind: 'video', videoId: v.id, position: i })) });
      await this.db.audit(tx, { workspaceId: ws, entity: 'course', entityId: c.id, action: 'course.created', newValue: { name: p.name, videos: input.withVideos ? p.videos.length : 0 } });
      return { id: c.id };
    });
  }

  get(id: string) { return this.db.tenant(async (tx) => this.view(tx, await this.course(tx, id))); }

  update(id: string, body: unknown) {
    const input = parsePatch(Settings.partial(), body);
    return this.db.tenant(async (tx) => {
      const c = await this.course(tx, id);
      if (input.isPublished && !c.isPublished && !lessonsOf(c).length) throw new BadRequestException({ code: 'NO_LESSONS', message: 'Add at least one complete lesson before you publish' });
      await tx.course.update({ where: { id }, data: input });
      const changed = Object.entries(input).filter(([k, v]) => k !== 'about' && c[k as keyof typeof c] !== v);
      if (changed.length) await this.db.audit(tx, { workspaceId: c.workspaceId, entity: 'course', entityId: id, action: input.isPublished !== undefined && input.isPublished !== c.isPublished ? (input.isPublished ? 'course.published' : 'course.unpublished') : 'course.updated', oldValue: Object.fromEntries(changed.map(([k]) => [k, c[k as keyof typeof c]])) as never, newValue: Object.fromEntries(changed) as never });
      return this.view(tx, await this.course(tx, id));
    });
  }

  addChapter(id: string, body: unknown) {
    const { title } = parse(z.object({ title: Title }).strict(), body);
    return this.db.tenant(async (tx) => {
      const c = await this.course(tx, id);
      if (c.chapters.length >= COURSE_LIMITS.chapters) throw new BadRequestException({ code: 'TOO_MANY', message: `A course can have ${COURSE_LIMITS.chapters} chapters` });
      const ch = await tx.courseChapter.create({ data: { tenantId: tenantId(), courseId: id, title, position: (c.chapters.at(-1)?.position ?? -1) + 1 } });
      return { id: ch.id };
    });
  }

  renameChapter(id: string, chapterId: string, body: unknown) {
    const { title } = parse(z.object({ title: Title }).strict(), body);
    return this.db.tenant(async (tx) => { await tx.courseChapter.update({ where: { id: this.chapter(await this.course(tx, id), chapterId).id }, data: { title } }); return { ok: true }; });
  }

  archiveChapter(id: string, chapterId: string) {
    return this.db.tenant(async (tx) => {
      const c = await this.course(tx, id), ch = this.chapter(c, chapterId);
      if (c.lessons.some((l) => l.chapterId === ch.id)) throw new BadRequestException({ code: 'CHAPTER_NOT_EMPTY', message: 'Move or remove its lessons first' });
      await tx.courseChapter.update({ where: { id: ch.id }, data: { isArchived: true } });
      return { ok: true };
    });
  }

  /** The whole order in one go; it must name every chapter and lesson once, so two people editing cannot lose one. */
  order(id: string, body: unknown) {
    const { chapters } = parse(Order, body);
    return this.db.tenant(async (tx) => {
      const c = await this.course(tx, id);
      if (!sameSet(chapters.map((x) => x.id), c.chapters.map((x) => x.id)) || !sameSet(chapters.flatMap((x) => x.lessons), c.lessons.map((l) => l.id))) throw new ConflictException({ code: 'ORDER_CHANGED', message: 'Someone else changed this course. Open it again.' });
      for (const [i, ch] of chapters.entries()) {
        const old = c.chapters.find((x) => x.id === ch.id)!;
        if (old.position !== i) await tx.courseChapter.update({ where: { id: ch.id }, data: { position: i } });
        for (const [j, l] of ch.lessons.entries()) {
          const was = c.lessons.find((x) => x.id === l)!;
          if (was.position !== j || was.chapterId !== ch.id) await tx.courseLesson.update({ where: { id: l }, data: { position: j, chapterId: ch.id } });
        }
      }
      return this.view(tx, await this.course(tx, id));
    });
  }

  addLesson(id: string, body: unknown) {
    const input = parse(NewLesson, body);
    return this.db.tenant(async (tx) => {
      const c = await this.course(tx, id), ch = this.chapter(c, input.chapterId);
      if (c.lessons.length >= COURSE_LIMITS.lessons) throw new BadRequestException({ code: 'TOO_MANY', message: `A course can have ${COURSE_LIMITS.lessons} lessons` });
      if (input.kind === 'video') await this.video(tx, c, input.videoId);
      const l = await tx.courseLesson.create({ data: { ...input, videoId: input.kind === 'video' ? input.videoId : null, tenantId: tenantId(), courseId: id, position: Math.max(-1, ...c.lessons.filter((x) => x.chapterId === ch.id).map((x) => x.position)) + 1 } });
      await this.db.audit(tx, { workspaceId: c.workspaceId, entity: 'course', entityId: id, action: 'course.lesson_added', newValue: { lesson: l.title, kind: l.kind } });
      return { id: l.id };
    });
  }

  updateLesson(id: string, lessonId: string, body: unknown) {
    const input = parsePatch(EditLesson.partial(), body);
    return this.db.tenant(async (tx) => {
      const c = await this.course(tx, id), l = this.lesson(c, lessonId);
      if (input.videoId) {
        if (l.kind !== 'video') throw new BadRequestException({ code: 'NOT_VIDEO', message: 'This is not a video lesson' });
        await this.video(tx, c, input.videoId, l.id);
      }
      await tx.courseLesson.update({ where: { id: l.id }, data: input });
      return { ok: true };
    });
  }

  archiveLesson(id: string, lessonId: string) {
    return this.db.tenant(async (tx) => {
      const c = await this.course(tx, id), l = this.lesson(c, lessonId);
      await tx.courseLesson.update({ where: { id: l.id }, data: { isArchived: true } });
      await this.db.audit(tx, { workspaceId: c.workspaceId, entity: 'course', entityId: id, action: 'course.lesson_removed', newValue: { lesson: l.title, kind: l.kind } });
      return { ok: true };
    });
  }

  /** The PDF or picture of a file lesson. The type comes from the file itself, never from its name. */
  async upload(id: string, lessonId: string, name: string | undefined, req: Request) {
    await this.db.tenant(async (tx) => this.fileLesson(await this.course(tx, id), lessonId));
    const data = await readFile(req);
    const type = portalDocType(data);
    if (!type) throw new BadRequestException({ code: 'FILE_TYPE', message: 'Choose a PDF, JPG, PNG or WebP file' });
    const key = `${tenantId()}/courses/${id}/${randomToken(9).replace(/[^A-Za-z0-9]/g, 'x')}`;
    await storage.put(key, data);
    const old = await this.db.tenant(async (tx) => {
      const c = await this.course(tx, id), l = this.fileLesson(c, lessonId);
      await tx.courseLesson.update({ where: { id: l.id }, data: { fileKey: key, fileName: safeDocName(name ?? ''), fileType: type, fileBytes: data.length } });
      await this.db.audit(tx, { workspaceId: c.workspaceId, entity: 'course', entityId: id, action: 'course.file_uploaded', newValue: { lesson: l.title, type, bytes: data.length } });
      return l.fileKey;
    }).catch(async (e) => { await storage.remove(key).catch(() => undefined); throw e; });
    if (old) await storage.remove(old).catch(() => undefined);
    return { ok: true };
  }

  async file(id: string, lessonId: string, res: Response) {
    const l = await this.db.tenant(async (tx) => this.fileLesson(await this.course(tx, id), lessonId));
    if (!l.fileKey) throw new NotFoundException({ code: 'NO_FILE', message: 'No file yet' });
    return sendLessonFile(res, l);
  }

  /** Everyone with access, how far they are and when they last studied. */
  students(id: string) {
    return this.db.tenant(async (tx) => {
      const c = await this.course(tx, id), lessons = lessonsOf(c), ids = lessons.map((l) => l.id), now = new Date();
      const access = await tx.customerAccess.findMany({ where: { packageId: c.packageId, status: 'active', customer: { erasedAt: null } }, select: { startsAt: true, expiresAt: true, customer: { select: { id: true, code: true, name: true, mobile: true } } }, orderBy: { startsAt: 'asc' }, take: 5000 });
      const people = [...new Map(access.map((a) => [a.customer.id, a.customer])).values()];
      const [steps, starts] = await Promise.all([stepsOf(tx, lessons, people.map((p) => p.id)), startsOf(tx, c.packageId, people.map((p) => p.id))]);
      return people.map((p) => {
        const s = steps(p.id);
        return { ...p, startsAt: starts.get(p.id)!, active: access.some((a) => a.customer.id === p.id && a.startsAt <= now && (!a.expiresAt || a.expiresAt > now)), ...courseDone(ids, s.done), next: lessons.find((l) => !s.done.has(l.id))?.title ?? null, lastAt: s.lastAt };
      });
    });
  }

  // ── helpers ──
  private ws() {
    const ws = auth().workspaceId;
    if (!ws) throw new BadRequestException({ code: 'WORKSPACE_REQUIRED', message: 'Choose a business line first' });
    return ws;
  }
  private async course(tx: Tx, id: string): Promise<FullCourse> {
    const c = await tx.course.findFirst({ where: { id, workspaceId: this.ws() }, include: COURSE_INCLUDE });
    if (!c) throw new NotFoundException({ code: 'COURSE_NOT_FOUND', message: 'Course not found' });
    return c;
  }
  private chapter(c: FullCourse, id: string) {
    const ch = c.chapters.find((x) => x.id === id);
    if (!ch) throw new NotFoundException({ code: 'CHAPTER_NOT_FOUND', message: 'Chapter not found' });
    return ch;
  }
  private lesson(c: FullCourse, id: string): FullLesson {
    const l = c.lessons.find((x) => x.id === id);
    if (!l) throw new NotFoundException({ code: 'LESSON_NOT_FOUND', message: 'Lesson not found' });
    return l;
  }
  private fileLesson(c: FullCourse, id: string) {
    const l = this.lesson(c, id);
    if (l.kind !== 'file') throw new BadRequestException({ code: 'NOT_FILE', message: 'This lesson does not take a file' });
    return l;
  }
  /** A video of this very course that no other lesson uses: progress belongs to the video, so one video is one lesson. */
  private async video(tx: Tx, c: FullCourse, id: string | null, lessonId?: string) {
    const v = id ? await tx.classVideo.findFirst({ where: { id, packageId: c.packageId, isArchived: false }, select: { id: true } }) : null;
    if (!v) throw new BadRequestException({ code: 'VIDEO_NOT_FOUND', message: 'Choose a video of this course' });
    if (c.lessons.some((l) => l.videoId === id && l.id !== lessonId)) throw new ConflictException({ code: 'VIDEO_USED', message: 'This video is already a lesson of this course' });
  }
  private async view(tx: Tx, c: FullCourse) {
    const used = c.lessons.map((l) => l.videoId).filter(Boolean) as string[];
    const spare = await tx.classVideo.findMany({ where: { packageId: c.packageId, isArchived: false, id: { notIn: used } }, orderBy: { position: 'asc' }, select: { id: true, title: true } });
    return {
      id: c.id, packageId: c.packageId, name: c.package.name, about: c.about, pace: c.pace, paceCount: c.paceCount, paceEvery: c.paceEvery, inOrder: c.inOrder, emailNew: c.emailNew, isPublished: c.isPublished, forStaff: c.forStaff,
      days: courseDays(c, lessonsOf(c)), spareVideos: spare,
      chapters: c.chapters.map((ch) => ({ id: ch.id, title: ch.title, lessons: c.lessons.filter((l) => l.chapterId === ch.id).map((l) => ({
        id: l.id, title: l.title, kind: l.kind, body: l.body, openDay: l.openDay, gap: lessonGap(c, l), fileName: l.fileName, fileBytes: l.fileBytes,
        video: l.video && { id: l.video.id, source: l.video.source, durationSec: l.video.durationSec },
      })) })),
    };
  }
}

/** Routes of CoursesController (Express). */
export const CoursesRoutes = controller({ prefix: 'api/v1/courses', feature: 'svc.courses', create: (get) => new CoursesController(get(DbService)) }, (r, c) => {
  r.get('', { perm: MANAGE }, () => c.list());
  r.post('', { perm: MANAGE }, (req) => c.create(req.body));
  r.get(':id', { perm: MANAGE }, (req) => c.get(param(req, 'id')));
  r.patch(':id', { perm: MANAGE }, (req) => c.update(param(req, 'id'), req.body));
  r.get(':id/students', { perm: MANAGE }, (req) => c.students(param(req, 'id')));
  r.put(':id/order', { perm: MANAGE }, (req) => c.order(param(req, 'id'), req.body));
  r.post(':id/chapters', { perm: MANAGE }, (req) => c.addChapter(param(req, 'id'), req.body));
  r.patch(':id/chapters/:chapterId', { perm: MANAGE }, (req) => c.renameChapter(param(req, 'id'), param(req, 'chapterId'), req.body));
  r.post(':id/chapters/:chapterId/archive', { perm: MANAGE, status: 200 }, (req) => c.archiveChapter(param(req, 'id'), param(req, 'chapterId')));
  r.post(':id/lessons', { perm: MANAGE }, (req) => c.addLesson(param(req, 'id'), req.body));
  r.patch(':id/lessons/:lessonId', { perm: MANAGE }, (req) => c.updateLesson(param(req, 'id'), param(req, 'lessonId'), req.body));
  r.post(':id/lessons/:lessonId/archive', { perm: MANAGE, status: 200 }, (req) => c.archiveLesson(param(req, 'id'), param(req, 'lessonId')));
  r.post(':id/lessons/:lessonId/file', { perm: MANAGE, status: 200 }, (req) => c.upload(param(req, 'id'), param(req, 'lessonId'), query(req, 'name'), req));
  r.get(':id/lessons/:lessonId/file', { perm: MANAGE }, (req, res) => c.file(param(req, 'id'), param(req, 'lessonId'), res));
});
