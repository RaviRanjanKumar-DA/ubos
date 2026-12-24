import type { Response } from 'express';
import { z } from 'zod';
import type { Prisma, Tx } from '@ubos/database';
import { icsEvent, INTERVIEW_MODES, type InterviewMode } from '@ubos/shared';
import { Mailer } from '../../auth/mailer';
import { auth, ctx, tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { parse } from '../../common/errors';
import { notify } from '../../common/notify';
import { BadRequestException, ConflictException, NotFoundException } from '../../http/exceptions';
import { controller, param } from '../../http/router';
import { newJitsiRoom } from '../chat/chat.controller';
import { candidate, event, istWhen, MANAGE, moveTo, type Candidate } from './recruit-core';
import { sendResume } from './recruit.controller';

const uuid = z.string().uuid();
const Plan = z.object({ startsAt: z.coerce.date(), minutes: z.number().int().min(10).max(480).default(30), mode: z.enum(Object.keys(INTERVIEW_MODES) as [InterviewMode]), place: z.string().trim().max(300).nullable().default(null), interviewerIds: z.array(uuid).min(1, 'Choose who holds the interview').max(6), tell: z.boolean().default(true) }).strict();
const Feedback = z.object({ rating: z.number().int().min(1, 'Please choose the stars').max(5), advice: z.enum(['yes', 'unsure', 'no']), text: z.string().trim().max(3_000).nullable().default(null) }).strict();
type Interview = Prisma.JobInterviewGetPayload<object>;

/** Interviews (8.28). Whoever holds one sees that candidate, without needing the hiring right. */
export class InterviewsController {
  constructor(private db: DbService, private mailer: Mailer) {}

  async plan(candidateId: string, body: unknown) {
    const i = parse(Plan, body), place = this.place(i.mode, i.place);
    this.future(i.startsAt);
    const { c, row } = await this.db.tenant(async (tx) => {
      const c = await candidate(tx, candidateId);
      if (['hired', 'rejected', 'withdrawn'].includes(c.stage)) throw new ConflictException({ code: 'NOT_OPEN', message: 'This person is already hired or no longer a candidate' });
      await this.people(tx, i.interviewerIds);
      const data = { startsAt: i.startsAt, minutes: i.minutes, mode: i.mode, place, interviewerIds: [...new Set(i.interviewerIds)] };
      const row = await tx.jobInterview.create({ data: { tenantId: tenantId(), candidateId, createdById: auth().userId, ...data } });
      await this.tasks(tx, c, row);
      if (c.stage === 'applied' || c.stage === 'shortlisted') await moveTo(tx, c, 'interview');
      await event(tx, candidateId, `Interview planned: ${istWhen(i.startsAt)}`);
      await this.db.audit(tx, { entity: 'job_candidate', entityId: candidateId, action: 'recruitment.interview_planned', newValue: { startsAt: i.startsAt, mode: i.mode } });
      return { c, row };
    });
    return { id: row.id, told: i.tell && await this.tell(c, row, 'new') };
  }

  async change(id: string, body: unknown) {
    const i = parse(Plan, body), place = this.place(i.mode, i.place);
    this.future(i.startsAt);
    const { c, row } = await this.db.tenant(async (tx) => {
      const before = await this.row(tx, id), c = await candidate(tx, before.candidateId);
      await this.people(tx, i.interviewerIds);
      const done = await tx.jobInterview.updateMany({ where: { id, status: 'planned' }, data: { startsAt: i.startsAt, minutes: i.minutes, mode: i.mode, place, interviewerIds: [...new Set(i.interviewerIds)], changes: { increment: 1 } } });
      if (!done.count) throw new ConflictException({ code: 'NOT_PLANNED', message: 'This interview is already over or cancelled' });
      const row = await this.row(tx, id);
      await this.tasks(tx, c, row);
      await event(tx, c.id, `Interview moved to ${istWhen(i.startsAt)}`);
      return { c, row };
    });
    return { id, told: i.tell && await this.tell(c, row, 'moved') };
  }

  async end(id: string, body: unknown) {
    const { status, tell } = parse(z.object({ status: z.enum(['done', 'no_show', 'cancelled']), tell: z.boolean().default(true) }).strict(), body);
    const { c, row } = await this.db.tenant(async (tx) => {
      const row = await this.row(tx, id), c = await candidate(tx, row.candidateId);
      if (!(await tx.jobInterview.updateMany({ where: { id, status: 'planned' }, data: { status, changes: { increment: 1 } } })).count) throw new ConflictException({ code: 'NOT_PLANNED', message: 'This interview is already over or cancelled' });
      const now = new Date();
      await tx.task.updateMany({ where: { id: { in: row.taskIds }, doneAt: null }, data: { doneAt: now, ...(status === 'cancelled' ? { cancelledAt: now, cancelledById: auth().userId } : {}) } });
      await event(tx, c.id, status === 'done' ? 'Interview held' : status === 'no_show' ? 'Did not come to the interview' : 'Interview cancelled');
      return { c, row: { ...row, changes: row.changes + 1 } };
    });
    return { ok: true, told: status === 'cancelled' && tell && row.startsAt > new Date() && await this.tell(c, row, 'cancelled') };
  }

  /** The interviews of the signed-in person. */
  mine() {
    return this.db.tenant(async (tx) => {
      const rows = await tx.jobInterview.findMany({ where: { interviewerIds: { has: auth().userId }, status: { not: 'cancelled' }, startsAt: { gt: new Date(Date.now() - 60 * 86_400_000) } }, orderBy: { startsAt: 'asc' }, take: 200, select: { id: true, startsAt: true, minutes: true, mode: true, place: true, status: true, candidate: { select: { name: true, stage: true, job: { select: { title: true } } } }, feedback: { where: { userId: auth().userId }, select: { rating: true } } } });
      return rows.map(({ candidate: c, feedback, ...r }) => ({ ...r, name: c.name, job: c.job.title, over: ['hired', 'rejected', 'withdrawn'].includes(c.stage), rated: !!feedback.length }));
    });
  }
  /** What an interviewer needs to know. Pay, internal notes and other people's opinion stay out. */
  one(id: string) {
    return this.db.tenant(async (tx) => {
      const r = await this.mineOrManager(tx, id), c = await candidate(tx, r.candidateId);
      return { id: r.id, startsAt: r.startsAt, minutes: r.minutes, mode: r.mode, place: r.place, status: r.status, candidate: { name: c.name, city: c.city, years: c.years, message: c.message, answers: c.answers, resumeName: c.resumeName, mobile: r.mode === 'phone' ? c.mobile : null }, job: { title: c.job.title, description: c.job.description, skills: c.job.skills }, feedback: await tx.jobFeedback.findUnique({ where: { interviewId_userId: { interviewId: id, userId: auth().userId } }, select: { rating: true, advice: true, text: true } }) };
    });
  }
  async resume(id: string, res: Response) {
    return sendResume(await this.db.tenant(async (tx) => { const r = await this.mineOrManager(tx, id); await this.db.audit(tx, { entity: 'job_candidate', entityId: r.candidateId, action: 'recruitment.resume_opened' }); return candidate(tx, r.candidateId); }), res);
  }
  feedback(id: string, body: unknown) {
    const i = parse(Feedback, body), userId = auth().userId;
    return this.db.tenant(async (tx) => {
      const r = await this.mineOrManager(tx, id);
      if (r.status === 'cancelled') throw new ConflictException({ code: 'NOT_PLANNED', message: 'This interview is already over or cancelled' });
      if (r.startsAt > new Date(Date.now() + 15 * 60_000)) throw new BadRequestException({ code: 'TOO_EARLY', message: 'Write this after the interview' });
      await tx.jobFeedback.upsert({ where: { interviewId_userId: { interviewId: id, userId } }, create: { tenantId: tenantId(), interviewId: id, userId, ...i }, update: i });
      if ((await tx.jobInterview.updateMany({ where: { id, status: 'planned' }, data: { status: 'done' } })).count) await tx.task.updateMany({ where: { id: { in: r.taskIds }, doneAt: null }, data: { doneAt: new Date() } });
      await event(tx, r.candidateId, 'Interview feedback written');
      await notify(tx, [r.createdById], { type: 'reminder', title: `Interview feedback: ${(await candidate(tx, r.candidateId)).name}`, link: `/app/recruitment/candidates/${r.candidateId}` });
      return { ok: true };
    });
  }

  // ── Helpers ──
  private future(d: Date) { if (d.getTime() < Date.now() - 60_000 || d.getTime() > Date.now() + 366 * 86_400_000) throw new BadRequestException({ code: 'WRONG_TIME', message: 'Choose a time that is still to come' }); }
  /** A video interview without a link gets a free room of its own. */
  private place(mode: InterviewMode, place: string | null) {
    if (mode === 'video') { if (place && !/^https:\/\/\S+$/i.test(place)) throw new BadRequestException({ code: 'INVALID_LINK', message: 'Enter a link that starts with https://' }); return place || newJitsiRoom(); }
    if (mode === 'office' && !place) throw new BadRequestException({ code: 'NO_PLACE', message: 'Fill in the address' });
    return place || null;
  }
  private async people(tx: Tx, ids: string[]) { if ((await tx.user.count({ where: { id: { in: ids }, isActive: true } })) !== new Set(ids).size) throw new BadRequestException({ code: 'USER_NOT_FOUND', message: 'An interviewer was not found' }); }
  private async row(tx: Tx, id: string): Promise<Interview> {
    const r = uuid.safeParse(id).success ? await tx.jobInterview.findUnique({ where: { id } }) : null;
    if (!r) throw new NotFoundException({ code: 'INTERVIEW_NOT_FOUND', message: 'Interview not found' });
    return r;
  }
  private async mineOrManager(tx: Tx, id: string) {
    const r = await this.row(tx, id);
    if (!r.interviewerIds.includes(auth().userId) && !auth().permissions[MANAGE]) throw new NotFoundException({ code: 'INTERVIEW_NOT_FOUND', message: 'Interview not found' });
    return r;
  }
  /** One entry in each interviewer's calendar; it follows every change. */
  private async tasks(tx: Tx, c: Candidate, r: Interview) {
    await tx.task.deleteMany({ where: { id: { in: r.taskIds } } });
    const taskIds: string[] = [], title = `Interview: ${c.name}, ${c.job.title}`.slice(0, 200), video = r.mode === 'video' ? r.place : null;
    for (const assigneeId of r.interviewerIds) taskIds.push((await tx.task.create({ data: { tenantId: tenantId(), type: 'meeting', title, dueAt: r.startsAt, durationMin: r.minutes, location: video ? null : r.place, meetingUrl: video, assigneeId, createdById: auth().userId } })).id);
    await tx.jobInterview.update({ where: { id: r.id }, data: { taskIds } });
    await notify(tx, r.interviewerIds, { type: 'assignment', title, body: istWhen(r.startsAt), link: `/app/recruitment/interviews/${r.id}` });
  }
  private async tell(c: Candidate, r: Interview, what: 'new' | 'moved' | 'cancelled') {
    if (!c.email) return false;
    const org = ctx().tenant!, how = r.mode === 'phone' ? `We will call you on ${c.mobile}.` : r.mode === 'video' ? `Join by video here:\n${r.place}` : `Place: ${r.place}`, subject = what === 'cancelled' ? 'Interview cancelled' : what === 'moved' ? 'New time for your interview' : 'Invitation to an interview';
    const body = what === 'cancelled' ? `Your interview for "${c.job.title}" on ${istWhen(r.startsAt)} (India time) will not take place. We are sorry about that and will contact you.` : `${what === 'moved' ? 'Your interview has a new time.' : 'We would like to meet you.'}\n\nJob: ${c.job.title}\nWhen: ${istWhen(r.startsAt)} (India time), about ${r.minutes} minutes\n${how}\n\nPlease answer this email or call us if the time does not suit you.`;
    const ics = icsEvent({ uid: `${r.id}@ubos`, start: r.startsAt, minutes: r.minutes, title: `Interview at ${org.name}`, place: r.mode === 'phone' ? null : r.place, cancelled: what === 'cancelled', sequence: r.changes });
    return this.mailer.send(c.email, `${subject}: ${org.name}`, `Hello ${c.name},\n\n${body}\n\n${org.name}`, [{ filename: 'interview.ics', content: ics, contentType: 'text/calendar; charset=utf-8' }], { fromName: org.name }).then(() => true, () => false);
  }
}

const WORK = { perm: MANAGE } as const;
/** Routes of InterviewsController (Express). */
export const InterviewRoutes = controller({ prefix: 'api/v1/recruitment', feature: 'svc.recruitment', create: (get) => new InterviewsController(get(DbService), get(Mailer)) }, (r, c) => {
  r.post('candidates/:id/interviews', WORK, (req) => c.plan(param(req, 'id'), req.body));
  r.get('interviews', {}, () => c.mine());
  r.get('interviews/:id', {}, (req) => c.one(param(req, 'id')));
  r.put('interviews/:id', WORK, (req) => c.change(param(req, 'id'), req.body));
  r.post('interviews/:id/end', WORK, (req) => c.end(param(req, 'id'), req.body));
  r.put('interviews/:id/feedback', {}, (req) => c.feedback(param(req, 'id'), req.body));
  r.get('interviews/:id/resume', {}, (req, res) => c.resume(param(req, 'id'), res));
});
