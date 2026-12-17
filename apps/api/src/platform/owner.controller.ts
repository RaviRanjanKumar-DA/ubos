import { BadRequestException, ConflictException, HttpException, NotFoundException } from '../http/exceptions';
import type { Request } from 'express';
import bcrypt from 'bcryptjs';
import { authenticator } from 'otplib';
import QRCode from 'qrcode';
import { z } from 'zod';
import { appendAudit } from '@ubos/database';
import { BANK_ACCOUNT_RE, GST_STATES, IFSC_RE, PAN_RE, PHONE_RE, SALES_FOLLOW, UPI_RE, istClock, istInstant, isDay, validGstin } from '@ubos/shared';
import { DbService } from '../common/db.service';
import { ctx } from '../common/context';
import { parse } from '../common/errors';
import { rateLimit } from '../common/rate-limit';
import { decrypt, encrypt } from '../auth/crypto';
import { Mailer } from '../auth/mailer';
import { codeAlreadyUsed } from '../auth/totp';
import { PasswordRule } from '../modules/auth.controller';
import { webBase } from '../modules/connected/providers';
import { PlatformGuard } from './platform.controller';
import { BillingLifecycle, platformSettings } from './billing-lifecycle';
import { billingAdmins } from './billing-orders';
import { dashboardData, licenceRows, salesLeadRows } from './owner-data';
import { controller, param } from '../http/router';

/** Wrong current-password attempts per console user (one API instance; a restart clears it). */
const failedChecks = new Map<string, { start: number; count: number }>();
const CHECK_WINDOW_MS = 15 * 60_000;
const CHECK_MAX_FAILS = 5;
type PReq = Request & { platformSessionId?: string };
const Code = z.string().regex(/^\d{6}$/, 'Enter the 6-digit code');
const opt = <T extends z.ZodTypeAny>(s: T) => s.nullable().optional().or(z.literal('')).transform((v) => (v ? v : null));
const Email = z.string().trim().toLowerCase().email().max(160);
const Phone = z.string().trim().regex(PHONE_RE, 'Enter a valid phone number');

const ProfileBody = z.object({ name: z.string().trim().min(2).max(80), email: Email, currentPassword: z.string().max(200).optional() });
const PasswordBody = z.object({ currentPassword: z.string().min(1).max(200), newPassword: PasswordRule });
const PasswordOnly = z.object({ currentPassword: z.string().min(1).max(200) });

/** The Platform Console user's own account: profile, password, two-factor sign-in and signed-in devices. */
export class OwnerProfileController {
  constructor(private db: DbService, private mailer: Mailer) {}

  private audit(action: string, entity: string, entityId: string, oldValue?: unknown, newValue?: unknown) {
    return appendAudit(this.db.platform, { tenantId: null, actorType: 'platform_user', actorId: ctx().platformUserId, ip: ctx().ip, entity, entityId, action, oldValue: oldValue as never, newValue: newValue as never });
  }

  private user() {
    return this.db.platform.platformUser.findUniqueOrThrow({ where: { id: ctx().platformUserId } });
  }

  /**
   * Checks the current password before a sensitive change. After 5 wrong passwords in 15 minutes the account's checks
   * stop for the rest of that window, so a stolen session cannot be used to guess the password.
   */
  private async checkPassword(hash: string, password: string | undefined) {
    const key = ctx().platformUserId!;
    const now = Date.now();
    const f = failedChecks.get(key);
    if (f && now - f.start < CHECK_WINDOW_MS && f.count >= CHECK_MAX_FAILS) throw new HttpException({ code: 'RATE_LIMITED', message: 'Too many wrong passwords. Try again in 15 minutes.' }, 429);
    if (!password) throw new BadRequestException({ code: 'WRONG_PASSWORD', message: 'Enter your current password' });
    if (!(await bcrypt.compare(password, hash))) {
      if (!f || now - f.start >= CHECK_WINDOW_MS) failedChecks.set(key, { start: now, count: 1 }); else f.count++;
      await this.audit('platform.password_check_failed', 'platform_user', key);
      throw new BadRequestException({ code: 'WRONG_PASSWORD', message: 'Your current password is wrong' });
    }
  }

