import { z } from 'zod';
import { appendAudit } from '@ubos/database';
import type { Prisma, Tx } from '@ubos/database';
import { MAX_MANAGED_NUMBERS, numberKey } from '@ubos/shared';
import { BadRequestException, ConflictException, NotFoundException } from '../http/exceptions';
import { controller, param } from '../http/router';
import { DbService } from '../common/db.service';
import { ctx } from '../common/context';
import { parse } from '../common/errors';
import { isDevMode } from '../common/env';
import { decrypt, encrypt, randomToken } from '../auth/crypto';
import { apiBase } from '../modules/connected/providers';
import { managedMinutes } from '../modules/calling/managed-calling';
import { PlatformGuard } from './console-guard';

const Id = z.string().uuid();
const AccountBody = z.object({
  authCode: z.string().trim().min(6).max(300).optional(),
  isActive: z.boolean(),
  apiBase: z.string().trim().url().max(200).optional(), // local test stand-in: development only
});
const CustomerBody = z.object({
  isEnabled: z.boolean(),
  monthlyMinutes: z.number().int().min(0).max(1_000_000).nullable(),
  numbers: z.array(z.string().trim().min(8).max(20)).max(MAX_MANAGED_NUMBERS),
});
const newToken = () => encrypt(randomToken(32).replace(/[^A-Za-z0-9]/g, '').slice(0, 40));

/** Owner panel: the CallerDesk (partner) account behind UBOS Calling, and which customers may use it. */
export class ManagedCallingController {
  constructor(private db: DbService) {}

  private audit(tx: Tx | Prisma.TransactionClient, tenantId: string | null, entityId: string, action: string, oldValue: unknown, newValue: unknown) {
    return appendAudit(tx, { tenantId, actorType: 'platform_user', actorId: ctx().platformUserId, ip: ctx().ip, entity: tenantId ? 'tenant' : 'platform_calling', entityId, action, oldValue: oldValue as never, newValue: newValue as never });
  }

  /** The account (its auth code is never returned) and every customer that was given calling, with this month's minutes. */
  async account() {
    const p = this.db.platform;
    const [a, lines] = await Promise.all([
      p.platformCallingAccount.findUnique({ where: { id: 'default' } }),
      p.managedCalling.findMany({ include: { tenant: { select: { name: true, callNumbers: { orderBy: { position: 'asc' } } } } }, orderBy: { tenant: { name: 'asc' } } }),
    ]);
    const used = await managedMinutes(p, lines.map((l) => l.tenantId));
    return {
      configured: !!a, isActive: a?.isActive ?? false, webhookUrl: a ? `${apiBase()}/public/v1/calling/webhook/${decrypt(a.webhookTokenEnc)}` : null,
      lastEventAt: a?.lastEventAt ?? null, lastError: a?.lastError ?? null, lastErrorAt: a?.lastErrorAt ?? null,
      unroutedCount: a?.unroutedCount ?? 0, lastUnroutedNumber: a?.lastUnroutedNumber ?? null, lastUnroutedAt: a?.lastUnroutedAt ?? null,
      customers: lines.map((l) => ({ tenantId: l.tenantId, name: l.tenant.name, isEnabled: l.isEnabled, monthlyMinutes: l.monthlyMinutes, usedMinutes: used.get(l.tenantId) ?? 0, numbers: l.tenant.callNumbers.map((n) => n.number) })),
    };
  }

  async saveAccount(body: unknown) {
    const input = parse(AccountBody, body);
    if (input.apiBase && !isDevMode()) throw new BadRequestException({ code: 'API_BASE_DEV_ONLY', message: 'A custom CallerDesk address is only for local testing' });
    await this.db.platform.$transaction(async (tx) => {
      const old = await tx.platformCallingAccount.findUnique({ where: { id: 'default' } });
      if (!old && !input.authCode) throw new BadRequestException({ code: 'AUTH_CODE_NEEDED', message: 'Enter the CallerDesk auth code' });
      const data = { isActive: input.isActive, apiBase: input.apiBase ?? null, updatedAt: new Date(), ...(input.authCode ? { authCodeEnc: encrypt(input.authCode), lastError: null, lastErrorAt: null } : {}) };
      if (old) await tx.platformCallingAccount.update({ where: { id: 'default' }, data });
      else await tx.platformCallingAccount.create({ data: { ...data, authCodeEnc: data.authCodeEnc!, webhookTokenEnc: newToken() } });
      await this.audit(tx, null, 'default', 'platform.calling_account_saved', old ? { isActive: old.isActive } : null, { isActive: input.isActive, authCodeChanged: !!input.authCode });
    });
    return this.account();
  }

