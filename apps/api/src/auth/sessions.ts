import { UnauthorizedException } from '../http/exceptions';
import { JwtService } from './jwt';
import type { CookieOptions, Request, Response } from 'express';
import type { Tx } from '@ubos/database';
import { appendAudit } from '@ubos/database';
import { randomToken, sha256 } from './crypto';
import { normalizeIp } from './ip';
import { deviceLabel } from '../common/device';
import { CommitThenThrow } from './tx';

export const ACCESS_TTL_SECONDS = 15 * 60;
/** Device-id cookie (random, httpOnly): lets sign-in alerts tell a new browser from one used before. */
const DEVICE_COOKIE = 'ubos_did';
const DEVICE_TTL_MS = 400 * 86_400_000;
const ABSOLUTE_TTL_MS = 30 * 86_400_000;
/** Two tabs refreshing at the same moment is normal; only older reuse is treated as theft. */
const REUSE_GRACE_MS = Number(process.env.REFRESH_REUSE_GRACE_MS ?? 30_000);

export type Audience = 'tenant' | 'platform';

export const COOKIES = {
  tenant: { access: 'ubos_at', refresh: 'ubos_rt', refreshPath: '/api/v1/auth' },
  platform: { access: 'ubos_pat', refresh: 'ubos_prt', refreshPath: '/platform/v1/auth' },
} as const;

const secret = (aud: Audience) => (aud === 'tenant' ? process.env.JWT_ACCESS_SECRET : process.env.JWT_PLATFORM_SECRET);

export interface AccessClaims {
  sub: string;
  sid: string;
  typ: Audience;
  tid?: string;
}

/** Marks the website session that belongs to a paired phone (Session.deviceHash). */
export const phoneHash = (deviceId: string) => sha256(`phone:${deviceId}`);
/** Ends of a session that a person chose: a paired phone must not quietly open a new one after these. */
const SIGNED_OUT = ['revoked_by_user', 'password_changed', 'admin_password_reset', 'owner_signed_out'];

/** A phone was unpaired or replaced: its website session ends with it. */
export async function endPhoneSessions(tx: Tx, deviceIds: string[]) {
  if (deviceIds.length) await tx.session.updateMany({ where: { deviceHash: { in: deviceIds.map(phoneHash) }, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: 'phone_unpaired' } });
}

/**
 * Signs phones out of the app: the device token stops working at once, no push reaches them, and their website session
 * ends. Used when a password changes, an admin resets it, a person is deactivated or signs the phone out on the web.
 */
export async function endDevices(tx: Tx, which: { userId: string } | { id: string } | { tenantId: string }) {
  const live = await tx.device.findMany({ where: { ...which, revokedAt: null }, select: { id: true } });
  if (!live.length) return 0;
  await tx.device.updateMany({ where: { id: { in: live.map((d) => d.id) } }, data: { revokedAt: new Date(), pushToken: null } });
  await endPhoneSessions(tx, live.map((d) => d.id));
  return live.length;
}

/**
 * Cookie-based sessions with short-lived access tokens (15 min) and rotating refresh tokens.
 * - Refresh tokens are stored hashed; each refresh issues a new one.
 * - Presenting an already-rotated refresh token (outside a short grace window) revokes the session.
 * - Idle timeout (per organization) and a 30-day absolute lifetime.
 */
export class SessionService {
  constructor(private jwt: JwtService) {}

  private cookie(path = '/'): CookieOptions {
    return { httpOnly: true, sameSite: 'lax', secure: process.env.COOKIE_SECURE === 'true', path };
  }

