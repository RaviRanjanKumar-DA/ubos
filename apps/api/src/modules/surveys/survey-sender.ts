import type { Prisma } from '@ubos/database';
import { SURVEY_LINK_DAYS } from '@ubos/shared';
import { randomToken, sha256 } from '../../auth/crypto';
import type { Mailer } from '../../auth/mailer';
import { tenantFeatures } from '../../common/auth-for';
import type { TenantInfo } from '../../common/context';
import type { DbService } from '../../common/db.service';
import { pagesBase } from '../../common/addresses';

type Survey = Prisma.SurveyGetPayload<object>;
const PER_RUN = 50;

export const surveyUrl = (org: string, key: string) => `${pagesBase()}/survey/${encodeURIComponent(org)}/${key}`;

/** A fresh link for one customer. Only the hash is stored, so the link cannot be read back from the database. */
export function newLink() {
  const token = randomToken(24);
  return { token, data: { status: 'sent', tokenHash: sha256(token), sentAt: new Date(), expiresAt: new Date(Date.now() + SURVEY_LINK_DAYS * 86_400_000) } };
}

export function sendSurveyMail(mailer: Mailer, org: TenantInfo, to: string, name: string, s: Pick<Survey, 'question' | 'intro'>, token: string) {
  const text = `Hello ${name},\n\n${s.intro ? `${s.intro}\n\n` : ''}${s.question}\n\nPlease tell us here, it takes less than a minute:\n${surveyUrl(org.slug, token)}\n\nThis link is only for you and works for ${SURVEY_LINK_DAYS} days.\n\nThank you,\n${org.name}`;
  return mailer.send(to, `${org.name}: how did we do?`, text, undefined, { fromName: org.name });
}

/** Emails the requests that are due. Everything is checked again, because things may have changed since they were queued. */
export async function sendDueSurveys(db: DbService, mailer: Mailer, org: TenantInfo) {
  const due = await db.tenant(async (tx) => {
    const rows = await tx.surveyResponse.findMany({ where: { status: 'queued', sendAt: { lte: new Date() } }, orderBy: { sendAt: 'asc' }, take: PER_RUN, include: { survey: true, customer: true, ticket: { select: { status: true } } } });
    if (!rows.length) return [];
    const on = (await tenantFeatures(tx)).features.has('svc.surveys');
    const out: { id: string; to: string; name: string; token: string; survey: Survey }[] = [];
    for (const r of rows) {
      const c = r.customer;
      const problem = !on || !r.survey.isActive || r.survey.isArchived ? 'The survey was switched off'
        : !c || c.erasedAt || c.mergedIntoId ? 'The customer record is no longer in use'
        : !c.email ? 'No email address'
        : c.emailOptOut ? 'The customer does not want emails'
        : r.ticket && r.ticket.status !== 'resolved' && r.ticket.status !== 'closed' ? 'The ticket was opened again'
        : null;
      const link = newLink();
      // The status is part of the condition, so two runs at once cannot send the same request twice.
      const claimed = await tx.surveyResponse.updateMany({ where: { id: r.id, status: 'queued' }, data: problem ? { status: 'skipped', problem } : link.data });
      if (!problem && claimed.count) out.push({ id: r.id, to: c!.email!, name: c!.name, token: link.token, survey: r.survey });
    }
    return out;
  });
  for (const d of due) {
    try { await sendSurveyMail(mailer, org, d.to, d.name, d.survey, d.token); }
    catch { await db.tenant((tx) => tx.surveyResponse.updateMany({ where: { id: d.id, status: 'sent' }, data: { status: 'failed', problem: 'The email could not be sent' } })); }
  }
  return due.length;
}
