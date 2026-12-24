import { assertCanManageUser } from '../common/role-guards';
import { BadRequestException, NotFoundException } from '../http/exceptions';
import type { Request } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import type { Tx } from '@ubos/database';
import { DbService } from '../common/db.service';
import { tenantId } from '../common/context';
import { parse } from '../common/errors';
import { randomToken } from '../auth/crypto';
import { endDevices } from '../auth/sessions';
import { ipAllowed, normalizeIp } from '../auth/ip';
import { DEFAULT_SETTINGS } from '../auth/login.service';
import { oauthConfigured } from '../auth/oauth.controller';
import { controller, param } from '../http/router';

const IP_ENTRY = /^(\d{1,3}(\.\d{1,3}){3}(\/\d{1,2})?|[0-9a-fA-F:]+)$/;
const SecurityBody = z.object({
  sessionIdleMinutes: z.number().int().min(5).max(7 * 24 * 60),
  ipAllowlist: z.array(z.string().trim().regex(IP_ENTRY, 'Use an IP like 203.0.113.10 or a range like 203.0.113.0/24')).max(50),
  require2faRoles: z.array(z.string().trim().min(1).max(60)).max(50),
  loginMethods: z.array(z.enum(['password', 'google', 'microsoft', 'email_code', 'whatsapp_code', 'sms_code'])).min(1, 'Keep at least one sign-in method'),
  loginSmsTemplateId: z.string().uuid().nullable().optional(),
  allowedEmailDomains: z.array(z.string().trim().toLowerCase().regex(/^@?[a-z0-9.-]+\.[a-z]{2,}$/, 'Use a domain like company.com')).max(20),
  maxFailedLogins: z.number().int().min(3).max(20),
  lockMinutes: z.number().int().min(1).max(24 * 60),
  // Sign in with a WhatsApp code: the approved authentication template (Meta) and its language.
  whatsappOtpTemplate: z.string().trim().regex(/^[a-z0-9_]{1,100}$/, 'Template name: lowercase letters, numbers and _').optional(),
  whatsappOtpLanguage: z.string().trim().regex(/^[a-z]{2,3}(_[A-Z]{2})?$/, 'Language like en or en_US').optional(),
});

/** The organization's own WhatsApp Business number is connected (needed to send sign-in codes). */
export async function whatsappConnected(tx: Tx) {
  return !!(await tx.integrationConnection.findFirst({ where: { key: 'whatsapp', workspaceId: null, status: 'active' }, select: { id: true } }));
}

/** The organization's SMS (DLT) gateway is connected (needed to send sign-in codes by SMS). */
export async function smsConnected(tx: Tx) {
  return !!(await tx.integrationConnection.findFirst({ where: { key: 'sms_dlt', workspaceId: null, status: 'active' }, select: { id: true } }));
}

export class SecurityController {
  constructor(private db: DbService) {}

  async get(req: Request) {
    const { settings, roles, templates } = await this.db.tenant(async (tx) => ({
      settings: (await tx.organizationSetting.findUnique({ where: { tenantId: tenantId() } })) ?? { ...DEFAULT_SETTINGS },
      roles: await tx.role.findMany({ select: { name: true }, orderBy: { name: 'asc' } }),
      templates: await tx.messageTemplate.findMany({ where: { channel: 'sms', isArchived: false }, select: { id: true, name: true, language: true }, orderBy: { name: 'asc' } }),
    }));
    return {
      settings,
      roles: roles.map((r) => r.name),
      yourIp: normalizeIp(req.ip),
      providers: { google: oauthConfigured('google'), microsoft: oauthConfigured('microsoft'), whatsapp: await this.db.tenant((tx) => whatsappConnected(tx)), sms: await this.db.tenant((tx) => smsConnected(tx)) },
      // SMS templates that can carry a sign-in code (SMS code login).
      smsTemplates: templates,
    };
  }

