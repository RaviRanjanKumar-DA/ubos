import { BadRequestException, NotFoundException } from '../../http/exceptions';
import { Logger } from '../../common/logger';
import { z } from 'zod';
import type { Tx } from '@ubos/database';
import { normalizeMobile } from '@ubos/shared';
import { DbService } from '../../common/db.service';
import { parse } from '../../common/errors';
import { findCustomer, nextCustomerCode } from '../../common/customers';
import { privacySettings, recordConsent } from '../../common/consent';
import { raiseTicket } from '../../common/support-clock';
import { notify } from '../../common/notify';
import { Mailer } from '../../auth/mailer';
import { asTenantWith, rateLimit } from '../integration-runtime';
import { controller, header, param, query } from '../../http/router';

const ListQuery = z.object({ q: z.string().trim().max(100).optional(), category: z.string().trim().max(60).optional(), line: z.string().uuid().optional() });
const Feedback = z.object({ helpful: z.boolean() });
const NewTicket = z.object({
  lineId: z.string().uuid(), name: z.string().trim().min(2).max(120), email: z.string().trim().toLowerCase().email().max(160), mobile: z.string().trim().max(20).optional().or(z.literal('')),
  subject: z.string().trim().min(3).max(160), description: z.string().trim().min(5).max(5000), _hp: z.string().optional(), _consent: z.boolean().optional(), articleId: z.string().uuid().optional(),
});

/**
 * The public help centre (6.6): published articles marked public, of business lines that switched it on, at
 * /help/<org>. Visitors can search, say whether an article helped, and raise a ticket. No sign-in.
 */
export class PublicHelpController {
  private readonly log = new Logger('HelpCentre');
  constructor(private db: DbService, private mailer: Mailer) {}

  private async lines(tx: Tx) {
    const settings = await tx.supportSetting.findMany({ where: { helpCentre: true } });
    const ws = await tx.workspace.findMany({ where: { id: { in: settings.map((s) => s.workspaceId) }, isArchived: false }, select: { id: true, name: true } });
    return ws.map((w) => { const s = settings.find((x) => x.workspaceId === w.id)!; return { id: w.id, name: w.name, title: s.helpTitle, intro: s.helpIntro, ticketForm: s.ticketForm }; });
  }

  home(org: string, query: unknown) {
    const q = parse(ListQuery, query);
    return asTenantWith('module.support', this.db, org, (t) => this.db.tenant(async (tx) => {
      const lines = await this.lines(tx);
      if (!lines.length) throw new NotFoundException({ code: 'NO_HELP_CENTRE', message: 'This help centre is not open' });
      const ids = q.line && lines.some((l) => l.id === q.line) ? [q.line] : lines.map((l) => l.id);
      const base = { workspaceId: { in: ids }, status: 'published', isPublic: true, isArchived: false };
      const rows = await tx.kbArticle.findMany({
        where: { ...base, ...(q.category ? { category: q.category } : {}), ...(q.q ? { OR: [{ title: { contains: q.q, mode: 'insensitive' as const } }, { body: { contains: q.q, mode: 'insensitive' as const } }] } : {}) },
        orderBy: q.q ? { views: 'desc' } : { updatedAt: 'desc' }, take: 100, select: { id: true, title: true, category: true, body: true, workspaceId: true, views: true },
      });
      const cats = await tx.kbArticle.findMany({ where: base, distinct: ['category'], select: { category: true } });
      const p = await privacySettings(tx);
      return {
        organization: t.name, lines, categories: cats.map((c) => c.category).filter(Boolean),
        articles: rows.map((a) => ({ id: a.id, title: a.title, category: a.category, lineId: a.workspaceId, excerpt: plain(a.body).slice(0, 200) })),
        privacy: { required: p.requireFormConsent, text: p.noticeText, url: p.noticeUrl },
      };
    }));
  }

