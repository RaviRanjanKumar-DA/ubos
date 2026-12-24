import QRCode from 'qrcode';
import { z } from 'zod';
import type { Prisma, Tx } from '@ubos/database';
import { answerText, MAX_QUESTIONS, QUESTION_TYPES, questionStats, ratingStats, toCsv, type SurveyAnswer, type SurveyQuestion } from '@ubos/shared';
import { randomToken } from '../../auth/crypto';
import { Mailer } from '../../auth/mailer';
import { auth, ctx, tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { parse } from '../../common/errors';
import { contact, fieldAccess } from '../../common/field-access';
import { scopeFilter, ticketScope } from '../../common/scope';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '../../http/exceptions';
import { controller, param, query } from '../../http/router';
import { newLink, sendSurveyMail, surveyUrl } from './survey-sender';

const Question = z.object({
  id: z.string().regex(/^[a-z0-9]{1,20}$/), type: z.enum(Object.keys(QUESTION_TYPES) as [keyof typeof QUESTION_TYPES]), label: z.string().trim().min(2, 'Write the question').max(200), required: z.boolean().default(false),
  options: z.array(z.string().trim().min(1).max(80)).max(10).optional(),
}).strict().superRefine((q, c) => {
  if (q.type === 'choice' && new Set(q.options ?? []).size < 2) c.addIssue({ code: 'custom', message: 'Give at least two different choices', path: ['options'] });
});
const Save = z.object({
  name: z.string().trim().min(2).max(80), question: z.string().trim().min(3).max(200), intro: z.string().trim().max(500).nullable().default(null), thanks: z.string().trim().max(300).nullable().default(null),
  questions: z.array(Question).max(MAX_QUESTIONS).default([]).refine((q) => new Set(q.map((x) => x.id)).size === q.length, 'Two questions have the same id'),
  isActive: z.boolean().default(true), onTicketResolved: z.boolean().default(false), onProcessCompleted: z.boolean().default(false), delayHours: z.number().int().min(0).max(168).default(0),
  lowRating: z.number().int().min(1).max(4).default(2), openLink: z.boolean().default(false),
}).strict();
const Send = z.object({ customerId: z.string().uuid(), ticketId: z.string().uuid().optional(), how: z.enum(['email', 'link']) }).strict();
const Answers = z.object({ show: z.enum(['all', 'low', 'open']).default('all'), page: z.coerce.number().int().min(1).max(1000).default(1) });
const PAGE = 50;
const istDate = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);

function surveyLines() {
  const a = auth();
  return { workspaceId: a.workspaceId ? a.workspaceId : { in: a.accessibleWorkspaceIds } };
}

/** Answers this person may see: the whole business line for managers; others see answers about their own tickets and leads, or that they asked for. */
export async function surveyScope(tx: Tx): Promise<Prisma.SurveyResponseWhereInput> {
  const s = auth().permissions['support.ticket.view'];
  if (s === 'WORKSPACE' || s === 'ORGANIZATION') return surveyLines();
  return { ...surveyLines(), OR: [{ ticket: await ticketScope(tx, 'support.ticket.view') }, { lead: await scopeFilter(tx, 'crm.lead.view') }, { createdById: auth().userId }] };
}

/** Surveys and ratings (8.3): the surveys of a business line, asking a customer, and what customers answered. */
export class SurveysController {
  constructor(private db: DbService, private mailer: Mailer) {}

  list() {
    return this.db.tenant(async (tx) => {
      const rows = await tx.survey.findMany({ where: { isArchived: false, ...surveyLines() }, orderBy: { createdAt: 'asc' }, take: 100 });
      const seen = await surveyScope(tx);
      const by = await tx.surveyResponse.groupBy({ by: ['surveyId'], where: { AND: [seen, { status: 'answered' }] }, _avg: { rating: true }, _count: true });
      const low = await tx.surveyResponse.groupBy({ by: ['surveyId'], where: { AND: [seen, { status: 'answered', isLow: true, handledAt: null }] }, _count: true });
      return {
        canManage: this.canManage(), canSend: !!auth().permissions['support.ticket.work'],
        rows: rows.map((s) => {
          const r = by.find((x) => x.surveyId === s.id);
          return { id: s.id, name: s.name, question: s.question, isActive: s.isActive, openLink: s.openLink, automatic: s.onTicketResolved || s.onProcessCompleted, answers: r?._count ?? 0, average: r?._avg.rating ? Math.round(r._avg.rating * 10) / 10 : null, toFollowUp: low.find((x) => x.surveyId === s.id)?._count ?? 0 };
        }),
      };
    });
  }

