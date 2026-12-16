import { ForbiddenException } from '../../http/exceptions';
import { createHmac, timingSafeEqual } from 'crypto';
import type { Response } from 'express';
import { storage } from '../../common/storage';

const STREAM_HOURS = 6;
const MAX_PIECE = 4 * 1024 * 1024; // one range response at most 4 MB; players ask for the next piece

const sign = (payload: string) => createHmac('sha256', Buffer.from(process.env.ENCRYPTION_KEY ?? '', 'hex')).update(`video-stream:${payload}`).digest('base64url');

/**
 * A stream address for one viewer of one uploaded video, valid for a few hours. A <video> tag cannot send the
 * portal's sign-in header, so the address itself carries a signed, expiring permit.
 */
export function streamPermit(tenantId: string, videoId: string, viewer: string) {
  const exp = Math.floor(Date.now() / 1000) + STREAM_HOURS * 3600;
  const v = Buffer.from(viewer).toString('base64url');
  return `${v}.${exp}.${sign(`${tenantId}.${videoId}.${viewer}.${exp}`)}`;
}

/** The viewer named in a valid permit, or a 403. */
export function checkPermit(tenantId: string, videoId: string, permit: string | undefined) {
  const [v, exp, sig] = (permit ?? '').split('.');
  const bad = new ForbiddenException({ code: 'STREAM_EXPIRED', message: 'This video link has expired. Open the video again.' });
  if (!v || !exp || !sig || Number(exp) * 1000 < Date.now()) throw bad;
  const viewer = Buffer.from(v, 'base64url').toString();
  const want = Buffer.from(sign(`${tenantId}.${videoId}.${viewer}.${exp}`));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) throw bad;
  return viewer;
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
