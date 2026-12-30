import { studied } from '../community/community-core';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { ASSESSMENT_LIMITS, byPerson, checkAll, dueOf, forStudent, portalDocType, safeDocName, totalOf, traineeOf, type Answer, type Mark, type Question } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { randomToken } from '../../auth/crypto';
import { tenantId } from '../../common/context';
import { notify } from '../../common/notify';
import { storage } from '../../common/storage';
import { readUpload } from '../../common/read-upload';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '../../http/exceptions';
import { StreamableFile } from '../../http/streamable';

/** An answer on its way when the clock runs out still counts. */
const GRACE = 20_000;
export type Attempt = Prisma.AssessmentAttemptGetPayload<{ include: { files: true; assessment: true } }>;
const FULL = { files: { orderBy: { createdAt: 'asc' } }, assessment: true } satisfies Prisma.AssessmentAttemptInclude;
export const paper = (a: { questions: Prisma.JsonValue }) => a.questions as unknown as Question[];
export const marksOf = (a: { marks: Prisma.JsonValue }) => a.marks as unknown as Record<string, Mark>;
export const answersOf = (a: { answers: Prisma.JsonValue }) => a.answers as unknown as Record<string, Answer>;
export const json = (v: unknown) => v as Prisma.InputJsonValue;

export const questionOf = (q: { id: string; type: string; text: string; marks: number; data: Prisma.JsonValue }): Question => ({ ...(q.data as object), id: q.id, type: q.type as Question['type'], text: q.text, marks: q.marks });
export const QUESTIONS = { where: { isArchived: false }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] } satisfies Prisma.Assessment$questionsArgs;

/** Tests this learner may see now: published, in a product they have working access to, or in a course given to them as staff (8.30). */
const mine = (customerId: string, now: Date): Prisma.AssessmentWhereInput => ({
  isPublished: true, isArchived: false,
  package: traineeOf(customerId) !== null ? { course: { isPublished: true, trainees: { some: { userId: traineeOf(customerId)!, removedAt: null } } } } : { accessGrants: { some: { customerId, status: 'active', startsAt: { lte: now }, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] } } },
});

/** Hands in one open paper: everything that can be checked is checked here. Locked, so a last answer cannot slip in between. */
async function finish(tx: Tx, id: string, at: Date) {
  await tx.$executeRaw`SELECT 1 FROM "AssessmentAttempt" WHERE "id" = ${id} FOR UPDATE`;
  const a = await tx.assessmentAttempt.findUniqueOrThrow({ where: { id }, include: FULL });
  if (a.status !== 'open') return a;
  const qs = paper(a), marks = checkAll(qs, answersOf(a), a.assessment.negativePct, (q) => a.files.some((f) => f.questionId === q));
  const r = totalOf(qs, marks, a.assessment.passPct);
  const done = await tx.assessmentAttempt.update({ where: { id }, include: FULL, data: { marks: json(marks), status: r.waiting ? 'submitted' : 'checked', submittedAt: at, checkedAt: r.waiting ? null : at, score: r.score, maxScore: r.max, percent: r.percent, passed: r.passed } });
  if (done.passed) await studied(tx, a.customerId, a.assessment.packageId, 'test', a.assessmentId);
  if (r.waiting) {
    const staff = traineeOf(a.customerId), c = staff ? await tx.user.findUnique({ where: { id: staff }, select: { name: true } }) : await tx.customer.findUnique({ where: { id: a.customerId }, select: { name: true } });
    await notify(tx, [a.assessment.createdById], { type: 'reminder', title: `Answers to check: ${a.assessment.title}`, body: c?.name ?? null, link: `/app/tests/${a.assessmentId}?attempt=${a.id}` });
  }
  return done;
}

/** Papers whose time ran out are handed in as they stand, whenever someone looks. */
export async function finishLate(tx: Tx, where: Prisma.AssessmentAttemptWhereInput) {
  const late = await tx.assessmentAttempt.findMany({ where: { AND: [where, { status: 'open', dueAt: { lt: new Date(Date.now() - GRACE) } }] }, select: { id: true, dueAt: true }, take: 500 });
  for (const a of late) await finish(tx, a.id, a.dueAt!);
}

const left = (a: { attempts: number }, used: number) => (a.attempts ? Math.max(0, a.attempts - used) : null);

