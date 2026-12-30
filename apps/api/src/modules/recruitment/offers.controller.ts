import { z } from 'zod';
import type { Prisma, Tx } from '@ubos/database';
import { fillOffer, JOB_PLACES, JOB_TYPES, OFFER_TEXT, openOfferFields, type JobPlace, type JobType } from '@ubos/shared';
import { randomToken, sha256 } from '../../auth/crypto';
import { Mailer } from '../../auth/mailer';
import { auth, ctx, tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { parse } from '../../common/errors';
import { rateLimit } from '../../common/rate-limit';
import { BadRequestException, ConflictException, NotFoundException } from '../../http/exceptions';
import { controller, param } from '../../http/router';
import { candidate, dayWords, event, istToday, MANAGE, moveTo, offerUrl } from './recruit-core';

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/), words = (max: number) => z.string().trim().max(max).default('');
const Draft = z.object({ designation: z.string().trim().min(2).max(80), ctcPaise: z.number().int().min(100, 'Enter the pay').max(2_000_000_000), joiningOn: Day, validUntil: Day, place: words(200), duties: words(500), probation: words(100), notice: words(100) }).strict();
const Letter = z.object({ letter: z.string().trim().min(50, 'The letter is too short').max(12_000) }).strict();
type Offer = Prisma.JobOfferGetPayload<object>;

/** Offer letters (8.28): written from a template, frozen when sent, answered on a private page. */
export class OffersController {
  constructor(private db: DbService, private mailer: Mailer) {}

