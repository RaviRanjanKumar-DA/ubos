import type { Request, Response } from 'express';
import { z } from 'zod';
import type { Tx } from '@ubos/database';
import { SERVICE_STATUS, SETUP_PARTNER, partnerMoves, partnerSeesDetails, serviceOpen } from '@ubos/shared';
import { keyedHash, randomCode, randomToken, sha256 } from '../../auth/crypto';
import { Mailer } from '../../auth/mailer';
import { checkHuman } from '../../common/bot-guard';
import { ctx, tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { parse } from '../../common/errors';
import { rateLimit } from '../../common/rate-limit';
import { storage } from '../../common/storage';
import { BadRequestException, ConflictException, NotFoundException, UnauthorizedException } from '../../http/exceptions';
import { controller, header, param, query } from '../../http/router';
import { markStep, paperFile, tellCustomer, thread, type ServiceRow } from './service-core';
import { sendPaper, storePaper } from './papers';

const Login = z.object({ email: z.string().trim().toLowerCase().email('Enter your email address').max(160) });
const Verify = z.object({ challenge: z.string().uuid(), code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code') }).strict();
const Move = z.object({ status: z.enum(['working', 'needs_papers', 'done', 'declined']), note: z.string().trim().max(1000).optional(), reference: z.string().trim().max(80).optional() }).strict();
const Say = z.object({ body: z.string().trim().min(1).max(2000) }).strict();
const Upload = z.object({ title: z.string().trim().min(2).max(120), fileName: z.string().min(1).max(200) });
const NEWS: Record<string, string> = { working: 'has started', needs_papers: 'needs something from you', done: 'is done', declined: 'could not be taken by the partner' };
interface Me { id: string; name: string; kind: string; sessionId: string }

/**
 * The partner's own page (8.7): work given to them by any organization. Signs in with a code sent to the email the owner
 * saved. Every request is looked up together with the partner's id, and everything about it is then read and written as
 * that organization (row-level security on). Papers and contact details open only while the partner works on it.
 */
export class SetupPartnerController {
  constructor(private db: DbService, private mailer: Mailer) {}

  /** Same answer whether or not the email belongs to a partner. */
  async login(body: unknown, ip: string) {
    const { email } = parse(Login, body);
    rateLimit(`setup-partner-login:${ip}`, 10);
    rateLimit(`setup-partner-login:${email}`, 3);
    const same = { challenge: crypto.randomUUID(), minutes: SETUP_PARTNER.codeMinutes };
    if ((await checkHuman(body, ip, 'setup-partner')) === 'bot') return same;
    const p = await this.db.platform.setupPartner.findUnique({ where: { email } });
    if (!p || p.status !== 'active') return same;
    const code = randomCode();
    const id = crypto.randomUUID();
    await this.db.platform.setupPartnerLogin.create({ data: { id, partnerId: p.id, codeHash: keyedHash(`setup-partner:${id}:${code}`), expiresAt: new Date(Date.now() + SETUP_PARTNER.codeMinutes * 60_000), ip } });
    await this.mailer.send(email, `${code} is your UBOS partner code`, `Hello ${p.contactName || p.name},\n\nYour sign-in code is ${code}\n\nIt works for ${SETUP_PARTNER.codeMinutes} minutes. If you did not ask for it, ignore this email.`)
      .catch(() => { throw new BadRequestException({ code: 'CODE_NOT_SENT', message: 'We could not send the code just now. Please try again in a minute.' }); });
    return { challenge: id, minutes: SETUP_PARTNER.codeMinutes };
  }

  async verify(body: unknown, ip: string, ua?: string) {
    const input = parse(Verify, body);
    rateLimit(`setup-partner-verify:${ip}`, 20);
    const bad = new UnauthorizedException({ code: 'CODE_INVALID', message: 'That code is wrong or has expired. Ask for a new one.' });
    const db = this.db.platform;
    // Counted before it is compared, so parallel guesses cannot get more tries than allowed.
    const live = { id: input.challenge, usedAt: null, expiresAt: { gt: new Date() } };
    if (!(await db.setupPartnerLogin.updateMany({ where: { ...live, attempts: { lt: SETUP_PARTNER.maxAttempts } }, data: { attempts: { increment: 1 } } })).count) throw bad;
    const l = await db.setupPartnerLogin.findUniqueOrThrow({ where: { id: input.challenge } });
    if (keyedHash(`setup-partner:${l.id}:${input.code}`) !== l.codeHash) throw bad;
    const p = await db.setupPartner.findUnique({ where: { id: l.partnerId } });
    if (!p || p.status !== 'active' || !(await db.setupPartnerLogin.updateMany({ where: live, data: { usedAt: new Date() } })).count) throw bad;
    const token = randomToken(32);
    await db.setupPartnerSession.create({ data: { partnerId: p.id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + SETUP_PARTNER.sessionDays * 86_400_000), ip, userAgent: ua?.slice(0, 300) ?? null } });
    return { token, name: p.name };
  }

  private async signedIn(authz?: string): Promise<Me> {
    const out = new UnauthorizedException({ code: 'PARTNER_SIGNED_OUT', message: 'Please sign in again' });
    const token = authz?.startsWith('Bearer ') ? authz.slice(7).trim() : '';
    if (!token) throw out;
    const s = await this.db.platform.setupPartnerSession.findUnique({ where: { tokenHash: sha256(token) } });
    if (!s || s.revokedAt || s.expiresAt < new Date()) throw out;
    const p = await this.db.platform.setupPartner.findUnique({ where: { id: s.partnerId } });
    if (!p || p.status !== 'active') throw out;
    return { id: p.id, name: p.name, kind: p.kind, sessionId: s.id };
  }

  async logout(authz?: string) {
    const me = await this.signedIn(authz);
    await this.db.platform.setupPartnerSession.update({ where: { id: me.sessionId }, data: { revokedAt: new Date() } });
    return { ok: true };
  }

  async list(authz?: string) {
    const me = await this.signedIn(authz);
    const rows = await this.db.platform.serviceRequest.findMany({ where: { partnerId: me.id, status: { not: 'awaiting_payment' }, partnerToldAt: { not: null } }, orderBy: { createdAt: 'desc' }, take: 300 });
    const names = new Map((await this.db.platform.tenant.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.tenantId))] } }, select: { id: true, name: true } })).map((t) => [t.id, t.name]));
    return { name: me.name, kind: me.kind, orders: rows.map((r) => this.view(r, names.get(r.tenantId) ?? '')) };
  }

  private view(r: ServiceRow, customer: string) {
    return {
      id: r.id, number: r.number, title: r.title, customer, status: r.status, feePaise: r.feePaise, commissionPaise: r.commissionPaise, feePaid: !!r.feePaidAt, commissionPaid: !!r.commissionPaidAt,
      createdAt: r.createdAt, doneAt: r.doneAt, reference: r.reference, closedNote: r.closedNote, moves: partnerMoves(r.status),
    };
  }

  /** Finds the partner's own request, then runs `fn` as that organization. */
  private async within<T>(authz: string | undefined, id: string, fn: (tx: Tx, r: ServiceRow, me: Me, customer: string) => Promise<T>): Promise<T> {
    const { me, customer } = await this.enter(authz, id);
    return this.db.tenant(async (tx) => fn(tx, await tx.serviceRequest.findUniqueOrThrow({ where: { id } }), me, customer));
  }

  private async enter(authz: string | undefined, id: string) {
    const me = await this.signedIn(authz);
    const r = await this.db.platform.serviceRequest.findFirst({ where: { id, partnerId: me.id, status: { not: 'awaiting_payment' }, partnerToldAt: { not: null } } });
    const t = r && (await this.db.platform.tenant.findUnique({ where: { id: r.tenantId } }));
    if (!r || !t) throw new NotFoundException({ code: 'REQUEST_NOT_FOUND', message: 'Work not found' });
    ctx().tenant = { id: t.id, slug: t.slug, name: t.name, status: t.status };
    return { me, customer: t.name, r };
  }

  private log(tx: Tx, me: Me, r: ServiceRow, action: string, newValue: Record<string, string | number | null>) {
    return this.db.audit(tx, { entity: 'service_request', entityId: r.id, action, newValue: { number: r.number, partner: me.name, ...newValue }, actorType: 'partner', actorId: me.id });
  }

  one(authz: string | undefined, id: string) {
    return this.within(authz, id, async (tx, r, _me, customer) => {
      const open = partnerSeesDetails(r.status, r.doneAt);
      const t = open ? await thread(tx, id) : { messages: [], papers: [] };
      return { ...this.view(r, customer), open, writable: serviceOpen(r.status) && open, contact: open ? { name: r.contactName, email: r.contactEmail, mobile: r.contactMobile } : null, note: open ? r.note : null, ...t };
    });
  }

  private closed() { return new ConflictException({ code: 'REQUEST_CLOSED', message: 'This work is not open' }); }

  move(authz: string | undefined, id: string, body: unknown) {
    const input = parse(Move, body);
    if ((input.status === 'needs_papers' || input.status === 'declined') && !input.note) throw new BadRequestException({ code: 'NOTE_NEEDED', message: input.status === 'declined' ? 'Say why you cannot take it' : 'Say what you need' });
    return this.within(authz, id, async (tx, r, me) => {
      if (!partnerMoves(r.status).includes(input.status)) throw new ConflictException({ code: 'BAD_STATUS', message: `This work is now: ${SERVICE_STATUS[r.status as keyof typeof SERVICE_STATUS]}` });
      const now = new Date();
      const n = await tx.serviceRequest.updateMany({
        where: { id, status: r.status },
        data: {
          status: input.status, ...(input.reference ? { reference: input.reference } : {}), ...(input.status === 'working' && !r.startedAt ? { startedAt: now } : {}),
          ...(input.status === 'done' ? { doneAt: now } : {}), ...(input.status === 'declined' ? { closedAt: now, closedNote: input.note } : {}),
        },
      });
      if (!n.count) throw this.closed();
      if (input.note && input.status !== 'declined') await tx.serviceMessage.create({ data: { tenantId: tenantId(), requestId: id, by: 'partner', author: me.name, body: input.note } });
      if (input.status === 'working') await markStep(tx, r.stepKey, 'doing', r.createdById);
      if (input.status === 'done') await markStep(tx, r.stepKey, 'done', r.createdById);
      await this.log(tx, me, r, 'business.service_status', { status: input.status });
      await tellCustomer(tx, r, `${r.title} ${NEWS[input.status]}`, input.note);
      return { ok: true };
    });
  }

  say(authz: string | undefined, id: string, body: unknown) {
    const input = parse(Say, body);
    return this.within(authz, id, async (tx, r, me) => {
      rateLimit(`setup-partner-say:${me.id}`, 30);
      if (!partnerSeesDetails(r.status, r.doneAt) || !serviceOpen(r.status)) throw this.closed();
      await tx.serviceMessage.create({ data: { tenantId: tenantId(), requestId: id, by: 'partner', author: me.name, body: input.body } });
      await tellCustomer(tx, r, `Message about ${r.title}`, input.body.slice(0, 200));
      return { ok: true };
    });
  }

  /** The certificate or acknowledgement; also allowed for 30 days after the work is done. */
  async upload(authz: string | undefined, id: string, q: unknown, req: Request) {
    const input = parse(Upload, q);
    const { r: seen } = await this.enter(authz, id);
    if (!partnerSeesDetails(seen.status, seen.doneAt)) throw this.closed();
    const file = await storePaper(req, input.fileName);
    try {
      return await this.within(authz, id, async (tx, r, me) => {
        if (!partnerSeesDetails(r.status, r.doneAt)) throw this.closed();
        if ((await tx.servicePaper.count({ where: { requestId: id, by: 'partner' } })) >= 30) throw new BadRequestException({ code: 'TOO_MANY', message: 'At most 30 files' });
        const p = await tx.servicePaper.create({ data: { ...file, tenantId: tenantId(), requestId: id, by: 'partner', title: input.title } });
        await this.log(tx, me, r, 'business.service_paper_received', { title: p.title, sha256: p.sha256 });
        await tellCustomer(tx, r, `New paper from ${me.name}: ${p.title}`);
        return { id: p.id };
      });
    } catch (e) { await storage.remove(file.fileKey); throw e; }
  }

  async file(authz: string | undefined, id: string, paperId: string, res: Response) {
    const f = await this.within(authz, id, async (tx, r, me) => {
      const x = partnerSeesDetails(r.status, r.doneAt) ? await paperFile(tx, id, paperId) : null;
      if (!x) throw new NotFoundException({ code: 'PAPER_NOT_FOUND', message: 'Paper not found' });
      await this.log(tx, me, r, 'business.service_paper_opened', { title: x.paper.title });
      return x.file;
    });
    return sendPaper(res, f);
  }

  feeReceived(authz: string | undefined, id: string) {
    return this.within(authz, id, async (tx, r, me) => {
      if (!r.startedAt || r.feePaidAt) throw new ConflictException({ code: 'NOT_NOW', message: r.feePaidAt ? 'The fee is already marked as paid' : 'Take the work first' });
      await tx.serviceRequest.update({ where: { id }, data: { feePaidAt: new Date(), feePaidBy: 'partner' } });
      await this.log(tx, me, r, 'business.service_fee_received', { feePaise: r.feePaise });
      return { ok: true };
    });
  }
}

