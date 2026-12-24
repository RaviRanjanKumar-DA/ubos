import { HttpException } from '../http/exceptions';
import { isDevMode } from './env';

/**
 * Fixed-window rate limiter, per key, in memory (enough for one API instance).
 * One shared implementation for public intake endpoints, auth endpoints and the global flood guard.
 * For several API instances behind a load balancer, back this with Redis.
 */
const windows = new Map<string, { start: number; count: number; ms?: number }>();

// Keep the map from growing without bound on a long-running process: sweep stale windows now and then.
let lastSweep = Date.now();
function sweep(now: number) {
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  for (const [k, w] of windows) if (now - w.start > (w.ms ?? 60_000) * 2) windows.delete(k);
}

export function rateLimit(key: string, perMinute: number) {
  const now = Date.now();
  sweep(now);
  const w = windows.get(key);
  if (!w || now - w.start > 60_000) { windows.set(key, { start: now, count: 1 }); return; }
  if (++w.count > perMinute) throw new HttpException({ code: 'RATE_LIMITED', message: `Too many requests — at most ${perMinute} a minute` }, 429);
}

/**
 * For one-time codes sent to one person: 3 a minute and 10 an hour. Each new code brings 5 new guesses, so without
 * the hourly limit someone could keep asking and guessing all day.
 */
export function codeLimit(key: string) {
  rateLimit(key, 3);
  const now = Date.now(), hour = `hour:${key}`, w = windows.get(hour);
  if (!w || now - w.start > 3_600_000) { windows.set(hour, { start: now, count: 1, ms: 3_600_000 }); return; }
  if (++w.count > 10) throw new HttpException({ code: 'RATE_LIMITED', message: 'Too many codes were asked for. Please try again in an hour.' }, 429);
}

/** True (without throwing) when the key is over its per-minute budget — for middleware that writes its own response. */
export function overLimit(key: string, perMinute: number): boolean {
  try { rateLimit(key, perMinute); return false; } catch { return true; }
}

/** How many hits the key has in its current one-minute window (does not count this call). */
export function hitsThisMinute(key: string): number {
  const w = windows.get(key);
  return w && Date.now() - w.start <= 60_000 ? w.count : 0;
}

/** Loopback, LAN and link-local addresses — trusted local networks, exempt from IP throttles. */
export function isPrivateIp(ip: string): boolean {
  const a = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  return a === '' || a === '::1' || /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a) || /^f[cd]/i.test(a) || /^fe80/i.test(a);
}

/**
 * Private/LAN clients skip the IP throttles only on a development machine. On a server they never do: behind a
 * reverse proxy without TRUST_PROXY every visitor looks like 127.0.0.1, and with a loose TRUST_PROXY a visitor can
 * claim a private address in X-Forwarded-For — either way the exemption would switch the throttles off for everyone.
 */
export function throttleExempt(ip: string): boolean {
  return isDevMode() && isPrivateIp(ip) && !throttleLocal();
}

/** Development only: THROTTLE_LOCAL=true applies every IP throttle to this computer too (used by verify:spam). */
export function throttleLocal(): boolean {
  return isDevMode() && process.env.THROTTLE_LOCAL === 'true';
}

/**
 * IP throttle for sensitive public endpoints (sign-in, code requests). Generous by default so a shared office address
 * is not blocked; tune with the env var.
 */
export function authThrottle(prefix: string, ip: string | undefined, perMinute: number) {
  const addr = (ip ?? '').startsWith('::ffff:') ? ip!.slice(7) : (ip ?? '');
  if (throttleExempt(addr)) return;
  rateLimit(`${prefix}:${addr}`, perMinute);
}
