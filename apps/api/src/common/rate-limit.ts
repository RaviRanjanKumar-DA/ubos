import { HttpException } from '@nestjs/common';

/**
 * Fixed-window rate limiter, per key, in memory (enough for one API instance).
 * One shared implementation for public intake endpoints, auth endpoints and the global flood guard.
 * For several API instances behind a load balancer, back this with Redis.
 */
const windows = new Map<string, { start: number; count: number }>();

// Keep the map from growing without bound on a long-running process: sweep stale windows now and then.
let lastSweep = Date.now();
function sweep(now: number) {
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  for (const [k, w] of windows) if (now - w.start > 120_000) windows.delete(k);
}

export function rateLimit(key: string, perMinute: number) {
  const now = Date.now();
  sweep(now);
  const w = windows.get(key);
  if (!w || now - w.start > 60_000) { windows.set(key, { start: now, count: 1 }); return; }
  if (++w.count > perMinute) throw new HttpException({ code: 'RATE_LIMITED', message: `Too many requests — at most ${perMinute} a minute` }, 429);
}

/** True (without throwing) when the key is over its per-minute budget — for middleware that writes its own response. */
export function overLimit(key: string, perMinute: number): boolean {
  try { rateLimit(key, perMinute); return false; } catch { return true; }
}

/** Loopback, LAN and link-local addresses — trusted local networks, exempt from IP throttles. */
export function isPrivateIp(ip: string): boolean {
  const a = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  return a === '' || a === '::1' || /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a) || /^f[cd]/i.test(a) || /^fe80/i.test(a);
}

/**
 * IP throttle for sensitive public endpoints (sign-in, code requests). Skipped for private/LAN/loopback clients
 * (local tooling, tests and clients on the same network are trusted); applied to public-internet addresses, where
 * credential spraying comes from. Generous by default so a shared office address is not blocked; tune with the env var.
 */
export function authThrottle(prefix: string, ip: string | undefined, perMinute: number) {
  const addr = (ip ?? '').startsWith('::ffff:') ? ip!.slice(7) : (ip ?? '');
  if (isPrivateIp(addr)) return;
  rateLimit(`${prefix}:${addr}`, perMinute);
}