/** Routes of SetupPartnerController (Express): no tenant in the address, the partner's own token instead. */
export const SetupPartnerRoutes = controller({ prefix: 'service-partner/v1', create: (get) => new SetupPartnerController(get(DbService), get(Mailer)) }, (r, c) => {
  const who = (req: Request) => header(req, 'authorization');
  r.post('login', { status: 200 }, (req) => c.login(req.body, req.ip as string));
  r.post('verify', { status: 200 }, (req) => c.verify(req.body, req.ip as string, header(req, 'user-agent')));
  r.post('logout', { status: 200 }, (req) => c.logout(who(req)));
  r.get('orders', {}, (req) => c.list(who(req)));
  r.get('orders/:id', {}, (req) => c.one(who(req), param(req, 'id')));
  r.post('orders/:id/status', { status: 200 }, (req) => c.move(who(req), param(req, 'id'), req.body));
  r.post('orders/:id/messages', { status: 200 }, (req) => c.say(who(req), param(req, 'id'), req.body));
  r.post('orders/:id/papers', { status: 201 }, (req) => c.upload(who(req), param(req, 'id'), query(req), req));
  r.get('orders/:id/papers/:paper/file', {}, (req, res) => c.file(who(req), param(req, 'id'), param(req, 'paper'), res));
  r.post('orders/:id/fee-received', { status: 200 }, (req) => c.feeReceived(who(req), param(req, 'id')));
});