  async me() {
    const u = await this.user();
    return { id: u.id, name: u.name, email: u.email, role: u.role, totpEnabled: u.totpEnabled };
  }

  /** Name and sign-in email. Changing the email needs the current password, and the old address is told about it. */
  async update(body: unknown) {
    const input = parse(ProfileBody, body);
    const u = await this.user();
    const emailChanged = input.email !== u.email;
    if (emailChanged) {
      await this.checkPassword(u.passwordHash, input.currentPassword);
      if (await this.db.platform.platformUser.findUnique({ where: { email: input.email } })) throw new ConflictException({ code: 'EMAIL_TAKEN', message: 'Another console user already has this email' });
    }
    await this.db.platform.platformUser.update({ where: { id: u.id }, data: { name: input.name, email: input.email } });
    await this.audit('platform.profile_updated', 'platform_user', u.id, { name: u.name, email: u.email }, { name: input.name, email: input.email });
    if (emailChanged) await this.mailer.send(u.email, 'Your UBOS Platform Console email was changed', `The sign-in email of your UBOS Platform Console account was changed to ${input.email}. If you did not do this, contact your team at once and reset the password.`).catch(() => undefined);
    return this.me();
  }

  /** New password; every other signed-in device is signed out. */
  async password(body: unknown, req: PReq) {
    const input = parse(PasswordBody, body);
    const u = await this.user();
    await this.checkPassword(u.passwordHash, input.currentPassword);
    if (await bcrypt.compare(input.newPassword, u.passwordHash)) throw new BadRequestException({ code: 'SAME_PASSWORD', message: 'Choose a password different from the current one' });
    await this.db.platform.$transaction(async (tx) => {
      await tx.platformUser.update({ where: { id: u.id }, data: { passwordHash: await bcrypt.hash(input.newPassword, 12), failedLogins: 0, lockedUntil: null } });
      await tx.session.updateMany({ where: { platformUserId: u.id, revokedAt: null, id: { not: req.platformSessionId } }, data: { revokedAt: new Date(), revokedReason: 'password_changed' } });
    });
    await this.audit('platform.password_changed', 'platform_user', u.id);
    await this.mailer.send(u.email, 'Your UBOS Platform Console password was changed', 'The password of your UBOS Platform Console account was just changed and other devices were signed out. If you did not do this, contact your team at once.').catch(() => undefined);
    return { ok: true };
  }

  /** Two-factor step 1 (needs the password): a new secret and QR code for Google / Microsoft Authenticator. */
  async setup(body: unknown) {
    const { currentPassword } = parse(PasswordOnly, body);
    const u = await this.user();
    await this.checkPassword(u.passwordHash, currentPassword);
    if (u.totpEnabled) throw new BadRequestException({ code: 'MFA_ALREADY_ON', message: 'Two-factor sign-in is already on' });
    const secret = authenticator.generateSecret();
    await this.db.platform.platformUser.update({ where: { id: u.id }, data: { totpSecret: encrypt(secret) } });
    const uri = authenticator.keyuri(u.email, 'UBOS Platform Console', secret);
    return { secret, otpauthUrl: uri, qrDataUrl: await QRCode.toDataURL(uri) };
  }

  /** Two-factor step 2: the first code from the app turns it on. */
  async enable(body: unknown) {
    const { code } = parse(z.object({ code: Code }), body);
    rateLimit(`p2fa:${ctx().platformUserId}`, 5);
    const u = await this.user();
    if (u.totpEnabled) throw new BadRequestException({ code: 'MFA_ALREADY_ON', message: 'Two-factor sign-in is already on' });
    if (!u.totpSecret || !authenticator.check(code, decrypt(u.totpSecret)) || codeAlreadyUsed(`p:${u.id}`, code)) {
      throw new BadRequestException({ code: 'INVALID_CODE', message: 'Wrong code. Check the time on your phone and try again' });
    }
    await this.db.platform.platformUser.update({ where: { id: u.id }, data: { totpEnabled: true } });
    await this.audit('platform.2fa_enabled', 'platform_user', u.id);
    return { ok: true };
  }

