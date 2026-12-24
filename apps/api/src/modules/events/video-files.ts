import { ForbiddenException } from '../../http/exceptions';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';
import type { Request, Response } from 'express';
import { storage } from '../../common/storage';

const STREAM_HOURS = 6;
const MAX_PIECE = 4 * 1024 * 1024; // one range response at most 4 MB; players ask for the next piece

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

export interface Permit { viewer: string; device: string }
/**
 * A stream address for one viewer of one uploaded video in one browser, valid for a few hours. A <video> tag cannot send
 * the portal's sign-in header, so the address itself carries a signed, expiring permit. Copied to another browser or a
 * download program it does not work, because the browser's mark is missing there.
 */
export function streamPermit(tenantId: string, videoId: string, { viewer, device }: Permit) {
  const exp = Math.floor(Date.now() / 1000) + STREAM_HOURS * 3600;
  const v = Buffer.from(viewer).toString('base64url');
  return `${v}.${exp}.${device}.${sign(`${tenantId}.${videoId}.${viewer}.${exp}.${device}`)}`;
}

/** Who a valid permit is for, or a 403. `device` is the browser that asks now. */
export function checkPermit(tenantId: string, videoId: string, permit: string | undefined, device: string | null): Permit {
  const [v, exp, dev, sig] = (permit ?? '').split('.');
  const bad = new ForbiddenException({ code: 'STREAM_EXPIRED', message: 'This video link has expired. Open the video again.' });
  if (!v || !exp || !dev || !sig || Number(exp) * 1000 < Date.now()) throw bad;
  const viewer = Buffer.from(v, 'base64url').toString();
  const want = Buffer.from(sign(`${tenantId}.${videoId}.${viewer}.${exp}.${dev}`));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) throw bad;
  if (dev !== device) throw new ForbiddenException({ code: 'STREAM_DEVICE', message: 'This video plays only in the browser where it was opened' });
  return { viewer, device: dev };
}

/** Sends a byte range of an uploaded video (206), so players can seek and start quickly. */
export async function sendVideo(res: Response, fileKey: string, mime: string | null, range: string | undefined) {
  const total = await storage.chunkedSize(fileKey);
  const m = (range ?? '').match(/^bytes=(\d*)-(\d*)$/);
  let start = 0, end = Math.min(total - 1, MAX_PIECE - 1);
  if (m && (m[1] || m[2])) {
    if (m[1]) { start = Number(m[1]); end = m[2] ? Number(m[2]) : total - 1; }
    else { start = Math.max(0, total - Number(m[2])); end = total - 1; }
    end = Math.min(end, total - 1, start + MAX_PIECE - 1);
  }
  if (start >= total || start > end) {
    res.status(416).setHeader('Content-Range', `bytes */${total}`);
    res.end();
    return;
  }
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
