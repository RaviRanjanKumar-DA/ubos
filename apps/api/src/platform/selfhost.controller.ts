import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '../http/exceptions';
import { every } from '../common/every';
import { Logger } from '../common/logger';
import { randomUUID } from 'crypto';
import { z } from 'zod';
import { appendAudit } from '@ubos/database';
import { LICENCE_LIMITS, compareVersions, type LicencePayload } from '@ubos/shared';
import { DbService } from '../common/db.service';
import { ctx } from '../common/context';
import { parse } from '../common/errors';
import { rateLimit } from '../common/rate-limit';
import { publicFetch } from '../common/ssrf';
import { decrypt, encrypt } from '../auth/crypto';
import { appVersion, edition, isSelfHosted, newSigningKey, readLicence, signLicence } from '../common/self-host';
import { PlatformGuard } from './console-guard';
import { controller, param, uuid } from '../http/router';

const Issue = z.object({
  customer: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(200).nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
  maxOrgs: z.number().int().min(LICENCE_LIMITS.maxOrgs.min).max(LICENCE_LIMITS.maxOrgs.max),
  maxUsers: z.number().int().min(LICENCE_LIMITS.maxUsers.min).max(LICENCE_LIMITS.maxUsers.max),
  expiresAt: z.coerce.date(),
}).strict();

/** What the newest UBOS release is, as seen by a self-hosted install's daily check (kept in memory). */
let latest: { version: string; checkedAt: Date } | null = null;

/**
 * Slice 7.7, Platform Console. On ubos.in: the owner's signing key and the licences issued to self-hosted customers.
 * On a self-hosted install: its own licence, usage against it and whether a newer UBOS version is out. A self-hosted
 * install can never issue licences.
 */
export class SelfHostController {
  constructor(private db: DbService) {}

  async status() {
    const p = this.db.platform;
    const e = edition();
    const [users, orgs] = await Promise.all([p.user.count({ where: { isActive: true, tenant: { sandboxOfId: null } } }), p.tenant.count({ where: { status: { not: 'cancelled' }, sandboxOfId: null } })]);
    const version = appVersion();
    const install = {
      selfHosted: e.selfHosted, version, state: e.state, stateText: e.stateText, error: e.error,
      licence: e.payload ? { id: e.payload.id, customer: e.payload.customer, maxOrgs: e.payload.maxOrgs, maxUsers: e.payload.maxUsers, expiresAt: e.payload.expiresAt } : null,
      used: { users, orgs },
      update: latest ? { latest: latest.version, available: compareVersions(latest.version, version) > 0, checkedAt: latest.checkedAt } : null,
    };
    if (e.selfHosted) return { install, issuer: null, licences: [] };
    const [key, rows] = await Promise.all([p.licenceSigningKey.findFirst({ orderBy: { createdAt: 'desc' } }), p.selfHostLicence.findMany({ orderBy: { issuedAt: 'desc' }, take: 200, omit: { token: true } })]);
    return { install, issuer: key ? { keyId: key.id, publicKey: key.publicKey } : null, licences: rows };
  }

  async createKey() {
    this.issuerOnly();
    const p = this.db.platform;
    if (await p.licenceSigningKey.count()) throw new ConflictException({ code: 'KEY_EXISTS', message: 'A signing key already exists. Licences already issued depend on it.' });
    const k = newSigningKey();
    const row = await p.licenceSigningKey.create({ data: { publicKey: k.publicKey, privateKeyEnc: encrypt(k.privatePem), createdById: ctx().platformUserId! } });
    await this.audit('licence_key', row.id, 'platform.licence_key_created', { publicKey: k.publicKey });
    return { keyId: row.id, publicKey: row.publicKey };
  }

  async issue(body: unknown) {
    this.issuerOnly();
    rateLimit(`licence-issue:${ctx().platformUserId}`, 20);
    const input = parse(Issue, body);
    const now = new Date();
    if (input.expiresAt <= now) throw new BadRequestException({ code: 'BAD_DATE', message: 'The end date must be in the future' });
    if (input.expiresAt.getTime() > now.getTime() + LICENCE_LIMITS.years * 366 * 86_400_000) throw new BadRequestException({ code: 'BAD_DATE', message: `A licence can run for up to ${LICENCE_LIMITS.years} years` });
    const key = await this.db.platform.licenceSigningKey.findFirst({ orderBy: { createdAt: 'desc' } });
    if (!key) throw new BadRequestException({ code: 'NO_KEY', message: 'Create the signing key first' });
    const payload: LicencePayload = { v: 1, id: randomUUID(), customer: input.customer, maxOrgs: input.maxOrgs, maxUsers: input.maxUsers, issuedAt: now.toISOString(), expiresAt: input.expiresAt.toISOString() };
    const token = signLicence(decrypt(key.privateKeyEnc), payload);
    if (readLicence(token, key.publicKey).error) throw new Error('Licence self-check failed');
    await this.db.platform.selfHostLicence.create({ data: { id: payload.id, customer: input.customer, email: input.email ?? null, note: input.note ?? null, maxOrgs: input.maxOrgs, maxUsers: input.maxUsers, issuedAt: now, expiresAt: input.expiresAt, keyId: key.id, token, issuedById: ctx().platformUserId! } });
    await this.audit('selfhost_licence', payload.id, 'platform.licence_issued', { customer: input.customer, maxOrgs: input.maxOrgs, maxUsers: input.maxUsers, expiresAt: payload.expiresAt });
    return { id: payload.id, ...this.envFor(token, key.publicKey) };
  }

