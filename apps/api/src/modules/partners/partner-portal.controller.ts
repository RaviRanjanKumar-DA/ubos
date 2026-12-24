import { BadRequestException, UnauthorizedException } from '../../http/exceptions';
import { checkHuman } from '../../common/bot-guard';
import { z } from 'zod';
import type { Tx } from '@ubos/database';
import { normalizeMobile, PARTNER, PARTNER_KINDS, partnerLeadState } from '@ubos/shared';
import { DbService } from '../../common/db.service';
import type { TenantInfo } from '../../common/context';
import { parse } from '../../common/errors';
import { notify } from '../../common/notify';
import { intakeLead } from '../../common/lead-intake';
import { activity, eligibleOwners } from '../../common/lead-ops';
import { findCustomer } from '../../common/customers';
import { encrypt, keyedHash, randomCode, randomToken, sameHash, sha256 } from '../../auth/crypto';
import { Mailer } from '../../auth/mailer';
import { asTenantWith, rateLimit } from '../integration-runtime';
import { codeLimit } from '../../common/rate-limit';
import { webBase } from '../connected/providers';
import { sharingView } from './affiliate-core';
import { controller, header, param } from '../../http/router';

const MIN = 60_000;
const Login = z.object({ email: z.string().trim().toLowerCase().email('Enter your email address').max(160) });
const Verify = z.union([z.object({ challenge: z.string().uuid(), code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code') }), z.object({ token: z.string().min(20).max(100) })]);
const NewLead = z.object({
  name: z.string().trim().min(2).max(120), mobile: z.string().trim().min(6).max(20), email: z.string().trim().toLowerCase().email().optional().or(z.literal('')),
  city: z.string().trim().max(80).optional(), note: z.string().trim().max(2000).optional(), workspaceId: z.string().uuid(),
});
export const PayTo = z.object({ payTo: z.string().trim().max(300) }).strict();
interface Me { partnerId: string; sessionId: string; workspaceIds: string[]; name: string; code: string; managerId: string | null }

/** A one-time sign-in code + link for a partner. `minutes` is longer for invitations. */
export async function partnerSignInLink(tx: Tx, t: { id: string; slug: string }, partnerId: string, ip: string | null, minutes: number = PARTNER.codeMinutes) {
  const token = randomToken(32);
  await tx.partnerLogin.create({ data: { tenantId: t.id, partnerId, codeHash: '-', tokenHash: sha256(token), expiresAt: new Date(Date.now() + minutes * MIN), ip } });
  return `${webBase()}/partner/${t.slug}?login=${token}`;
}

/** Business lines a partner may register leads into. */
async function partnerWorkspaces(tx: Tx, ids: string[]) {
  return tx.workspace.findMany({ where: { isArchived: false, ...(ids.length ? { id: { in: ids } } : {}) }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
}

/**
 * The partner portal API (/partner/v1/:org). Partners sign in with a code sent to their email, register leads, follow
 * them in plain words (in progress / won / closed) and see their commissions. Every query is pinned to the partner.
 */
export class PartnerPortalController {
  constructor(private db: DbService, private mailer: Mailer) {}

  branding(org: string) {
    return asTenantWith('module.partners', this.db, org, async (t) => ({ organization: t.name }));
  }

  /** Same answer whether or not the email belongs to a partner. */
  login(org: string, body: unknown, ip: string) {
    const { email } = parse(Login, body);
    return asTenantWith('module.partners', this.db, org, async (t) => {
      rateLimit(`partner-login:${t.id}:${ip}`, 10);
      codeLimit(`partner-login:${t.id}:${email}`);
      // A bot gets the same answer as an unknown email, and no code is sent.
      if ((await checkHuman(body, ip, `partner:${t.id}`)) === 'bot') return { challenge: crypto.randomUUID(), minutes: PARTNER.codeMinutes };
      const prep = await this.db.tenant(async (tx) => {
        const p = await tx.partner.findFirst({ where: { email, status: 'active' } });
        if (!p) return null;
        const code = randomCode(), token = randomToken(32);
        const l = await tx.partnerLogin.create({ data: { tenantId: t.id, partnerId: p.id, codeHash: '', tokenHash: sha256(token), expiresAt: new Date(Date.now() + PARTNER.codeMinutes * MIN), ip } });
        await tx.partnerLogin.update({ where: { id: l.id }, data: { codeHash: keyedHash(`partner:${l.id}:${code}`) } });
        return { l, code, token, p };
      });
      if (!prep) return { challenge: crypto.randomUUID(), minutes: PARTNER.codeMinutes };
      const link = `${webBase()}/partner/${t.slug}?login=${prep.token}`;
      await this.mailer.send(email, `${prep.code} is your partner portal code for ${t.name}`, `Hello ${prep.p.contactName || prep.p.name},\n\nYour sign-in code is ${prep.code}\n\nOr open this link:\n${link}\n\nThe code and link work for ${PARTNER.codeMinutes} minutes. If you did not ask for this, ignore this email.\n\n${t.name}`)
        .catch(() => { throw new BadRequestException({ code: 'CODE_NOT_SENT', message: 'We could not send the code just now. Please try again in a minute.' }); });
      return { challenge: prep.l.id, minutes: PARTNER.codeMinutes };
    });
  }

  verify(org: string, body: unknown, ip: string, ua?: string) {
    const input = parse(Verify, body);
    return asTenantWith('module.partners', this.db, org, async (t) => {
      rateLimit(`partner-verify:${t.id}:${ip}`, 20);
      const out = await this.db.tenant(async (tx) => {
        const bad = new UnauthorizedException({ code: 'CODE_INVALID', message: 'That code is wrong or has expired. Ask for a new one.' });
        const l = 'token' in input ? await tx.partnerLogin.findUnique({ where: { tokenHash: sha256(input.token) } }) : await tx.partnerLogin.findUnique({ where: { id: input.challenge } });
        if (!l) return { error: bad };
        // Counted before it is compared, so parallel guesses cannot get more tries than allowed.
        const live = { id: l.id, usedAt: null, expiresAt: { gt: new Date() } };
        if (!(await tx.partnerLogin.updateMany({ where: { ...live, attempts: { lt: PARTNER.maxAttempts } }, data: { attempts: { increment: 1 } } })).count) return { error: bad };
        if ('code' in input && !sameHash(keyedHash(`partner:${l.id}:${input.code}`), l.codeHash)) return { error: bad };
        const p = await tx.partner.findUnique({ where: { id: l.partnerId } });
        if (!p || p.status !== 'active') return { error: bad };
        if (!(await tx.partnerLogin.updateMany({ where: live, data: { usedAt: new Date() } })).count) return { error: bad };
        const token = randomToken(32);
        await tx.partnerSession.create({ data: { tenantId: t.id, partnerId: p.id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + PARTNER.sessionDays * 86_400_000), ip, userAgent: ua?.slice(0, 300) ?? null } });
        await this.db.audit(tx, { entity: 'partner', entityId: p.id, action: 'partner.signed_in', newValue: { via: 'token' in input ? 'link' : 'code' }, actorType: 'partner', actorId: p.id });
        return { token, name: p.name };
      });
      if ('error' in out) throw out.error;
      return out;
    });
  }

  logout(org: string, authz?: string) {
    return this.signedIn(org, authz, async (tx, me) => { await tx.partnerSession.update({ where: { id: me.sessionId }, data: { revokedAt: new Date() } }); return { ok: true }; });
  }

  me(org: string, authz?: string) {
    return this.signedIn(org, authz, async (tx, me, t) => {
      const p = await tx.partner.findUniqueOrThrow({ where: { id: me.partnerId } });
      const comm = await tx.partnerCommission.groupBy({ by: ['status'], where: { partnerId: me.partnerId }, _sum: { amountPaise: true } });
      const sum = (s: string) => comm.find((c) => c.status === s)?._sum.amountPaise ?? 0;
      return {
        organization: t.name, name: p.name, code: p.code, kind: PARTNER_KINDS[p.kind as keyof typeof PARTNER_KINDS] ?? p.kind, contactName: p.contactName, email: p.email,
        commissionPct: p.commissionPct, commissionFlatPaise: p.commissionFlatPaise, workspaces: await partnerWorkspaces(tx, me.workspaceIds),
        leads: await tx.lead.count({ where: { partnerId: me.partnerId, deletedAt: null } }),
        commission: { pendingPaise: sum('pending'), approvedPaise: sum('approved'), paidPaise: sum('paid') },
      };
    });
  }

  /** Their leads in plain words. No internal notes, owners' remarks or other customers. */
  leads(org: string, authz?: string) {
    return this.signedIn(org, authz, async (tx, me) => {
      const rows = await tx.lead.findMany({ where: { partnerId: me.partnerId, deletedAt: null }, orderBy: { createdAt: 'desc' }, take: 500, include: { customer: { select: { name: true, mobile: true, city: true } }, workspace: { select: { name: true } } } });
      const stages = new Map((await tx.leadStage.findMany({ where: { id: { in: rows.map((r) => r.stageId) } }, select: { id: true, name: true, isWon: true, isLost: true } })).map((s) => [s.id, s]));
      const comm = await tx.partnerCommission.findMany({ where: { partnerId: me.partnerId, status: { not: 'cancelled' } }, select: { leadId: true, amountPaise: true, status: true } });
      return rows.map((l) => {
        const s = stages.get(l.stageId);
        const c = comm.find((x) => x.leadId === l.id);
        return { id: l.id, name: l.customer.name, mobile: l.customer.mobile ? `•••• ${l.customer.mobile.slice(-4)}` : null, city: l.customer.city, workspace: l.workspace.name, state: partnerLeadState(s), stage: s && !s.isLost ? s.name : null, createdAt: l.createdAt, commission: c ? { amountPaise: c.amountPaise, status: c.status } : null };
      });
    });
  }

  /**
   * Registers a lead. A customer already being handled in that business line is refused (first come, first served),
   * so two partners — or a partner and the team — never claim the same enquiry.
   */
  register(org: string, body: unknown, authz: string | undefined, ip: string) {
    const input = parse(NewLead, body);
    return this.signedIn(org, authz, async (tx, me, t) => {
      rateLimit(`partner-lead:${t.id}:${me.partnerId}`, 60);
      const ws = (await partnerWorkspaces(tx, me.workspaceIds)).find((w) => w.id === input.workspaceId);
      if (!ws) throw new BadRequestException({ code: 'INVALID_WORKSPACE', message: 'Pick one of your business lines' });
      const mobile = normalizeMobile(input.mobile);
      if (!mobile) throw new BadRequestException({ code: 'INVALID_MOBILE', message: 'Enter a valid mobile number' });
      const match = await findCustomer(tx, { mobile, email: input.email || null, preferEmail: false });
      if (match) {
        const open = await tx.lead.findMany({ where: { customerId: match.customer.id, workspaceId: ws.id, deletedAt: null }, select: { stageId: true } });
        const stages = await tx.leadStage.findMany({ where: { id: { in: open.map((l) => l.stageId) } }, select: { isWon: true, isLost: true } });
        if (stages.some((s) => !s.isWon && !s.isLost)) throw new BadRequestException({ code: 'ALREADY_REGISTERED', message: 'This customer is already being handled by our team for this business line' });
      }
      const r = await intakeLead(tx, t.id, ws.id, { name: input.name, mobile, email: input.email || null, city: input.city || null, remark: input.note || null, source: 'partner' }, 'skip', `partner ${me.code}`);
      if (r.outcome === 'rejected' || !r.leadId) throw new BadRequestException({ code: 'INVALID_LEAD', message: r.errors[0] ?? 'This lead could not be added' });
      let lead = await tx.lead.update({ where: { id: r.leadId }, data: { partnerId: me.partnerId } });
      // The channel manager takes it when they work in this business line.
      if (me.managerId && lead.ownerId !== me.managerId && (await eligibleOwners(tx, ws.id)).some((u) => u.id === me.managerId)) {
        const from = lead.ownerId;
        lead = await tx.lead.update({ where: { id: lead.id }, data: { ownerId: me.managerId, assignedAt: new Date() } });
        await tx.leadActivity.create({ data: activity(lead, null, { type: 'assignment', data: { from, to: me.managerId, auto: true, reason: 'channel manager' } }) });
        await notify(tx, [me.managerId], { type: 'lead', title: `New lead from ${me.name}: ${input.name}`, link: `/app/leads/${lead.id}` });
      }
      await this.db.audit(tx, { workspaceId: ws.id, entity: 'lead', entityId: lead.id, action: 'partner.lead_registered', newValue: { partner: me.code, name: input.name, ip }, actorType: 'partner', actorId: me.partnerId });
      return { id: lead.id, name: input.name, workspace: ws.name, state: 'In progress' };
    });
  }

  commissions(org: string, authz?: string) {
    return this.signedIn(org, authz, async (tx, me) => {
      const rows = await tx.partnerCommission.findMany({ where: { partnerId: me.partnerId }, orderBy: { createdAt: 'desc' }, take: 500 });
      const leads = await tx.lead.findMany({ where: { id: { in: rows.map((r) => r.leadId) } }, select: { id: true, customer: { select: { name: true } } } });
      return rows.map((r) => ({ id: r.id, lead: leads.find((l) => l.id === r.leadId)?.customer.name ?? '—', basePaise: r.basePaise, pct: r.pct, flatPaise: r.flatPaise, amountPaise: r.amountPaise, status: r.status, paidAt: r.paidAt, paidRef: r.status === 'paid' ? r.paidRef : null, createdAt: r.createdAt }));
    });
  }

  /** Links to share, visits, and where to be paid (8.5). */
  sharing(org: string, authz?: string) {
    return this.signedIn(org, authz, async (tx, me, t) => sharingView(tx, t.slug, await tx.partner.findUniqueOrThrow({ where: { id: me.partnerId } })));
  }

  payTo(org: string, body: unknown, authz?: string) {
    const input = parse(PayTo, body);
    return this.signedIn(org, authz, async (tx, me) => {
      rateLimit(`partner-payto:${me.partnerId}`, 10);
      await tx.partner.update({ where: { id: me.partnerId }, data: { payToEnc: input.payTo ? encrypt(input.payTo) : null } });
      await this.db.audit(tx, { entity: 'partner', entityId: me.partnerId, action: 'partner.pay_to_changed', newValue: { set: !!input.payTo }, actorType: 'partner', actorId: me.partnerId });
      return { ok: true };
    });
  }

  private signedIn<T>(org: string, authz: string | undefined, fn: (tx: Tx, me: Me, t: TenantInfo) => Promise<T>): Promise<T> {
    const token = authz?.startsWith('Bearer ') ? authz.slice(7).trim() : '';
    return asTenantWith('module.partners', this.db, org, (t) => this.db.tenant(async (tx) => {
      const out = new UnauthorizedException({ code: 'PARTNER_SIGNED_OUT', message: 'Please sign in again' });
      if (!token) throw out;
      const s = await tx.partnerSession.findUnique({ where: { tokenHash: sha256(token) } });
      if (!s || s.revokedAt || s.expiresAt < new Date()) throw out;
      const p = await tx.partner.findUnique({ where: { id: s.partnerId } });
      if (!p || p.status !== 'active') throw out;
      if (Date.now() - s.lastSeenAt.getTime() > 3_600_000) await tx.partnerSession.update({ where: { id: s.id }, data: { lastSeenAt: new Date(), expiresAt: new Date(Date.now() + PARTNER.sessionDays * 86_400_000) } });
      return fn(tx, { partnerId: p.id, sessionId: s.id, workspaceIds: p.workspaceIds, name: p.name, code: p.code, managerId: p.managerId }, t);
    }));
  }
}

/** Routes of PartnerPortalController (Express). */
export const PartnerPortalRoutes = controller({ prefix: 'partner/v1/:org', create: (get) => new PartnerPortalController(get(DbService), get(Mailer)) }, (r, c) => {
  r.get('', {}, (req) => c.branding(param(req, 'org')));
  r.post('login', { status: 200 }, (req) => c.login(param(req, 'org'), req.body, req.ip as string));
  r.post('verify', { status: 200 }, (req) => c.verify(param(req, 'org'), req.body, req.ip as string, header(req, 'user-agent')));
  r.post('logout', { status: 200 }, (req) => c.logout(param(req, 'org'), header(req, 'authorization')));
  r.get('me', {}, (req) => c.me(param(req, 'org'), header(req, 'authorization')));
  r.get('leads', {}, (req) => c.leads(param(req, 'org'), header(req, 'authorization')));
  r.post('leads', { status: 201 }, (req) => c.register(param(req, 'org'), req.body, header(req, 'authorization'), req.ip as string));
  r.get('sharing', {}, (req) => c.sharing(param(req, 'org'), header(req, 'authorization')));
  r.put('pay-to', {}, (req) => c.payTo(param(req, 'org'), req.body, header(req, 'authorization')));
  r.get('commissions', {}, (req) => c.commissions(param(req, 'org'), header(req, 'authorization')));
});
