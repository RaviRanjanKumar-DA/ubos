import { createHmac, timingSafeEqual } from 'crypto';
import { isZoomHost, type ZoomFile } from '@ubos/shared';
import { isDevMode } from '../../common/env';
import { publicFetch } from '../../common/ssrf';
import type { IntegrationConfig } from '../integration-runtime';

export interface ZoomMeeting { id?: number | string; uuid?: string; topic?: string; recording_files?: ZoomFile[] }
export interface ZoomEvent { event?: string; payload?: { plainToken?: string; object?: ZoomMeeting }; download_token?: string }

/** ZOOM_STANDIN_URL points the calls at a local stand-in for tests (development only, ignored in production). */
const standin = () => (isDevMode() ? process.env.ZOOM_STANDIN_URL?.replace(/\/$/, '') : undefined);
/** A message this old is not taken (Zoom repeats an unanswered one for about an hour and a half). */
const MAX_AGE_SEC = 3 * 3600;

const hmac = (secret: string, text: string | Buffer) => createHmac('sha256', secret).update(text).digest('hex');

/** Zoom signs "v0:<time>:<body>" with the app's Secret Token. */
export function verifyZoom(cfg: IntegrationConfig, raw: Buffer | undefined, time: string | undefined, signature: string | undefined) {
  const secret = cfg.values.webhookSecret;
  if (!secret || !raw || !signature || !/^\d{9,13}$/.test(time ?? '')) return false;
  const at = Number(time) > 1e11 ? Number(time) / 1000 : Number(time);
  if (Math.abs(Date.now() / 1000 - at) > MAX_AGE_SEC) return false;
  const want = Buffer.from(`v0=${hmac(secret, Buffer.concat([Buffer.from(`v0:${time}:`), raw]))}`);
  const got = Buffer.from(signature);
  return want.length === got.length && timingSafeEqual(want, got);
}

/**
 * Zoom's check that this address knows the Secret Token. Only a plain token is ever signed: text with a colon could be
 * a message of its own ("v0:time:body"), and signing that would let somebody forge one.
 */
export function answerZoomCheck(cfg: IntegrationConfig, plainToken: string | undefined) {
  if (!cfg.values.webhookSecret || !plainToken || !/^[A-Za-z0-9_-]{6,128}$/.test(plainToken)) return null;
  return { plainToken, encryptedToken: hmac(cfg.values.webhookSecret, plainToken) };
}

/** Files are only ever fetched from Zoom itself, so a token never goes anywhere else. */
export function zoomFileUrl(url: string) {
  try { const u = new URL(url); const s = standin(); return (u.protocol === 'https:' && isZoomHost(u.hostname)) || (!!s && u.origin === new URL(s).origin); } catch { return false; }
}

export class ZoomError extends Error {
  constructor(message: string, public status = 0) { super(message); }
}

async function readJson<T>(res: Response, what: string): Promise<T> {
  const body = (await res.json().catch(() => ({}))) as T & { message?: string; reason?: string };
  if (!res.ok) throw new ZoomError(`${what}: ${(body.message ?? body.reason ?? `HTTP ${res.status}`).slice(0, 300)}`, res.status);
  return body;
}

/** A one-hour access token of the customer's own Server-to-Server app. */
export async function zoomToken(cfg: IntegrationConfig) {
  const url = `${standin() ?? 'https://zoom.us'}/oauth/token?grant_type=account_credentials&account_id=${encodeURIComponent(cfg.values.accountId ?? '')}`;
  const res = await publicFetch(url, { method: 'POST', signal: AbortSignal.timeout(15_000), headers: { Authorization: `Basic ${Buffer.from(`${cfg.values.apiKey}:${cfg.values.apiSecret}`).toString('base64')}` } })
    .catch((e) => { throw new ZoomError(`Zoom could not be reached: ${e instanceof Error ? e.message : e}`); });
  const out = await readJson<{ access_token?: string }>(res, 'Zoom did not accept the account ID, client ID or client secret');
  if (!out.access_token) throw new ZoomError('Zoom did not give an access token');
  return out.access_token;
}

async function zoomGet<T>(token: string, path: string) {
  const res = await publicFetch(`${standin() ?? 'https://api.zoom.us'}/v2${path}`, { signal: AbortSignal.timeout(20_000), headers: { Authorization: `Bearer ${token}` } })
    .catch((e) => { throw new ZoomError(`Zoom could not be reached: ${e instanceof Error ? e.message : e}`); });
  return readJson<T>(res, 'Zoom refused this');
}

/** The files of one meeting again, with a token to download them (the one in Zoom's message lasts 24 hours). */
export async function meetingFiles(cfg: IntegrationConfig, uuid: string) {
  const token = await zoomToken(cfg);
  // Zoom asks for a meeting UUID to be encoded twice, because it can hold a "/".
  const m = await zoomGet<ZoomMeeting & { download_access_token?: string }>(token, `/meetings/${encodeURIComponent(encodeURIComponent(uuid))}/recordings?include_fields=download_access_token&ttl=86400`);
  return { files: m.recording_files ?? [], token: m.download_access_token ?? token };
}

/** Every class recorded in the last 30 days: of the whole account, or of the app's owner when the account list is not allowed. */
export async function recentMeetings(cfg: IntegrationConfig): Promise<ZoomMeeting[]> {
  const token = await zoomToken(cfg);
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const query = `from=${day(Date.now() - 29 * 86_400_000)}&to=${day(Date.now() + 86_400_000)}&page_size=100`;
  const all = async (path: string) => {
    const out: ZoomMeeting[] = [];
    let next = '';
    for (let page = 0; page < 10; page++) {
      const r = await zoomGet<{ meetings?: ZoomMeeting[]; next_page_token?: string }>(token, `${path}?${query}${next ? `&next_page_token=${encodeURIComponent(next)}` : ''}`);
      out.push(...(r.meetings ?? []));
      if (!r.next_page_token) break;
      next = r.next_page_token;
    }
    return out;
  };
  return all('/accounts/me/recordings').catch((e) => { if (e instanceof ZoomError && e.status >= 400 && e.status < 500) return all('/users/me/recordings'); throw e; });
}