  /** Turning two-factor off needs both the password and a current code. */
  async disable(body: unknown) {
    const { currentPassword, code } = parse(PasswordOnly.extend({ code: Code }), body);
    const u = await this.user();
    await this.checkPassword(u.passwordHash, currentPassword);
    if (!u.totpEnabled || !u.totpSecret || !authenticator.check(code, decrypt(u.totpSecret)) || codeAlreadyUsed(`p:${u.id}`, code)) {
      throw new BadRequestException({ code: 'INVALID_CODE', message: 'Wrong authenticator code' });
    }
    await this.db.platform.platformUser.update({ where: { id: u.id }, data: { totpEnabled: false, totpSecret: null } });
    await this.audit('platform.2fa_disabled', 'platform_user', u.id);
    await this.mailer.send(u.email, 'Two-factor sign-in was turned off', 'Two-factor sign-in was turned off for your UBOS Platform Console account. If you did not do this, change your password at once.').catch(() => undefined);
    return { ok: true };
  }

  async sessions(req: PReq) {
    const rows = await this.db.platform.session.findMany({
      where: { platformUserId: ctx().platformUserId, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { lastUsedAt: 'desc' }, take: 50,
      select: { id: true, userAgent: true, ip: true, createdAt: true, lastUsedAt: true },
    });
    return rows.map((r) => ({ ...r, current: r.id === req.platformSessionId }));
  }

  async revoke(id: string, req: PReq) {
    if (id === req.platformSessionId) throw new BadRequestException({ code: 'CURRENT_SESSION', message: 'Use Sign out for this device' });
    const r = await this.db.platform.session.updateMany({ where: { id, platformUserId: ctx().platformUserId, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: 'revoked_by_user' } });
    if (!r.count) throw new NotFoundException({ code: 'SESSION_NOT_FOUND', message: 'Device not found' });
    await this.audit('platform.session_revoked', 'session', id);
    return { ok: true };
  }

  async revokeOthers(req: PReq) {
    const r = await this.db.platform.session.updateMany({ where: { platformUserId: ctx().platformUserId, revokedAt: null, id: { not: req.platformSessionId } }, data: { revokedAt: new Date(), revokedReason: 'revoked_by_user' } });
    await this.audit('platform.sessions_revoked', 'platform_user', ctx().platformUserId!, null, { count: r.count });
    return { ok: true, signedOut: r.count };
  }
}

/** Routes of OwnerProfileController (Express). */
export const OwnerProfileRoutes = controller({ prefix: 'platform/v1/me', guards: [PlatformGuard], create: (get) => new OwnerProfileController(get(DbService), get(Mailer)) }, (r, c) => {
  r.get('', {}, () => c.me());
  r.patch('', {}, (req) => c.update(req.body));
  r.post('password', { status: 200 }, (req) => c.password(req.body, req));
  r.post('2fa/setup', { status: 200 }, (req) => c.setup(req.body));
  r.post('2fa/enable', { status: 200 }, (req) => c.enable(req.body));
  r.post('2fa/disable', { status: 200 }, (req) => c.disable(req.body));
  r.get('sessions', {}, (req) => c.sessions(req));
  r.post('sessions/:id/revoke', { status: 200 }, (req) => c.revoke(param(req, 'id'), req));
  r.post('sessions/revoke-others', { status: 200 }, (req) => c.revokeOthers(req));
});

const TenantProfile = z.object({
  name: z.string().trim().min(2).max(100),
  industry: opt(z.string().trim().max(40)),
  gstin: opt(z.string().trim().toUpperCase().refine((g) => validGstin(g), 'Enter a valid GSTIN')),
  billingName: opt(z.string().trim().min(2).max(160)),
  billingAddress: opt(z.string().trim().min(5).max(500)),
  billingStateCode: opt(z.string().refine((c) => c in GST_STATES, 'Choose the state')),
  contactName: opt(z.string().trim().min(2).max(80)),
  contactEmail: opt(Email),
  contactPhone: opt(Phone),
  notes: opt(z.string().trim().max(2000)),
});

const CompanyBody = z.object({
  sellerName: z.string().trim().min(2).max(160),
  sellerTradeName: opt(z.string().trim().max(160)),
  sellerGstin: opt(z.string().trim().toUpperCase().refine((g) => validGstin(g), 'Enter a valid GSTIN')),
  sellerStateCode: z.string().refine((c) => c in GST_STATES, 'Choose the state'),
  sellerAddress: z.string().trim().min(5).max(500),
  sellerEmail: opt(Email),
  sellerPhone: opt(Phone),
  sellerWebsite: opt(z.string().trim().max(200).url().refine((u) => /^https?:\/\//i.test(u), 'Use an http(s) address')),
  sellerPan: opt(z.string().trim().toUpperCase().regex(PAN_RE, 'Enter a valid PAN')),
  sellerCin: opt(z.string().trim().toUpperCase().regex(/^[A-Z0-9]{21}$/, 'A CIN has 21 letters and digits')),
  invoicePrefix: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,6}$/, 'Use up to 6 letters or digits'),
  bankName: opt(z.string().trim().max(100)),
  bankAccountName: opt(z.string().trim().max(160)),
  bankAccountNumber: opt(z.string().trim().regex(BANK_ACCOUNT_RE, 'Account number: 6 to 18 digits')),
  bankIfsc: opt(z.string().trim().toUpperCase().regex(IFSC_RE, 'Enter a valid IFSC')),
  upiId: opt(z.string().trim().regex(UPI_RE, 'Enter a valid UPI ID')),
  invoiceTerms: opt(z.string().trim().max(1000)),
});
const PaymentBody = z.object({
  razorpayKeyId: opt(z.string().trim().regex(/^rzp_(live|test)_[A-Za-z0-9]{6,40}$/, 'A key ID looks like rzp_live_…')),
  razorpaySecret: z.string().trim().max(200).optional(), razorpayWebhookSecret: z.string().trim().max(200).optional(),
});
const SalesLeadBody = z.object({
  followStatus: z.enum(SALES_FOLLOW),
  note: opt(z.string().trim().max(2000)),
  nextFollowUpOn: opt(z.string().refine(isDay, 'Enter a date')),
  name: opt(z.string().trim().min(2).max(80)),
  phone: opt(Phone),
});
const RemindersBody = z.object({ ownerDigestEnabled: z.boolean(), ownerDigestDays: z.number().int().min(1).max(90) });

/** Owner panel: sales dashboard, licences and renewals, customer company profiles, UBOS's own company profile. */
export class OwnerPanelController {
  constructor(private db: DbService, private mailer: Mailer, private lifecycle: BillingLifecycle) {}

