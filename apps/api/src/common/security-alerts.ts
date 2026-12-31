import type { PrismaClient } from '@ubos/database';
import { ADMIN_ROLE } from '@ubos/shared';
import { Mailer } from '../auth/mailer';
import { webBase } from '../modules/connected/providers';
import { DbService } from './db.service';
import { istText } from './ist';
import { every } from './every';
import { Logger } from './logger';

/**
 * Security alerts (toolkit point 16). Every few seconds this reads new audit log rows and emails the people who
 * should know: the person themselves for sign-ins from a new browser, password and 2FA changes and lockouts; the
 * organization's admins for role, permission, user, API key and security-setting changes; the platform owners for
 * changes in the Platform Console. Reading the audit log (instead of hooking each screen) means only changes that
 * were really saved are reported, and a new audited action needs one line here.
 * Off with SECURITY_ALERTS=off. One email per person per round, listing everything that happened.
 */

type Row = Awaited<ReturnType<PrismaClient['auditLog']['findMany']>>[number];

/** Told to the person the row is about. */
const PERSONAL: Record<string, string> = {
  'auth.new_device': 'New sign-in to your account from {device}',
  'auth.password_changed': 'Your password was changed',
  'auth.2fa_disabled': 'Two-factor authentication was turned off on your account',
  'auth.2fa_enabled': 'Two-factor authentication was turned on for your account',
  'auth.account_locked': 'Your account was locked for a while after too many wrong passwords',
  'auth.password_reset_by_admin': 'An admin reset your password',
  'session.revoked_token_reuse': 'A copied sign-in of yours was used and has been blocked; that session is now signed out',
  'platform.new_device': 'New sign-in to your Platform Console account from {device}',
  'platform.password_changed': 'Your Platform Console password was changed',
  'platform.2fa_disabled': 'Two-factor authentication was turned off on your Platform Console account',
  'platform.staff_reset': 'You were given a new first password for the Platform Console',
};

/** Told to the organization's admins. */
const ORG_ADMINS: Record<string, string> = {
  'role.created': 'Role {role} was created',
  'role.updated': 'Permissions of role {role} were changed',
  'role.deleted': 'Role {role} was deleted',
  'role.cloned': 'Role {role} was copied',
  'role.field_rules_changed': 'Field access of role {role} was changed',
  'user.roles_changed': 'Roles of {user} were changed',
  'user.created': 'User {user} was added',
  'user.bulk_created': 'Several users were added at once',
  'auth.password_reset_by_admin': 'The password of {user} was reset',
  'auth.unlocked_by_admin': '{user} was unlocked',
  'auth.2fa_disabled': 'Two-factor authentication was turned off for {user}',
  'settings.security_updated': 'Security settings (sign-in methods, IP allowlist, 2FA rules or session length) were changed',
  'api_key.created': 'A new API key was created',
  'api_key.revoked': 'An API key was revoked',
  'webhook.created': 'A new outgoing webhook was added',
  'webhook.secret_rotated': 'A webhook secret was changed',
  'mcp.settings_changed': 'AI assistant access (MCP) settings were changed',
  'platform.org_signed_out': 'UBOS signed out everyone in your organization for safety. Please sign in again',
  'user.exported': 'The user list was exported',
  'privacy.data_exported': 'A customer data export was made',
  'session.revoked_token_reuse': 'A copied sign-in of {user} was used and has been blocked',
};

/** Told to the platform owners and admins (and OWNER_ALERT_EMAIL). */
const PLATFORM: Record<string, string> = {
  'platform.new_device': '{actor} signed in to the Platform Console from a new device ({device})',
  'platform.password_changed': '{actor} changed their Platform Console password',
  'platform.2fa_disabled': '{actor} turned off two-factor authentication',
  'platform.gateway_saved': 'Payment gateway keys were saved',
  'platform.gateway_removed': 'A payment gateway was removed',
  'platform.gateway_switched': 'The active payment gateway was switched',
  'platform.settings_saved': 'Platform settings (sign-up, trials) were changed',
  'platform.billing_settings_saved': 'Billing settings were changed',
  'platform.company_profile_saved': 'The company profile (invoice details) was changed',
  'platform.site_legal_saved': 'The company details on the public legal pages were changed',
  'platform.connection_saved': '{actor} changed the keys of a connection ({connection})',
  'platform.site_texts_saved': 'Texts of the public website were changed',
  'platform.licence_key_created': 'A new self-hosted licence signing key was created',
  'platform.licence_issued': 'A self-hosted licence was issued',
  'platform.licence_revoked': 'A self-hosted licence was revoked',
  'platform.reencrypt_started': 'Re-encryption of stored secrets was started',
  'platform.tenant_modules_updated': 'Modules of a customer were changed',
  'platform.subscription_changed': 'A customer subscription was changed',
  'platform.module_prices_updated': 'Module prices were changed',
  'platform.plan_created': 'A plan was created', 'platform.plan_updated': 'A plan was changed',
  'platform.product_created': 'A product was created', 'platform.product_updated': 'A product was changed',
  'platform.offer_created': 'An offer was created', 'platform.offer_updated': 'An offer was changed',
  'platform.order_paid': 'An order was marked paid by hand',
  'tenant.suspended': 'A customer organization was suspended',
  'platform.staff_added': '{actor} added {name} to the Platform Console as {roleName}',
  'platform.staff_changed': '{actor} changed the access of {name}: {roleName}',
  'platform.staff_off': '{actor} switched off the console sign-in of {name}',
  'platform.staff_on': '{actor} switched the console sign-in of {name} on again',
  'platform.staff_reset': '{actor} gave {name} a new first password',
  'platform.role_created': '{actor} created the console role {name}',
  'platform.role_updated': '{actor} changed what the console role {name} may do',
  'platform.role_deleted': '{actor} deleted the console role {name}',
};

