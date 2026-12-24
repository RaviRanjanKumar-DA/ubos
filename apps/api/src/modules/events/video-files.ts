import { ForbiddenException, HttpException } from '../../http/exceptions';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';
import type { Request, Response } from 'express';
import { loadPace, nextPiece, type LoadBudget } from '@ubos/shared';
import { storage } from '../../common/storage';

const STREAM_HOURS = 6;
const MAX_WAIT_MS = 20_000;

const sign = (payload: string) => createHmac('sha256', Buffer.from(process.env.ENCRYPTION_KEY ?? '', 'hex')).update(`video-stream:${payload}`).digest('base64url');

const DEVICE_COOKIES = ['uvd', 'uvp'] as const;
const deviceHash = (tenantId: string, value: string) => createHash('sha256').update(`video-device:${tenantId}:${value}`).digest('base64url').slice(0, 27);
const deviceValue = (req: Request) => DEVICE_COOKIES.map((k) => req.cookies?.[k]).find((v) => typeof v === 'string' && /^[\w-]{32}$/.test(v)) as string | undefined;

/** This browser as the videos know it, or null for one that has not played anything yet. */
export function videoDevice(req: Request, tenantId: string): string | null {
  const v = deviceValue(req);
  return v ? deviceHash(tenantId, v) : null;
}

/**
 * The same, giving the browser its mark first (8.17). The names do not start with "ubos_": they sign nobody in. The
 * second cookie is for a portal shown inside a customer's own website, where the first one is not sent.
 */
export function markVideoDevice(req: Request, res: Response, tenantId: string): string {
  const value = deviceValue(req) ?? randomBytes(24).toString('base64url');
  const secure = process.env.COOKIE_SECURE === 'true', base = { httpOnly: true, secure, path: '/', maxAge: 180 * 86_400_000 };
  res.cookie('uvd', value, { ...base, sameSite: 'lax' });
  if (secure) res.cookie('uvp', value, { ...base, sameSite: 'none', partitioned: true });
  return deviceHash(tenantId, value);
}

export interface Permit { viewer: string; device: string; strict: boolean }

/**
 * Whether this browser always says what it loads an address for (Sec-Fetch-Dest). Then a request that stays silent is not
 * its player but a download program using its cookie. Safari's player is left out: not known to say it for every video.
 */
export const alwaysSays = (req: Request) => !!req.headers['sec-fetch-dest'] && /\b(Chrome|Firefox)\//.test(req.headers['user-agent'] ?? '');

/**
 * A stream address for one viewer of one uploaded video in one browser, valid for a few hours. A <video> tag cannot send
 * the portal's sign-in header, so the address itself carries a signed, expiring permit. Copied to another browser or a
 * download program it does not work, because the browser's mark is missing there.
 */
export function streamPermit(tenantId: string, videoId: string, { viewer, device, strict }: Permit) {
  const exp = Math.floor(Date.now() / 1000) + STREAM_HOURS * 3600;
  const v = Buffer.from(viewer).toString('base64url');
  const kind = strict ? 's' : 'o';
  return `${v}.${exp}.${device}.${kind}.${sign(`${tenantId}.${videoId}.${viewer}.${exp}.${device}.${kind}`)}`;
}

/** Who a valid permit is for, or a 403. `device` is the browser that asks now. */
export function checkPermit(tenantId: string, videoId: string, permit: string | undefined, device: string | null): Permit {
  const [v, exp, dev, kind, sig] = (permit ?? '').split('.');
  const bad = new ForbiddenException({ code: 'STREAM_EXPIRED', message: 'This video link has expired. Open the video again.' });
  if (!v || !exp || !dev || !kind || !sig || Number(exp) * 1000 < Date.now()) throw bad;
  const viewer = Buffer.from(v, 'base64url').toString();
  const want = Buffer.from(sign(`${tenantId}.${videoId}.${viewer}.${exp}.${dev}.${kind}`));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) throw bad;
  if (dev !== device) throw new ForbiddenException({ code: 'STREAM_DEVICE', message: 'This video plays only in the browser where it was opened' });
  return { viewer, device: dev, strict: kind === 's' };
}

/** Length of an MP4 or MOV in seconds, from its own header; null for anything else. */
async function videoSeconds(fileKey: string, total: number): Promise<number | null> {
  const read = (at: number, size: number) => storage.readRange(fileKey, at, Math.min(total, at + size) - 1);
  for (let at = 0, i = 0; at + 16 <= total && i < 50; i++) {
    const h = await read(at, 16);
    const small = h.readUInt32BE(0), size = small === 1 ? Number(h.readBigUInt64BE(8)) : small === 0 ? total - at : small;
    if (size < 8) return null;
    if (h.subarray(4, 8).toString('latin1') === 'moov') {
      const m = await read(at + 8, 48); // the first box inside is mvhd
      if (m.length < 48 || m.subarray(4, 8).toString('latin1') !== 'mvhd') return null;
      const long = m[8] === 1, scale = m.readUInt32BE(long ? 28 : 20), len = long ? Number(m.readBigUInt64BE(32)) : m.readUInt32BE(24);
      return scale && len ? len / scale : null;
    }
    at += size;
  }
  return null;
}

const paces = new Map<string, ReturnType<typeof loadPace>>();
async function paceOf(fileKey: string, total: number) {
  let p = paces.get(fileKey);
  if (!p) {
    p = loadPace(total, await videoSeconds(fileKey, total).catch(() => null));
    if (paces.size > 5000) paces.clear();
    paces.set(fileKey, p);
  }
  return p;
}

/** What each viewer has loaded lately, over all their videos and browsers. */
const budgets = new Map<string, LoadBudget>();
setInterval(() => { for (const [k, b] of budgets) if (Date.now() - b.at > 600_000) budgets.delete(k); }, 300_000).unref();

/**
 * Sends a byte range of an uploaded video (206), so players can seek and start quickly. Nobody gets it much faster than it
 * can be watched (`who`: tenant and viewer), so a script that imitates a player needs a good part of the class's length.
 */
export async function sendVideo(res: Response, who: string, fileKey: string, mime: string | null, range: string | undefined) {
  const total = await storage.chunkedSize(fileKey);
  const m = (range ?? '').match(/^bytes=(\d*)-(\d*)$/);
  let start = 0, end = total - 1;
  if (m && (m[1] || m[2])) {
    if (m[1]) { start = Number(m[1]); end = m[2] ? Number(m[2]) : total - 1; }
    else { start = Math.max(0, total - Number(m[2])); end = total - 1; }
    end = Math.min(end, total - 1);
  }
  if (start >= total || start > end) {
    res.status(416).setHeader('Content-Range', `bytes */${total}`);
    res.end();
    return;
  }
  const piece = nextPiece(budgets.get(who), end - start + 1, Date.now(), await paceOf(fileKey, total));
  if (piece.waitMs > MAX_WAIT_MS) throw new HttpException({ code: 'STREAM_TOO_FAST', message: 'This video is being loaded faster than it can be watched. Wait a minute.' }, 429);
  budgets.set(who, piece.budget);
  if (piece.waitMs) {
    await new Promise((r) => setTimeout(r, piece.waitMs));
    if (res.destroyed) return;
  }
  end = start + piece.bytes - 1;
  const body = await storage.readRange(fileKey, start, end);
  res.status(206);
  res.setHeader('Content-Type', mime ?? 'video/mp4');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
  res.setHeader('Content-Length', String(body.length));
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(body);
}