  detail(id: string) {
    return this.db.tenant(async (tx) => {
      const { tenantId: _t, openKey, ...s } = await this.survey(tx, id);
      const url = s.openLink ? surveyUrl(ctx().tenant!.slug, openKey) : null;
      return { ...s, openUrl: url, openQr: url ? await QRCode.toDataURL(url, { margin: 2, width: 480 }) : null, canManage: this.canManage() };
    });
  }

  create(body: unknown) {
    const input = parse(Save, body);
    const ws = this.manageLine();
    return this.db.tenant(async (tx) => {
      if ((await tx.survey.count({ where: { workspaceId: ws, isArchived: false } })) >= 100) throw new BadRequestException({ code: 'TOO_MANY', message: 'Remove a survey you no longer use first' });
      const s = await tx.survey.create({ data: { ...this.data(input), tenantId: tenantId(), workspaceId: ws, openKey: randomToken(12), createdById: auth().userId } });
      await this.db.audit(tx, { workspaceId: ws, entity: 'survey', entityId: s.id, action: 'survey.created', newValue: { name: s.name } });
      return { id: s.id };
    });
  }

  save(id: string, body: unknown) {
    const input = parse(Save, body);
    this.manageLine();
    return this.db.tenant(async (tx) => {
      const old = await this.survey(tx, id);
      await tx.survey.update({ where: { id }, data: this.data(input) });
      await this.db.audit(tx, { workspaceId: old.workspaceId, entity: 'survey', entityId: id, action: 'survey.updated', oldValue: { name: old.name, isActive: old.isActive, openLink: old.openLink, onTicketResolved: old.onTicketResolved, onProcessCompleted: old.onProcessCompleted }, newValue: input as unknown as Prisma.InputJsonValue });
      return { ok: true };
    });
  }

  /** Removes a survey from the list. Its answers are kept, and links already sent stop working. */
  archive(id: string) {
    this.manageLine();
    return this.db.tenant(async (tx) => {
      const s = await this.survey(tx, id);
      await tx.survey.update({ where: { id }, data: { isArchived: true, isActive: false } });
      await this.db.audit(tx, { workspaceId: s.workspaceId, entity: 'survey', entityId: id, action: 'survey.archived', newValue: { name: s.name } });
      return { ok: true };
    });
  }

  /** Asks one customer now: by email, or with a link the person sends themselves (WhatsApp, SMS). */
  async send(id: string, body: unknown) {
    const input = parse(Send, body);
    const org = ctx().tenant!;
    const link = newLink();
    const out = await this.db.tenant(async (tx) => {
      const s = await this.survey(tx, id);
      if (!s.isActive) throw new BadRequestException({ code: 'SURVEY_OFF', message: 'This survey is switched off' });
      const c = await tx.customer.findFirst({ where: { id: input.customerId, mergedIntoId: null, erasedAt: null, leads: { some: await scopeFilter(tx, 'crm.customer.view') } }, select: { id: true, name: true, email: true, emailOptOut: true } });
      if (!c) throw new NotFoundException({ code: 'CUSTOMER_NOT_FOUND', message: 'Customer not found' });
      const ticket = input.ticketId ? await tx.ticket.findFirst({ where: { AND: [await ticketScope(tx, 'support.ticket.work'), { id: input.ticketId, customerId: c.id, workspaceId: s.workspaceId }] }, select: { id: true, leadId: true } }) : null;
      if (input.ticketId && !ticket) throw new NotFoundException({ code: 'TICKET_NOT_FOUND', message: 'Ticket not found' });
      if (input.how === 'email') {
        if (!c.email) throw new BadRequestException({ code: 'NO_EMAIL', message: 'This customer has no email address. Send a link instead.' });
        if (c.emailOptOut) throw new BadRequestException({ code: 'OPTED_OUT', message: 'This customer does not want emails' });
        // Two presses, or two people, must not email the customer twice.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`survey:${s.id}:${c.id}`}))`;
        if (await tx.surveyResponse.count({ where: { surveyId: s.id, customerId: c.id, channel: 'email', status: { in: ['sent', 'answered'] }, createdAt: { gt: new Date(Date.now() - 86_400_000) } } })) throw new ConflictException({ code: 'ASKED_TODAY', message: 'This customer was already emailed this survey today' });
      }
      const lead = ticket?.leadId ? { id: ticket.leadId } : await tx.lead.findFirst({ where: { AND: [await scopeFilter(tx, 'crm.lead.view'), { customerId: c.id, workspaceId: s.workspaceId }] }, orderBy: { createdAt: 'desc' }, select: { id: true } });
      const r = await tx.surveyResponse.create({ data: { tenantId: tenantId(), workspaceId: s.workspaceId, surveyId: s.id, channel: input.how, customerId: c.id, leadId: lead?.id ?? null, ticketId: ticket?.id ?? null, createdById: auth().userId, ...link.data } });
      await this.db.audit(tx, { workspaceId: s.workspaceId, entity: 'survey_response', entityId: r.id, action: 'survey.sent', newValue: { surveyId: s.id, customerId: c.id, how: input.how } });
      return { id: r.id, survey: s, customer: c };
    });
    if (input.how === 'link') return { ok: true, url: surveyUrl(org.slug, link.token), question: out.survey.question };
    try { await sendSurveyMail(this.mailer, org, out.customer.email!, out.customer.name, out.survey, link.token); return { ok: true }; }
    catch {
      await this.db.tenant((tx) => tx.surveyResponse.updateMany({ where: { id: out.id, status: 'sent' }, data: { status: 'failed', problem: 'The email could not be sent' } }));
      throw new BadRequestException({ code: 'EMAIL_FAILED', message: 'The email could not be sent. Try again, or send a link.' });
    }
  }