  /** A new webhook address (the old one stops at once), for when it was seen by someone it should not have been. */
  async newWebhook() {
    await this.db.platform.$transaction(async (tx) => {
      const r = await tx.platformCallingAccount.updateMany({ where: { id: 'default' }, data: { webhookTokenEnc: newToken(), updatedAt: new Date() } });
      if (!r.count) throw new BadRequestException({ code: 'ACCOUNT_NOT_SET', message: 'Save the CallerDesk auth code first' });
      await this.audit(tx, null, 'default', 'platform.calling_webhook_changed', null, null);
    });
    return this.account();
  }

  async customer(tenantId: string) {
    const id = parse(Id, tenantId);
    const p = this.db.platform;
    const t = await p.tenant.findUnique({ where: { id }, include: { managedCalling: true, callNumbers: { orderBy: { position: 'asc' } } } });
    if (!t) throw new NotFoundException({ code: 'TENANT_NOT_FOUND', message: 'Organization not found' });
    const a = await p.platformCallingAccount.findUnique({ where: { id: 'default' }, select: { isActive: true } });
    return {
      account: a ? (a.isActive ? 'on' : 'off') : 'not_set', isEnabled: t.managedCalling?.isEnabled ?? false, monthlyMinutes: t.managedCalling?.monthlyMinutes ?? null,
      usedMinutes: (await managedMinutes(p, [id])).get(id) ?? 0, numbers: t.callNumbers.map((n) => n.number),
    };
  }

  async saveCustomer(tenantId: string, body: unknown) {
    const id = parse(Id, tenantId);
    const input = parse(CustomerBody, body);
    const numbers = new Map<string, string>();
    for (const n of input.numbers) {
      const key = numberKey(n);
      if (!key || !/^[+\d\s()-]+$/.test(n)) throw new BadRequestException({ code: 'BAD_NUMBER', message: `"${n}" is not a phone number` });
      numbers.set(key, n.replace(/[^\d+]/g, ''));
    }
    if (input.isEnabled && !numbers.size) throw new BadRequestException({ code: 'NUMBER_NEEDED', message: 'Add the CallerDesk number this customer will use' });
    await this.db.platform.$transaction(async (tx) => {
      const t = await tx.tenant.findUnique({ where: { id }, include: { managedCalling: true, callNumbers: true } });
      if (!t) throw new NotFoundException({ code: 'TENANT_NOT_FOUND', message: 'Organization not found' });
      if (t.sandboxOfId && input.isEnabled) throw new BadRequestException({ code: 'SANDBOX', message: 'A sandbox cannot make real calls' });
      const taken = await tx.managedCallNumber.findFirst({ where: { numberKey: { in: [...numbers.keys()] }, tenantId: { not: id } }, include: { tenant: { select: { name: true } } } });
      if (taken) throw new ConflictException({ code: 'NUMBER_TAKEN', message: `${taken.number} is already given to ${taken.tenant.name}` });
      const data = { isEnabled: input.isEnabled, monthlyMinutes: input.monthlyMinutes, updatedAt: new Date() };
      await tx.managedCalling.upsert({ where: { tenantId: id }, create: { tenantId: id, ...data }, update: data });
      await tx.managedCallNumber.deleteMany({ where: { tenantId: id } });
      await tx.managedCallNumber.createMany({ data: [...numbers].map(([key, number], position) => ({ numberKey: key, number, tenantId: id, position })) });
      await this.audit(tx, id, id, 'platform.tenant_calling_updated',
        { isEnabled: t.managedCalling?.isEnabled ?? false, monthlyMinutes: t.managedCalling?.monthlyMinutes ?? null, numbers: t.callNumbers.map((n) => n.number) },
        { isEnabled: input.isEnabled, monthlyMinutes: input.monthlyMinutes, numbers: [...numbers.values()] });
    });
    return this.customer(id);
  }
}

/** Routes of ManagedCallingController (Express). */
export const ManagedCallingRoutes = controller({ prefix: 'platform/v1', guards: [PlatformGuard], create: (get) => new ManagedCallingController(get(DbService)) }, (r, c) => {
  r.get('calling', { console: 'settings.view' }, () => c.account());
  r.put('calling', { console: 'settings.manage' }, (req) => c.saveAccount(req.body));
  r.post('calling/new-webhook', { console: 'settings.manage', status: 200 }, () => c.newWebhook());
  r.get('tenants/:id/calling', { console: 'licences.view' }, (req) => c.customer(param(req, 'id')));
  r.put('tenants/:id/calling', { console: 'licences.manage' }, (req) => c.saveCustomer(param(req, 'id'), req.body));
});
