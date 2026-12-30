import type { Request, Response } from 'express';
import { z } from 'zod';
import type { Prisma, Tx } from '@ubos/database';
import { CANDIDATE_STAGES, JOB_PLACES, JOB_TEXT_SCHEMA, JOB_TYPES, jobYears, normalizeMobile, OFFER_TEXT, OPEN_STAGES, readJobText, RECRUIT, type CandidateStage } from '@ubos/shared';
import { randomToken } from '../../auth/crypto';
import { Mailer } from '../../auth/mailer';
import { tenantFeatures } from '../../common/auth-for';
import { auth, ctx, tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { parse, parsePatch } from '../../common/errors';
import { rateLimit } from '../../common/rate-limit';
import { readBody } from '../../common/read-body';
import { storage } from '../../common/storage';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '../../http/exceptions';
import { controller, param, query } from '../../http/router';
import { StreamableFile } from '../../http/streamable';
import { AiService } from '../ai/ai.service';
import { HrController } from '../hr/hr.controller';
import { candidate, eraseCandidates, event, istToday, jobsUrl, keepResume, MANAGE, moveTo, removeFiles } from './recruit-core';

const keys = <T extends object>(o: T) => Object.keys(o) as [keyof T & string];
const uuid = z.string().uuid(), Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/), money = z.number().int().min(0).max(2_000_000_000).nullable(), years = z.number().int().min(0).max(50).nullable();
const Job = z.object({
  title: z.string().trim().min(3).max(120), description: z.string().trim().max(6_000).default(''), departmentId: uuid.nullable().default(null), employmentType: z.enum(keys(JOB_TYPES)).default('full_time'), place: z.enum(keys(JOB_PLACES)).default('office'),
  city: z.string().trim().max(80).nullable().default(null), openings: z.number().int().min(1).max(500).default(1), yearsMin: years.default(null), yearsMax: years.default(null), skills: z.array(z.string().trim().min(1).max(40)).max(12).default([]),
  payMinPaise: money.default(null), payMaxPaise: money.default(null), payPer: z.enum(['month', 'year']).default('month'), showPay: z.boolean().default(true), closesOn: Day.nullable().default(null),
  questions: z.array(z.object({ id: z.string().regex(/^[a-z0-9]{1,20}$/), type: z.enum(['text', 'yesno']), label: z.string().trim().min(2, 'Write the question').max(200), required: z.boolean().default(false) }).strict()).max(RECRUIT.questions).default([]).refine((q) => new Set(q.map((x) => x.id)).size === q.length, 'Two questions have the same id'),
}).strict().superRefine((j, c) => {
  if (j.payMinPaise && j.payMaxPaise && j.payMinPaise > j.payMaxPaise) c.addIssue({ code: 'custom', path: ['payMaxPaise'], message: 'The highest pay is below the lowest' });
  if (j.yearsMin != null && j.yearsMax != null && j.yearsMin > j.yearsMax) c.addIssue({ code: 'custom', path: ['yearsMax'], message: 'The years do not fit together' });
});
const text = (max: number) => z.string().trim().max(max).nullable().optional();
const Person = z.object({ name: z.string().trim().min(2).max(120), mobile: z.string().trim().min(6).max(20), email: z.union([z.literal(''), z.string().trim().toLowerCase().email().max(160)]).nullable().optional(), city: text(80), years: z.number().min(0).max(60).nullable().optional(), payNow: text(40), payWanted: text(40), noticeDays: z.number().int().min(0).max(365).nullable().optional() });
const Manual = Person.extend({ source: z.enum(['manual', 'referral']).default('manual') }).strict();
const Move = z.object({ stage: z.enum(['applied', 'shortlisted', 'interview', 'offer', 'rejected', 'withdrawn']), reason: z.string().trim().max(500).nullable().default(null), tell: z.boolean().default(false) }).strict();
const Setting = z.object({ about: z.string().trim().max(1_000).nullable().default(null), keepMonths: z.number().int().min(1).max(36).default(RECRUIT.keepMonths), offerText: z.string().trim().max(8_000).nullable().default(null) }).strict();

/** Job openings and candidates (8.28). Interviews and offers have their own files. */
export class RecruitController {
  constructor(private db: DbService, private mailer: Mailer, private ai: AiService) {}