/** The student's tests with their tries, newest first. */
export async function studentTests(tx: Tx, customerId: string) {
  const now = new Date();
  await finishLate(tx, { customerId });
  const rows = await tx.assessment.findMany({ where: mine(customerId, now), orderBy: { createdAt: 'desc' }, take: 300, include: { package: { select: { name: true } }, questions: { ...QUESTIONS, select: { marks: true } }, tries: { where: { customerId }, orderBy: { number: 'desc' } } } });
  return rows.filter((a) => a.questions.length || a.tries.length).map((a) => {
    const open = a.tries.find((t) => t.status === 'open');
    const n = left(a, a.tries.length);
    return {
      id: a.id, title: a.title, kind: a.kind, course: a.package.name, instructions: a.instructions, minutes: a.minutes, opensAt: a.opensAt, closesAt: a.closesAt, questions: a.questions.length, marks: a.questions.reduce((s, q) => s + q.marks, 0),
      negativePct: a.negativePct, passPct: a.passPct, triesLeft: n, openTry: open?.id ?? null, canStart: !open && n !== 0 && (!a.opensAt || a.opensAt <= now) && (!a.closesAt || a.closesAt > now),
      tries: a.tries.filter((t) => t.status !== 'open').map((t) => ({ id: t.id, number: t.number, submittedAt: t.submittedAt, status: t.status, ...(t.status === 'checked' ? { score: t.score, maxScore: t.maxScore, percent: t.percent, passed: t.passed } : {}) })),
    };
  });
}

