import { z } from 'zod';
import type { Prisma, Tx } from '@ubos/database';
import { checkAnswers, normalizeMobile, starsText, type SurveyQuestion } from '@ubos/shared';
import { sha256 } from '../../auth/crypto';
import { tenantFeatures } from '../../common/auth-for';
import { checkHuman, withoutBotFields } from '../../common/bot-guard';
import { DbService } from '../../common/db.service';
import { parse } from '../../common/errors';
import { emitEvent } from '../../common/events';
import { activity } from '../../common/lead-ops';
import { notify } from '../../common/notify';
import { BadRequestException, ConflictException, NotFoundException } from '../../http/exceptions';
import { controller, param } from '../../http/router';
import { asTenantWith, rateLimit } from '../integration-runtime';

const Answer = z.object({
  rating: z.number().int().min(1, 'Please choose the stars').max(5), comment: z.string().trim().max(2000).optional(), answers: z.record(z.string().max(40), z.unknown()).default({}),
  name: z.string().trim().max(120).optional(), phone: z.string().trim().max(20).optional(),
}).strict();
type Survey = Prisma.SurveyGetPayload<object>;
type SurveyResponse = Prisma.SurveyResponseGetPayload<object>;
type Found = { survey: Survey; invite: SurveyResponse | null };

/**
 * The page a customer answers on, /survey/<org>/<key> (8.3), without signing in. The key is either the secret link of
 * one request (works once, for 30 days) or a survey's open link. It never shows anything about the customer.
 */
export class PublicSurveyController {
  constructor(private db: DbService) {}

  view(org: string, key: string, ip: string) {
    return asTenantWith('svc.surveys', this.db, org, (t) => {
      rateLimit(`survey-view:${t.id}:${ip}`, 60);
      return this.db.tenant(async (tx) => {
        const { survey: s, invite } = await this.find(tx, key);
        const state = invite ? (invite.status === 'answered' ? 'answered' : this.live(invite) ? 'open' : 'expired') : 'open';
        const head = { organization: t.name, state, thanks: s.thanks, reviewUrl: state === 'answered' ? await this.reviewUrl(tx, s.workspaceId) : null };
        return state === 'open' ? { ...head, open: !invite, question: s.question, intro: s.intro, questions: s.questions as unknown as SurveyQuestion[] } : head;
      });
    });
  }

  async answer(org: string, key: string, raw: unknown, ip: string) {
    return asTenantWith('svc.surveys', this.db, org, async (t) => {
      rateLimit(`survey-answer:${t.id}:${ip}`, 30); // customers in one shop share its Wi-Fi address
      if ((await checkHuman(raw, ip, 'survey')) === 'bot') return { ok: true };
      const input = parse(Answer, withoutBotFields((raw ?? {}) as Record<string, unknown>));
      return this.db.tenant(async (tx) => {
        const { survey: s, invite } = await this.find(tx, key);
        if (invite?.status === 'answered') throw new ConflictException({ code: 'ALREADY_ANSWERED', message: 'You have already answered. Thank you!' });
        if (invite && !this.live(invite)) throw new ConflictException({ code: 'LINK_EXPIRED', message: 'This link is no longer open' });
        const checked = checkAnswers(s.questions as unknown as SurveyQuestion[], input.answers);
        if (!checked.ok) throw new BadRequestException({ code: 'CHECK_ANSWERS', message: checked.message, details: { question: checked.id } });
        const phone = !invite && input.phone ? normalizeMobile(input.phone) : null;
        if (!invite && input.phone && !phone) throw new BadRequestException({ code: 'INVALID_MOBILE', message: 'Enter a valid mobile number' });
        const data = { status: 'answered', rating: input.rating, comment: input.comment || null, answers: checked.answers as unknown as object[], answeredAt: new Date(), isLow: input.rating <= s.lowRating };
        let id: string;
        if (invite) {
          // The status is part of the condition, so a link sent twice at the same moment still counts once.
          const done = await tx.surveyResponse.updateMany({ where: { id: invite.id, status: { in: ['sent', 'failed'] } }, data });
          if (!done.count) throw new ConflictException({ code: 'ALREADY_ANSWERED', message: 'You have already answered. Thank you!' });
          id = invite.id;
          await this.record(tx, invite, input.rating, input.comment);
        } else {
          id = (await tx.surveyResponse.create({ data: { tenantId: t.id, workspaceId: s.workspaceId, surveyId: s.id, kind: 'open', channel: 'link', contactName: input.name || null, contactPhone: phone, ...data } })).id;
        }
        await this.db.audit(tx, { workspaceId: s.workspaceId, entity: 'survey_response', entityId: id, action: 'survey.answered', newValue: { surveyId: s.id, rating: input.rating, open: !invite }, actorType: 'customer', actorId: invite?.customerId ?? undefined });
        await emitEvent(tx, t.id, s.workspaceId, 'survey.answered', { surveyId: s.id, surveyName: s.name, responseId: id, rating: input.rating, customerId: invite?.customerId ?? null, leadId: invite?.leadId ?? null, ticketId: invite?.ticketId ?? null });
        if (data.isLow) await this.alert(tx, s, invite, input);
        return { ok: true, thanks: s.thanks, reviewUrl: await this.reviewUrl(tx, s.workspaceId) };
      });
    });
  }