  private audit(entity: string, entityId: string, tenantId: string | null, action: string, oldValue: unknown, newValue: unknown) {
    return appendAudit(this.db.platform, { tenantId, actorType: 'platform_user', actorId: ctx().platformUserId, ip: ctx().ip, entity, entityId, action, oldValue: oldValue as never, newValue: newValue as never });
  }

  dashboard() { return dashboardData(this.db.platform); }

  licences() { return licenceRows(this.db.platform); }

  /** Website sign-ups as sales leads: paid, on trial, trial ended, or never finished (Platform Owner only). */
  salesLeads() { return salesLeadRows(this.db.platform); }

  /** The sales team's follow-up on one lead: status, note, next follow-up day, name and phone. */
  async saveSalesLead(id: string, body: unknown) {
    const input = parse(SalesLeadBody, body);
    const p = this.db.platform;
    const old = await p.salesLead.findUnique({ where: { id } });
    if (!old) throw new NotFoundException({ code: 'LEAD_NOT_FOUND', message: 'Lead not found' });
    const data = { followStatus: input.followStatus, note: input.note, nextFollowUpAt: input.nextFollowUpOn ? istInstant(input.nextFollowUpOn, '10:00') : null, name: input.name, phone: input.phone, updatedAt: new Date() };
    await p.salesLead.update({ where: { id }, data });
    await this.audit('sales_lead', id, null, 'platform.sales_lead_updated',
      { followStatus: old.followStatus, nextFollowUpAt: old.nextFollowUpAt, name: old.name, phone: old.phone },
      { followStatus: data.followStatus, nextFollowUpAt: data.nextFollowUpAt, name: data.name, phone: data.phone, noteChanged: (old.note ?? null) !== data.note });
    return { ok: true };
  }