  /** The .env lines for the customer's server. */
  async one(id: string) {
    this.issuerOnly();
    const l = await this.db.platform.selfHostLicence.findUnique({ where: { id } });
    if (!l) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Licence not found' });
    const key = await this.db.platform.licenceSigningKey.findUnique({ where: { id: l.keyId } });
    await this.audit('selfhost_licence', id, 'platform.licence_viewed', {});
    const { token, ...rest } = l;
    return { ...rest, ...this.envFor(token, key?.publicKey ?? '') };
  }

  /** Marks a licence as revoked in this list. A licence works offline, so the customer's server is not changed by this. */
  async revoke(id: string) {
    this.issuerOnly();
    const r = await this.db.platform.selfHostLicence.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: new Date() } });
    if (!r.count) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Licence not found or already revoked' });
    await this.audit('selfhost_licence', id, 'platform.licence_revoked', {});
    return { ok: true };
  }

  private envFor(token: string, publicKey: string) {
    return { token, publicKey, env: `SELF_HOSTED=true\nLICENCE_PUBLIC_KEY=${publicKey}\nUBOS_LICENCE=${token}` };
  }

  private issuerOnly() {
    if (isSelfHosted()) throw new ForbiddenException({ code: 'SELF_HOSTED', message: 'A self-hosted server cannot issue licences' });
  }

  private audit(entity: string, entityId: string, action: string, newValue: object) {
    return this.db.platform.$transaction((tx) => appendAudit(tx, { tenantId: null, actorType: 'platform_user', actorId: ctx().platformUserId, ip: ctx().ip, entity, entityId, action, newValue: newValue as never }));
  }
}

/** Routes of SelfHostController (Express). */
export const SelfHostRoutes = controller({ prefix: 'platform/v1/selfhost', guards: [PlatformGuard], create: (get) => new SelfHostController(get(DbService)) }, (r, c) => {
  r.get('', { console: 'selfhost.view' }, () => c.status());
  r.post('signing-key', { console: 'selfhost.manage' }, () => c.createKey());
  r.post('licences', { console: 'selfhost.manage' }, (req) => c.issue(req.body));
  r.get('licences/:id', { console: 'selfhost.manage' }, (req) => c.one(uuid(param(req, 'id'))));
  r.post('licences/:id/revoke', { console: 'selfhost.manage', status: 200 }, (req) => c.revoke(uuid(param(req, 'id'))));
});

/** ubos.in tells self-hosted installs which version is newest. Only the version: no customer data comes in or goes out. */
export class SelfHostReleaseController {
  latest() {
    rateLimit(`selfhost-latest:${ctx().ip ?? 'unknown'}`, 30);
    if (isSelfHosted()) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
    return { version: appVersion() };
  }
}

/** Routes of SelfHostReleaseController (Express). */
export const SelfHostReleaseRoutes = controller({ prefix: 'public/selfhost', create: (get) => new SelfHostReleaseController() }, (r, c) => {
  r.get('latest', {}, () => c.latest());
});

/** On a self-hosted install: once a day, asks UPDATE_CHECK_URL for the newest version (UPDATE_CHECK=off turns it off). */
export class UpdateChecker {
  private readonly log = new Logger('UpdateCheck');
  private timers: NodeJS.Timeout[] = [];
  onModuleInit() {
    if (!isSelfHosted() || process.env.UPDATE_CHECK === 'off') return;
    const e = edition();
    if (e.state !== 'active') this.log.warn(`Licence: ${e.stateText}${e.error ? ` (${e.error})` : ''}`);
    this.timers.push(setTimeout(() => void this.check(), Number(process.env.UPDATE_CHECK_FIRST_MS ?? 60_000)));
    this.timers.push(every(86_400_000, () => this.check(), this.log));
  }
  onModuleDestroy() { this.timers.forEach((t) => clearTimeout(t)); }
  async check() {
    try {
      const res = await publicFetch(process.env.UPDATE_CHECK_URL ?? 'https://api.ubos.in/public/selfhost/latest', { headers: { 'User-Agent': `UBOS-SelfHosted/${appVersion()}` }, signal: AbortSignal.timeout(10_000), redirect: 'error' });
      const r = (await res.json()) as { version?: unknown };
      if (res.ok && typeof r.version === 'string' && /^\d+\.\d+(\.\d+)?(-[\w.]+)?$/.test(r.version)) latest = { version: r.version, checkedAt: new Date() };
    } catch (e) { this.log.warn(`Update check failed: ${e instanceof Error ? e.message : e}`); }
  }
}