  /**
   * Opens a session. `newDevice` is true when this person has signed in before but never from this browser / app
   * (device-id cookie, or for sessions from before the cookie existed, the same kind of browser and system).
   */
  async issue(tx: Tx, aud: Audience, subject: { userId: string; tenantId?: string }, req: Request, res: Response) {
    const refresh = randomToken();
    const { deviceHash, newDevice, device } = await this.device(tx, aud, subject.userId, req, res);
    const session = await tx.session.create({
      data: {
        deviceHash,
        tenantId: subject.tenantId ?? null,
        userId: aud === 'tenant' ? subject.userId : null,
        platformUserId: aud === 'platform' ? subject.userId : null,
        refreshHash: sha256(refresh),
        userAgent: String(req.headers['user-agent'] ?? '').slice(0, 300),
        ip: normalizeIp(req.ip),
        expiresAt: new Date(Date.now() + ABSOLUTE_TTL_MS),
      },
    });
    const access = await this.sign(aud, subject.userId, session.id, subject.tenantId);
    this.setCookies(res, aud, access, refresh);
    return { accessToken: access, sessionId: session.id, newDevice, device };
  }

  /**
   * The website session of a paired phone: one per phone, opened the first time and renewed with new tokens after that.
   * Null when the person ended it on purpose (signed the phone out, or the password changed): the app must sign in again.
   */
  async forPhone(tx: Tx, who: { userId: string; tenantId: string; deviceId: string }, req: Request, res: Response) {
    const deviceHash = phoneHash(who.deviceId);
    const last = await tx.session.findFirst({ where: { userId: who.userId, deviceHash }, orderBy: { createdAt: 'desc' } });
    if (last?.revokedAt && SIGNED_OUT.includes(last.revokedReason ?? '')) return null;
    const refresh = randomToken();
    const now = new Date();
    const seen = { userAgent: String(req.headers['user-agent'] ?? '').slice(0, 300), ip: normalizeIp(req.ip), lastUsedAt: now, expiresAt: new Date(now.getTime() + ABSOLUTE_TTL_MS) };
    const live = last && !last.revokedAt ? last : null;
    const session = live
      ? await tx.session.update({ where: { id: live.id }, data: { ...seen, refreshHash: sha256(refresh), prevRefreshHash: live.refreshHash } })
      : await tx.session.create({ data: { ...seen, deviceHash, tenantId: who.tenantId, userId: who.userId, refreshHash: sha256(refresh) } });
    const accessToken = await this.sign('tenant', who.userId, session.id, who.tenantId);
    this.setCookies(res, 'tenant', accessToken, refresh);
    return { accessToken, expiresInSec: ACCESS_TTL_SECONDS, sessionId: session.id, opened: !live };
  }

