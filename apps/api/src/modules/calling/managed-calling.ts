import { timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';
import { LIVE_TENANT_STATUSES, MANAGED_CALLING, MANAGED_CALLING_NAME, istMonthStart, minutesUsedUp, numberKey } from '@ubos/shared';
import type { PrismaClient } from '@ubos/database';
import { BadRequestException, HttpException, NotFoundException } from '../../http/exceptions';
import { controller, param } from '../../http/router';
import { Logger } from '../../common/logger';
import { DbService } from '../../common/db.service';
import { contextStore } from '../../common/context';
import { tenantFeatures } from '../../common/auth-for';
import { isDevMode } from '../../common/env';
import { rateLimit } from '../../common/rate-limit';
import { decrypt, sha256 } from '../../auth/crypto';
import { IntakeService, type IntegrationConfig } from '../integration-runtime';
import { CallingService } from './calling.service';
import { findCloudDial } from './cloud-dials';
import { isLiveNotice, normalizeCloudCall } from './call-pipeline';
import { callerdesk } from './dialers';

/**
 * UBOS Calling: customers without their own calling account call through the owner's CallerDesk (partner) account.
 * Its auth code, the numbers and the limits live in owner-only tables, read here through the platform connection;
 * nothing of the account (not even CallerDesk's error texts) is shown to customers.
 */
const log = new Logger('ManagedCalling');
const DIALS_PER_MINUTE = 10;

/** Started talk minutes of this India month, per organization. */
export async function managedMinutes(p: PrismaClient, tenantIds: string[]): Promise<Map<string, number>> {
  if (!tenantIds.length) return new Map();
  const rows = await p.$queryRaw<{ tenantId: string; minutes: number }[]>`
    SELECT "tenantId", COALESCE(SUM(CEIL("talkSec" / 60.0)), 0)::int AS minutes FROM "Call"
    WHERE "tenantId" = ANY(${tenantIds}) AND "provider" = ${MANAGED_CALLING} AND "answered" AND "startedAt" >= ${istMonthStart()} GROUP BY "tenantId"`;
  return new Map(rows.map((r) => [r.tenantId, r.minutes]));
}

/** What one customer has: null when the owner has not switched it on (or the account is off, or it has no number). */
export async function managedLine(p: PrismaClient, tenantId: string) {
  const [account, line, numbers] = await Promise.all([
    p.platformCallingAccount.findUnique({ where: { id: 'default' } }),
    p.managedCalling.findUnique({ where: { tenantId } }),
    p.managedCallNumber.findMany({ where: { tenantId }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] }),
  ]);
  if (!account?.isActive || !line?.isEnabled || !numbers.length) return null;
  const usedMinutes = (await managedMinutes(p, [tenantId])).get(tenantId) ?? 0;
  return { account, numbers: numbers.map((n) => n.number), monthlyMinutes: line.monthlyMinutes, usedMinutes };
}
export type ManagedLine = NonNullable<Awaited<ReturnType<typeof managedLine>>>;

/** Places a call through the owner's account; gives CallerDesk's id for it. */
export async function managedDial(p: PrismaClient, line: ManagedLine, who: { tenantId: string; userId: string; agent: string; customer: string }) {
  if (minutesUsedUp(line.usedMinutes, line.monthlyMinutes)) {
    throw new BadRequestException({ code: 'MINUTES_USED_UP', message: `Your ${MANAGED_CALLING_NAME} minutes for this month are used up (${line.usedMinutes} of ${line.monthlyMinutes}). Ask UBOS for more, or connect your own calling account in Automation & Apps → Integrations.` });
  }
  rateLimit(`managed-dial:${who.tenantId}:${who.userId}`, DIALS_PER_MINUTE);
  const a = line.account;
  const cfg: IntegrationConfig = { values: { apiKey: decrypt(a.authCodeEnc), callerId: line.numbers[0], ...(a.apiBase && isDevMode() ? { apiBase: a.apiBase } : {}) } };
  try {
    return (await callerdesk.dial(cfg, { agent: who.agent, customer: who.customer, webhookUrl: null })) ?? null;
  } catch (e) {
    const res = e instanceof HttpException ? (e.getResponse() as { message?: string }) : null;
    const why = String(res?.message ?? (e instanceof Error ? e.message : e)).replaceAll(cfg.values.apiKey, '••••').slice(0, 300);
    log.warn(`Call refused for organization ${who.tenantId}: ${why}`);
    await p.platformCallingAccount.update({ where: { id: 'default' }, data: { lastError: why, lastErrorAt: new Date() } });
    throw new HttpException({ code: 'CALL_NOT_PLACED', message: `${MANAGED_CALLING_NAME} could not place this call. Try again in a minute; if it keeps failing, tell UBOS support.` }, 502);
  }
}

