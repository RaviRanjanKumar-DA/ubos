import { BadRequestException, ForbiddenException, NotFoundException, UnauthorizedException } from '../http/exceptions';
import type { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import QRCode from 'qrcode';
import { z } from 'zod';
import type { Tx } from '@ubos/database';
import { billingState } from '@ubos/shared';
import { DbService } from '../common/db.service';
import { auth, ctx, tenantId } from '../common/context';
import { parse } from '../common/errors';
import { decrypt, encrypt, keyedHash, randomCode, sameHash } from '../auth/crypto';
import { checkPassword, PASSWORD_COST } from '../auth/password';
import { codeAlreadyUsed, totpCheck, totpSecret, totpUri } from '../auth/totp';
import { normalizeMobile } from '@ubos/shared';
import { rateLimit } from '../common/rate-limit';
import { WhatsAppService } from './whatsapp/whatsapp.service';
import { smsConnected, whatsappConnected } from './security.controller';
import { authTransaction, CommitThenThrow, TenantLoginService } from '../auth/login.service';
import { Mailer } from '../auth/mailer';
import { endDevices, phoneHash, SessionService } from '../auth/sessions';
import { oauthConfigured } from '../auth/oauth.controller';
import { authThrottle } from '../common/rate-limit';
import { MessagingService } from './messaging/messaging.service';
import { controller, param } from '../http/router';


const LoginBody = z.object({
  identifier: z.string().trim().min(1).max(120).optional(),
  email: z.string().trim().max(120).optional(), // backwards compatible with Phase 0 clients
  password: z.string().min(1).max(200),
});
const CodeRequest = z.object({ email: z.string().email() });
const CodeVerify = z.object({ email: z.string().email(), code: z.string().regex(/^\d{6}$/) });
const MobileCodeRequest = z.object({ mobile: z.string().trim().min(8).max(20) });
const MobileCodeVerify = z.object({ mobile: z.string().trim().min(8).max(20), code: z.string().regex(/^\d{6}$/) });
type MobileChannel = 'whatsapp' | 'sms';
const MOBILE_CODE = { whatsapp: { method: 'whatsapp_code', by: 'on WhatsApp' }, sms: { method: 'sms_code', by: 'by SMS' } } as const;
/** After an admin changes someone's mobile, WhatsApp / SMS codes wait a day (so a changed number cannot take over an account at once). */
const MOBILE_COOLDOWN_MS = 24 * 3_600_000;
const MfaVerify = z.object({ mfaToken: z.string().min(10), code: z.string().regex(/^\d{6}$/) });
const TotpCode = z.object({ code: z.string().regex(/^\d{6}$/) });
export const PasswordRule = z
  .string()
  .min(10, 'Use at least 10 characters')
  .max(200)
  .refine((p) => /[A-Za-z]/.test(p) && /\d/.test(p), 'Use letters and numbers');
const ChangePassword = z.object({ currentPassword: z.string().min(1), newPassword: PasswordRule });

const GENERIC_CODE_REPLY = { sent: true, message: 'If this email belongs to an active user, a 6-digit code has been sent.' };

export class AuthController {
  constructor(
    private db: DbService,
    private login: TenantLoginService,
    private sessions: SessionService,
    private mailer: Mailer,
    private messaging: MessagingService,
    private whatsapp: WhatsAppService,
  ) {}

  /** Which sign-in options to show on this organization's login page. */
  async methods() {
    const s = await this.db.tenant((tx) => this.login.settings(tx, tenantId()));
    return {
      organization: ctx().tenant!.name,
      methods: await this.db.tenant(async (tx) => {
        // A code to the mobile number is offered only when its channel is connected (and, for SMS, a template is chosen).
        const wa = s.loginMethods.includes('whatsapp_code') && await whatsappConnected(tx);
        const sms = s.loginMethods.includes('sms_code') && !!s.loginSmsTemplateId && await smsConnected(tx);
        return s.loginMethods.filter((m) => m === 'password' || m === 'email_code' || (m === 'whatsapp_code' ? wa : m === 'sms_code' ? sms : oauthConfigured(m)));
      }),
    };
  }

  /** Username / email / mobile + password. */
  async passwordLogin(body: unknown, req: Request, res: Response) {
    const input = parse(LoginBody, body);
    authThrottle('login-ip', req.ip, Number(process.env.AUTH_IP_PER_MIN ?? 120));
    const identifier = input.identifier ?? input.email;
    if (!identifier) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'Enter your email, username or mobile' });
    return authTransaction((fn) => this.db.tenant(fn), async (tx) => {
      const settings = await this.login.settings(tx, tenantId());
      this.login.assertMethodAllowed(settings, 'password');
      const user = await this.login.findByIdentifier(tx, identifier);
      if (user) this.login.assertNotLocked(user);
      const ok = await checkPassword(input.password, user?.passwordHash);
      if (!ok) {
        const error = new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: 'Wrong email/username or password' });
        if (user) return this.login.registerFailure(tx, user, settings, req, 'password', error);
        await this.db.audit(tx, {
          entity: 'user', entityId: identifier.toLowerCase(), action: 'auth.login_failed', actorType: 'tenant_user',
          newValue: { method: 'password', unknownUser: true },
        });
        throw new CommitThenThrow(error);
      }
      return this.login.complete(tx, user!, 'password', req, res);
    });
  }

  /** Step 1 of "Sign in with email code". Always answers the same, so it cannot be used to discover accounts. */
  async requestCode(body: unknown, req: Request) {
    const { email } = parse(CodeRequest, body);
    authThrottle('code-req-ip', req.ip, 60);
    const org = ctx().tenant!;
    const sent = await this.db.tenant(async (tx) => {
      const settings = await this.login.settings(tx, org.id);
      this.login.assertMethodAllowed(settings, 'email_code');
      const user = await tx.user.findFirst({ where: { email: email.toLowerCase(), isActive: true } });
      if (!user || (user.lockedUntil && user.lockedUntil > new Date())) return null;
      try {
        this.login.assertDomainAllowed(settings, user.email);
      } catch {
        return null; // same generic reply, so the policy does not reveal which accounts exist
      }
      const recent = await tx.loginCode.count({ where: { userId: user.id, createdAt: { gt: new Date(Date.now() - 15 * 60_000) } } });
      if (recent >= 3) return null; // rate limit: 3 codes per 15 minutes
      const code = randomCode();
      await tx.loginCode.create({
        data: { tenantId: org.id, userId: user.id, codeHash: keyedHash(`login:${user.id}:${code}`), expiresAt: new Date(Date.now() + 10 * 60_000) },
      });
      return { to: user.email, code };
    });
    if (sent) {
      await this.mailer.send(
        sent.to,
        `${sent.code} is your ${org.name} sign-in code`,
        `Your UBOS sign-in code for ${org.name} is ${sent.code}.\n\nIt expires in 10 minutes. If you did not request it, you can ignore this email.`,
      );
    }
    return GENERIC_CODE_REPLY;
  }

  async verifyCode(body: unknown, req: Request, res: Response) {
    const { email, code } = parse(CodeVerify, body);
    authThrottle('code-verify-ip', req.ip, 60);
    return authTransaction((fn) => this.db.tenant(fn), async (tx) => {
      const settings = await this.login.settings(tx, tenantId());
      this.login.assertMethodAllowed(settings, 'email_code');
      const user = await tx.user.findFirst({ where: { email: email.toLowerCase() } });
      const invalid = new UnauthorizedException({ code: 'INVALID_CODE', message: 'Wrong or expired code' });
      if (!user) throw invalid;
      this.login.assertNotLocked(user);
      const entry = await tx.loginCode.findFirst({
        where: { userId: user.id, channel: 'email', usedAt: null, expiresAt: { gt: new Date() } },
        orderBy: { createdAt: 'desc' },
      });
      if (!entry || !(await this.takeTry(tx, entry.id))) throw invalid;
      if (!sameHash(entry.codeHash, keyedHash(`login:${user.id}:${code}`))) return this.login.registerFailure(tx, user, settings, req, 'email_code', invalid);
      if (!(await this.claim(tx, entry.id))) throw invalid;
      return this.login.complete(tx, user, 'email_code', req, res);
    });
  }

  /**
   * Step 1 of "Sign in with a code on WhatsApp / SMS" (web and phone app): the code goes to the mobile number saved on
   * the user, from the organization's own WhatsApp Business number or SMS gateway. Same reply either way.
   */
  requestWaCode(body: unknown, req: Request) {
    return this.requestMobileCode('whatsapp', body, req);
  }

  verifyWaCode(body: unknown, req: Request, res: Response) {
    return this.verifyMobileCode('whatsapp', body, req, res);
  }

  requestSmsCode(body: unknown, req: Request) {
    return this.requestMobileCode('sms', body, req);
  }

  verifySmsCode(body: unknown, req: Request, res: Response) {
    return this.verifyMobileCode('sms', body, req, res);
  }

  private async requestMobileCode(channel: MobileChannel, body: unknown, req: Request) {
    const input = parse(MobileCodeRequest, body);
    authThrottle(`${channel}-req-ip`, req.ip, 30);
    const mobile = normalizeMobile(input.mobile);
    if (!mobile) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'Enter your mobile number with country code, e.g. +91 98765 43210' });
    rateLimit(`${channel}-req-mobile:${mobile}`, 3); // per number, also in development
    const org = ctx().tenant!;
    const method = MOBILE_CODE[channel].method;
    const job = await this.db.tenant(async (tx) => {
      const settings = await this.login.settings(tx, org.id);
      this.login.assertMethodAllowed(settings, method);
      // WhatsApp: the connected Business number and its approved authentication template. SMS: the chosen DLT template.
      const wa = channel === 'whatsapp' ? await this.whatsapp.config(tx) : null;
      if (channel === 'whatsapp' ? !wa : !settings.loginSmsTemplateId) return null;
      const user = await tx.user.findFirst({ where: { mobile, isActive: true } });
      if (!user || (user.lockedUntil && user.lockedUntil > new Date())) return null;
      if (user.mobileChangedAt && Date.now() - user.mobileChangedAt.getTime() < MOBILE_COOLDOWN_MS) return null;
      const recent = await tx.loginCode.count({ where: { userId: user.id, createdAt: { gt: new Date(Date.now() - 15 * 60_000) } } });
      if (recent >= 3) return null; // 3 codes per 15 minutes, all channels together
      const code = randomCode();
      await tx.loginCode.create({ data: { tenantId: org.id, userId: user.id, channel, codeHash: keyedHash(`login:${user.id}:${code}`), expiresAt: new Date(Date.now() + 10 * 60_000) } });
      return {
        code, userId: user.id, wa, smsTemplateId: settings.loginSmsTemplateId,
        template: ('whatsappOtpTemplate' in settings ? settings.whatsappOtpTemplate : null) ?? 'ubos_login_code',
        language: ('whatsappOtpLanguage' in settings ? settings.whatsappOtpLanguage : null) ?? 'en',
      };
    });
    if (job) {
      try {
        if (job.wa) await this.whatsapp.sendAuthCode(job.wa, mobile.replace(/[^\d]/g, ''), job.template, job.language, job.code);
        else await this.messaging.sendCodeSms(job.smsTemplateId!, mobile, job.code);
      } catch (e) {
        // The reply stays the same (no account discovery); the admin sees why in the audit log.
        await this.db.tenant((tx) => this.db.audit(tx, { entity: 'user', entityId: job.userId, action: `auth.${channel}_code_failed`, actorType: 'system', newValue: { error: (e instanceof Error ? e.message : String(e)).slice(0, 200) } }));
      }
    }
    return { sent: true, message: `If this number belongs to an active user, a 6-digit code has been sent ${MOBILE_CODE[channel].by}.` };
  }

  private async verifyMobileCode(channel: MobileChannel, body: unknown, req: Request, res: Response) {
    const input = parse(MobileCodeVerify, body);
    authThrottle(`${channel}-verify-ip`, req.ip, 60);
    const mobile = normalizeMobile(input.mobile);
    const method = MOBILE_CODE[channel].method;
    const invalid = new UnauthorizedException({ code: 'INVALID_CODE', message: 'Wrong or expired code' });
    if (!mobile) throw invalid;
    return authTransaction((fn) => this.db.tenant(fn), async (tx) => {
      const settings = await this.login.settings(tx, tenantId());
      this.login.assertMethodAllowed(settings, method);
      const user = await tx.user.findFirst({ where: { mobile } });
      if (!user) throw invalid;
      this.login.assertNotLocked(user);
      const entry = await tx.loginCode.findFirst({ where: { userId: user.id, channel, usedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' } });
      if (!entry || !(await this.takeTry(tx, entry.id))) throw invalid;
      if (!sameHash(entry.codeHash, keyedHash(`login:${user.id}:${input.code}`))) return this.login.registerFailure(tx, user, settings, req, method, invalid);
      if (!(await this.claim(tx, entry.id))) throw invalid;
      return this.login.complete(tx, user, method, req, res);
    });
  }

  /** Counts a try at a sign-in code before it is compared, so parallel guesses cannot get more than five. */
  private async takeTry(tx: Tx, id: string) {
    return (await tx.loginCode.updateMany({ where: { id, usedAt: null, attempts: { lt: 5 } }, data: { attempts: { increment: 1 } } })).count > 0;
  }

  /** A code signs in once, even if two requests race. */
  private async claim(tx: Tx, id: string) {
    return (await tx.loginCode.updateMany({ where: { id, usedAt: null }, data: { usedAt: new Date() } })).count > 0;
  }

  /** Second step when the user has two-factor auth switched on. */
  async verifyMfa(body: unknown, req: Request, res: Response) {
    const { mfaToken, code } = parse(MfaVerify, body);
    authThrottle('mfa-ip', req.ip, 60);
    const claims = await this.login.verifyMfaToken(mfaToken);
    if (claims.tid !== tenantId()) throw new UnauthorizedException({ code: 'MFA_TOKEN_INVALID', message: 'Please sign in again' });
    return authTransaction((fn) => this.db.tenant(fn), async (tx) => {
      const user = await tx.user.findUnique({ where: { id: claims.sub } });
      if (!user?.totpEnabled || !user.totpSecret) throw new UnauthorizedException({ code: 'MFA_TOKEN_INVALID', message: 'Please sign in again' });
      this.login.assertNotLocked(user);
      if (!totpCheck(code, decrypt(user.totpSecret)) || codeAlreadyUsed(user.id, code)) {
        const settings = await this.login.settings(tx, user.tenantId);
        const error = new UnauthorizedException({ code: 'INVALID_CODE', message: 'Wrong authenticator code' });
        return this.login.registerFailure(tx, user, settings, req, claims.method, error);
      }
      return this.login.finish(tx, user, claims.method, req, res);
    });
  }

  async refresh(req: Request, res: Response) {
    return authTransaction((fn) => this.db.tenant(fn), async (tx) => {
      const s = await this.login.settings(tx, tenantId());
      return this.sessions.refresh(tx, 'tenant', req, res, s.sessionIdleMinutes, tenantId());
    });
  }

  async logout(res: Response) {
    await this.db.tenant(async (tx) => {
      await this.sessions.revoke(tx, auth().sessionId, 'logout');
      await this.db.audit(tx, { entity: 'session', entityId: auth().sessionId, action: 'auth.logout' });
    });
    this.sessions.clear(res, 'tenant');
    return { ok: true };
  }

  /** Who am I, what can I do here, which workspaces can I switch to. */
  async me() {
    const a = auth();
    const t = ctx().tenant!;
    const { workspaces, sub, language } = await this.db.tenant(async (tx) => ({
      language: (await tx.user.findUnique({ where: { id: a.userId }, select: { language: true } }))?.language ?? null,
      workspaces: await tx.workspace.findMany({
        where: { id: { in: a.accessibleWorkspaceIds } }, orderBy: { name: 'asc' }, select: { id: true, name: true, slug: true, menuHidden: true },
      }),
      sub: await tx.subscription.findFirst({ include: { plan: true }, orderBy: { currentPeriodEnd: 'desc' } }),
    }));
    const tRow = await this.db.platform.tenant.findUnique({ where: { id: t.id }, select: { defaultLanguage: true, sandboxOfId: true, sandboxExpiresAt: true } });
    return {
      user: { id: a.userId, name: a.name, email: a.email, language },
      tenant: { name: t.name, slug: t.slug, status: t.status, defaultLanguage: tRow?.defaultLanguage ?? 'en', sandbox: tRow?.sandboxOfId ? await this.db.platform.tenant.findUnique({ where: { id: tRow.sandboxOfId }, select: { name: true, slug: true } }).then((l) => ({ liveName: l?.name ?? '', liveSlug: l?.slug ?? '', expiresAt: tRow.sandboxExpiresAt })) : null, plan: sub?.plan.name, trialEndsAt: sub?.trialEndsAt, billing: sub && t.status !== 'active' ? billingState(sub, (await this.db.platform.platformSetting.findUnique({ where: { id: 'default' } }))?.graceDays ?? 7) : null },
      roles: a.assignments.map((r) => ({ role: r.roleName, workspaceId: r.workspaceId })),
      workspaces,
      currentWorkspaceId: a.workspaceId,
      permissions: a.permissions,
      features: [...a.features],
      security: { totpEnabled: a.totpEnabled, mustChangePassword: a.mustChangePassword, mfaSetupRequired: a.mfaSetupRequired },
    };
  }

  /** A stolen, still open session must not be a place to guess the password or the 2FA code. */
  private confirmLimit() {
    rateLimit(`confirm:${auth().userId}`, 10);
  }

  async changePassword(body: unknown) {
    const { currentPassword, newPassword } = parse(ChangePassword, body);
    this.confirmLimit();
    return this.db.tenant(async (tx) => {
      const user = await tx.user.findUniqueOrThrow({ where: { id: auth().userId } });
      if (!(await bcrypt.compare(currentPassword, user.passwordHash))) {
        throw new BadRequestException({ code: 'WRONG_PASSWORD', message: 'Current password is wrong' });
      }
      if (await bcrypt.compare(newPassword, user.passwordHash)) {
        throw new BadRequestException({ code: 'SAME_PASSWORD', message: 'Choose a different password' });
      }
      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash: await bcrypt.hash(newPassword, PASSWORD_COST), passwordChangedAt: new Date(), mustChangePassword: false },
      });
      // Every other device is signed out after a password change.
      await tx.session.updateMany({
        where: { userId: user.id, revokedAt: null, id: { not: auth().sessionId } },
        data: { revokedAt: new Date(), revokedReason: 'password_changed' },
      });
      await tx.mcpGrant.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: 'password_changed' } }); // and AI assistant connections
      await endDevices(tx, { userId: user.id }); // and the phone app, which signs in again
      await this.db.audit(tx, { entity: 'user', entityId: user.id, action: 'auth.password_changed' });
      return { ok: true };
    });
  }

  /** Two-factor setup step 1: creates a secret and returns a QR code for Google Authenticator / Microsoft Authenticator. */
  async setupTotp() {
    return this.db.tenant(async (tx) => {
      const user = await tx.user.findUniqueOrThrow({ where: { id: auth().userId } });
      if (user.totpEnabled) throw new BadRequestException({ code: 'MFA_ALREADY_ON', message: 'Two-factor authentication is already on' });
      const secret = totpSecret();
      await tx.user.update({ where: { id: user.id }, data: { totpSecret: encrypt(secret) } });
      const uri = totpUri(user.email, `UBOS (${ctx().tenant!.name})`, secret);
      return { secret, otpauthUrl: uri, qrDataUrl: await QRCode.toDataURL(uri) };
    });
  }

  async enableTotp(body: unknown) {
    const { code } = parse(TotpCode, body);
    this.confirmLimit();
    return this.db.tenant(async (tx) => {
      const user = await tx.user.findUniqueOrThrow({ where: { id: auth().userId } });
      if (!user.totpSecret || !totpCheck(code, decrypt(user.totpSecret))) {
        throw new BadRequestException({ code: 'INVALID_CODE', message: 'Wrong code — check the time on your phone and try again' });
      }
      await tx.user.update({ where: { id: user.id }, data: { totpEnabled: true } });
      await this.db.audit(tx, { entity: 'user', entityId: user.id, action: 'auth.2fa_enabled' });
      return { ok: true };
    });
  }

  async disableTotp(body: unknown) {
    const { code } = parse(TotpCode, body);
    this.confirmLimit();
    return this.db.tenant(async (tx) => {
      const settings = await this.login.settings(tx, tenantId());
      if (auth().assignments.some((r) => settings.require2faRoles.includes(r.roleName))) {
        throw new ForbiddenException({ code: 'MFA_REQUIRED_BY_POLICY', message: 'Your organization requires two-factor authentication for your role' });
      }
      const user = await tx.user.findUniqueOrThrow({ where: { id: auth().userId } });
      if (!user.totpEnabled || !user.totpSecret || !totpCheck(code, decrypt(user.totpSecret))) {
        throw new BadRequestException({ code: 'INVALID_CODE', message: 'Wrong authenticator code' });
      }
      await tx.user.update({ where: { id: user.id }, data: { totpEnabled: false, totpSecret: null } });
      await this.db.audit(tx, { entity: 'user', entityId: user.id, action: 'auth.2fa_disabled' });
      return { ok: true };
    });
  }

  /** My signed-in devices. */
  sessionsList() {
    return this.db.tenant(async (tx) => {
      const rows = await tx.session.findMany({
        where: { userId: auth().userId, revokedAt: null, expiresAt: { gt: new Date() } },
        orderBy: { lastUsedAt: 'desc' },
      });
      return rows.map((s) => ({
        id: s.id, userAgent: s.userAgent, ip: s.ip, createdAt: s.createdAt, lastUsedAt: s.lastUsedAt, current: s.id === auth().sessionId,
      }));
    });
  }

  revokeSession(id: string) {
    return this.db.tenant(async (tx) => {
      const s = await tx.session.findFirst({ where: { id, userId: auth().userId } });
      if (!s) throw new NotFoundException({ code: 'SESSION_NOT_FOUND', message: 'Session not found' });
      await this.sessions.revoke(tx, id, 'revoked_by_user');
      // The row of a paired phone: the phone app itself is signed out too, not only its website pages.
      const phones = await tx.device.findMany({ where: { userId: auth().userId, revokedAt: null }, select: { id: true } });
      const phone = phones.find((d) => phoneHash(d.id) === s.deviceHash);
      if (phone) await endDevices(tx, { id: phone.id });
      await this.db.audit(tx, { entity: 'session', entityId: id, action: 'auth.session_revoked' });
      return { ok: true };
    });
  }
}

