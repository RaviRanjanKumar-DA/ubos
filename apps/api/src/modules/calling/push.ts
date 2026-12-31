import jwt from 'jsonwebtoken';
import type { PrismaClient, Tx } from '@ubos/database';
import { navClosed, navPageOf, resolvePermissions } from '@ubos/shared';
import { auth, type AuthInfo } from '../../common/context';
import { DbService } from '../../common/db.service';
import { isDevMode } from '../../common/env';
import { every } from '../../common/every';
import { Logger } from '../../common/logger';
import { decrypt } from '../../auth/crypto';

/**
 * Push notifications for the phone app, through the owner's Firebase project (Platform Console → Settings).
 *
 * A push says only "something is new": no name, number or text ever passes through Google. The phone wakes, reads its
 * own list from UBOS (GET /mobile/v1/sync → notices, dial) and shows it. Without Firebase, or when a push is lost,
 * the same list arrives with the phone's 15-minute background sync.
 */
export interface ServiceAccount { client_email: string; private_key: string }
type Account = { projectId: string; serviceAccountEnc: string; apiBase: string | null; updatedAt: Date };

const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
/** Older than this, the phone's own sync has it (or it no longer matters). */
const NOTICE_WINDOW_MS = 10 * 60_000;
const DIAL_WINDOW_MS = 2 * 60_000;
/** After Google refuses or cannot be reached, wait before trying again. */
const PAUSE_MS = 60_000;
const AT_ONCE = 20;
/** The address is wrong, not the account (the message itself is always the same), so one bad phone never holds up the others. */
const DEAD_ADDRESS = ['UNREGISTERED', 'SENDER_ID_MISMATCH', 'INVALID_ARGUMENT'];

/** What the app needs to register with Firebase (public values, the same as in google-services.json). */
export async function pushClientConfig(p: PrismaClient) {
  const a = await p.platformPushAccount.findUnique({ where: { id: 'default' } });
  return a?.isActive ? { projectId: a.projectId, senderId: a.senderId, appId: a.appId, apiKey: a.apiKey } : null;
}

/** Menu pages this person cannot open in any of their business lines. */
export function closedPages(a: AuthInfo) {
  const lines = [null, ...a.accessibleWorkspaceIds].map((id) => resolvePermissions(a.assignments, { workspaceId: id, features: a.features }));
  return navClosed(a.features, (p) => lines.some((l) => !!l[p as keyof typeof l]));
}

