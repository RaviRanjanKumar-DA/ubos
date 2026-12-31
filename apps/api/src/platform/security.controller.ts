import { NotFoundException } from '../http/exceptions';
import { z } from 'zod';
import { appendAudit } from '@ubos/database';
import { ADMIN_ROLE } from '@ubos/shared';
import { ownOrigins } from '../common/addresses';
import { DbService } from '../common/db.service';
import { ctx } from '../common/context';
import { parse } from '../common/errors';
import { keyRing } from '../auth/crypto';
import { endDevices } from '../auth/sessions';
import { controller, param, query } from '../http/router';
import { PlatformGuard } from './console-guard';
import { ownSites } from './quantum-check';
import { securityChecks } from './security-checks';

const DAY = 86_400_000;
/** What was stopped or needs a look, in the owner's words. */
const EVENTS: Record<string, string> = {
  'auth.login_failed': 'Wrong sign-in', 'auth.account_locked': 'Account locked after wrong tries', 'auth.ip_blocked': 'Sign-in from a network that is not allowed',
  'session.revoked_token_reuse': 'Copied sign-in blocked', 'auth.new_device': 'Sign-in from a new device', 'auth.2fa_disabled': 'Two-factor turned off',
  'auth.password_reset_by_admin': 'Password reset by an admin', 'platform.login_failed': 'Wrong sign-in to this console', 'platform.new_device': 'Console sign-in from a new device',
  'platform.2fa_disabled': 'Console two-factor turned off', 'platform.password_check_failed': 'Wrong password inside this console', 'platform.org_signed_out': 'Everyone signed out by the owner',
  'platform.staff_added': 'Person added to this console', 'platform.staff_reset': 'New first password given in this console',
};
const SignOut = z.object({ reason: z.string().trim().min(3, 'Write a short reason').max(300) });

/**
 * The owner's Security page: how this server is protected, what was blocked, and each organization's weak spots.
 * Counts and account events only, never an organization's business data.
 */
export class PlatformSecurityController {
  constructor(private db: DbService) {}