const same = (a: string, b: string) => timingSafeEqual(Buffer.from(sha256(a)), Buffer.from(sha256(b)));

/**
 * The one webhook address of the owner's CallerDesk account: every customer's calls arrive here. A call goes to the
 * customer whose Call button started it, or whose number was rung; anything else is only counted for the owner.
 */
export class ManagedCallWebhook {
  constructor(private db: DbService, private intake: IntakeService, private calling: CallingService) {}

  async receive(token: string, body: unknown) {
    const p = this.db.platform;
    const account = await p.platformCallingAccount.findUnique({ where: { id: 'default' } });
    if (!account || !same(decrypt(account.webhookTokenEnc), token)) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
    rateLimit('managed-call-hook', 1200);
    const records = this.intake.records(body);
    if (!records.length || records.length > 100) throw new BadRequestException({ code: 'BAD_BODY', message: 'Send 1 to 100 call records' });
    let stored = 0;
    for (const r of records) if (!isLiveNotice(r) && await this.one(r)) stored++;
    await p.platformCallingAccount.update({ where: { id: 'default' }, data: { lastEventAt: new Date() } });
    return { ok: true, received: records.length, stored };
  }

  private async one(record: Record<string, unknown>) {
    const p = this.db.platform;
    const n = normalizeCloudCall(MANAGED_CALLING, record);
    const tenantId = await this.organizationOf(n, record);
    const t = tenantId ? await p.tenant.findUnique({ where: { id: tenantId } }) : null;
    if (!t || !LIVE_TENANT_STATUSES.includes(t.status)) {
      const did = String(record.DestinationNumber ?? n.numbers[0] ?? '').slice(0, 20) || null;
      await p.platformCallingAccount.update({ where: { id: 'default' }, data: { unroutedCount: { increment: 1 }, lastUnroutedNumber: did, lastUnroutedAt: new Date() } });
      return false;
    }
    const tenant = { id: t.id, slug: t.slug, name: t.name, status: t.status };
    const out = await contextStore.run({ traceId: `managed-call-${Date.now()}`, ip: null, tenant }, () => this.calling.ingestCloud(t.id, MANAGED_CALLING, { values: {} }, record));
    return out.status !== 'rejected';
  }

  /** Only our own records decide this: the click-to-call request, or the number given to the customer. */
  private async organizationOf(n: ReturnType<typeof normalizeCloudCall>, record: Record<string, unknown>): Promise<string | null> {
    const p = this.db.platform;
    if (n.direction === 'outbound') {
      const dial = await findCloudDial(p, MANAGED_CALLING, n);
      if (dial) return dial.tenantId;
    }
    // Only the number that was rung counts, never the caller's: a caller could show any number they like.
    const keys = ['DestinationNumber', 'deskphone', 'did'].map((k) => numberKey(String(record[k] ?? ''))).filter((k): k is string => !!k);
    const owners = [...new Set((await p.managedCallNumber.findMany({ where: { numberKey: { in: keys } }, select: { tenantId: true } })).map((x) => x.tenantId))];
    if (owners.length !== 1) return null;
    const line = await p.managedCalling.findUnique({ where: { tenantId: owners[0] } });
    return line?.isEnabled ? owners[0] : null;
  }
}

/** CallerDesk may send reports as POST or as GET with the fields in the address. */
export const ManagedCallWebhookRoutes = controller({ prefix: 'public/v1', create: (get) => new ManagedCallWebhook(get(DbService), get(IntakeService), get(CallingService)) }, (r, c) => {
  const url = 'calling/webhook/:token';
  r.post(url, { status: 200 }, (req: Request) => c.receive(param(req, 'token'), req.body));
  r.get(url, {}, (req: Request) => c.receive(param(req, 'token'), { ...req.query }));
});

/** For the customer's own screens: whether UBOS Calling is on, its numbers and this month's minutes. */
export async function managedStatus(db: DbService, tenantId: string) {
  const { features } = await db.tenant((tx) => tenantFeatures(tx));
  const line = features.has('module.telephony') ? await managedLine(db.platform, tenantId) : null;
  return line ? { on: true as const, numbers: line.numbers, usedMinutes: line.usedMinutes, monthlyMinutes: line.monthlyMinutes } : { on: false as const };
}