  home() {
    return this.db.tenant(async (tx) => {
      const [jobs, counts, setting, people, departments, ai, { features }, waiting] = await Promise.all([
        tx.jobOpening.findMany({ orderBy: [{ createdAt: 'desc' }], take: 200, select: { id: true, slug: true, title: true, status: true, city: true, place: true, employmentType: true, openings: true, closesOn: true, publishedAt: true } }),
        tx.jobCandidate.groupBy({ by: ['jobId', 'stage'], _count: true }), tx.recruitSetting.findUnique({ where: { tenantId: tenantId() } }), tx.user.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
        tx.department.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }), tx.aiSetting.findFirst({ select: { isEnabled: true, apiKeyEnc: true } }), tenantFeatures(tx),
        tx.jobOffer.count({ where: { status: 'sent' } }),
      ]);
      const org = ctx().tenant!.slug, order = { open: 0, draft: 1, closed: 2 } as Record<string, number>;
      return {
        jobs: jobs.map((j) => ({ ...j, url: jobsUrl(org, j.slug), late: !!j.closesOn && j.closesOn < istToday(), counts: Object.fromEntries(counts.filter((c) => c.jobId === j.id).map((c) => [c.stage, c._count])) })).sort((a, b) => order[a.status] - order[b.status]),
        url: jobsUrl(org), setting: { about: setting?.about ?? null, keepMonths: setting?.keepMonths ?? RECRUIT.keepMonths, offerText: setting?.offerText ?? null }, readyOffer: OFFER_TEXT, people, departments, waitingOffers: waiting,
        aiOn: features.has('module.ai') && !!(ai?.isEnabled && ai.apiKeyEnc), canHire: auth().permissions['hr.employee.manage'] === 'ORGANIZATION' && features.has('svc.hr_employees'),
      };
    });
  }

  saveSetting(body: unknown) {
    const i = parse(Setting, body), data = { ...i, about: i.about || null, offerText: i.offerText || null };
    return this.db.tenant(async (tx) => {
      await tx.recruitSetting.upsert({ where: { tenantId: tenantId() }, create: { tenantId: tenantId(), ...data }, update: data });
      await this.db.audit(tx, { entity: 'recruitment', entityId: 'setting', action: 'recruitment.setting_saved', newValue: { keepMonths: i.keepMonths } });
      return { ok: true };
    });
  }

  // ── Jobs ──
  private async job(tx: Tx, id: string) {
    const j = uuid.safeParse(id).success ? await tx.jobOpening.findUnique({ where: { id } }) : null;
    if (!j) throw new NotFoundException({ code: 'JOB_NOT_FOUND', message: 'Job opening not found' });
    return j;
  }
  saveJob(id: string | null, body: unknown) {
    const { questions, ...i } = parse(Job, body), data = { ...i, city: i.city || null, questions: questions as unknown as Prisma.InputJsonValue };
    return this.db.tenant(async (tx) => {
      if (i.departmentId && !(await tx.department.count({ where: { id: i.departmentId } }))) throw new BadRequestException({ code: 'DEPARTMENT_NOT_FOUND', message: 'Department not found' });
      if (id) { await this.job(tx, id); await tx.jobOpening.update({ where: { id }, data }); }
      else {
        const slug = `${i.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'job'}-${randomToken(6).toLowerCase().replace(/[^a-z0-9]/g, 'x').slice(0, 5)}`;
        id = (await tx.jobOpening.create({ data: { ...data, slug, tenantId: tenantId(), createdById: auth().userId } })).id;
      }
      await this.db.audit(tx, { entity: 'job_opening', entityId: id, action: 'recruitment.job_saved', newValue: { title: i.title } });
      return { id };
    });
  }
  setStatus(id: string, body: unknown) {
    const { status } = parse(z.object({ status: z.enum(['draft', 'open', 'closed']) }).strict(), body);
    return this.db.tenant(async (tx) => {
      const j = await this.job(tx, id);
      if (status === 'open') {
        if (j.description.length < 30) throw new BadRequestException({ code: 'NO_DESCRIPTION', message: 'Describe the work first, in a few sentences' });
        if (!j.city && j.place !== 'home') throw new BadRequestException({ code: 'NO_CITY', message: 'Fill in the city first' });
        if (j.closesOn && j.closesOn < istToday()) throw new BadRequestException({ code: 'PAST', message: 'The last day to apply has passed. Choose a new one.' });
      }
      await tx.jobOpening.update({ where: { id }, data: { status, ...(status === 'open' && !j.publishedAt ? { publishedAt: new Date() } : {}) } });
      await this.db.audit(tx, { entity: 'job_opening', entityId: id, action: `recruitment.job_${status}`, newValue: { title: j.title } });
      return { ok: true };
    });
  }
  oneJob(id: string) {
    return this.db.tenant(async (tx) => {
      const j = await this.job(tx, id);
      const rows = await tx.jobCandidate.findMany({ where: { jobId: j.id }, orderBy: { createdAt: 'desc' }, take: 1_000, select: { id: true, name: true, city: true, years: true, stage: true, stageAt: true, createdAt: true, source: true, resumeName: true, interviews: { where: { status: { not: 'cancelled' } }, select: { startsAt: true, status: true, feedback: { select: { rating: true } } }, orderBy: { startsAt: 'desc' } }, offers: { orderBy: { createdAt: 'desc' }, take: 1, select: { status: true } } } });
      return {
        job: { ...j, url: jobsUrl(ctx().tenant!.slug, j.slug) },
        candidates: rows.map(({ interviews, offers, resumeName, ...c }) => { const stars = interviews.flatMap((i) => i.feedback.map((f) => f.rating)); return { ...c, resume: !!resumeName, next: interviews.filter((i) => i.status === 'planned').at(-1)?.startsAt ?? null, rating: stars.length ? Math.round((stars.reduce((a, b) => a + b, 0) / stars.length) * 10) / 10 : null, offer: offers[0]?.status ?? null }; }),
      };
    });
  }
  async describe(body: unknown) {
    rateLimit(`recruit-ai:${tenantId()}`, 10);
    const i = parse(z.object({ title: z.string().trim().min(3).max(120), notes: z.string().trim().max(1_000).default(''), employmentType: z.enum(keys(JOB_TYPES)), place: z.enum(keys(JOB_PLACES)), city: z.string().max(80).nullable().default(null), yearsMin: years.default(null), yearsMax: years.default(null) }).strict(), body);
    const r = await this.ai.json('job_text', JOB_TEXT_SCHEMA,
      'You write job openings for small Indian businesses in simple English. Plain text without markdown: 1 short paragraph on the job, then "What you will do" with 4 to 6 lines starting with "- ", then "What we look for" with 3 to 5 such lines. At most 200 words. Never ask for or mention gender, age, religion, caste, marital status, looks or disability. Never invent pay, benefits, or facts about the company. Give up to 8 short skills.',
      `Company: ${ctx().tenant!.name}\nJob: ${i.title}\nType: ${JOB_TYPES[i.employmentType]}, ${JOB_PLACES[i.place]}${i.city ? `, ${i.city}` : ''}\nExperience: ${jobYears(i.yearsMin, i.yearsMax) ?? 'open'}\nNotes from the owner: ${i.notes || '-'}`);
    return readJobText(r);
  }

  // ── Candidates ──
  add(jobId: string, body: unknown) {
    const { mobile, email, ...i } = parse(Manual, body), phone = normalizeMobile(mobile);
    if (!phone) throw new BadRequestException({ code: 'INVALID_MOBILE', message: 'Enter a valid mobile number' });
    return this.db.tenant(async (tx) => {
      const j = await this.job(tx, jobId);
      if (await tx.jobCandidate.count({ where: { jobId, mobile: phone } })) throw new ConflictException({ code: 'ALREADY_THERE', message: 'This person is already a candidate for this job' });
      const c = await tx.jobCandidate.create({ data: { tenantId: tenantId(), jobId: j.id, ...i, mobile: phone, email: email || null } });
      await event(tx, c.id, 'Added by hand');
      await this.db.audit(tx, { entity: 'job_candidate', entityId: c.id, action: 'recruitment.candidate_added', newValue: { job: j.title } });
      return { id: c.id };
    });
  }
  one(id: string) {
    return this.db.tenant(async (tx) => {
      const { uploadHash: _u, uploadUntil: _v, resumeKey: _k, tenantId: _t, job, ...c } = await candidate(tx, id);
      const [notes, interviews, offers, others] = await Promise.all([
        tx.jobNote.findMany({ where: { candidateId: id }, orderBy: { createdAt: 'desc' }, take: 200, select: { id: true, kind: true, text: true, userId: true, createdAt: true } }),
        tx.jobInterview.findMany({ where: { candidateId: id }, orderBy: { startsAt: 'desc' }, select: { id: true, startsAt: true, minutes: true, mode: true, place: true, interviewerIds: true, status: true, feedback: { select: { userId: true, rating: true, advice: true, text: true } } } }),
        tx.jobOffer.findMany({ where: { candidateId: id }, orderBy: { createdAt: 'desc' }, select: { id: true, designation: true, ctcPaise: true, joiningOn: true, validUntil: true, letter: true, status: true, sentAt: true, viewedAt: true, answeredAt: true, acceptedName: true, declineReason: true } }),
        tx.jobCandidate.findMany({ where: { id: { not: id }, OR: [{ mobile: c.mobile }, ...(c.email ? [{ email: c.email }] : [])] }, take: 10, orderBy: { createdAt: 'desc' }, select: { id: true, stage: true, createdAt: true, job: { select: { title: true } } } }),
      ]);
      const ids = [...new Set([...notes.map((n) => n.userId), ...interviews.flatMap((i) => i.interviewerIds)].filter((x): x is string => !!x))];
      const names = Object.fromEntries((await tx.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
      return { candidate: { ...c, job: { id: job.id, title: job.title, employmentType: job.employmentType, place: job.place, city: job.city, departmentId: job.departmentId } }, notes, interviews, offers, others, names };
    });
  }
  update(id: string, body: unknown) {
    const i = parsePatch(Person.partial().strict(), body), phone = i.mobile === undefined ? undefined : normalizeMobile(i.mobile);
    if (phone === null) throw new BadRequestException({ code: 'INVALID_MOBILE', message: 'Enter a valid mobile number' });
    return this.db.tenant(async (tx) => {
      const c = await candidate(tx, id);
      if (phone && phone !== c.mobile && await tx.jobCandidate.count({ where: { jobId: c.jobId, mobile: phone } })) throw new ConflictException({ code: 'ALREADY_THERE', message: 'This person is already a candidate for this job' });
      await tx.jobCandidate.update({ where: { id }, data: { ...i, ...(phone ? { mobile: phone } : {}), ...(i.email !== undefined ? { email: i.email || null } : {}) } });
      await this.db.audit(tx, { entity: 'job_candidate', entityId: id, action: 'recruitment.candidate_changed', newValue: { fields: Object.keys(i) } });
      return { ok: true };
    });
  }
  async move(id: string, body: unknown) {
    const i = parse(Move, body), org = ctx().tenant!;
    const c = await this.db.tenant(async (tx) => {
      const c = await candidate(tx, id);
      if (c.stage === 'hired') throw new ConflictException({ code: 'HIRED', message: 'This person is already hired' });
      if (['rejected', 'withdrawn'].includes(i.stage)) {
        if (await tx.jobOffer.count({ where: { candidateId: id, status: 'accepted' } })) throw new ConflictException({ code: 'ACCEPTED', message: 'This person has accepted your offer. Withdraw the offer first.' });
        if (await tx.jobInterview.count({ where: { candidateId: id, status: 'planned', startsAt: { gt: new Date() } } })) throw new ConflictException({ code: 'INTERVIEW_PLANNED', message: 'An interview is still planned. Cancel it first.' });
        await tx.jobOffer.updateMany({ where: { candidateId: id, status: { in: ['draft', 'sent'] } }, data: { status: 'withdrawn', tokenHash: null } });
      }
      await moveTo(tx, c, i.stage as CandidateStage, { reason: i.stage === 'rejected' ? i.reason : null });
      await this.db.audit(tx, { entity: 'job_candidate', entityId: id, action: 'recruitment.candidate_moved', oldValue: { stage: c.stage }, newValue: { stage: i.stage } });
      return c;
    });
    if (i.stage !== 'rejected' || !i.tell || !c.email || c.stage === 'rejected') return { ok: true, told: false };
    // The reason stays inside; the candidate gets a kind, neutral answer.
    const told = await this.mailer.send(c.email, `Your application at ${org.name}`, `Hello ${c.name},\n\nThank you for your interest in the position "${c.job.title}" and for the time you took. We have decided to go on with other candidates this time.\n\nWe wish you all the best.\n\n${org.name}`, undefined, { fromName: org.name }).then(() => true, () => false);
    return { ok: true, told };
  }
  note(id: string, body: unknown) {
    const { text: words } = parse(z.object({ text: z.string().trim().min(1, 'Write a note').max(2_000) }).strict(), body);
    return this.db.tenant(async (tx) => { await candidate(tx, id); await tx.jobNote.create({ data: { tenantId: tenantId(), candidateId: id, text: words, userId: auth().userId } }); return { ok: true }; });
  }
  async upload(id: string, q: unknown, req: Request) {
    const { name } = parse(z.object({ name: z.string().max(200).default('resume') }), q), file = await readBody(req, RECRUIT.resumeBytes);
    await this.db.tenant((tx) => candidate(tx, id));
    const data = await keepResume(tenantId(), file, name);
    const old = await this.db.tenant(async (tx) => { const c = await candidate(tx, id); await tx.jobCandidate.update({ where: { id }, data }); await event(tx, id, 'Résumé added'); return c.resumeKey; });
    if (old) await removeFiles([old]);
    return { ok: true };
  }
  async resume(id: string, res: Response) {
    const c = await this.db.tenant(async (tx) => { const c = await candidate(tx, id); await this.db.audit(tx, { entity: 'job_candidate', entityId: id, action: 'recruitment.resume_opened' }); return c; });
    return sendResume(c, res);
  }
  /** Erases the person for good, as they may ask for at any time. */
  async erase(id: string) {
    await removeFiles(await this.db.tenant(async (tx) => {
      const c = await candidate(tx, id);
      if (c.stage === 'hired') throw new ConflictException({ code: 'HIRED', message: 'This person is an employee now. Their file is under Employees.' });
      const gone = await eraseCandidates(tx, { id });
      await this.db.audit(tx, { entity: 'job_candidate', entityId: id, action: 'recruitment.candidate_erased', newValue: { job: c.job.title } });
      return gone;
    }));
    return { ok: true };
  }

  /** Makes an employee of the candidate, with what the accepted offer says. */
  hire(id: string, body: unknown) {
    const { joiningOn } = parse(z.object({ joiningOn: Day }).strict(), body);
    if (!auth().permissions[MANAGE]) throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'You do not have the hiring right' });
    return this.db.tenant(async (tx) => {
      const c = await candidate(tx, id);
      // The stage is part of the condition, so two presses make one employee.
      if (!(await tx.jobCandidate.updateMany({ where: { id, stage: { in: OPEN_STAGES } }, data: { stage: 'hired', stageAt: new Date() } })).count) throw new ConflictException({ code: 'NOT_OPEN', message: 'This person is already hired or no longer a candidate' });
      const offer = await tx.jobOffer.findFirst({ where: { candidateId: id, status: 'accepted' }, orderBy: { answeredAt: 'desc' } });
      const e = await new HrController(this.db).createIn(tx, { name: c.name, mobile: c.mobile, personalEmail: c.email, designation: (offer?.designation ?? c.job.title).slice(0, 80), departmentId: c.job.departmentId, employmentType: c.job.employmentType, workLocation: c.job.city, joiningOn, ...(offer ? { ctcPaise: offer.ctcPaise } : {}) }, true);
      await tx.jobCandidate.update({ where: { id }, data: { employeeId: e.id } });
      await event(tx, id, `Hired as ${e.employeeCode}`);
      await this.db.audit(tx, { entity: 'job_candidate', entityId: id, action: 'recruitment.hired', newValue: { employeeId: e.id, stage: CANDIDATE_STAGES.hired } });
      return { employeeId: e.id };
    });
  }
}