  async overview(fresh: boolean) {
    const p = this.db.platform;
    const now = new Date(), week = new Date(now.getTime() - 7 * DAY);
    const [staff, sites, counts, tenants, users, on2fa, admins, locked, phones, keys, rules, weekly, events] = await Promise.all([
      p.platformUser.findMany({ where: { isActive: true }, select: { totpEnabled: true } }),
      ownSites([...ownOrigins(), process.env.API_PUBLIC_URL ?? ''], fresh),
      p.auditLog.groupBy({ by: ['action'], where: { createdAt: { gt: week }, action: { in: Object.keys(EVENTS) } }, _count: true }),
      p.tenant.findMany({ where: { sandboxOfId: null }, orderBy: { name: 'asc' }, select: { id: true, name: true, slug: true, status: true } }),
      p.user.groupBy({ by: ['tenantId'], where: { isActive: true }, _count: true }),
      p.user.groupBy({ by: ['tenantId'], where: { isActive: true, totpEnabled: true }, _count: true }),
      p.user.groupBy({ by: ['tenantId'], where: { isActive: true, totpEnabled: false, roles: { some: { role: { name: ADMIN_ROLE } } } }, _count: true }),
      p.user.groupBy({ by: ['tenantId'], where: { isActive: true, lockedUntil: { gt: now } }, _count: true }),
      p.device.groupBy({ by: ['tenantId'], where: { revokedAt: null }, _count: true }),
      p.apiKey.groupBy({ by: ['tenantId'], where: { revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }, _count: true }),
      p.organizationSetting.findMany({ select: { tenantId: true, require2faRoles: true, ipAllowlist: true } }),
      p.auditLog.groupBy({ by: ['tenantId'], where: { createdAt: { gt: week }, action: { in: ['auth.login_failed', 'auth.account_locked', 'auth.ip_blocked', 'session.revoked_token_reuse'] } }, _count: true }),
      p.auditLog.findMany({ where: { createdAt: { gt: week }, action: { in: Object.keys(EVENTS) } }, orderBy: { id: 'desc' }, take: 60, select: { id: true, tenantId: true, action: true, ip: true, createdAt: true } }),
    ]);
    const by = (rows: { tenantId: string | null; _count: number }[]) => { const m = new Map(rows.map((r) => [r.tenantId, r._count])); return (id: string) => m.get(id) ?? 0; };
    const [nUsers, n2fa, nAdmins, nLocked, nPhones, nKeys, nBlocked] = [users, on2fa, admins, locked, phones, keys, weekly].map(by);
    const total = (...actions: string[]) => counts.filter((c) => actions.includes(c.action)).reduce((n, c) => n + c._count, 0);
    const names = new Map(tenants.map((t) => [t.id, t.name]));
    return {
      checks: securityChecks({ env: process.env, console: { total: staff.length, without2fa: staff.filter((u) => !u.totpEnabled).length }, keys: { old: keyRing().old.length }, sites }),
      week: {
        wrongSignIns: total('auth.login_failed', 'platform.login_failed'), locked: total('auth.account_locked'),
        blockedNetworks: total('auth.ip_blocked'), copiedSignIns: total('session.revoked_token_reuse'),
      },
      organizations: tenants.map((t) => {
        const s = rules.find((r) => r.tenantId === t.id);
        return {
          id: t.id, name: t.name, slug: t.slug, status: t.status, users: nUsers(t.id), with2fa: n2fa(t.id), adminsWithout2fa: nAdmins(t.id), locked: nLocked(t.id),
          phones: nPhones(t.id), apiKeys: nKeys(t.id), requires2fa: !!s?.require2faRoles.length, limitsNetworks: !!s?.ipAllowlist.length, blocked: nBlocked(t.id),
        };
      }),
      events: events.map((e) => ({ id: String(e.id), at: e.createdAt, what: EVENTS[e.action], where: e.tenantId ? names.get(e.tenantId) ?? 'Sandbox or removed organization' : 'Platform Console', ip: e.ip })),
    };
  }

  /** For a suspected break-in: ends every browser, phone, extension and AI assistant sign-in of one organization. */
  async signOutAll(id: string, body: unknown) {
    const { reason } = parse(SignOut, body);
    return this.db.platform.$transaction(async (tx) => {
      const t = /^[0-9a-f-]{36}$/i.test(id) ? await tx.tenant.findUnique({ where: { id }, select: { id: true } }) : null;
      if (!t) throw new NotFoundException({ code: 'TENANT_NOT_FOUND', message: 'Organization not found' });
      const now = new Date();
      const sessions = await tx.session.updateMany({ where: { tenantId: id, revokedAt: null }, data: { revokedAt: now, revokedReason: 'owner_signed_out' } });
      const phones = await endDevices(tx, { tenantId: id });
      const grants = await tx.mcpGrant.updateMany({ where: { tenantId: id, revokedAt: null }, data: { revokedAt: now, revokedReason: 'owner_signed_out' } });
      const out = { sessions: sessions.count, phones, connections: grants.count };
      await appendAudit(tx, { tenantId: id, actorType: 'platform_user', actorId: ctx().platformUserId, ip: ctx().ip, entity: 'tenant', entityId: id, action: 'platform.org_signed_out', newValue: out, reason });
      return out;
    });
  }
}

/** Routes of PlatformSecurityController (Express). */
export const PlatformSecurityRoutes = controller({ prefix: 'platform/v1/security', guards: [PlatformGuard], create: (get) => new PlatformSecurityController(get(DbService)) }, (r, c) => {
  r.get('', { console: 'security.view' }, (req) => c.overview(query(req, 'fresh') === '1'));
  r.post('organizations/:id/sign-out', { console: 'security.manage', status: 200 }, (req) => c.signOutAll(param(req, 'id'), req.body));
});
