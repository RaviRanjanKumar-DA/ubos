import 'reflect-metadata';
import { resolve } from 'path';
import { config } from 'dotenv';
config({ path: resolve(__dirname, '../../../.env') });
process.env.TZ = 'Asia/Kolkata'; // every "today", due time and date filter is IST, whatever clock the server runs on

import { randomUUID } from 'crypto';
import { Logger } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import type { NextFunction, Request, Response } from 'express';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { contextStore } from './common/context';
import { DbService } from './common/db.service';
import { overLimit, throttleExempt } from './common/rate-limit';
import { normalizeIp } from './auth/ip';
import { syncPermissionCatalog } from '@ubos/database';
import { isLanOrigin } from '@ubos/shared';
import { assertKeyRing, assertStrongSecrets, isDevMode } from './common/env';
import { keyRing } from './auth/crypto';

async function bootstrap() {
  for (const key of ['APP_DATABASE_URL', 'PLATFORM_DATABASE_URL', 'JWT_ACCESS_SECRET', 'JWT_PLATFORM_SECRET']) {
    if (!process.env[key]) throw new Error(`Missing environment variable ${key}`);
  }
  for (const key of ['ENCRYPTION_KEY']) {
    if (!process.env[key]) throw new Error(`Missing environment variable ${key}`);
  }
  assertStrongSecrets();
  assertKeyRing();
  keyRing(); // fails fast on a malformed key
  // rawBody: webhook signatures (WhatsApp / Meta) are checked against the exact bytes received.
  const app = await NestFactory.create(AppModule, { rawBody: true });
  app.use(cookieParser());

  // Behind a reverse proxy / CDN (nginx, Cloudflare) the real client IP is in X-Forwarded-For.
  // TRUST_PROXY must be set there, or req.ip would be the proxy — silently breaking the IP allowlist and every
  // rate limit (all clients would share one address). Value: "true", a hop count, or a CIDR list.
  const expressApp = app.getHttpAdapter().getInstance();
  const tp = process.env.TRUST_PROXY;
  if (tp) expressApp.set('trust proxy', tp === 'true' ? true : /^\d+$/.test(tp) ? Number(tp) : tp.split(',').map((s) => s.trim()));
  expressApp.disable('x-powered-by'); // don't advertise the framework
  // Routes match case-sensitively: otherwise /API/v1/... reached the tenant handlers while the auth guard (which
  // looks for the exact /api/v1 prefix) treated it as a non-tenant route and let it through.
  expressApp.set('case sensitive routing', true);
  if (tp === 'true' && !isDevMode()) {
    Logger.warn('TRUST_PROXY=true trusts every X-Forwarded-For hop, so clients can fake their IP. Use the number of proxies in front of the API (e.g. 1 or 2) or their addresses.', 'Bootstrap');
  }

  // Security response headers on every reply (defence in depth; the Next.js web app sets its own too).
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY'); // the API never returns framable HTML
    res.setHeader('Referrer-Policy', 'no-referrer');
    // Scripts and pictures that other websites and mail apps load (website tracking, chat button, email open pixel).
    const embeddable = /^\/public\/(track\/|chat\/[^/]+\/[^/]+\/widget\.js$)|^\/t\/v1\//.test(req.path);
    res.setHeader('Cross-Origin-Resource-Policy', embeddable ? 'cross-origin' : 'same-site');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'geolocation=(self), microphone=(), camera=(), payment=()');
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    if (process.env.COOKIE_SECURE === 'true') res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    // Keep authenticated JSON out of shared caches; signed media/download routes opt back in with their own headers.
    if (req.path.startsWith('/api/v1') && !res.getHeader('Cache-Control')) res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // Website page views arrive as text/plain (navigator.sendBeacon) so browsers send them without a CORS check;
  // read them here, small, as a string. JSON bodies still go through the normal parser.
  // Landing page heatmap beacons (7.1) arrive the same way.
  app.use(['/public/track', '/public/lp'], (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'POST' || !/^text\/plain/i.test(String(req.headers['content-type'] ?? ''))) return next();
    let data = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => { data += chunk; if (data.length > 8192) { res.status(413).end(); req.destroy(); } });
    req.on('end', () => { (req as Request & { body: unknown }).body = data; next(); });
  });

  // Global per-IP flood ceiling. Generous — the real protection is the per-account lockout and the stricter
  // per-endpoint limits; this only blunts crude floods. Needs TRUST_PROXY set when behind a proxy (see above).
  const floodPerMin = Number(process.env.API_FLOOD_PER_MIN ?? 1200);
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'OPTIONS') return next();
    const ip = normalizeIp(req.ip);
    if (floodPerMin > 0 && !throttleExempt(ip) && overLimit(`flood:${ip}`, floodPerMin)) {
      return res.status(429).json({ code: 'RATE_LIMITED', message: 'Too many requests. Please slow down.' });
    }
    next();
  });

  // ALLOW_LAN_ORIGINS=true (testing on this computer's Wi-Fi / hotspot): the web app opened from any private address on
  // its own port is accepted too, so the address the network hands out does not matter. Never set it on a hosted server.
  const webOrigins = (process.env.WEB_ORIGIN ?? 'http://localhost:3030').split(',').map((o) => o.trim()).filter(Boolean);
  const webPorts = webOrigins.map((o) => { try { const u = new URL(o); return u.port || (u.protocol === 'https:' ? '443' : '80'); } catch { return ''; } }).filter(Boolean);
  const lanAccess = process.env.ALLOW_LAN_ORIGINS === 'true';
  app.enableCors({
    origin: (origin: string | undefined, done: (err: Error | null, allow?: boolean) => void) => done(null, !origin || webOrigins.includes(origin) || (lanAccess && isLanOrigin(origin, webPorts))),
    credentials: true,
    allowedHeaders: ['Authorization', 'Content-Type', 'X-Tenant', 'X-Workspace', 'X-UBOS-CSRF', 'X-Chat-Token', 'Content-Range'],
    exposedHeaders: ['X-Total-Count', 'X-Trace-Id'],
  });
  // CSRF: a browser request that relies on session cookies must also carry a custom header,
  // which other websites cannot add (CORS). Together with SameSite=Lax cookies this blocks forged requests.
  app.use((req: Request, res: Response, next: NextFunction) => {
    const unsafe = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    const usesCookies = Object.keys(req.cookies ?? {}).some((k) => k.startsWith('ubos_'));
    if (unsafe && usesCookies && !req.headers.authorization && req.headers['x-ubos-csrf'] !== '1') {
      return res.status(403).json({ code: 'CSRF_REJECTED', message: 'Request blocked for security reasons' });
    }
    next();
  });
  // Every request runs inside its own context (trace id, tenant, user) — read via ctx().
  app.use((req: { ip?: string; headers: Record<string, unknown> }, res: { setHeader(k: string, v: string): void }, next: () => void) => {
    const traceId = randomUUID();
    res.setHeader('X-Trace-Id', traceId);
    contextStore.run({ traceId, ip: req.ip ?? null }, next);
  });
  const added = await syncPermissionCatalog(app.get(DbService).platform);
  if (added) Logger.log(`Granted ${added} new permission(s) to Organization Admin roles`, 'Bootstrap');
  const port = Number(process.env.API_PORT ?? 4000);
  await app.listen(port);
  Logger.log(`UBOS API listening on http://localhost:${port}${lanAccess ? ' (also from this Wi-Fi / hotspot)' : ''}`, 'Bootstrap');
}
bootstrap();
