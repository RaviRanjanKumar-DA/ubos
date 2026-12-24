import { lotsOnBill } from '../orders/lots';
import { printedTaxDocs } from '../tax-docs/tax-docs-core';
import { BadRequestException, ForbiddenException, NotFoundException, UnauthorizedException } from '../../http/exceptions';
import { checkHuman } from '../../common/bot-guard';
import { StreamableFile } from '../../http/streamable';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { addWatch, amountInWords, courseDone, certificateNumber, GST_STATES, nextPartnerCode, PORTAL, portalColor, portalIdentifier, planDue } from '@ubos/shared';
import { studentCourses } from '../courses/course-core';
import { sendLessonFile } from '../courses/courses.controller';
import * as tests from '../assessments/assessment-core';
import { studentBatches } from '../batches/batch-core';
import { customerMemberships } from '../memberships/memberships.controller';
import { endMembership } from '../memberships/membership-core';
import { alwaysSays, markVideoDevice, videoDevice } from '../events/video-files';
import { customerMark, protectionOf, seatLost, takeSeat } from '../events/video-protection';
import { customerLibrary, customerVideo, playable } from '../events/videos.controller';
import type { Prisma, Tx } from '@ubos/database';
import { DbService } from '../../common/db.service';
import { ctx } from '../../common/context';
import { parse } from '../../common/errors';
import { notify } from '../../common/notify';
import { storage } from '../../common/storage';
import { decrypt, encrypt, keyedHash, randomCode, randomToken, sameHash, sha256 } from '../../auth/crypto';
import { Mailer } from '../../auth/mailer';
import { asTenant, rateLimit } from '../integration-runtime';
import { codeLimit } from '../../common/rate-limit';
import { webBase } from '../connected/providers';
import { MessagingService } from '../messaging/messaging.service';
import { earningsView, program, sharingView } from '../partners/affiliate-core';
import { PayTo } from '../partners/partner-portal.controller';
import { managersOf } from '../orders/stock';
import { tenantFeatures } from '../../common/auth-for';
import { portalPaymentLink } from '../finance/payment-links';
import { pointsOf } from '../finance/loyalty';
import { printableCreditNote } from '../finance/credit-notes.controller';
import { ticketStatusChange } from '../support/tickets.controller';
import { raiseTicket, slaClock } from '../../common/support-clock';
import { controller, header, param, query } from '../../http/router';