  /** A new letter with the template filled in. Fields left empty stay as {{field}} until somebody writes them. */
  create(candidateId: string, body: unknown) {
    const i = parse(Draft, body);
    this.dates(i.joiningOn, i.validUntil);
    return this.db.tenant(async (tx) => {
      const c = await candidate(tx, candidateId);
      if (['hired', 'rejected', 'withdrawn'].includes(c.stage)) throw new ConflictException({ code: 'NOT_OPEN', message: 'This person is already hired or no longer a candidate' });
      if (await tx.jobOffer.count({ where: { candidateId, status: { in: ['sent', 'accepted'] } } })) throw new ConflictException({ code: 'OFFER_OPEN', message: 'An offer is already with this person. Withdraw it first.' });
      const own = (await tx.recruitSetting.findUnique({ where: { tenantId: tenantId() }, select: { offerText: true } }))?.offerText || OFFER_TEXT;
      const letter = fillOffer(own, {
        name: c.name, company: ctx().tenant!.name, designation: i.designation, joining_date: dayWords(i.joiningOn), valid_until: dayWords(i.validUntil), employment_type: JOB_TYPES[c.job.employmentType as JobType], pay: `₹${Math.round(i.ctcPaise / 100).toLocaleString('en-IN')}`,
        place: i.place || c.job.city || (c.job.place === 'home' ? JOB_PLACES[c.job.place as JobPlace] : '{{place}}'), duties: i.duties || '{{duties}}', probation: i.probation || '{{probation}}', notice: i.notice || '{{notice}}',
      });
      await tx.jobOffer.deleteMany({ where: { candidateId, status: 'draft' } });
      const o = await tx.jobOffer.create({ data: { tenantId: tenantId(), candidateId, designation: i.designation, ctcPaise: i.ctcPaise, joiningOn: i.joiningOn, validUntil: i.validUntil, letter, createdById: auth().userId } });
      await this.db.audit(tx, { entity: 'job_offer', entityId: o.id, action: 'recruitment.offer_written', newValue: { designation: i.designation } });
      return { id: o.id, open: openOfferFields(letter) };
    });
  }
  edit(id: string, body: unknown) {
    const { letter } = parse(Letter, body);
    return this.db.tenant(async (tx) => {
      await this.row(tx, id);
      if (!(await tx.jobOffer.updateMany({ where: { id, status: 'draft' }, data: { letter } })).count) throw new ConflictException({ code: 'SENT', message: 'A letter that was sent cannot be changed. Withdraw it and write a new one.' });
      return { open: openOfferFields(letter) };
    });
  }
  /** Sends the letter, or makes a fresh link for one that is still waiting. The link is shown once, to share it by WhatsApp too. */
  async send(id: string) {
    rateLimit(`offer-send:${tenantId()}`, 30);
    const token = randomToken(32), org = ctx().tenant!;
    const { c, o } = await this.db.tenant(async (tx) => {
      const o = await this.row(tx, id), c = await candidate(tx, o.candidateId), open = openOfferFields(o.letter);
      if (open.length) throw new BadRequestException({ code: 'OPEN_FIELDS', message: 'Some fields of the letter are still empty', details: { fields: open } });
      if (o.validUntil < istToday()) throw new BadRequestException({ code: 'PAST', message: 'The last day to answer has passed. Write a new offer.' });
      if (['hired', 'rejected', 'withdrawn'].includes(c.stage)) throw new ConflictException({ code: 'NOT_OPEN', message: 'This person is already hired or no longer a candidate' });
      if (o.status === 'draft' && await tx.jobOffer.count({ where: { candidateId: c.id, status: { in: ['sent', 'accepted'] } } })) throw new ConflictException({ code: 'OFFER_OPEN', message: 'An offer is already with this person. Withdraw it first.' });
      if (!(await tx.jobOffer.updateMany({ where: { id, status: { in: ['draft', 'sent'] } }, data: { status: 'sent', sentAt: o.sentAt ?? new Date(), tokenHash: sha256(token) } })).count) throw new ConflictException({ code: 'ANSWERED', message: 'This offer was already answered or withdrawn' });
      await moveTo(tx, c, 'offer');
      await event(tx, c.id, o.status === 'draft' ? 'Offer letter sent' : 'New link for the offer letter');
      await this.db.audit(tx, { entity: 'job_offer', entityId: id, action: 'recruitment.offer_sent', newValue: { candidateId: c.id } });
      return { c, o };
    });
    const url = offerUrl(org.slug, token);
    const told = !!c.email && await this.mailer.send(c.email, `Your offer letter from ${org.name}`, `Hello ${c.name},\n\nWe would like you to join us as ${o.designation}. Read your offer letter and answer here:\n${url}\n\nPlease answer by ${dayWords(o.validUntil)}. The link is only for you, so please do not pass it on.\n\n${org.name}`, undefined, { fromName: org.name }).then(() => true, () => false);
    return { url, told, name: c.name, mobile: c.mobile };
  }
  async withdraw(id: string) {
    const r = await this.db.tenant(async (tx) => {
      const o = await this.row(tx, id), c = await candidate(tx, o.candidateId);
      if (c.stage === 'hired') throw new ConflictException({ code: 'HIRED', message: 'This person is already hired' });
      if (!(await tx.jobOffer.updateMany({ where: { id, status: { in: ['sent', 'accepted'] } }, data: { status: 'withdrawn', tokenHash: null } })).count) throw new ConflictException({ code: 'ANSWERED', message: 'This offer was already answered or withdrawn' });
      await event(tx, c.id, 'Offer withdrawn');
      await this.db.audit(tx, { entity: 'job_offer', entityId: id, action: 'recruitment.offer_withdrawn', oldValue: { status: o.status } });
      return c;
    });
    const org = ctx().tenant!;
    const told = !!r.email && await this.mailer.send(r.email, `About your offer from ${org.name}`, `Hello ${r.name},\n\nWe have withdrawn the offer letter we sent you. Please contact us if you have questions.\n\n${org.name}`, undefined, { fromName: org.name }).then(() => true, () => false);
    return { ok: true, told };
  }
  remove(id: string) {
    return this.db.tenant(async (tx) => { if (!(await tx.jobOffer.deleteMany({ where: { id, status: 'draft' } })).count) throw new NotFoundException({ code: 'OFFER_NOT_FOUND', message: 'Offer not found' }); return { ok: true }; });
  }
  /** The printed letter for the office. */
  print(id: string) {
    return this.db.tenant(async (tx) => { const o = await this.row(tx, id); return { organization: ctx().tenant!.name, letter: o.letter, status: o.status, sentAt: o.sentAt, answeredAt: o.answeredAt, acceptedName: o.acceptedName }; });
  }

  private dates(joining: string, until: string) {
    if (until < istToday()) throw new BadRequestException({ code: 'WRONG_DATE', message: 'The last day to answer must be today or later' });
    if (joining < istToday()) throw new BadRequestException({ code: 'WRONG_DATE', message: 'The joining date must be today or later' });
  }
  private async row(tx: Tx, id: string): Promise<Offer> {
    const o = z.string().uuid().safeParse(id).success ? await tx.jobOffer.findUnique({ where: { id } }) : null;
    if (!o) throw new NotFoundException({ code: 'OFFER_NOT_FOUND', message: 'Offer not found' });
    return o;
  }
}

const WORK = { perm: MANAGE } as const;
/** Routes of OffersController (Express). */
export const OfferRoutes = controller({ prefix: 'api/v1/recruitment', feature: 'svc.recruitment', create: (get) => new OffersController(get(DbService), get(Mailer)) }, (r, c) => {
  r.post('candidates/:id/offers', WORK, (req) => c.create(param(req, 'id'), req.body));
  r.get('offers/:id', WORK, (req) => c.print(param(req, 'id')));
  r.patch('offers/:id', WORK, (req) => c.edit(param(req, 'id'), req.body));
  r.delete('offers/:id', WORK, (req) => c.remove(param(req, 'id')));
  r.post('offers/:id/send', WORK, (req) => c.send(param(req, 'id')));
  r.post('offers/:id/withdraw', WORK, (req) => c.withdraw(param(req, 'id')));
});