export async function sendResume(c: { resumeKey: string | null; resumeName: string | null; resumeType: string | null }, res: Response) {
  if (!c.resumeKey) throw new NotFoundException({ code: 'NO_RESUME', message: 'No résumé was added' });
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  return new StreamableFile(await storage.get(c.resumeKey), { type: c.resumeType!, disposition: `attachment; filename="${c.resumeName!.replace(/"/g, '')}"` });
}

const WORK = { perm: MANAGE } as const;
/** Routes of RecruitController (Express). */
export const RecruitRoutes = controller({ prefix: 'api/v1/recruitment', feature: 'svc.recruitment', create: (get) => new RecruitController(get(DbService), get(Mailer), get(AiService)) }, (r, c) => {
  r.get('', WORK, () => c.home());
  r.put('setting', WORK, (req) => c.saveSetting(req.body));
  r.post('jobs', WORK, (req) => c.saveJob(null, req.body));
  r.post('jobs/describe', WORK, (req) => c.describe(req.body));
  r.get('jobs/:id', WORK, (req) => c.oneJob(param(req, 'id')));
  r.put('jobs/:id', WORK, (req) => c.saveJob(param(req, 'id'), req.body));
  r.post('jobs/:id/status', WORK, (req) => c.setStatus(param(req, 'id'), req.body));
  r.post('jobs/:id/candidates', WORK, (req) => c.add(param(req, 'id'), req.body));
  r.get('candidates/:id', WORK, (req) => c.one(param(req, 'id')));
  r.patch('candidates/:id', WORK, (req) => c.update(param(req, 'id'), req.body));
  r.delete('candidates/:id', WORK, (req) => c.erase(param(req, 'id')));
  r.post('candidates/:id/stage', WORK, (req) => c.move(param(req, 'id'), req.body));
  r.post('candidates/:id/notes', WORK, (req) => c.note(param(req, 'id'), req.body));
  r.post('candidates/:id/resume', WORK, (req) => c.upload(param(req, 'id'), query(req), req));
  r.get('candidates/:id/resume', WORK, (req, res) => c.resume(param(req, 'id'), res));
  r.post('candidates/:id/hire', { perm: 'hr.employee.manage', minScope: 'ORGANIZATION' }, (req) => c.hire(param(req, 'id'), req.body));
});