const mix = <T>(list: T[]) => { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

/** Begins a try (or returns the one already open), with its own copy of the questions. */
export async function startTry(tx: Tx, customerId: string, id: string) {
  const now = new Date();
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`assessment:${id}:${customerId}`}))`;
  await finishLate(tx, { customerId, assessmentId: id });
  const a = await tx.assessment.findFirst({ where: { AND: [{ id }, mine(customerId, now)] }, include: { questions: QUESTIONS, tries: { where: { customerId }, select: { id: true, status: true } } } });
  if (!a) throw new NotFoundException({ code: 'TEST_NOT_FOUND', message: 'This test is not available to you' });
  const open = a.tries.find((t) => t.status === 'open');
  if (open) return { id: open.id };
  if (a.opensAt && a.opensAt > now) throw new ForbiddenException({ code: 'NOT_OPEN_YET', message: 'This test is not open yet' });
  if (a.closesAt && a.closesAt <= now) throw new ForbiddenException({ code: 'CLOSED', message: 'This test is closed' });
  if (left(a, a.tries.length) === 0) throw new ForbiddenException({ code: 'NO_TRIES_LEFT', message: 'You have used all your tries' });
  if (!a.questions.length) throw new BadRequestException({ code: 'NO_QUESTIONS', message: 'This test has no questions yet' });
  let qs = a.questions.map(questionOf);
  if (a.shuffle) qs = mix(qs).map((q) => (q.options ? { ...q, options: mix(q.options) } : q));
  const t = await tx.assessmentAttempt.create({ data: { tenantId: tenantId(), assessmentId: id, customerId, number: a.tries.length + 1, questions: json(qs), startedAt: now, dueAt: dueOf(now, a.minutes, a.closesAt) } });
  return { id: t.id };
}

/** One of this customer's own papers, only while they still have access to the course. */
async function own(tx: Tx, customerId: string, id: string) {
  await finishLate(tx, { id, customerId });
  const a = await tx.assessmentAttempt.findFirst({ where: { id, customerId, assessment: mine(customerId, new Date()) }, include: FULL });
  if (!a) throw new NotFoundException({ code: 'TRY_NOT_FOUND', message: 'This test is not available to you' });
  return a;
}
async function openPaper(tx: Tx, customerId: string, id: string) {
  await tx.$executeRaw`SELECT 1 FROM "AssessmentAttempt" WHERE "id" = ${id} FOR UPDATE`;
  const a = await own(tx, customerId, id);
  if (a.status !== 'open') throw new ConflictException({ code: 'HANDED_IN', message: 'This test is already handed in' });
  return a;
}
const questionIn = (a: Attempt, id: string) => {
  const q = paper(a).find((x) => x.id === id);
  if (!q) throw new NotFoundException({ code: 'QUESTION_NOT_FOUND', message: 'Question not found' });
  return q;
};
const files = (a: Attempt) => a.files.map((f) => ({ id: f.id, questionId: f.questionId, name: f.name, bytes: f.bytes }));

/** The paper while it is open; afterwards the result, with the right answers only when the owner shows them and no try is left. */
export async function studentPaper(tx: Tx, customerId: string, id: string) {
  const a = await own(tx, customerId, id), t = a.assessment;
  const base = { id: a.id, title: t.title, kind: t.kind, instructions: t.instructions, number: a.number, status: a.status, answers: answersOf(a), files: files(a), questions: paper(a).map(forStudent) };
  if (a.status === 'open') return { ...base, dueAt: a.dueAt, now: new Date(), negativePct: t.negativePct };
  if (a.status !== 'checked') return { ...base, submittedAt: a.submittedAt };
  const used = await tx.assessmentAttempt.count({ where: { assessmentId: t.id, customerId } });
  const show = t.showAnswers === 'after' ? !left(t, used) : t.showAnswers === 'closed' && !!t.closesAt && t.closesAt < new Date();
  return { ...base, submittedAt: a.submittedAt, score: a.score, maxScore: a.maxScore, percent: a.percent, passed: a.passed, remark: a.remark, marks: marksOf(a), shown: show, ...(show ? { questions: paper(a) } : {}) };
}

const AnswerBody = z.object({ choice: z.array(z.string().max(40)).max(ASSESSMENT_LIMITS.options).optional(), text: z.string().max(ASSESSMENT_LIMITS.answerMax).optional() }).strict();
/** Saves one answer at a time, so nothing is lost when the phone goes off. */
export async function saveAnswer(tx: Tx, customerId: string, id: string, questionId: string, body: Answer) {
  const a = await openPaper(tx, customerId, id), q = questionIn(a, questionId);
  const choices = q.type === 'single' || q.type === 'multi';
  const ok = choices ? body.text === undefined && (body.choice ?? []).every((c) => q.options!.some((o) => o.id === c)) && (q.type === 'multi' || (body.choice?.length ?? 0) <= 1) : body.choice === undefined;
  if (!ok) throw new BadRequestException({ code: 'BAD_ANSWER', message: 'This answer does not fit the question' });
  await tx.assessmentAttempt.update({ where: { id }, data: { answers: json({ ...answersOf(a), [questionId]: body }) } });
  return { ok: true };
}
export const parseAnswer = AnswerBody;

export async function handIn(tx: Tx, customerId: string, id: string) {
  await openPaper(tx, customerId, id);
  const a = await finish(tx, id, new Date());
  return { status: a.status };
}

/** Reads and checks a student's file first; `add` then runs in the signed-in transaction. */
export async function takeFile(req: Request, name: string | undefined) {
  const data = await readUpload(req, ASSESSMENT_LIMITS.fileBytes);
  const type = portalDocType(data);
  if (!type) throw new BadRequestException({ code: 'FILE_TYPE', message: 'Choose a PDF, JPG, PNG or WebP file' });
  return { data, type, name: safeDocName(name ?? '') };
}
/** May this student add a file here? Asked before the upload is read, and again when it is stored. */
export async function canAddFile(tx: Tx, customerId: string, id: string, questionId: string) {
  const a = await openPaper(tx, customerId, id), q = questionIn(a, questionId);
  if (!byPerson(q)) throw new BadRequestException({ code: 'NO_FILE_HERE', message: 'This question does not take a file' });
  if (a.files.filter((f) => f.questionId === questionId).length >= ASSESSMENT_LIMITS.filesPerQuestion) throw new BadRequestException({ code: 'TOO_MANY_FILES', message: `You can add ${ASSESSMENT_LIMITS.filesPerQuestion} files to a question` });
}
export async function addFile(tx: Tx, customerId: string, id: string, questionId: string, f: { data: Buffer; type: string; name: string }) {
  await canAddFile(tx, customerId, id, questionId);
  const key = `${tenantId()}/assessments/${id}/${randomToken(9).replace(/[^A-Za-z0-9]/g, 'x')}`;
  await storage.put(key, f.data);
  const row = await tx.assessmentFile.create({ data: { tenantId: tenantId(), attemptId: id, questionId, key, name: f.name, type: f.type, bytes: f.data.length } });
  return { id: row.id, questionId, name: row.name, bytes: row.bytes };
}
/** Returns the stored key: the file itself goes once the change is saved. */
export async function dropFile(tx: Tx, customerId: string, id: string, fileId: string) {
  const a = await openPaper(tx, customerId, id), f = a.files.find((x) => x.id === fileId);
  if (!f) throw new NotFoundException({ code: 'FILE_NOT_FOUND', message: 'File not found' });
  await tx.assessmentFile.delete({ where: { id: f.id } });
  return f.key;
}
export async function studentFile(tx: Tx, customerId: string, id: string, fileId: string) {
  const f = (await own(tx, customerId, id)).files.find((x) => x.id === fileId);
  if (!f) throw new NotFoundException({ code: 'FILE_NOT_FOUND', message: 'File not found' });
  return f;
}
export async function sendFile(res: Response, f: { key: string; name: string; type: string }) {
  res.setHeader('Content-Type', f.type);
  res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(f.name)}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  return new StreamableFile(await storage.get(f.key));
}
export { FULL };