const WATCHED = [...new Set([...Object.keys(PERSONAL), ...Object.keys(ORG_ADMINS), ...Object.keys(PLATFORM)])];

interface Item { at: Date; text: string; ip: string | null }
interface Box { email: string; name: string; tenantId: string | null; userId: string | null; items: Item[] }

export class SecurityAlerts {
  private readonly log = new Logger('SecurityAlerts');
  private timer: NodeJS.Timeout | null = null;
  private cursor: bigint | null = null;
  private lastRound = new Date();
  private busy = false;

  constructor(private db: DbService, private mailer: Mailer) {}

  onModuleInit() {
    if (process.env.SECURITY_ALERTS === 'off') return;
    this.timer = every(Number(process.env.SECURITY_ALERT_POLL_MS ?? 15_000), () => this.tick(), this.log);
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      const p = this.db.platform;
      // Start from now: what happened before this server started was handled by the previous one.
      if (this.cursor === null) {
        this.cursor = (await p.auditLog.findFirst({ orderBy: { id: 'desc' }, select: { id: true } }))?.id ?? 0n;
        this.lastRound = new Date();
        return;
      }
      const tickStart = new Date();
      // The audit table was emptied and its numbering restarted (only a test database is re-seeded like this):
      // pick up from the time of the last round instead of a number that no longer exists.
      const top = (await p.auditLog.findFirst({ orderBy: { id: 'desc' }, select: { id: true } }))?.id ?? 0n;
      const restarted = top < this.cursor;
      const rows = await p.auditLog.findMany({
        where: { action: { in: WATCHED }, ...(restarted ? { createdAt: { gte: this.lastRound } } : { id: { gt: this.cursor } }) },
        orderBy: { id: 'asc' }, take: 500,
      });
      if (restarted) this.cursor = top;
      this.lastRound = new Date(tickStart.getTime() - 1000);
      if (!rows.length) return;
      if (rows[rows.length - 1].id > this.cursor) this.cursor = rows[rows.length - 1].id;
      const boxes = await this.route(rows);
      for (const b of boxes.values()) await this.send(b);
    } catch (e) {
      this.log.error(`Security alerts failed: ${e instanceof Error ? e.message : e}`);
    } finally {
      this.busy = false;
    }
  }

  /** Works out who hears about each row, one box per email address. */
  private async route(rows: Row[]) {
    const p = this.db.platform;
    const boxes = new Map<string, Box>();
    const add = (to: { email: string; name: string; tenantId: string | null; userId: string | null }, item: Item) => {
      const key = to.email.toLowerCase();
      const b = boxes.get(key) ?? { ...to, items: [] };
      b.items.push(item);
      boxes.set(key, b);
    };
    // Organizations that are sandboxes (test copies) send no alerts.
    const tenantIds = [...new Set(rows.map((r) => r.tenantId).filter((t): t is string => !!t))];
    const live = new Set((await p.tenant.findMany({ where: { id: { in: tenantIds }, sandboxOfId: null }, select: { id: true } })).map((t) => t.id));
    const admins = new Map<string, { id: string; name: string; email: string }[]>();
    const orgAdmins = async (tenantId: string) => {
      if (!admins.has(tenantId)) {
        admins.set(tenantId, await p.user.findMany({
          where: { tenantId, isActive: true, roles: { some: { role: { name: ADMIN_ROLE } } } }, select: { id: true, name: true, email: true },
        }));
      }
      return admins.get(tenantId)!;
    };
    let owners: { id: string; name: string; email: string }[] | null = null;

    for (const r of rows) {
      const nv = (r.newValue ?? {}) as Record<string, unknown>;
      const ov = (r.oldValue ?? {}) as Record<string, unknown>;
      const text = async (tpl: string) => {
        let t = tpl;
        if (t.includes('{device}')) t = t.replace('{device}', String(nv.device ?? 'an unknown device'));
        if (t.includes('{actor}')) t = t.replace('{actor}', await this.actorName(r));
        if (t.includes('{connection}')) t = t.replace('{connection}', String(nv.connection ?? ''));
        if (t.includes('{name}')) t = t.replace('{name}', `"${String(nv.name ?? ov.name ?? 'someone')}"`);
        if (t.includes('{roleName}')) t = t.replace('{roleName}', `"${String(nv.role ?? 'no role')}"`);
        if (t.includes('{role}')) t = t.replace('{role}', `"${String(nv.name ?? ov.name ?? (await p.role.findUnique({ where: { id: r.entityId }, select: { name: true } }).catch(() => null))?.name ?? 'unknown')}"`);
        if (t.includes('{user}')) t = t.replace('{user}', (await this.subjectUser(r))?.name ?? 'a user');
        const by = r.action.startsWith('platform.') || r.action.startsWith('auth.new_device') ? '' : ` (by ${await this.actorName(r)})`;
        return t + by;
      };
      if (r.tenantId) {
        if (!live.has(r.tenantId)) continue;
        if (PERSONAL[r.action]) {
          const u = await this.subjectUser(r);
          if (u?.email) add({ email: u.email, name: u.name, tenantId: r.tenantId, userId: u.id }, { at: r.createdAt, text: await text(PERSONAL[r.action]), ip: r.ip });
        }
        if (ORG_ADMINS[r.action]) {
          const item = { at: r.createdAt, text: await text(ORG_ADMINS[r.action]), ip: r.ip };
          for (const a of await orgAdmins(r.tenantId)) add({ email: a.email, name: a.name, tenantId: r.tenantId, userId: a.id }, item);
        }
      } else {
        if (PERSONAL[r.action] && r.entity === 'platform_user') {
          const u = await p.platformUser.findUnique({ where: { id: r.entityId }, select: { name: true, email: true } }).catch(() => null);
          if (u) add({ email: u.email, name: u.name, tenantId: null, userId: null }, { at: r.createdAt, text: await text(PERSONAL[r.action]), ip: r.ip });
        }
        if (PLATFORM[r.action]) {
          owners ??= await p.platformUser.findMany({ where: { isActive: true, role: { in: ['owner', 'admin'] } }, select: { id: true, name: true, email: true } });
          const item = { at: r.createdAt, text: await text(PLATFORM[r.action]), ip: r.ip };
          // The person it is about already got the personal version above.
          for (const o of owners) if (!(PERSONAL[r.action] && o.id === r.entityId)) add({ email: o.email, name: o.name, tenantId: null, userId: null }, item);
          const extra = process.env.OWNER_ALERT_EMAIL?.trim();
          if (extra && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(extra)) add({ email: extra, name: 'UBOS owner', tenantId: null, userId: null }, item);
        }
      }
    }
    return boxes;
  }

  /** The tenant user a row is about: the user it names, or the owner of the session it names. */
  private async subjectUser(r: Row) {
    const p = this.db.platform;
    if (!r.tenantId) return null;
    let userId: string | null = null;
    if (r.entity === 'user') userId = r.entityId;
    else if (r.entity === 'session') userId = (await p.session.findUnique({ where: { id: r.entityId }, select: { userId: true } }).catch(() => null))?.userId ?? null;
    if (!userId) return null;
    return p.user.findFirst({ where: { id: userId, tenantId: r.tenantId }, select: { id: true, name: true, email: true } });
  }

  private async actorName(r: Row) {
    const p = this.db.platform;
    if (r.actorType === 'tenant_user' && r.actorId) return (await p.user.findFirst({ where: { id: r.actorId, tenantId: r.tenantId ?? undefined }, select: { name: true } }))?.name ?? 'a user';
    if (r.actorType === 'platform_user' && r.actorId) return (await p.platformUser.findUnique({ where: { id: r.actorId }, select: { name: true } }).catch(() => null))?.name ?? 'platform staff';
    if (r.actorType === 'api_key') return 'an API key';
    return 'UBOS';
  }

  private async send(b: Box) {
    const lines = b.items.map((i) => `• ${istText(i.at)} IST: ${i.text}${i.ip ? ` · network address ${i.ip}` : ''}`);
    // The website forwards /console to the console's own address when it has one.
    const where = b.tenantId ? `${webBase()}/app/security` : `${webBase()}/console`;
    const subject = b.items.length === 1 ? `UBOS security alert: ${b.items[0].text.replace(/ \(by .*\)$/, '')}` : `UBOS security alert: ${b.items.length} changes on your account`;
    const text = [
      `Hello ${b.name},`, '',
      'This happened on your UBOS account:', '', ...lines, '',
      'If this was you or your team, there is nothing to do.',
      `If not, change your password now, sign out other sessions and check your account: ${where}`, '',
      'You get these emails for sign-ins from new devices and for changes to security, roles and permissions.',
    ].join('\n');
    try {
      await this.mailer.send(b.email, subject.slice(0, 160), text);
      if (b.tenantId && b.userId) {
        await this.db.platform.notification.create({ data: { tenantId: b.tenantId, userId: b.userId, type: 'security', title: subject.replace(/^UBOS security alert: /, 'Security: ').slice(0, 200), body: lines.join('\n').slice(0, 2000), link: '/app/security' } });
      }
    } catch (e) {
      this.log.warn(`Alert to ${b.email} not sent: ${e instanceof Error ? e.message : e}`);
    }
  }
}