  /** Sends the organization's billing admins a renewal reminder now (at most once a day per organization). */
  async remind(id: string) {
    const p = this.db.platform;
    const row = (await licenceRows(p)).find((r) => r.tenantId === id);
    if (!row) throw new NotFoundException({ code: 'TENANT_NOT_FOUND', message: 'Organization not found' });
    const day = istClock(new Date()).day;
    if (!(await p.reminderMark.createMany({ data: [{ tenantId: id, key: `billing:manual:${day}` }], skipDuplicates: true })).count) {
      throw new ConflictException({ code: 'ALREADY_REMINDED', message: 'A reminder already went to this organization today' });
    }
    const end = istClock(row.endsAt).day;
    const what = row.subscriptionStatus === 'trialing' ? 'trial' : 'subscription';
    const subject = row.phase === 'expired' ? 'Your UBOS account is paused' : row.phase === 'grace' ? `Your UBOS ${what} has ended` : `Your UBOS ${what} ends on ${end}`;
    const text = `${row.name}'s UBOS ${what} (${row.plan}, ${row.licences} ${row.licences === 1 ? 'user' : 'users'}) ${row.phase === 'expired' || row.phase === 'grace' ? 'ended' : 'ends'} on ${end}. Renew in Billing to keep everything running: ${webBase()}/app/billing`;
    const admins = await billingAdmins(p, id);
    if (admins.length) await p.notification.createMany({ data: admins.map((a) => ({ tenantId: id, userId: a.id, type: 'billing', title: subject, body: text, link: '/app/billing' })) });
    for (const a of admins) if (a.email) await this.mailer.send(a.email, subject, text).catch(() => undefined);
    await this.audit('tenant', id, null, 'platform.renewal_reminder_sent', null, { to: admins.length, endsAt: end });
    return { ok: true, sentTo: admins.length };
  }

  /** One customer company: billing profile, owner-only contact and notes, licence, orders and invoices. Counts only, no business data. */
  async tenant(id: string) {
    const p = this.db.platform;
    const t = await p.tenant.findUnique({
      where: { id },
      include: { account: true, subscriptions: { include: { plan: true }, orderBy: { currentPeriodEnd: 'desc' }, take: 1 }, _count: { select: { users: { where: { isActive: true } }, workspaces: true } } },
    });
    if (!t) throw new NotFoundException({ code: 'TENANT_NOT_FOUND', message: 'Organization not found' });
    const [orders, invoices, admins, licence] = await Promise.all([
      p.tenantOrder.findMany({ where: { tenantId: id }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, number: true, cycle: true, status: true, totalPaise: true, createdAt: true, paidAt: true, invoiceId: true } }),
      p.platformInvoice.findMany({ where: { tenantId: id }, orderBy: { issuedAt: 'desc' }, take: 50, select: { id: true, number: true, totalPaise: true, taxablePaise: true, issuedAt: true, status: true } }),
      p.user.findMany({ where: { tenantId: id, isActive: true, roles: { some: { role: { permissions: { some: { isDeny: false, permission: { key: 'org.billing.manage' } } } } } } }, select: { name: true, email: true }, take: 10 }),
      t.isInternal ? null : licenceRows(p).then((r) => r.find((x) => x.tenantId === id) ?? null),
    ]);
    const sub = t.subscriptions[0];
    return {
      id: t.id, name: t.name, slug: t.slug, status: t.status, industry: t.industry, isInternal: t.isInternal, createdAt: t.createdAt, signedUpVia: t.signedUpVia,
      gstin: t.gstin, billingName: t.billingName, billingAddress: t.billingAddress, billingStateCode: t.billingStateCode,
      contactName: t.account?.contactName ?? null, contactEmail: t.account?.contactEmail ?? null, contactPhone: t.account?.contactPhone ?? null, notes: t.account?.notes ?? null,
      users: t._count.users, workspaces: t._count.workspaces,
      subscription: sub ? { plan: sub.plan.name, planCode: sub.plan.code, licences: sub.licences, status: sub.status, period: sub.period, trialEndsAt: sub.trialEndsAt, currentPeriodEnd: sub.currentPeriodEnd } : null,
      licence, orders, invoices, admins,
      revenuePaise: invoices.filter((i) => i.status !== 'void').reduce((n, i) => n + i.taxablePaise, 0),
    };
  }