/** My unread notifications of the last day, oldest first. The phone shows each one once. */
export async function phoneNotices(tx: Tx, userId: string) {
  const web = (process.env.WEB_ORIGIN ?? '').split(',')[0].replace(/\/+$/, '');
  const rows = await tx.notification.findMany({ where: { userId, readAt: null, createdAt: { gt: new Date(Date.now() - 86_400_000) } }, orderBy: { createdAt: 'desc' }, take: 30 });
  // Notices about pages the role does not open stay away. A task somebody gave this person is theirs all the same; it
  // only does not lead to the page.
  const closed = new Set(closedPages(auth()));
  const shut = (link: string | null) => !!link && closed.has(navPageOf(link) ?? '');
  return rows.filter((n) => n.type === 'task' || !shut(n.link)).reverse().map((r) => (shut(r.link) ? { ...r, link: null } : r)).map((n) => ({
    id: n.id, type: n.type, title: n.title, body: n.body?.slice(0, 500) ?? null, createdAt: n.createdAt,
    leadId: n.link?.match(/^\/app\/leads\/([0-9a-f-]{36})(?:[?#]|$)/)?.[1] ?? null,
    url: web && n.link?.startsWith('/') ? web + n.link : null,
  }));
}

export class PushError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}

async function answer(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text();
  try { return JSON.parse(text) as Record<string, unknown>; } catch { return {}; }
}

/** Signs in to Google as the service account; the token lasts an hour. */
export async function googleToken(sa: ServiceAccount, apiBase: string | null): Promise<{ token: string; expiresAt: number }> {
  let assertion: string;
  try { assertion = jwt.sign({ scope: SCOPE }, sa.private_key, { algorithm: 'RS256', issuer: sa.client_email, audience: TOKEN_URL, expiresIn: 3600 }); }
  catch { throw new PushError(400, 'BAD_KEY', 'The private key in the service account file is not valid'); }
  const res = await fetch(apiBase && isDevMode() ? `${apiBase}/token` : TOKEN_URL, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(10_000),
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  });
  const j = await answer(res);
  if (!res.ok || typeof j.access_token !== 'string') throw new PushError(res.status, 'SIGN_IN_REFUSED', `Google did not accept the service account (${String(j.error_description ?? j.error ?? res.status).slice(0, 200)})`);
  return { token: j.access_token, expiresAt: Date.now() + (Number(j.expires_in) || 3600) * 1000 };
}

async function wake(a: Account, access: string, pushToken: string, kind: 'dial' | 'notice') {
  const base = a.apiBase && isDevMode() ? a.apiBase : 'https://fcm.googleapis.com';
  const res = await fetch(`${base}/v1/projects/${encodeURIComponent(a.projectId)}/messages:send`, {
    method: 'POST', headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(10_000),
    body: JSON.stringify({ message: { token: pushToken, data: { kind }, android: { priority: 'HIGH', ttl: kind === 'dial' ? '120s' : '3600s', collapse_key: kind } } }),
  });
  if (res.ok) return;
  const e = ((await answer(res)).error ?? {}) as { status?: string; message?: string; details?: { errorCode?: string }[] };
  throw new PushError(res.status, e.details?.find((x) => x.errorCode)?.errorCode ?? e.status ?? 'FAILED', String(e.message ?? `Google answered ${res.status}`).slice(0, 300));
}

interface Waiting { deviceId: string; pushToken: string; kind: 'dial' | 'notice'; ids: string[] }

/**
 * Every few seconds: which phones have something new? Reading saved rows (instead of hooking every screen that
 * notifies) means only changes that were really saved wake a phone, and new kinds of notification need nothing here.
 */
export class PushSender {
  private readonly log = new Logger('Push');
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  private pausedUntil = 0;
  private session: { key: string; token: string; expiresAt: number } | null = null;

  constructor(private db: DbService) {}

  onModuleInit() { this.timer = every(Number(process.env.PUSH_TICK_MS ?? 3000), () => this.tick(), this.log); }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      const a = await this.db.platform.platformPushAccount.findUnique({ where: { id: 'default' } });
      if (!a?.isActive) return;
      const key = `${a.projectId}:${a.updatedAt.getTime()}`;
      if (this.session?.key !== key) { this.session = null; this.pausedUntil = 0; } // new settings: try at once
      if (Date.now() < this.pausedUntil) return;
      const waiting = await this.waiting();
      if (!waiting.length) return;
      try {
        if (!this.session || this.session.expiresAt < Date.now() + 60_000) this.session = { key, ...(await googleToken(JSON.parse(decrypt(a.serviceAccountEnc)) as ServiceAccount, a.apiBase)) };
        const access = this.session.token;
        for (let i = 0; i < waiting.length; i += AT_ONCE) {
          const done = await Promise.allSettled(waiting.slice(i, i + AT_ONCE).map((w) => this.one(a, access, w)));
          const bad = done.find((r) => r.status === 'rejected');
          if (bad) throw bad.reason;
        }
        await this.db.platform.platformPushAccount.updateMany({ where: { id: 'default' }, data: { lastSentAt: new Date(), lastError: null, lastErrorAt: null } });
      } catch (e) {
        // The account or Google itself: nothing is marked as sent, so it goes out after the pause.
        this.pausedUntil = Date.now() + PAUSE_MS;
        this.session = null;
        const why = (e instanceof Error ? e.message : String(e)).slice(0, 300);
        this.log.warn(`Not sent: ${why}`);
        await this.db.platform.platformPushAccount.updateMany({ where: { id: 'default' }, data: { lastError: why, lastErrorAt: new Date() } });
      }
    } catch (e) {
      this.log.error(e instanceof Error ? e.message : e);
    } finally {
      this.busy = false;
    }
  }

  private async one(a: Account, access: string, w: Waiting) {
    try { await wake(a, access, w.pushToken, w.kind); }
    catch (e) {
      // App removed from the phone, or registered with another Firebase project: forget the address. The app sends a new one.
      if (!(e instanceof PushError) || !DEAD_ADDRESS.includes(e.code)) throw e;
      await this.db.platform.device.updateMany({ where: { id: w.deviceId, pushToken: w.pushToken }, data: { pushToken: null } });
    }
    const data = { pushedAt: new Date() };
    if (w.kind === 'dial') await this.db.platform.dialRequest.updateMany({ where: { id: { in: w.ids } }, data });
    else await this.db.platform.notification.updateMany({ where: { id: { in: w.ids } }, data });
  }

  /** One entry per phone and kind, calls to dial first. */
  private async waiting(): Promise<Waiting[]> {
    const p = this.db.platform;
    const [dials, notices] = await Promise.all([
      p.$queryRaw<Omit<Waiting, 'kind'>[]>`
        SELECT d."id" AS "deviceId", d."pushToken", array_agg(r."id") AS ids FROM "DialRequest" r
        JOIN "Device" d ON d."tenantId" = r."tenantId" AND d."userId" = r."userId" AND d."revokedAt" IS NULL AND d."pushToken" IS NOT NULL
        WHERE r."pushedAt" IS NULL AND r."status" = 'pending' AND r."createdAt" > ${new Date(Date.now() - DIAL_WINDOW_MS)}
        GROUP BY d."id", d."pushToken"`,
      p.$queryRaw<Omit<Waiting, 'kind'>[]>`
        SELECT d."id" AS "deviceId", d."pushToken", array_agg(n."id") AS ids FROM "Notification" n
        JOIN "Device" d ON d."tenantId" = n."tenantId" AND d."userId" = n."userId" AND d."revokedAt" IS NULL AND d."pushToken" IS NOT NULL
        WHERE n."pushedAt" IS NULL AND n."readAt" IS NULL AND n."createdAt" > ${new Date(Date.now() - NOTICE_WINDOW_MS)}
        GROUP BY d."id", d."pushToken"`,
    ]);
    return [...dials.map((w) => ({ ...w, kind: 'dial' as const })), ...notices.map((w) => ({ ...w, kind: 'notice' as const }))];
  }
}