  /** The secret link first, then the open link. Every miss answers the same way. */
  private async find(tx: Tx, key: string): Promise<Found> {
    if (/^[A-Za-z0-9_-]{10,64}$/.test(key)) {
      const r = await tx.surveyResponse.findUnique({ where: { tokenHash: sha256(key) }, include: { survey: true } });
      if (r && !r.survey.isArchived) { const { survey, ...invite } = r; return { survey, invite }; }
      const survey = r ? null : await tx.survey.findFirst({ where: { openKey: key, openLink: true, isActive: true, isArchived: false } });
      if (survey) return { survey, invite: null };
    }
    throw new NotFoundException({ code: 'SURVEY_NOT_FOUND', message: 'This survey is not open' });
  }

  /** The Google review link (8.27) is offered to everyone who answered, whatever the stars: Google forbids choosing. */
  private async reviewUrl(tx: Tx, workspaceId: string) {
    const r = await tx.reviewSetup.findFirst({ where: { workspaceId, onSurvey: true }, select: { reviewUrl: true } });
    return r?.reviewUrl && (await tenantFeatures(tx)).features.has('svc.reviews') ? r.reviewUrl : null;
  }

  private live(r: SurveyResponse) {
    return (r.status === 'sent' || r.status === 'failed') && !!r.expiresAt && r.expiresAt > new Date();
  }

  /** The rating also shows on the ticket, the lead's history and the after-sale process it was about. */
  private async record(tx: Tx, r: SurveyResponse, rating: number, comment?: string) {
    const text = `Customer rating: ${starsText(rating)}${comment ? ` — ${comment}` : ''}`;
    if (r.ticketId) await tx.ticketMessage.create({ data: { tenantId: r.tenantId, ticketId: r.ticketId, kind: 'event', body: text } });
    const lead = r.leadId ? await tx.lead.findUnique({ where: { id: r.leadId } }) : null;
    if (lead) await tx.leadActivity.create({ data: activity(lead, null, { type: 'process', remark: text, data: { surveyResponseId: r.id } }) });
    if (r.processRunId) {
      // A rating the team already wrote down stays.
      const set = await tx.processRun.updateMany({ where: { id: r.processRunId, rating: null }, data: { rating, ratingNote: comment || null } });
      if (set.count && lead) await tx.lead.update({ where: { id: lead.id }, data: { rating } });
    }
  }

  /** A low rating goes to the person who served the customer and the managers of the help desk. */
  private async alert(tx: Tx, s: Survey, r: SurveyResponse | null, a: { rating: number; comment?: string; name?: string }) {
    const [ticket, lead, customer, managers] = await Promise.all([
      r?.ticketId ? tx.ticket.findUnique({ where: { id: r.ticketId }, select: { assigneeId: true } }) : null,
      r?.leadId ? tx.lead.findUnique({ where: { id: r.leadId }, select: { ownerId: true } }) : null,
      r?.customerId ? tx.customer.findUnique({ where: { id: r.customerId }, select: { name: true } }) : null,
      tx.user.findMany({ where: { isActive: true, roles: { some: { OR: [{ workspaceId: s.workspaceId }, { workspaceId: null }], role: { permissions: { some: { isDeny: false, permission: { key: 'support.manage' } } } } } } }, select: { id: true } }),
    ]);
    const ids = [ticket?.assigneeId ?? lead?.ownerId, r?.createdById, ...managers.map((m) => m.id)].filter((x): x is string => !!x);
    await notify(tx, ids, { type: 'rating', title: `${customer?.name || a.name || 'A customer'} gave ${a.rating} ${a.rating === 1 ? 'star' : 'stars'}`, body: a.comment?.slice(0, 200) || s.name, link: `/app/surveys/${s.id}?tab=answers` });
  }
}

/** Routes of PublicSurveyController (Express). */
export const PublicSurveyRoutes = controller({ prefix: 'public/surveys/:org/:key', create: (get) => new PublicSurveyController(get(DbService)) }, (r, c) => {
  r.get('', {}, (req) => c.view(param(req, 'org'), param(req, 'key'), req.ip as string));
  r.post('', { status: 200 }, (req) => c.answer(param(req, 'org'), param(req, 'key'), req.body, req.ip as string));
});