/** Routes of AuthController (Express). */
export const AuthRoutes = controller({ prefix: 'api/v1/auth', create: (get) => new AuthController(get(DbService), get(TenantLoginService), get(SessionService), get(Mailer), get(MessagingService), get(WhatsAppService)) }, (r, c) => {
  r.get('methods', { public: true }, () => c.methods());
  r.post('login', { public: true, status: 200 }, (req, res) => c.passwordLogin(req.body, req, res));
  r.post('email-code/request', { public: true, status: 200 }, (req) => c.requestCode(req.body, req));
  r.post('email-code/verify', { public: true, status: 200 }, (req, res) => c.verifyCode(req.body, req, res));
  r.post('whatsapp-code/request', { public: true, status: 200 }, (req) => c.requestWaCode(req.body, req));
  r.post('whatsapp-code/verify', { public: true, status: 200 }, (req, res) => c.verifyWaCode(req.body, req, res));
  r.post('sms-code/request', { public: true, status: 200 }, (req) => c.requestSmsCode(req.body, req));
  r.post('sms-code/verify', { public: true, status: 200 }, (req, res) => c.verifySmsCode(req.body, req, res));
  r.post('2fa/verify', { public: true, status: 200 }, (req, res) => c.verifyMfa(req.body, req, res));
  r.post('refresh', { public: true, status: 200 }, (req, res) => c.refresh(req, res));
  r.post('logout', { status: 200 }, (_req, res) => c.logout(res));
  r.get('me', {}, () => c.me());
  r.post('password', { status: 200 }, (req) => c.changePassword(req.body));
  r.post('2fa/setup', { status: 200 }, () => c.setupTotp());
  r.post('2fa/enable', { status: 200 }, (req) => c.enableTotp(req.body));
  r.post('2fa/disable', { status: 200 }, (req) => c.disableTotp(req.body));
  r.get('sessions', {}, () => c.sessionsList());
  r.delete('sessions/:id', {}, (req) => c.revokeSession(param(req, 'id')));
});