const Login = z.object({ identifier: z.string().trim().min(3).max(160) });
const Verify = z.union([z.object({ challenge: z.string().uuid(), code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code') }), z.object({ token: z.string().min(20).max(100) })]);
const NewTicket = z.object({ subject: z.string().trim().min(3).max(140), description: z.string().trim().min(3).max(5000), workspaceId: z.string().uuid().optional() });
const Reply = z.object({ body: z.string().trim().min(1).max(5000) });
const Progress = z.object({ watchedSeconds: z.number().min(0).max(100_000).optional(), position: z.number().min(0).max(1_000_000).optional(), duration: z.number().min(0).max(1_000_000).optional(), watched: z.boolean().optional() });

/** On a bill paid in parts: what to pay now, when that is less than everything. */
function partOf(i: { duePaise: number; paidPaise: number; creditedPaise: number; refundedPaise: number; instalments: { dueAt: Date; amountPaise: number }[] }) {
  const part = planDue(i.instalments, i.paidPaise + i.creditedPaise - i.refundedPaise, new Date());
  return part && part.amountPaise < i.duePaise ? part.amountPaise : undefined;
}

const MIN = 60_000;
type Setting = NonNullable<Awaited<ReturnType<Tx['portalSetting']['findUnique']>>>;
interface Me { customerId: string; sessionId: string; settings: Setting; title: string }

/** Settings of this organization's portal, or a 404 when it is not switched on. */
async function enabledSettings(tx: Tx) {
  const s = await tx.portalSetting.findFirst();
  if (!s?.isEnabled) throw new NotFoundException({ code: 'PORTAL_OFF', message: 'This customer portal is not available' });
  return s;
}

/**
 * The customer portal API (/portal/v1/:org). Customers sign in with a one-time code or a magic link and then see only
 * their own records; every query below is pinned to the signed-in customer.
 */
export class PortalController {
  constructor(private db: DbService, private mailer: Mailer, private messaging: MessagingService) {}

  // ── Public ──

  /** Name, colours and what is shown — the portal's look before sign-in. */
  branding(org: string) {
    return asTenant(this.db, org, (t) => this.db.tenant(async (tx) => {
      const s = await enabledSettings(tx);
      return {
        organization: t.name, title: s.title, welcome: s.welcome, brandColor: portalColor(s.brandColor), hasLogo: !!s.logoKey, supportEmail: s.supportEmail, supportPhone: s.supportPhone,
        smsCodes: !!s.smsTemplateId, show: { invoices: s.showInvoices, tickets: s.showTickets, access: s.showAccess, documents: s.showDocuments },
      };
    }));
  }

  logo(org: string, res: Response) {
    return asTenant(this.db, org, async () => {
      const s = await this.db.tenant((tx) => enabledSettings(tx));
      if (!s.logoKey || !s.logoType) throw new NotFoundException({ code: 'NO_LOGO', message: 'No logo' });
      res.setHeader('Content-Type', s.logoType);
      res.setHeader('Cache-Control', 'public, max-age=300');
      return new StreamableFile(await storage.get(s.logoKey));
    });
  }

  /**
   * Sends a sign-in code (and magic link). The answer is the same whether or not the email / mobile is known, so the
   * portal cannot be used to find out who is a customer.
   */
  login(org: string, body: unknown, ip: string) {
    const { identifier } = parse(Login, body);
    const id = portalIdentifier(identifier);
    if (!id) throw new BadRequestException({ code: 'INVALID_IDENTIFIER', message: 'Enter your email address or mobile number' });
    return asTenant(this.db, org, async (t) => {
      rateLimit(`portal-login:${t.id}:${ip}`, 10);
      codeLimit(`portal-login:${t.id}:${id.value}`);
      // A bot gets the same answer as an unknown customer, and no code is sent.
      if ((await checkHuman(body, ip, `portal:${t.id}`)) === 'bot') return { challenge: crypto.randomUUID(), minutes: PORTAL.codeMinutes };
      const prep = await this.db.tenant(async (tx) => {
        const s = await enabledSettings(tx);
        const where: Prisma.CustomerWhereInput = id.kind === 'email'
          ? { OR: [{ email: { equals: id.value, mode: 'insensitive' } }, { alternateEmails: { has: id.value } }] }
          : { OR: [{ mobile: id.value }, { alternateMobiles: { has: id.value } }] };
        const c = await tx.customer.findFirst({ where: { AND: [where, { mergedIntoId: null, erasedAt: null }] }, orderBy: { updatedAt: 'desc' } });
        if (!c) return null;
        // By SMS when they typed a mobile and SMS codes are set up; otherwise to the email on file.
        const channel = id.kind === 'mobile' && s.smsTemplateId && c.mobile ? 'sms' : c.email ? 'email' : null;
        if (!channel) return null;
        const code = randomCode(), token = randomToken(32);
        const login = await tx.portalLogin.create({ data: { tenantId: t.id, customerId: c.id, channel, codeHash: '', tokenHash: sha256(token), expiresAt: new Date(Date.now() + PORTAL.codeMinutes * MIN), ip } });
        await tx.portalLogin.update({ where: { id: login.id }, data: { codeHash: keyedHash(`portal:${login.id}:${code}`) } });
        return { login, code, token, channel, s, to: channel === 'sms' ? c.mobile! : c.email!, name: c.name };
      });
      if (!prep) return { challenge: crypto.randomUUID(), minutes: PORTAL.codeMinutes };
      const link = `${webBase()}/portal/${t.slug}?login=${prep.token}`;
      try {
        if (prep.channel === 'sms') await this.messaging.sendCodeSms(prep.s.smsTemplateId!, prep.to, prep.code);
        else await this.mailer.send(prep.to, `${prep.code} is your sign-in code for ${prep.s.title}`, `Hello ${prep.name},\n\nYour sign-in code for ${prep.s.title} is ${prep.code}\n\nOr open this link to sign in:\n${link}\n\nThe code and link work for ${PORTAL.codeMinutes} minutes. If you did not ask for this, ignore this message.\n\n${t.name}`);
      } catch {
        throw new BadRequestException({ code: 'CODE_NOT_SENT', message: 'We could not send the code just now. Please try again in a minute.' });
      }
      return { challenge: prep.login.id, minutes: PORTAL.codeMinutes };
    });
  }

  /** Checks the code (or magic link) and returns a session token for this device. */
  verify(org: string, body: unknown, ip: string, ua?: string) {
    const input = parse(Verify, body);
    return asTenant(this.db, org, async (t) => {
      rateLimit(`portal-verify:${t.id}:${ip}`, 20);
      const out = await this.db.tenant(async (tx) => {
        await enabledSettings(tx);
        const bad = new UnauthorizedException({ code: 'CODE_INVALID', message: 'That code is wrong or has expired. Ask for a new one.' });
        const login = 'token' in input
          ? await tx.portalLogin.findUnique({ where: { tokenHash: sha256(input.token) } })
          : await tx.portalLogin.findUnique({ where: { id: input.challenge } });
        if (!login) return { error: bad };
        // Counted before it is compared, so parallel guesses cannot get more tries than allowed.
        const live = { id: login.id, usedAt: null, expiresAt: { gt: new Date() } };
        if (!(await tx.portalLogin.updateMany({ where: { ...live, attempts: { lt: PORTAL.maxAttempts } }, data: { attempts: { increment: 1 } } })).count) return { error: bad };
        if ('code' in input && !sameHash(keyedHash(`portal:${login.id}:${input.code}`), login.codeHash)) return { error: bad };
        const c = await tx.customer.findUnique({ where: { id: login.customerId } });
        if (!c || c.erasedAt) return { error: bad };
        if (!(await tx.portalLogin.updateMany({ where: live, data: { usedAt: new Date() } })).count) return { error: bad };
        const token = randomToken(32);
        const customerId = c.mergedIntoId ?? c.id;
        await tx.portalSession.create({ data: { tenantId: t.id, customerId, tokenHash: sha256(token), expiresAt: new Date(Date.now() + PORTAL.sessionDays * 86_400_000), ip, userAgent: ua?.slice(0, 300) ?? null } });
        await this.db.audit(tx, { entity: 'customer', entityId: customerId, action: 'portal.signed_in', newValue: { via: 'token' in input ? 'link' : login.channel }, actorType: 'customer', actorId: customerId });
        return { token, name: c.name };
      });
      if ('error' in out) throw out.error;
      return out;
    });
  }

  // ── Signed in ──

  logout(org: string, authz?: string) {
    return this.signedIn(org, authz, async (tx, me) => {
      await tx.portalSession.update({ where: { id: me.sessionId }, data: { revokedAt: new Date() } });
      return { ok: true };
    });
  }

  /** Who is signed in, what they have, and the business lines they can raise a ticket with. */
  me(org: string, authz?: string) {
    return this.signedIn(org, authz, async (tx, me) => {
      const c = await tx.customer.findUniqueOrThrow({ where: { id: me.customerId } });
      const leads = await tx.lead.findMany({ where: { customerId: me.customerId, deletedAt: null }, select: { workspaceId: true, createdAt: true }, orderBy: { createdAt: 'desc' } });
      const wsIds = [...new Set(leads.map((l) => l.workspaceId))];
      const workspaces = await tx.workspace.findMany({ where: { id: { in: wsIds } }, select: { id: true, name: true } });
      const s = me.settings;
      const [due, openTickets, active, docs] = await Promise.all([
        s.showInvoices ? tx.invoice.findMany({ where: { customerId: me.customerId, status: 'issued', duePaise: { gt: 0 } }, select: { duePaise: true } }) : [],
        s.showTickets ? tx.ticket.count({ where: { customerId: me.customerId, status: { in: ['open', 'pending'] } } }) : 0,
        s.showAccess ? tx.customerAccess.count({ where: { customerId: me.customerId, status: 'active', OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } }) : 0,
        s.showDocuments ? tx.portalDocument.count({ where: { customerId: me.customerId, isArchived: false } }) : 0,
      ]);
      return {
        name: c.name, code: c.code, email: c.email, mobile: c.mobile,
        workspaces: wsIds.map((id) => workspaces.find((w) => w.id === id)).filter(Boolean),
        summary: { duePaise: due.reduce((n, i) => n + i.duePaise, 0), openTickets, activeAccess: active, documents: docs },
      };
    });
  }

  invoices(org: string, authz?: string) {
    return this.signedIn(org, authz, async (tx, me) => {
      this.need(me, 'invoices');
      const rows = await tx.invoice.findMany({ where: { customerId: me.customerId, status: { in: ['issued', 'cancelled'] } }, orderBy: { issuedAt: 'desc' }, take: 200, include: { instalments: true, creditNotes: { where: { status: 'issued' }, orderBy: { issuedAt: 'asc' }, select: { id: true, kind: true, number: true, issuedAt: true, totalPaise: true } } } });
      return rows.map((i) => ({ id: i.id, number: i.number, status: i.status, issuedAt: i.issuedAt, dueAt: i.dueAt, totalPaise: i.totalPaise, paidPaise: i.paidPaise, duePaise: i.status === 'issued' ? Math.max(0, i.duePaise) : 0, partPaise: i.status === 'issued' ? partOf(i) ?? null : null, creditNotes: i.creditNotes }));
    });
  }

  /** The customer's loyalty points (8.6); null when the business does not use them. */
  points(org: string, authz?: string) {
    return this.signedIn(org, authz, async (tx, me) => {
      this.need(me, 'invoices');
      const s = await tx.loyaltySetting.findFirst({ where: { enabled: true }, select: { earnPer100: true, valuePaise: true, minRedeem: true } });
      if (!s) return { points: null };
      const { entries, ...p } = await pointsOf(tx, me.customerId);
      return { points: { ...s, ...p, entries: entries.slice(0, 20).map(({ note: _n, ...e }) => e) } };
    });
  }

  /** One invoice, in the same shape as the printable invoice. */
  invoice(org: string, id: string, authz?: string) {
    return this.signedIn(org, authz, async (tx, me) => {
      this.need(me, 'invoices');
      const inv = await tx.invoice.findFirst({ where: { id, customerId: me.customerId, status: { in: ['issued', 'cancelled'] } }, include: { items: { orderBy: { position: 'asc' } } } });
      if (!inv) throw new NotFoundException({ code: 'INVOICE_NOT_FOUND', message: 'Invoice not found' });
      const c = await tx.customer.findUniqueOrThrow({ where: { id: me.customerId }, select: { code: true, mobile: true, email: true } });
      const { createdById: _c, leadId: _l, quoteId: _q, ...safe } = inv;
      return { ...safe, ...(await printedTaxDocs(tx, id)), lots: await lotsOnBill(tx, id), customer: c };
    });
  }

  /** One credit note, in the same shape as the printable one. */
  creditNote(org: string, id: string, authz?: string) {
    return this.signedIn(org, authz, async (tx, me) => {
      this.need(me, 'invoices');
      const n = await printableCreditNote(tx, { id, invoice: { customerId: me.customerId } });
      if (!n) throw new NotFoundException({ code: 'CREDIT_NOTE_NOT_FOUND', message: 'Credit note not found' });
      return n;
    });
  }

  /** Opens a Razorpay payment page for what is due (an open link for the same amount is reused). */
  async pay(org: string, id: string, body: unknown, authz?: string) {
    const { part } = parse(z.object({ part: z.boolean().default(false) }), body ?? {});
    return this.signedIn(org, authz, async (tx, me) => {
      this.need(me, 'invoices');
      const inv = await tx.invoice.findFirst({ where: { id, customerId: me.customerId, status: 'issued' }, include: { instalments: true } });
      if (!inv) throw new NotFoundException({ code: 'INVOICE_NOT_FOUND', message: 'Invoice not found' });
      return { id: inv.id, part: part ? partOf(inv) : undefined };
    }).then(async (r) => {
      const link = await portalPaymentLink(this.db, r.id, { part: r.part });
      return { url: link.url, amountPaise: link.amountPaise };
    });
  }

  receipts(org: string, authz?: string) {
    return this.signedIn(org, authz, async (tx, me) => {
      this.need(me, 'invoices');
      const rows = await tx.payment.findMany({ where: { customerId: me.customerId, receiptNumber: { not: null }, invoiceId: { not: null } }, orderBy: { receivedAt: 'desc' }, take: 200 });
      const invs = new Map((await tx.invoice.findMany({ where: { id: { in: rows.map((p) => p.invoiceId!) } }, select: { id: true, number: true } })).map((i) => [i.id, i.number]));
      return rows.map((p) => ({ id: p.id, receiptNumber: p.receiptNumber, amountPaise: p.amountPaise, mode: p.mode, receivedAt: p.receivedAt, isVoided: p.isVoided, invoiceId: p.invoiceId, invoiceNumber: invs.get(p.invoiceId!) ?? null }));
    });
  }

  /** One receipt, in the same shape as the printable receipt. */
  receipt(org: string, id: string, authz?: string) {
    return this.signedIn(org, authz, async (tx, me) => {
      this.need(me, 'invoices');
      const p = await tx.payment.findFirst({ where: { id, customerId: me.customerId, receiptNumber: { not: null } } });
      if (!p?.invoiceId) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Receipt not found' });
      const inv = await tx.invoice.findUniqueOrThrow({ where: { id: p.invoiceId } });
      return { receiptNumber: p.receiptNumber, amountPaise: p.amountPaise, words: amountInWords(p.amountPaise), mode: p.mode, reference: p.reference, receivedAt: p.receivedAt, isVoided: p.isVoided, voidReason: p.voidReason, invoice: { id: inv.id, number: inv.number, totalPaise: inv.totalPaise }, customerName: inv.customerName, seller: inv.seller, stateName: GST_STATES[(inv.seller as { stateCode?: string } | null)?.stateCode ?? ''] ?? '', organization: ctx().tenant?.name };
    });
  }

  tickets(org: string, authz?: string) {
    return this.signedIn(org, authz, async (tx, me) => {
      this.need(me, 'tickets');
      const rows = await tx.ticket.findMany({ where: { customerId: me.customerId }, orderBy: { updatedAt: 'desc' }, take: 200 });
      return rows.map((t) => ({ id: t.id, number: t.number, subject: t.subject, status: t.status, createdAt: t.createdAt, updatedAt: t.updatedAt }));
    });
  }

  ticket(org: string, id: string, authz?: string) {
    return this.signedIn(org, authz, async (tx, me) => {
      this.need(me, 'tickets');
      const t = await this.ownTicket(tx, me, id);
      // The customer sees replies to them and their own messages — never internal notes.
      const msgs = await tx.ticketMessage.findMany({ where: { ticketId: id, kind: { in: ['reply', 'customer'] } }, orderBy: { createdAt: 'asc' }, take: 500 });
      return {
        id: t.id, number: t.number, subject: t.subject, description: t.description, status: t.status, createdAt: t.createdAt,
        messages: msgs.map((m) => ({ id: m.id, fromCustomer: m.kind === 'customer', body: m.body, createdAt: m.createdAt })),
      };
    });
  }

  /** Raises a ticket in the business line the customer chose (or their latest one). */
  createTicket(org: string, body: unknown, ip: string, authz?: string) {
    const input = parse(NewTicket, body);
    return this.signedIn(org, authz, async (tx, me) => {
      this.need(me, 'tickets');
      rateLimit(`portal-ticket:${me.customerId}`, 5);
      const leads = await tx.lead.findMany({ where: { customerId: me.customerId, deletedAt: null }, select: { id: true, workspaceId: true }, orderBy: { createdAt: 'desc' } });
      const ws = input.workspaceId
        ? (leads.some((l) => l.workspaceId === input.workspaceId) ? input.workspaceId : null)
        : leads[0]?.workspaceId ?? me.settings.ticketWorkspaceId;
      if (!ws) throw new BadRequestException({ code: 'NO_BUSINESS_LINE', message: 'Choose what your question is about' });
      const t = await raiseTicket(tx, { tenantId: ctx().tenant!.id, workspaceId: ws, customerId: me.customerId, leadId: leads.find((l) => l.workspaceId === ws)?.id ?? null, subject: input.subject, description: input.description, source: 'portal', createdById: me.customerId });
      const number = t.number;
      await this.db.audit(tx, { workspaceId: ws, entity: 'ticket', entityId: t.id, action: 'ticket.created', newValue: { number, via: 'portal', ip }, actorType: 'customer', actorId: me.customerId });
      return { id: t.id, number };
    });
  }

  /** The customer's reply; a ticket waiting on them or marked resolved opens again. */
  reply(org: string, id: string, body: unknown, authz?: string) {
    const input = parse(Reply, body);
    return this.signedIn(org, authz, async (tx, me) => {
      this.need(me, 'tickets');
      rateLimit(`portal-reply:${me.customerId}`, 10);
      const t = await this.ownTicket(tx, me, id);
      if (t.status === 'closed') throw new BadRequestException({ code: 'TICKET_CLOSED', message: 'This ticket is closed. Please raise a new one.' });
      const m = await tx.ticketMessage.create({ data: { tenantId: ctx().tenant!.id, ticketId: id, authorId: null, kind: 'customer', body: input.body } });
      if (t.status === 'pending' || t.status === 'resolved') {
        await tx.ticket.update({ where: { id }, data: ticketStatusChange(t, 'open', await slaClock(tx, t.workspaceId)) });
        await tx.ticketMessage.create({ data: { tenantId: ctx().tenant!.id, ticketId: id, authorId: null, kind: 'event', body: `Customer replied — ticket reopened (was ${t.status})` } });
      } else await tx.ticket.update({ where: { id }, data: { updatedAt: new Date() } });
      if (t.assigneeId) await notify(tx, [t.assigneeId], { type: 'ticket', title: `Customer replied on ticket #${t.number}`, body: input.body.slice(0, 140), link: `/app/tickets/${id}` });
      return { id: m.id };
    });
  }

  /** Course and software access: what, until when, and the licence key while it is active. */
  access(org: string, authz?: string) {
    return this.signedIn(org, authz, async (tx, me) => {
      this.need(me, 'access');
      const rows = await tx.customerAccess.findMany({ where: { customerId: me.customerId }, include: { package: { select: { name: true, category: true } } }, orderBy: { startsAt: 'desc' }, take: 200 });
      const now = new Date();
      return rows.map((a) => {
        const state = a.status === 'revoked' ? 'revoked' : a.expiresAt && a.expiresAt < now ? 'expired' : a.startsAt > now ? 'upcoming' : 'active';
        return {
          id: a.id, name: a.package.name, category: a.package.category, startsAt: a.startsAt, expiresAt: a.expiresAt, state,
          daysLeft: a.expiresAt && state === 'active' ? Math.ceil((a.expiresAt.getTime() - now.getTime()) / 86_400_000) : null,
          licenceKey: state === 'active' && a.licenceEncrypted ? decrypt(a.licenceEncrypted) : null,
        };
      });
    });
  }

  /** "Earn with us" (8.5): the affiliate program for this customer, off when it is closed to them. */
  affiliate(org: string, authz?: string) {
    return this.signedIn(org, authz, async (tx, me) => {
      const { s, p } = await this.affiliateOf(tx, me);
      const status = !s ? 'off' : p?.status ?? (s.selfJoin ? 'none' : 'off');
      if (!s || status === 'off') return { status: 'off' as const };
      const offer = { commissionPct: p?.commissionPct ?? s.commissionPct, commissionFlatPaise: p?.commissionFlatPaise ?? s.commissionFlatPaise, terms: s.terms, review: s.review };
      return p?.status === 'active' ? { status, ...offer, sharing: await sharingView(tx, ctx().tenant!.slug, p), earnings: await earningsView(tx, p.id) } : { status, ...offer };
    });
  }

  joinAffiliates(org: string, body: unknown, authz?: string) {
    parse(z.object({ accept: z.literal(true) }).strict(), body);
    return this.signedIn(org, authz, async (tx, me) => {
      rateLimit(`affiliate-join:${me.customerId}`, 5);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('partner:' || current_setting('app.tenant_id')))`;
      const { s, p } = await this.affiliateOf(tx, me);
      if (!s?.selfJoin) throw new NotFoundException({ code: 'PROGRAM_CLOSED', message: 'New affiliates cannot join just now' });
      if (p) return { status: p.status };
      const c = await tx.customer.findUniqueOrThrow({ where: { id: me.customerId } });
      // An email belongs to one partner: someone the team already added signs in to the partner portal instead.
      if (c.email && (await tx.partner.findFirst({ where: { email: c.email }, select: { id: true } }))) throw new BadRequestException({ code: 'ALREADY_PARTNER', message: 'You are already a partner. Please sign in to the partner portal.' });
      const code = nextPartnerCode((await tx.partner.findMany({ select: { code: true } })).map((x) => x.code));
      const made = await tx.partner.create({ data: { tenantId: c.tenantId, code, name: c.name, kind: 'affiliate', email: c.email, mobile: c.mobile, city: c.city, customerId: c.id, commissionPct: s.commissionPct, commissionFlatPaise: s.commissionFlatPaise, status: s.review ? 'requested' : 'active', createdById: 'portal' } });
      await this.db.audit(tx, { entity: 'partner', entityId: made.id, action: 'affiliate.joined', newValue: { code, name: c.name, status: made.status, termsAccepted: s.terms ?? null }, actorType: 'customer', actorId: c.id });
      await notify(tx, await managersOf(tx, null, 'partner.manage'), { type: 'reminder', title: s.review ? `${c.name} wants to become an affiliate` : `${c.name} joined as an affiliate`, link: '/app/partners' });
      return { status: made.status };
    });
  }

  affiliatePayTo(org: string, body: unknown, authz?: string) {
    const input = parse(PayTo, body);
    return this.signedIn(org, authz, async (tx, me) => {
      const { p } = await this.affiliateOf(tx, me);
      if (p?.status !== 'active') throw new NotFoundException({ code: 'NOT_AFFILIATE', message: 'Join the program first' });
      rateLimit(`partner-payto:${p.id}`, 10);
      await tx.partner.update({ where: { id: p.id }, data: { payToEnc: input.payTo ? encrypt(input.payTo) : null } });
      await this.db.audit(tx, { entity: 'partner', entityId: p.id, action: 'partner.pay_to_changed', newValue: { set: !!input.payTo }, actorType: 'customer', actorId: me.customerId });
      return { ok: true };
    });
  }

  private async affiliateOf(tx: Tx, me: Me) {
    const s = await program(tx);
    if (!s.isEnabled || !(await tenantFeatures(tx)).features.has('svc.affiliates')) return { s: null, p: null };
    return { s, p: await tx.partner.findFirst({ where: { customerId: me.customerId }, orderBy: { createdAt: 'asc' } }) };
  }

  /** Certificates given to this customer. */
  certificates(org: string, authz?: string) {
    return this.signedIn(org, authz, async (tx, me) => {
      this.need(me, 'access');
      const rows = await tx.certificate.findMany({ where: { customerId: me.customerId, status: 'valid' }, orderBy: { seq: 'desc' }, take: 200, select: { id: true, seq: true, code: true, course: true, issuedOn: true } });
      return rows.map((c) => ({ id: c.id, number: certificateNumber(c.seq), course: c.course, issuedOn: c.issuedOn, code: c.code }));
    });
  }

  /** Class videos of the courses this customer can watch now, with how far they got in each. */
  videos(org: string, authz?: string) {
    return this.signedIn(org, authz, async (tx, me) => { this.need(me, 'access'); return customerLibrary(tx, me.customerId); });
  }

  /** Opens a video: counts the view and returns how to play it (our stream, an embedded player, or a link). */
  play(org: string, id: string, req: Request, res: Response, authz?: string) {
    return this.signedIn(org, authz, async (tx, me) => {
      this.need(me, 'access');
      const v = await customerVideo(tx, me.customerId, id);
      const device = markVideoDevice(req, res, v.tenantId), guard = await protectionOf(tx, v.workspaceId);
      const how = playable(v, org.toLowerCase(), { viewer: me.customerId, device, strict: alwaysSays(req) });
      if (guard.oneScreen) await takeSeat(tx, v.tenantId, me.customerId, device);
      const now = new Date();
      const seen = await tx.videoView.upsert({ where: { videoId_customerId: { videoId: id, customerId: me.customerId } }, create: { tenantId: v.tenantId, videoId: id, customerId: me.customerId, opens: 1 }, update: { opens: { increment: 1 }, lastAt: now } });
      return { ...how, mark: await customerMark(tx, me.customerId, guard), title: v.title, description: v.description, durationSec: v.durationSec, percent: seen.percent, completed: !!seen.completedAt };
    });
  }

  /** Progress from our player (about every 30 seconds), or "mark as watched" for embedded and linked videos. */
  progress(org: string, id: string, body: unknown, req: Request, authz?: string) {
    const input = parse(Progress, body);
    return this.signedIn(org, authz, async (tx, me) => {
      this.need(me, 'access');
      const v = await customerVideo(tx, me.customerId, id);
      // Our own player reports what was really watched, so an uploaded video cannot simply be ticked off.
      if (input.watched && v.source === 'upload') throw new BadRequestException({ code: 'WATCH_VIDEO', message: 'Watch the video to finish it' });
      const prev = await tx.videoView.findUnique({ where: { videoId_customerId: { videoId: id, customerId: me.customerId } } });
      if (!prev) throw new BadRequestException({ code: 'NOT_OPENED', message: 'Open the video first' });
      const next = input.watched ? { secondsWatched: prev.secondsWatched, percent: 100, completed: true } : addWatch({ secondsWatched: prev.secondsWatched, percent: prev.percent, completed: !!prev.completedAt }, { watchedSeconds: input.watchedSeconds ?? 0, position: input.position ?? 0, duration: input.duration ?? 0 });
      await tx.videoView.update({ where: { id: prev.id }, data: { secondsWatched: next.secondsWatched, percent: next.percent, lastAt: new Date(), ...(next.completed && !prev.completedAt ? { completedAt: new Date() } : {}) } });
      if (v.source === 'upload' && !v.durationSec && input.duration && input.duration > 0) await tx.classVideo.update({ where: { id }, data: { durationSec: Math.round(input.duration) } });
      const taken = v.source === 'upload' && (await protectionOf(tx, v.workspaceId)).oneScreen && (await seatLost(tx, v.tenantId, me.customerId, videoDevice(req, v.tenantId)));
      return { percent: next.percent, completed: next.completed, taken };
    });
  }

  /** The published courses this customer can study now, with every lesson: open, finished, or when it opens. */
  courses(org: string, authz?: string) {
    return this.signedIn(org, authz, async (tx, me) => {
      this.need(me, 'access');
      return (await studentCourses(tx, me.customerId)).map(({ course: c, lessons, states, steps, accessUntil }) => ({
        id: c.id, name: c.package.name, about: c.about, accessUntil, ...courseDone(lessons.map((l) => l.id), steps.done),
        chapters: c.chapters.map((ch) => ({ id: ch.id, title: ch.title, lessons: lessons.filter((l) => l.chapterId === ch.id).map((l) => ({ id: l.id, title: l.title, kind: l.kind, durationSec: l.video?.durationSec ?? null, seen: steps.seen.has(l.id), ...states.get(l.id)! })) })).filter((ch) => ch.lessons.length),
      }));
    });
  }

  /** Opens a lesson: its text, and what to play or show. A video then plays through /videos/<videoId>/play. */
  lesson(org: string, id: string, lessonId: string, authz?: string) {
    return this.signedIn(org, authz, async (tx, me) => {
      const l = await this.openLesson(tx, me, id, lessonId);
      if (l.kind !== 'video') await tx.lessonProgress.createMany({ data: { tenantId: l.tenantId, lessonId: l.id, customerId: me.customerId }, skipDuplicates: true });
      return { id: l.id, title: l.title, kind: l.kind, body: l.body, videoId: l.videoId, fileName: l.fileName, fileType: l.fileType, done: l.done };
    });
  }

  /** A text or file lesson is finished when the student says so; a video lesson when the video was watched. */
  finishLesson(org: string, id: string, lessonId: string, authz?: string) {
    return this.signedIn(org, authz, async (tx, me) => {
      const l = await this.openLesson(tx, me, id, lessonId);
      if (l.kind === 'video') throw new BadRequestException({ code: 'WATCH_VIDEO', message: 'Watch the video to finish this lesson' });
      const r = await tx.lessonProgress.updateMany({ where: { lessonId: l.id, customerId: me.customerId, doneAt: null }, data: { doneAt: new Date() } });
      if (!r.count && !l.done) throw new BadRequestException({ code: 'NOT_OPENED', message: 'Open the lesson first' });
      return { done: true };
    });
  }

  async lessonFile(org: string, id: string, lessonId: string, res: Response, authz?: string) {
    const l = await this.signedIn(org, authz, (tx, me) => this.openLesson(tx, me, id, lessonId));
    if (l.kind !== 'file') throw new NotFoundException({ code: 'NOT_FOUND', message: 'File not found' });
    return sendLessonFile(res, l);
  }

  private async openLesson(tx: Tx, me: Me, id: string, lessonId: string) {
    this.need(me, 'access');
    const [c] = await studentCourses(tx, me.customerId, { id });
    const l = c?.lessons.find((x) => x.id === lessonId);
    if (!l) throw new NotFoundException({ code: 'LESSON_NOT_FOUND', message: 'This lesson is not available to you' });
    const s = c.states.get(l.id)!;
    if (!s.open) throw new ForbiddenException({ code: 'LESSON_SHUT', message: s.needs ? 'Finish the lesson before this one first' : 'This lesson is not open yet' });
    return { ...l, done: s.done };
  }

  // ── Tests and assignments (8.12): the rules live in assessments/assessment-core.ts ──
  tests(org: string, authz?: string) { return this.studying(org, authz, (tx, id) => tests.studentTests(tx, id)); }
  startTest(org: string, id: string, authz?: string) { return this.studying(org, authz, (tx, me) => tests.startTry(tx, me, id)); }
  testPaper(org: string, id: string, authz?: string) { return this.studying(org, authz, (tx, me) => tests.studentPaper(tx, me, id)); }
  saveAnswer(org: string, id: string, questionId: string, body: unknown, authz?: string) {
    const input = parse(tests.parseAnswer, body);
    return this.studying(org, authz, (tx, me) => tests.saveAnswer(tx, me, id, questionId, input));
  }
  handIn(org: string, id: string, authz?: string) { return this.studying(org, authz, (tx, me) => tests.handIn(tx, me, id)); }
  async addTestFile(org: string, id: string, questionId: string, name: string | undefined, req: Request, authz?: string) {
    await this.studying(org, authz, (tx, me) => { rateLimit(`portal-test-file:${me}`, 30); return tests.canAddFile(tx, me, id, questionId); });
    const f = await tests.takeFile(req, name);
    return this.studying(org, authz, (tx, me) => tests.addFile(tx, me, id, questionId, f));
  }
  async dropTestFile(org: string, id: string, fileId: string, authz?: string) {
    await storage.remove(await this.studying(org, authz, (tx, me) => tests.dropFile(tx, me, id, fileId))).catch(() => undefined);
    return { ok: true };
  }
  async testFile(org: string, id: string, fileId: string, res: Response, authz?: string) {
    return tests.sendFile(res, await this.studying(org, authz, (tx, me) => tests.studentFile(tx, me, id, fileId)));
  }
  private studying<T>(org: string, authz: string | undefined, fn: (tx: Tx, customerId: string) => Promise<T>) {
    return this.signedIn(org, authz, async (tx, me) => { this.need(me, 'access'); return fn(tx, me.customerId); });
  }

  /** The student's own batches: timetable and attendance (8.13). */
  batches(org: string, authz?: string) {
    return this.signedIn(org, authz, async (tx, me) => { this.need(me, 'access'); return studentBatches(tx, me.customerId); });
  }

  /** What the customer pays by itself: membership, next payment, and the way out (8.14). */
  memberships(org: string, authz?: string) {
    return this.signedIn(org, authz, (tx, me) => customerMemberships(tx, me.customerId));
  }

  async cancelMembership(org: string, id: string, authz?: string) {
    const name = await this.signedIn(org, authz, async (tx, me) => {
      rateLimit(`portal-membership:${me.customerId}`, 5);
      const m = await tx.membership.findFirst({ where: { id, customerId: me.customerId, startedAt: { not: null } }, select: { id: true } });
      if (!m) throw new NotFoundException({ code: 'MEMBER_NOT_FOUND', message: 'Membership not found' });
      return (await tx.customer.findUniqueOrThrow({ where: { id: me.customerId }, select: { name: true } })).name;
    });
    const m = await endMembership(this.db, id, 'customer', null);
    await this.db.tenant(async (tx) => {
      const lead = await tx.lead.findUnique({ where: { id: m.leadId }, select: { ownerId: true } });
      const plan = await tx.membershipPlan.findUniqueOrThrow({ where: { id: m.planId }, select: { name: true } });
      await notify(tx, [...new Set([lead?.ownerId, m.createdById].filter(Boolean) as string[])], { type: 'reminder', title: `${name} cancelled: ${plan.name}`, body: 'They cancelled it in the customer portal.', link: `/app/memberships/${id}` });
    });
    return { ok: true, paidUntil: m.paidUntil };
  }

  /** Contracts sent to this customer (signing itself happens through the emailed link). */
  contracts(org: string, authz?: string) {
    return this.signedIn(org, authz, async (tx, me) => {
      this.need(me, 'documents');
      const rows = await tx.contract.findMany({ where: { customerId: me.customerId, status: { in: ['sent', 'signed', 'declined'] } }, include: { signers: { orderBy: { position: 'asc' }, select: { name: true, status: true, signedAt: true } } }, orderBy: { sentAt: 'desc' }, take: 100 });
      return rows.map((c) => ({ id: c.id, number: c.number, title: c.title, status: c.status, sentAt: c.sentAt, completedAt: c.completedAt, signers: c.signers }));
    });
  }

  contract(org: string, id: string, authz?: string) {
    return this.signedIn(org, authz, async (tx, me) => {
      this.need(me, 'documents');
      const c = await tx.contract.findFirst({ where: { id, customerId: me.customerId, status: { in: ['sent', 'signed', 'declined'] } }, include: { signers: { orderBy: { position: 'asc' } } } });
      if (!c) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Contract not found' });
      return { id: c.id, number: c.number, title: c.title, body: c.body, bodyHash: c.bodyHash, status: c.status, sentAt: c.sentAt, completedAt: c.completedAt, signers: c.signers.map((s) => ({ name: s.name, role: s.role, status: s.status, signedAt: s.signedAt, typedName: s.typedName, signatureType: s.signatureType })) };
    });
  }

  documents(org: string, authz?: string) {
    return this.signedIn(org, authz, async (tx, me) => {
      this.need(me, 'documents');
      const rows = await tx.portalDocument.findMany({ where: { customerId: me.customerId, isArchived: false }, orderBy: { createdAt: 'desc' }, take: 200 });
      return rows.map((d) => ({ id: d.id, name: d.name, contentType: d.contentType, size: d.size, createdAt: d.createdAt }));
    });
  }

  async file(org: string, id: string, res: Response, authz?: string) {
    const d = await this.signedIn(org, authz, async (tx, me) => {
      this.need(me, 'documents');
      const d = await tx.portalDocument.findFirst({ where: { id, customerId: me.customerId, isArchived: false } });
      if (!d) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Document not found' });
      if (!d.viewedAt) await tx.portalDocument.update({ where: { id }, data: { viewedAt: new Date() } });
      return d;
    });
    res.setHeader('Content-Type', d.contentType);
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(d.name)}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(await storage.get(d.fileKey));
  }

  // ── helpers ──

  /** Runs `fn` for the customer whose session token came with the request. */
  private signedIn<T>(org: string, authz: string | undefined, fn: (tx: Tx, me: Me) => Promise<T>): Promise<T> {
    const token = authz?.startsWith('Bearer ') ? authz.slice(7).trim() : '';
    return asTenant(this.db, org, (t) => this.db.tenant(async (tx) => {
      const settings = await enabledSettings(tx);
      const out = new UnauthorizedException({ code: 'PORTAL_SIGNED_OUT', message: 'Please sign in again' });
      if (!token) throw out;
      const s = await tx.portalSession.findUnique({ where: { tokenHash: sha256(token) } });
      if (!s || s.revokedAt || s.expiresAt < new Date()) throw out;
      const c = await tx.customer.findUnique({ where: { id: s.customerId }, select: { id: true, mergedIntoId: true, erasedAt: true } });
      if (!c || c.erasedAt) throw out;
      // A customer merged into another keeps working as the surviving record.
      const customerId = c.mergedIntoId ?? c.id;
      if (Date.now() - s.lastSeenAt.getTime() > 3_600_000) {
        await tx.portalSession.update({ where: { id: s.id }, data: { lastSeenAt: new Date(), expiresAt: new Date(Date.now() + PORTAL.sessionDays * 86_400_000), customerId } });
      }
      return fn(tx, { customerId, sessionId: s.id, settings, title: t.name });
    }));
  }

  private need(me: Me, part: 'invoices' | 'tickets' | 'access' | 'documents') {
    const on = { invoices: me.settings.showInvoices, tickets: me.settings.showTickets, access: me.settings.showAccess, documents: me.settings.showDocuments }[part];
    if (!on) throw new NotFoundException({ code: 'PORTAL_PART_OFF', message: 'Not available' });
  }

  private async ownTicket(tx: Tx, me: Me, id: string) {
    const t = await tx.ticket.findFirst({ where: { id, customerId: me.customerId } });
    if (!t) throw new NotFoundException({ code: 'TICKET_NOT_FOUND', message: 'Ticket not found' });
    return t;
  }
}

/** Routes of PortalController (Express). */
export const PortalRoutes = controller({ prefix: 'portal/v1/:org', create: (get) => new PortalController(get(DbService), get(Mailer), get(MessagingService)) }, (r, c) => {
  r.get('', {}, (req) => c.branding(param(req, 'org')));
  r.get('logo', {}, (req, res) => c.logo(param(req, 'org'), res));
  r.post('login', { status: 200 }, (req) => c.login(param(req, 'org'), req.body, req.ip as string));
  r.post('verify', { status: 200 }, (req) => c.verify(param(req, 'org'), req.body, req.ip as string, header(req, 'user-agent')));
  r.post('logout', { status: 200 }, (req) => c.logout(param(req, 'org'), header(req, 'authorization')));
  r.get('me', {}, (req) => c.me(param(req, 'org'), header(req, 'authorization')));
  r.get('invoices', {}, (req) => c.invoices(param(req, 'org'), header(req, 'authorization')));
  r.get('points', {}, (req) => c.points(param(req, 'org'), header(req, 'authorization')));
  r.get('invoices/:id', {}, (req) => c.invoice(param(req, 'org'), param(req, 'id'), header(req, 'authorization')));
  r.post('invoices/:id/pay', { status: 200 }, (req) => c.pay(param(req, 'org'), param(req, 'id'), req.body, header(req, 'authorization')));
  r.get('credit-notes/:id', {}, (req) => c.creditNote(param(req, 'org'), param(req, 'id'), header(req, 'authorization')));
  r.get('receipts', {}, (req) => c.receipts(param(req, 'org'), header(req, 'authorization')));
  r.get('receipts/:id', {}, (req) => c.receipt(param(req, 'org'), param(req, 'id'), header(req, 'authorization')));
  r.get('tickets', {}, (req) => c.tickets(param(req, 'org'), header(req, 'authorization')));
  r.get('tickets/:id', {}, (req) => c.ticket(param(req, 'org'), param(req, 'id'), header(req, 'authorization')));
  r.post('tickets', {}, (req) => c.createTicket(param(req, 'org'), req.body, req.ip as string, header(req, 'authorization')));
  r.post('tickets/:id/messages', {}, (req) => c.reply(param(req, 'org'), param(req, 'id'), req.body, header(req, 'authorization')));
  r.get('access', {}, (req) => c.access(param(req, 'org'), header(req, 'authorization')));
  r.get('affiliate', {}, (req) => c.affiliate(param(req, 'org'), header(req, 'authorization')));
  r.post('affiliate/join', { status: 200 }, (req) => c.joinAffiliates(param(req, 'org'), req.body, header(req, 'authorization')));
  r.put('affiliate/pay-to', {}, (req) => c.affiliatePayTo(param(req, 'org'), req.body, header(req, 'authorization')));
  r.get('certificates', {}, (req) => c.certificates(param(req, 'org'), header(req, 'authorization')));
  r.get('videos', {}, (req) => c.videos(param(req, 'org'), header(req, 'authorization')));
  r.post('videos/:id/play', { status: 200 }, (req, res) => c.play(param(req, 'org'), param(req, 'id'), req, res, header(req, 'authorization')));
  r.post('videos/:id/progress', { status: 200 }, (req) => c.progress(param(req, 'org'), param(req, 'id'), req.body, req, header(req, 'authorization')));
  r.get('courses', {}, (req) => c.courses(param(req, 'org'), header(req, 'authorization')));
  r.get('courses/:id/lessons/:lessonId', {}, (req) => c.lesson(param(req, 'org'), param(req, 'id'), param(req, 'lessonId'), header(req, 'authorization')));
  r.post('courses/:id/lessons/:lessonId/done', { status: 200 }, (req) => c.finishLesson(param(req, 'org'), param(req, 'id'), param(req, 'lessonId'), header(req, 'authorization')));
  r.get('courses/:id/lessons/:lessonId/file', {}, (req, res) => c.lessonFile(param(req, 'org'), param(req, 'id'), param(req, 'lessonId'), res, header(req, 'authorization')));
  r.get('tests', {}, (req) => c.tests(param(req, 'org'), header(req, 'authorization')));
  r.post('tests/:id/start', { status: 200 }, (req) => c.startTest(param(req, 'org'), param(req, 'id'), header(req, 'authorization')));
  r.get('tries/:id', {}, (req) => c.testPaper(param(req, 'org'), param(req, 'id'), header(req, 'authorization')));
  r.put('tries/:id/answers/:questionId', {}, (req) => c.saveAnswer(param(req, 'org'), param(req, 'id'), param(req, 'questionId'), req.body, header(req, 'authorization')));
  r.post('tries/:id/hand-in', { status: 200 }, (req) => c.handIn(param(req, 'org'), param(req, 'id'), header(req, 'authorization')));
  r.post('tries/:id/answers/:questionId/files', {}, (req) => c.addTestFile(param(req, 'org'), param(req, 'id'), param(req, 'questionId'), query(req, 'name'), req, header(req, 'authorization')));
  r.delete('tries/:id/files/:fileId', {}, (req) => c.dropTestFile(param(req, 'org'), param(req, 'id'), param(req, 'fileId'), header(req, 'authorization')));
  r.get('tries/:id/files/:fileId', {}, (req, res) => c.testFile(param(req, 'org'), param(req, 'id'), param(req, 'fileId'), res, header(req, 'authorization')));
  r.get('batches', {}, (req) => c.batches(param(req, 'org'), header(req, 'authorization')));
  r.get('memberships', {}, (req) => c.memberships(param(req, 'org'), header(req, 'authorization')));
  r.post('memberships/:id/cancel', { status: 200 }, (req) => c.cancelMembership(param(req, 'org'), param(req, 'id'), header(req, 'authorization')));
  r.get('contracts', {}, (req) => c.contracts(param(req, 'org'), header(req, 'authorization')));
  r.get('contracts/:id', {}, (req) => c.contract(param(req, 'org'), param(req, 'id'), header(req, 'authorization')));
  r.get('documents', {}, (req) => c.documents(param(req, 'org'), header(req, 'authorization')));
  r.get('documents/:id/file', {}, (req, res) => c.file(param(req, 'org'), param(req, 'id'), res, header(req, 'authorization')));
});