  article(org: string, id: string) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new NotFoundException({ code: 'ARTICLE_NOT_FOUND', message: 'Article not found' });
    return asTenantWith('module.support', this.db, org, (t) => this.db.tenant(async (tx) => {
      const lines = await this.lines(tx);
      const a = await tx.kbArticle.findFirst({ where: { id, workspaceId: { in: lines.map((l) => l.id) }, status: 'published', isPublic: true, isArchived: false } });
      if (!a) throw new NotFoundException({ code: 'ARTICLE_NOT_FOUND', message: 'Article not found' });
      await tx.kbArticle.update({ where: { id }, data: { views: { increment: 1 } } });
      const related = await tx.kbArticle.findMany({ where: { id: { not: id }, workspaceId: a.workspaceId, status: 'published', isPublic: true, isArchived: false, ...(a.category ? { category: a.category } : {}) }, select: { id: true, title: true }, orderBy: { views: 'desc' }, take: 5 });
      return { organization: t.name, id: a.id, title: a.title, body: a.body, category: a.category, updatedAt: a.updatedAt, line: lines.find((l) => l.id === a.workspaceId), related };
    }));
  }

  feedback(org: string, id: string, body: unknown, ip: string) {
    const { helpful } = parse(Feedback, body);
    return asTenantWith('module.support', this.db, org, (t) => {
      rateLimit(`help-feedback:${t.id}:${ip}`, 20);
      return this.db.tenant(async (tx) => {
        const lines = await this.lines(tx);
        const done = await tx.kbArticle.updateMany({ where: { id, workspaceId: { in: lines.map((l) => l.id) }, status: 'published', isPublic: true, isArchived: false }, data: helpful ? { helpfulYes: { increment: 1 } } : { helpfulNo: { increment: 1 } } });
        if (!done.count) throw new NotFoundException({ code: 'ARTICLE_NOT_FOUND', message: 'Article not found' });
        return { ok: true };
      });
    });
  }

  /** A question from the help centre becomes a ticket on the customer's record (found by email or mobile, else new). */
  async ticket(org: string, body: unknown, ip: string, ua: string | undefined) {
    const input = parse(NewTicket, body);
    const out = await asTenantWith('module.support', this.db, org, (t) => {
      rateLimit(`help-ticket:${t.id}:${ip}`, 5);
      if (input._hp) return Promise.resolve({ ok: true, number: 0, email: null as string | null, org: t.name }); // a bot filled the hidden field
      return this.db.tenant(async (tx) => {
        const line = (await this.lines(tx)).find((l) => l.id === input.lineId && l.ticketForm);
        if (!line) throw new BadRequestException({ code: 'INVALID_LINE', message: 'Choose what your question is about' });
        const mobile = input.mobile ? normalizeMobile(input.mobile) : null;
        if (input.mobile && !mobile) throw new BadRequestException({ code: 'INVALID_MOBILE', message: 'Enter a valid mobile number' });
        const p = await privacySettings(tx);
        if (p.requireFormConsent && !input._consent) throw new BadRequestException({ code: 'CONSENT_REQUIRED', message: 'Please tick the box to agree to the privacy notice' });
        const found = await findCustomer(tx, { mobile, email: input.email, preferEmail: true });
        const customer = found?.customer ?? await tx.customer.create({ data: { tenantId: t.id, code: await nextCustomerCode(tx), name: input.name, email: input.email, mobile } });
        const lead = await tx.lead.findFirst({ where: { customerId: customer.id, workspaceId: line.id, deletedAt: null }, orderBy: { createdAt: 'desc' }, select: { id: true, ownerId: true } });
        const from = input.articleId ? await tx.kbArticle.findFirst({ where: { id: input.articleId, workspaceId: line.id, status: 'published', isPublic: true, isArchived: false }, select: { title: true } }) : null;
        const ticket = await raiseTicket(tx, {
          tenantId: t.id, workspaceId: line.id, customerId: customer.id, leadId: lead?.id ?? null, subject: input.subject,
          description: `${input.description}${from ? `\n\n(Asked from the help article “${from.title}”)` : ''}${found && input.email !== customer.email ? `\n\nReply address given: ${input.email}` : ''}`,
          source: 'help_centre', createdById: customer.id,
        });
        await this.db.audit(tx, { workspaceId: line.id, entity: 'ticket', entityId: ticket.id, action: 'ticket.created', newValue: { number: ticket.number, via: 'help_centre', ip }, actorType: 'customer', actorId: customer.id });
        if (input._consent) await recordConsent(tx, { customerId: customer.id, channel: 'processing', granted: true, source: 'help_centre', purpose: 'Support question', noticeVersion: p.noticeVersion, ip, userAgent: ua ?? '' });
        if (lead?.ownerId) await notify(tx, [lead.ownerId], { type: 'ticket', title: `${customer.name} asked for help (ticket #${ticket.number})`, body: input.subject, link: `/app/tickets/${ticket.id}` });
        return { ok: true, number: ticket.number, email: input.email, org: t.name };
      });
    });
    if (out.email && out.number) {
      // After saving, so a mail problem never loses the question.
      await this.mailer.send(out.email, `[Ticket #${out.number}] We have your question`, `Hello ${input.name},\n\nThank you for writing to ${out.org}. Your question is ticket #${out.number}: “${input.subject}”.\nWe will reply to this email address.\n\n${out.org} support`).catch((e) => this.log.warn(`Help centre confirmation failed: ${(e as Error).message}`));
    }
    return { ok: true, number: out.number };
  }
}

/** Routes of PublicHelpController (Express). */
export const PublicHelpRoutes = controller({ prefix: 'public/help/:org', create: (get) => new PublicHelpController(get(DbService), get(Mailer)) }, (r, c) => {
  r.get('', {}, (req) => c.home(param(req, 'org'), query(req)));
  r.get('articles/:id', {}, (req) => c.article(param(req, 'org'), param(req, 'id')));
  r.post('articles/:id/feedback', { status: 200 }, (req) => c.feedback(param(req, 'org'), param(req, 'id'), req.body, req.ip as string));
  r.post('tickets', { status: 200 }, (req) => c.ticket(param(req, 'org'), req.body, req.ip as string, header(req, 'user-agent')));
});

/** Article text without Markdown marks, for excerpts. */
function plain(md: string) {
  return md.replace(/```[\s\S]*?```/g, ' ').replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[#>*_`~|-]+/g, ' ').replace(/\s+/g, ' ').trim();
}