  /** Reads (or gives out) the browser's device id and checks it against this person's earlier sessions. */
  private async device(tx: Tx, aud: Audience, userId: string, req: Request, res: Response) {
    let id = req.cookies?.[DEVICE_COOKIE];
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{20,100}$/.test(id)) {
      id = randomToken();
      res.cookie(DEVICE_COOKIE, id, { ...this.cookie('/'), maxAge: DEVICE_TTL_MS });
    }
    const deviceHash = sha256(`device:${id}`);
    const device = deviceLabel(String(req.headers['user-agent'] ?? ''));
    const earlier = await tx.session.findMany({
      where: aud === 'tenant' ? { userId } : { platformUserId: userId },
      select: { deviceHash: true, userAgent: true },
      orderBy: { createdAt: 'desc' },
      take: 300,
    });
    // Phone apps keep no cookies, so for them (and for sessions from before the cookie) the kind of device decides.
    const keepsCookies = !/okhttp|Dalvik|UBOS-|CFNetwork/i.test(String(req.headers['user-agent'] ?? ''));
    const known = earlier.some((e) => e.deviceHash === deviceHash || ((!e.deviceHash || !keepsCookies) && deviceLabel(e.userAgent) === device));
    return { deviceHash, device, newDevice: earlier.length > 0 && !known };
  }

  /** Rotates the refresh token. `idleMinutes` comes from the organization's security policy (platform: 8h). */
  async refresh(tx: Tx, aud: Audience, req: Request, res: Response, idleMinutes: number, tenantId?: string) {
    const token = req.cookies?.[COOKIES[aud].refresh];
    if (!token) throw new UnauthorizedException({ code: 'NO_SESSION', message: 'Please log in' });
    const hash = sha256(token);

    const session = await tx.session.findUnique({ where: { refreshHash: hash } });
    if (!session) {
      const reused = await tx.session.findFirst({ where: { prevRefreshHash: hash } });
      if (reused && !reused.revokedAt && Date.now() - reused.lastUsedAt.getTime() > REUSE_GRACE_MS) {
        await tx.session.update({ where: { id: reused.id }, data: { revokedAt: new Date(), revokedReason: 'refresh_token_reuse' } });
        await appendAudit(tx, {
          tenantId: reused.tenantId, actorType: aud === 'tenant' ? 'tenant_user' : 'platform_user',
          actorId: reused.userId ?? reused.platformUserId, ip: normalizeIp(req.ip),
          entity: 'session', entityId: reused.id, action: 'session.revoked_token_reuse',
        });
      }
      this.clear(res, aud);
      throw new CommitThenThrow(new UnauthorizedException({ code: 'SESSION_INVALID', message: 'Session ended, please log in again' }));
    }

    const idleExpired = Date.now() - session.lastUsedAt.getTime() > idleMinutes * 60_000;
    if (session.revokedAt || session.expiresAt < new Date() || idleExpired) {
      if (!session.revokedAt) {
        await tx.session.update({ where: { id: session.id }, data: { revokedAt: new Date(), revokedReason: idleExpired ? 'idle_timeout' : 'expired' } });
      }
      this.clear(res, aud);
      throw new CommitThenThrow(new UnauthorizedException({ code: 'SESSION_EXPIRED', message: 'Session expired, please log in again' }));
    }

    const next = randomToken();
    await tx.session.update({
      where: { id: session.id },
      data: { refreshHash: sha256(next), prevRefreshHash: hash, lastUsedAt: new Date(), ip: normalizeIp(req.ip) },
    });
    const userId = (aud === 'tenant' ? session.userId : session.platformUserId)!;
    const access = await this.sign(aud, userId, session.id, tenantId ?? session.tenantId ?? undefined);
    this.setCookies(res, aud, access, next);
    return { accessToken: access };
  }

  async revoke(tx: Tx, sessionId: string, reason: string) {
    await tx.session.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: reason } });
  }

  async verifyAccess(aud: Audience, token: string): Promise<AccessClaims> {
    try {
      const claims = await this.jwt.verifyAsync<AccessClaims>(token, { secret: secret(aud) });
      if (claims.typ !== aud || !claims.sid) throw new Error('wrong audience');
      return claims;
    } catch (e) {
      const expired = e instanceof Error && e.name === 'TokenExpiredError';
      throw new UnauthorizedException({
        code: expired ? 'TOKEN_EXPIRED' : 'TOKEN_INVALID',
        message: expired ? 'Session refresh needed' : 'Please log in again',
      });
    }
  }

  /** Access token from the cookie (browser) or Authorization header (API clients, scripts). */
  tokenFrom(req: Request, aud: Audience): string | undefined {
    const header = req.headers.authorization;
    if (header?.startsWith('Bearer ')) return header.slice(7);
    return req.cookies?.[COOKIES[aud].access];
  }

  clear(res: Response, aud: Audience) {
    res.clearCookie(COOKIES[aud].access, this.cookie('/'));
    res.clearCookie(COOKIES[aud].refresh, this.cookie(COOKIES[aud].refreshPath));
  }

  private sign(aud: Audience, sub: string, sid: string, tid?: string) {
    return this.jwt.signAsync({ sub, sid, typ: aud, ...(tid ? { tid } : {}) }, { secret: secret(aud), expiresIn: ACCESS_TTL_SECONDS });
  }

  private setCookies(res: Response, aud: Audience, access: string, refresh: string) {
    res.cookie(COOKIES[aud].access, access, { ...this.cookie('/'), maxAge: ACCESS_TTL_SECONDS * 1000 });
    res.cookie(COOKIES[aud].refresh, refresh, { ...this.cookie(COOKIES[aud].refreshPath), maxAge: ABSOLUTE_TTL_MS });
  }
}
