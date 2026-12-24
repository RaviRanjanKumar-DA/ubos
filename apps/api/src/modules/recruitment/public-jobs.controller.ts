import type { Request } from 'express';
import { z } from 'zod';
import type { Prisma, Tx } from '@ubos/database';
import { normalizeMobile, RECRUIT, type JobQuestion, type PublicJob } from '@ubos/shared';
import { randomToken, sha256 } from '../../auth/crypto';
import { Mailer } from '../../auth/mailer';
import { checkHuman, withoutBotFields } from '../../common/bot-guard';
import { tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { parse } from '../../common/errors';
import { notify } from '../../common/notify';
import { readBody } from '../../common/read-body';
import { BadRequestException, ConflictException, NotFoundException } from '../../http/exceptions';
import { controller, param, query } from '../../http/router';
import { asTenantWith, rateLimit } from '../integration-runtime';
import { candidate, event, istToday, jobsUrl, keepMonths, keepResume, moveTo, removeFiles } from './recruit-core';

const words = (max: number) => z.string().trim().max(max).optional();
const Apply = z.object({
  name: z.string().trim().min(2, 'Enter your name').max(120), mobile: z.string().trim().min(6).max(20), email: z.string().trim().toLowerCase().email().max(160), city: words(80), years: z.number().min(0).max(60).nullable().optional(),
  payNow: words(40), payWanted: words(40), noticeDays: z.number().int().min(0).max(365).nullable().optional(), message: words(2_000), answers: z.record(z.string().max(20), z.string().trim().max(1_000)).default({}), consent: z.literal(true, { message: 'Please agree that we may keep your details' }),
}).strict();
const Answer = z.discriminatedUnion('answer', [
  z.object({ answer: z.literal('accept'), name: z.string().trim().min(2, 'Type your name').max(120), agree: z.literal(true, { message: 'Please tick the box' }) }).strict(),
  z.object({ answer: z.literal('decline'), reason: words(500) }).strict(),
]);
const live = () => ({ status: 'open', OR: [{ closesOn: null }, { closesOn: { gte: istToday() } }] }) satisfies Prisma.JobOpeningWhereInput;
const shown = (j: Prisma.JobOpeningGetPayload<object>): PublicJob => ({
  slug: j.slug, title: j.title, description: j.description, employmentType: j.employmentType as PublicJob['employmentType'], place: j.place as PublicJob['place'], city: j.city, openings: j.openings, yearsMin: j.yearsMin, yearsMax: j.yearsMax, skills: j.skills,
  payMinPaise: j.showPay ? j.payMinPaise : null, payMaxPaise: j.showPay ? j.payMaxPaise : null, payPer: j.payPer as PublicJob['payPer'], publishedAt: (j.publishedAt ?? j.createdAt).toISOString(), closesOn: j.closesOn, questions: j.questions as unknown as JobQuestion[],
});

/** The open jobs of a business and the form to apply (8.28), without signing in. */
export class PublicJobsController {
  /** Tokens given to somebody who had applied before, so that the answer does not tell a stranger who applied. */
  private blank = new Map<string, number>();
  constructor(private db: DbService, private mailer: Mailer) {}

  list(org: string) {
    return asTenantWith('svc.recruitment', this.db, org, (t) => {
      return this.db.tenant(async (tx) => {
        const [jobs, setting] = await Promise.all([tx.jobOpening.findMany({ where: live(), orderBy: { publishedAt: 'desc' }, take: 200 }), tx.recruitSetting.findUnique({ where: { tenantId: t.id }, select: { about: true } })]);
        return { organization: t.name, about: setting?.about ?? null, jobs: jobs.map((j) => { const { description: _d, questions: _q, ...x } = shown(j); return x; }) };
      });
    });
  }
  one(org: string, slug: string) {
    return asTenantWith('svc.recruitment', this.db, org, (t) => {
      return this.db.tenant(async (tx) => ({ organization: t.name, keepMonths: await keepMonths(tx), job: shown(await this.job(tx, slug)) }));
    });
  }

  apply(org: string, slug: string, raw: unknown, ip: string) {
    return asTenantWith('svc.recruitment', this.db, org, async (t) => {
      rateLimit(`jobs-apply:${t.id}:${ip}`, 10);
      if ((await checkHuman(raw, ip, 'jobs')) === 'bot') return { ok: true, upload: this.blankToken() };
      const { consent: _c, answers, mobile, ...i } = parse(Apply, withoutBotFields((raw ?? {}) as Record<string, unknown>)), phone = normalizeMobile(mobile);
      if (!phone) throw new BadRequestException({ code: 'INVALID_MOBILE', message: 'Enter a valid mobile number' });
      const upload = randomToken(32);
      const made = await this.db.tenant(async (tx) => {
        const j = await this.job(tx, slug), kept: { label: string; value: string }[] = [];
        for (const q of j.questions as unknown as JobQuestion[]) {
          const value = (answers[q.id] ?? '').trim();
          if (!value && q.required) throw new BadRequestException({ code: 'CHECK_ANSWERS', message: 'Please answer every question marked with *', details: { question: q.id } });
          if (value && q.type === 'yesno' && !['Yes', 'No'].includes(value)) throw new BadRequestException({ code: 'CHECK_ANSWERS', message: 'Please choose yes or no', details: { question: q.id } });
          if (value) kept.push({ label: q.label, value });
        }
        // skipDuplicates: the first application of a mobile number counts, also when two arrive together.
        const now = new Date(), id = crypto.randomUUID();
        const done = await tx.jobCandidate.createMany({ data: [{ id, tenantId: t.id, jobId: j.id, ...i, mobile: phone, answers: kept as unknown as Prisma.InputJsonValue, consentAt: now, uploadHash: sha256(upload), uploadUntil: new Date(now.getTime() + 30 * 60_000) }], skipDuplicates: true });
        if (!done.count) return null;
        await tx.jobNote.create({ data: { tenantId: t.id, candidateId: id, kind: 'event', text: 'Applied on the jobs page' } });
        await this.db.audit(tx, { entity: 'job_candidate', entityId: id, action: 'recruitment.applied', newValue: { job: j.title }, actorType: 'customer' });
        await notify(tx, [j.createdById], { type: 'assignment', title: `New application: ${i.name}`, body: j.title, link: `/app/recruitment/candidates/${id}` });
        return j;
      });
      if (!made) return { ok: true, upload: this.blankToken() };
      this.mailer.send(i.email, `We received your application: ${made.title}`, `Hello ${i.name},\n\nThank you for applying for "${made.title}" at ${t.name}. We will read your application and contact you.\n\nAll our open jobs: ${jobsUrl(t.slug)}\n\nIf you want us to delete your details, just answer us and say so.\n\n${t.name}`, undefined, { fromName: t.name }).catch(() => undefined);
      return { ok: true, upload };
    });
  }
  /** The résumé comes right after the form, once, with the token the form gave. */
  resume(org: string, q: unknown, req: Request) {
    return asTenantWith('svc.recruitment', this.db, org, async (t) => {
      rateLimit(`jobs-resume:${t.id}:${req.ip}`, 10);
      const { token, name } = parse(z.object({ token: z.string().min(20).max(80), name: z.string().max(200).default('resume') }), q), uploadHash = sha256(token), file = await readBody(req, RECRUIT.resumeBytes);
      if ((this.blank.get(uploadHash) ?? 0) > Date.now()) return { ok: true };
      const c = await this.db.tenant((tx) => tx.jobCandidate.findFirst({ where: { uploadHash, uploadUntil: { gt: new Date() } }, select: { id: true } }));
      if (!c) throw new ConflictException({ code: 'LINK_EXPIRED', message: 'It took too long to add the file. Your application itself has arrived.' });
      const data = await keepResume(t.id, file, name);
      const done = await this.db.tenant((tx) => tx.jobCandidate.updateMany({ where: { id: c.id, uploadHash }, data: { ...data, uploadHash: null, uploadUntil: null } }));
      if (!done.count) await removeFiles([data.resumeKey]);
      return { ok: true };
    });
  }

  private blankToken() {
    const now = Date.now(), token = randomToken(32);
    for (const [k, until] of this.blank) if (until < now) this.blank.delete(k);
    if (this.blank.size < 5_000) this.blank.set(sha256(token), now + 30 * 60_000);
    return token;
  }
  private async job(tx: Tx, slug: string) {
    const j = /^[a-z0-9-]{3,70}$/.test(slug) ? await tx.jobOpening.findFirst({ where: { slug, ...live() } }) : null;
    if (!j) throw new NotFoundException({ code: 'JOB_NOT_FOUND', message: 'This job is no longer open' });
    return j;
  }
}

/** The private page of one offer letter: read it, accept it or say no. */
export class PublicOfferController {
  constructor(private db: DbService, private mailer: Mailer) {}

  view(org: string, token: string, ip: string) {
    return asTenantWith('svc.recruitment', this.db, org, (t) => {
      rateLimit(`offer-view:${t.id}:${ip}`, 60);
      return this.db.tenant(async (tx) => {
        const o = await this.find(tx, token);
        if (!o.viewedAt && o.status === 'sent') { await tx.jobOffer.updateMany({ where: { id: o.id, viewedAt: null }, data: { viewedAt: new Date() } }); await event(tx, o.candidateId, 'Offer letter opened', true); }
        return { organization: t.name, letter: o.letter, validUntil: o.validUntil, state: o.status === 'sent' && o.validUntil < istToday() ? 'expired' : o.status, acceptedName: o.acceptedName, answeredAt: o.answeredAt };
      });
    });
  }
  answer(org: string, token: string, body: unknown, ip: string) {
    return asTenantWith('svc.recruitment', this.db, org, async (t) => {
      rateLimit(`offer-answer:${t.id}:${ip}`, 20);
      const i = parse(Answer, body), yes = i.answer === 'accept';
      const { c, o } = await this.db.tenant(async (tx) => {
        const o = await this.find(tx, token), c = await candidate(tx, o.candidateId);
        const data = { answeredAt: new Date(), ...(i.answer === 'accept' ? { status: 'accepted', acceptedName: i.name, acceptedIp: ip } : { status: 'declined', declineReason: i.reason || null }) };
        // Status and last day are part of the condition: one answer, and none after a withdrawal.
        if (!(await tx.jobOffer.updateMany({ where: { id: o.id, status: 'sent', validUntil: { gte: istToday() } }, data })).count) throw new ConflictException({ code: 'OFFER_CLOSED', message: 'This offer was already answered or is no longer open' });
        await event(tx, c.id, yes ? 'Accepted the offer' : 'Declined the offer', true);
        if (!yes) await moveTo(tx, c, 'withdrawn', {}, true);
        await this.db.audit(tx, { entity: 'job_offer', entityId: o.id, action: yes ? 'recruitment.offer_accepted' : 'recruitment.offer_declined', newValue: { candidateId: c.id }, actorType: 'customer' });
        await notify(tx, [...new Set([o.createdById, c.job.createdById])], { type: 'assignment', title: yes ? `${c.name} accepted your offer` : `${c.name} declined your offer`, body: i.answer === 'decline' ? i.reason?.slice(0, 200) : c.job.title, link: `/app/recruitment/candidates/${c.id}` });
        return { c, o };
      });
      if (yes && c.email) this.mailer.send(c.email, `You accepted the offer from ${t.name}`, `Hello ${c.name},\n\nThank you for accepting our offer for the position ${o.designation}. We will contact you about your first day.\n\nThe letter you accepted:\n\n${o.letter}`, undefined, { fromName: t.name }).catch(() => undefined);
      return { ok: true };
    });
  }
  private async find(tx: Tx, token: string) {
    const o = /^[A-Za-z0-9_-]{20,80}$/.test(token) ? await tx.jobOffer.findFirst({ where: { tokenHash: sha256(token), tenantId: tenantId() } }) : null;
    if (!o) throw new NotFoundException({ code: 'OFFER_NOT_FOUND', message: 'This offer letter is not available. Please ask for a new link.' });
    return o;
  }
}

/** Routes of PublicJobsController (Express). */
export const PublicJobRoutes = controller({ prefix: 'public/jobs/:org', create: (get) => new PublicJobsController(get(DbService), get(Mailer)) }, (r, c) => {
  r.get('', {}, (req) => c.list(param(req, 'org')));
  r.post('resume', { status: 200 }, (req) => c.resume(param(req, 'org'), query(req), req));
  r.get(':slug', {}, (req) => c.one(param(req, 'org'), param(req, 'slug')));
  r.post(':slug', { status: 200 }, (req) => c.apply(param(req, 'org'), param(req, 'slug'), req.body, req.ip as string));
});
/** Routes of PublicOfferController (Express). */
export const PublicOfferRoutes = controller({ prefix: 'public/offer/:org/:token', create: (get) => new PublicOfferController(get(DbService), get(Mailer)) }, (r, c) => {
  r.get('', {}, (req) => c.view(param(req, 'org'), param(req, 'token'), req.ip as string));
  r.post('', { status: 200 }, (req) => c.answer(param(req, 'org'), param(req, 'token'), req.body, req.ip as string));
});