  /** Edit a customer company's profile: invoice details (used on its next UBOS invoices) and owner-only contact and notes. */
  async saveTenant(id: string, body: unknown) {
    const input = parse(TenantProfile, body);
    if (input.gstin && input.billingStateCode && input.gstin.slice(0, 2) !== input.billingStateCode) throw new BadRequestException({ code: 'GSTIN_STATE', message: 'The GSTIN belongs to a different state' });
    const p = this.db.platform;
    return p.$transaction(async (tx) => {
      const t = await tx.tenant.findUnique({ where: { id }, include: { account: true } });
      if (!t) throw new NotFoundException({ code: 'TENANT_NOT_FOUND', message: 'Organization not found' });
      const company = { name: input.name, industry: input.industry, gstin: input.gstin, billingName: input.billingName, billingAddress: input.billingAddress, billingStateCode: input.billingStateCode ?? (input.gstin ? input.gstin.slice(0, 2) : null) };
      const account = { contactName: input.contactName, contactEmail: input.contactEmail, contactPhone: input.contactPhone, notes: input.notes };
      await tx.tenant.update({ where: { id }, data: company });
      await tx.tenantAccount.upsert({ where: { tenantId: id }, create: { tenantId: id, ...account }, update: { ...account, updatedAt: new Date() } });
      await appendAudit(tx, {
        tenantId: null, actorType: 'platform_user', actorId: ctx().platformUserId, ip: ctx().ip, entity: 'tenant', entityId: id, action: 'platform.tenant_profile_updated',
        oldValue: { name: t.name, industry: t.industry, gstin: t.gstin, billingName: t.billingName, billingAddress: t.billingAddress, billingStateCode: t.billingStateCode, contactName: t.account?.contactName ?? null, contactEmail: t.account?.contactEmail ?? null, contactPhone: t.account?.contactPhone ?? null, notesChanged: false },
        newValue: { ...company, contactName: account.contactName, contactEmail: account.contactEmail, contactPhone: account.contactPhone, notesChanged: (t.account?.notes ?? null) !== account.notes },
      });
      return { ok: true };
    });
  }

  /** UBOS's own company profile, printed on every new UBOS invoice (old invoices keep the details they were issued with). */
  async saveCompany(body: unknown) {
    const input = parse(CompanyBody, body);
    if (input.sellerGstin && input.sellerGstin.slice(0, 2) !== input.sellerStateCode) throw new BadRequestException({ code: 'GSTIN_STATE', message: 'The GSTIN belongs to a different state' });
    if (input.sellerGstin && input.sellerPan && input.sellerGstin.slice(2, 12) !== input.sellerPan) throw new BadRequestException({ code: 'GSTIN_PAN', message: 'The PAN does not match the GSTIN' });
    const old = await platformSettings(this.db.platform);
    const data = { ...input, updatedAt: new Date() };
    await this.db.platform.platformSetting.upsert({ where: { id: 'default' }, create: { id: 'default', ...data }, update: data });
    const keys = Object.keys(input) as (keyof typeof input)[];
    await this.audit('platform', 'default', null, 'platform.company_profile_saved', Object.fromEntries(keys.map((k) => [k, (old as Record<string, unknown>)[k] ?? null])), input);
    return this.settingsView();
  }