  results(id: string) {
    return this.db.tenant(async (tx) => {
      const s = await this.survey(tx, id);
      const where = { AND: [await surveyScope(tx), { surveyId: id }] };
      const [answered, asked, waiting, notSent] = await Promise.all([
        tx.surveyResponse.findMany({ where: { AND: [where, { status: 'answered' }] }, orderBy: { answeredAt: 'desc' }, take: 10_000, select: { rating: true, kind: true, answers: true } }),
        tx.surveyResponse.count({ where: { AND: [where, { kind: 'invite', status: { in: ['sent', 'answered'] } }] } }),
        tx.surveyResponse.count({ where: { AND: [where, { status: 'queued' }] } }),
        tx.surveyResponse.count({ where: { AND: [where, { status: { in: ['failed', 'skipped'] } }] } }),
      ]);
      const all = answered.map((r) => r.answers as unknown as SurveyAnswer[]);
      return { ...ratingStats(answered.map((r) => r.rating!), asked, answered.filter((r) => r.kind === 'invite').length), waiting, notSent, questions: (s.questions as unknown as SurveyQuestion[]).map((q) => questionStats(q, all)) };
    });
  }

  answers(id: string, q: unknown) {
    const { show, page } = parse(Answers, q);
    return this.db.tenant(async (tx) => {
      await this.survey(tx, id);
      const where: Prisma.SurveyResponseWhereInput = { AND: [await surveyScope(tx), { surveyId: id, status: 'answered', ...(show === 'all' ? {} : { isLow: true }), ...(show === 'open' ? { handledAt: null } : {}) }] };
      const [total, rows] = await Promise.all([tx.surveyResponse.count({ where }), this.rows(tx, where, (page - 1) * PAGE, PAGE)]);
      return { total, pages: Math.max(1, Math.ceil(total / PAGE)), canWork: !!auth().permissions['support.ticket.work'], rows };
    });
  }