  update(body: unknown, req: Request) {
    const input = parse(SecurityBody, body);
    if (!ipAllowed(normalizeIp(req.ip), input.ipAllowlist)) {
      throw new BadRequestException({
        code: 'WOULD_LOCK_YOU_OUT',
        message: `This IP list does not include your current address (${normalizeIp(req.ip)}). Add it first so you are not locked out.`,
      });
    }
    return this.db.tenant(async (tx) => {
      if (input.loginMethods.includes('whatsapp_code') && !(await whatsappConnected(tx))) {
        throw new BadRequestException({ code: 'WHATSAPP_NOT_CONNECTED', message: 'Connect your WhatsApp Business number in Apps first, then switch on sign-in with a WhatsApp code' });
      }
      if (input.loginSmsTemplateId && !(await tx.messageTemplate.findFirst({ where: { id: input.loginSmsTemplateId, channel: 'sms', isArchived: false }, select: { id: true } }))) {
        throw new BadRequestException({ code: 'INVALID_TEMPLATE', message: 'Choose an active SMS template for sign-in codes' });
      }
      if (input.loginMethods.includes('sms_code') && (!input.loginSmsTemplateId || !(await smsConnected(tx)))) {
        throw new BadRequestException({ code: 'SMS_NOT_CONNECTED', message: 'Connect your SMS gateway in Apps and choose the SMS template for codes, then switch on sign-in with an SMS code' });
      }
      const old = await tx.organizationSetting.findUnique({ where: { tenantId: tenantId() } });
      const saved = await tx.organizationSetting.upsert({
        where: { tenantId: tenantId() },
        create: { tenantId: tenantId(), ...input },
        update: input,
      });
      const { updatedAt: _a, tenantId: _b, ...oldValue } = old ?? { updatedAt: null, tenantId: null };
      await this.db.audit(tx, { entity: 'settings', entityId: 'security', action: 'settings.security_updated', oldValue, newValue: input });
      return saved;
    });
  }

  /** Admin sets a temporary password; the user must change it at next sign-in. All their sessions end. */
  resetPassword(id: string) {
    return this.db.tenant(async (tx) => {
      const user = await tx.user.findUnique({ where: { id } });
      if (!user) throw new NotFoundException({ code: 'USER_NOT_FOUND', message: 'User not found' });
      await assertCanManageUser(tx, id);
      const temporaryPassword = `Ub${randomToken(9)}9`;
      await tx.user.update({
        where: { id },
        data: { passwordHash: await bcrypt.hash(temporaryPassword, 12), mustChangePassword: true, failedLogins: 0, lockedUntil: null },
      });
      await tx.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: 'admin_password_reset' } });
      await tx.mcpGrant.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: 'admin_password_reset' } }); // AI assistant connections too
      await endDevices(tx, { userId: id }); // and the phone app
      await this.db.audit(tx, { entity: 'user', entityId: id, action: 'auth.password_reset_by_admin' });
      // Shown once to the admin; it is never stored in readable form.
      return { temporaryPassword };
    });
  }

  unlock(id: string) {
    return this.db.tenant(async (tx) => {
      await assertCanManageUser(tx, id);
      const r = await tx.user.updateMany({ where: { id }, data: { failedLogins: 0, lockedUntil: null } });
      if (!r.count) throw new NotFoundException({ code: 'USER_NOT_FOUND', message: 'User not found' });
      await this.db.audit(tx, { entity: 'user', entityId: id, action: 'auth.unlocked_by_admin' });
      return { ok: true };
    });
  }
}

/** Routes of SecurityController (Express). */
export const SecurityRoutes = controller({ prefix: 'api/v1', create: (get) => new SecurityController(get(DbService)) }, (r, c) => {
  r.get('settings/security', { perm: 'org.security.manage', minScope: 'ORGANIZATION' }, (req) => c.get(req));
  r.put('settings/security', { perm: 'org.security.manage', minScope: 'ORGANIZATION' }, (req) => c.update(req.body, req));
  r.post('users/:id/reset-password', { perm: 'org.user.manage', minScope: 'ORGANIZATION', status: 200 }, (req) => c.resetPassword(param(req, 'id')));
  r.post('users/:id/unlock', { perm: 'org.user.manage', minScope: 'ORGANIZATION', status: 200 }, (req) => c.unlock(param(req, 'id')));
});