  /** UBOS's own Razorpay account. Secrets are write-only: blank keeps the saved one; clearing the key ID turns online payment off. */
  async savePayment(body: unknown) {
    const input = parse(PaymentBody, body);
    const data = {
      razorpayKeyId: input.razorpayKeyId,
      ...(input.razorpaySecret ? { razorpaySecretEnc: encrypt(input.razorpaySecret) } : {}),
      ...(input.razorpayWebhookSecret ? { razorpayWebhookSecretEnc: encrypt(input.razorpayWebhookSecret) } : {}),
      ...(!input.razorpayKeyId ? { razorpaySecretEnc: null, razorpayWebhookSecretEnc: null } : {}),
      updatedAt: new Date(),
    };
    await this.db.platform.platformSetting.upsert({ where: { id: 'default' }, create: { id: 'default', ...data }, update: data });
    await this.audit('platform', 'default', null, 'platform.payment_settings_saved', null, { razorpayKeyId: input.razorpayKeyId, secretChanged: !!input.razorpaySecret, webhookSecretChanged: !!input.razorpayWebhookSecret });
    return this.settingsView();
  }

  /** The owner's daily email about licences that are ending. */
  async saveReminders(body: unknown) {
    const input = parse(RemindersBody, body);
    const data = { ...input, updatedAt: new Date() };
    await this.db.platform.platformSetting.upsert({ where: { id: 'default' }, create: { id: 'default', ...data }, update: data });
    await this.audit('platform', 'default', null, 'platform.owner_reminders_saved', null, input);
    return this.settingsView();
  }

  /** Emails today's licence-expiry list to me now (to check it looks right). */
  async digestNow() {
    rateLimit(`pdigest:${ctx().platformUserId}`, 3);
    const u = await this.db.platform.platformUser.findUniqueOrThrow({ where: { id: ctx().platformUserId } });
    const r = await this.lifecycle.ownerDigest({ force: true, to: [u.email] });
    return { ok: true, items: r.items };
  }

  private async settingsView() {
    const { razorpaySecretEnc, razorpayWebhookSecretEnc, ...rest } = await platformSettings(this.db.platform);
    return { ...rest, hasRazorpaySecret: !!razorpaySecretEnc, hasWebhookSecret: !!razorpayWebhookSecretEnc };
  }
}

/** Routes of OwnerPanelController (Express). */
export const OwnerPanelRoutes = controller({ prefix: 'platform/v1', guards: [PlatformGuard], create: (get) => new OwnerPanelController(get(DbService), get(Mailer), get(BillingLifecycle)) }, (r, c) => {
  r.get('dashboard', {}, () => c.dashboard());
  r.get('licences', {}, () => c.licences());
  r.get('sales-leads', {}, () => c.salesLeads());
  r.patch('sales-leads/:id', {}, (req) => c.saveSalesLead(param(req, 'id'), req.body));
  r.post('tenants/:id/remind', { status: 200 }, (req) => c.remind(param(req, 'id')));
  r.get('tenants/:id', {}, (req) => c.tenant(param(req, 'id')));
  r.patch('tenants/:id/profile', {}, (req) => c.saveTenant(param(req, 'id'), req.body));
  r.put('settings/company', {}, (req) => c.saveCompany(req.body));
  r.put('settings/payment', {}, (req) => c.savePayment(req.body));
  r.put('settings/reminders', {}, (req) => c.saveReminders(req.body));
  r.post('reminders/digest', { status: 200 }, () => c.digestNow());
});