  csv(id: string) {
    if (!auth().permissions['support.ticket.view']) throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'You cannot see surveys' });
    return this.db.tenant(async (tx) => {
      const s = await this.survey(tx, id);
      const rows = await this.rows(tx, { AND: [await surveyScope(tx), { surveyId: id, status: 'answered' }] }, 0, 10_000);
      const qs = s.questions as unknown as SurveyQuestion[];
      await this.db.audit(tx, { workspaceId: s.workspaceId, entity: 'survey', entityId: id, action: 'survey.exported', newValue: { rows: rows.length } });
      return toCsv([['Date (IST)', 'Customer', 'Customer code', 'Stars', 'Comment', ...qs.map((q) => q.label), 'Follow-up'], ...rows.map((r) => [
        istDate(r.answeredAt!), r.customer?.name ?? r.contactName ?? '', r.customer?.code ?? '', r.rating, r.comment, ...qs.map((q) => { const a = r.answers.find((x) => x.id === q.id); return a ? answerText(a.value) : ''; }), r.isLow ? (r.handledAt ? `Done: ${r.handledNote ?? ''}` : 'Open') : '',
      ])]);
    });
  }

  /** Marks a low rating as followed up, with what was done. */
  handle(responseId: string, body: unknown) {
    const { note } = parse(z.object({ note: z.string().trim().min(2, 'Write what you did').max(500) }).strict(), body);
    return this.db.tenant(async (tx) => {
      const r = await tx.surveyResponse.findFirst({ where: { AND: [await surveyScope(tx), { id: responseId, status: 'answered', isLow: true }] } });
      if (!r) throw new NotFoundException({ code: 'ANSWER_NOT_FOUND', message: 'Answer not found' });
      const done = await tx.surveyResponse.updateMany({ where: { id: r.id, handledAt: null }, data: { handledAt: new Date(), handledById: auth().userId, handledNote: note } });
      if (!done.count) throw new ConflictException({ code: 'ALREADY_DONE', message: 'Someone has already followed this up' });
      await this.db.audit(tx, { workspaceId: r.workspaceId, entity: 'survey_response', entityId: r.id, action: 'survey.followed_up', newValue: { note } });
      return { ok: true };
    });
  }

  /** One customer's ratings, for the customer page. */
  forCustomer(customerId: string) {
    return this.db.tenant(async (tx) => {
      const seen = await tx.customer.findFirst({ where: { id: customerId, leads: { some: await scopeFilter(tx, 'crm.customer.view') } }, select: { id: true } });
      if (!seen) throw new NotFoundException({ code: 'CUSTOMER_NOT_FOUND', message: 'Customer not found' });
      const rows = await tx.surveyResponse.findMany({ where: { AND: [await surveyScope(tx), { customerId, status: { in: ['sent', 'answered'] } }] }, orderBy: { createdAt: 'desc' }, take: 20, include: { survey: { select: { name: true } } } });
      const surveys = auth().permissions['support.ticket.work'] ? await tx.survey.findMany({ where: { isActive: true, isArchived: false, ...surveyLines() }, select: { id: true, name: true }, orderBy: { createdAt: 'asc' } }) : [];
      return { surveys, rows: rows.map((r) => ({ id: r.id, survey: r.survey.name, status: r.status, rating: r.rating, comment: r.comment, sentAt: r.sentAt, answeredAt: r.answeredAt })) };
    });
  }

  // ── Helpers ──

  private async rows(tx: Tx, where: Prisma.SurveyResponseWhereInput, skip: number, take: number) {
    const rows = await tx.surveyResponse.findMany({ where, orderBy: [{ answeredAt: 'desc' }, { id: 'asc' }], skip, take, include: { customer: { select: { id: true, code: true, name: true } }, ticket: { select: { id: true, number: true } } } });
    const people = new Map((await tx.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.handledById).filter((x): x is string => !!x))] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
    const fa = await fieldAccess(tx);
    return rows.map((r) => ({
      id: r.id, kind: r.kind, rating: r.rating, comment: r.comment, answers: r.answers as unknown as SurveyAnswer[], answeredAt: r.answeredAt, isLow: r.isLow, customer: r.customer, ticket: r.ticket,
      contactName: r.contactName, contactPhone: contact(fa, 'mobile', r.contactPhone), handledAt: r.handledAt, handledNote: r.handledNote, handledBy: r.handledById ? people.get(r.handledById) ?? '' : null,
    }));
  }

  private async survey(tx: Tx, id: string) {
    const s = await tx.survey.findFirst({ where: { id, isArchived: false, ...surveyLines() } });
    if (!s) throw new NotFoundException({ code: 'SURVEY_NOT_FOUND', message: 'Survey not found' });
    return s;
  }

  private data(i: z.infer<typeof Save>) {
    return { ...i, intro: i.intro || null, thanks: i.thanks || null, questions: i.questions.map(({ options, ...q }) => (q.type === 'choice' ? { ...q, options } : q)) as unknown as Prisma.InputJsonValue };
  }

  private canManage() {
    return !!auth().permissions['support.manage'] && !!auth().workspaceId;
  }
  private manageLine() {
    const ws = auth().workspaceId;
    if (!ws) throw new BadRequestException({ code: 'WORKSPACE_REQUIRED', message: 'Choose a business line first' });
    if (!this.canManage()) throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'Only this business line’s managers can change this' });
    return ws;
  }
}

/** Routes of SurveysController (Express). */
export const SurveysRoutes = controller({ prefix: 'api/v1/surveys', feature: 'module.support', create: (get) => new SurveysController(get(DbService), get(Mailer)) }, (r, c) => {
  r.get('', { perm: 'support.ticket.view' }, () => c.list());
  r.post('', { perm: 'support.manage' }, (req) => c.create(req.body));
  r.get('customers/:id', { perm: 'support.ticket.view' }, (req) => c.forCustomer(param(req, 'id')));
  r.post('answers/:id/follow-up', { perm: 'support.ticket.work', status: 200 }, (req) => c.handle(param(req, 'id'), req.body));
  r.get(':id', { perm: 'support.ticket.view' }, (req) => c.detail(param(req, 'id')));
  r.put(':id', { perm: 'support.manage' }, (req) => c.save(param(req, 'id'), req.body));
  r.delete(':id', { perm: 'support.manage' }, (req) => c.archive(param(req, 'id')));
  r.get(':id/results', { perm: 'support.ticket.view' }, (req) => c.results(param(req, 'id')));
  r.get(':id/answers', { perm: 'support.ticket.view' }, (req) => c.answers(param(req, 'id'), query(req)));
  r.get(':id/answers.csv', { perm: 'crm.lead.export', headers: { 'Content-Type': 'text/csv; charset=utf-8' } }, (req) => c.csv(param(req, 'id')));
  r.post(':id/send', { perm: 'support.ticket.work', status: 200 }, (req) => c.send(param(req, 'id'), req.body));
});
