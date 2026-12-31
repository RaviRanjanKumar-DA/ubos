import { randomUUID } from 'crypto';
import { Logger } from '../common/logger';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { isLanOrigin } from '@ubos/shared';
import { ownOrigins, pagesOnlyOrigin } from '../common/addresses';
import { contextStore } from '../common/context';
import { hitsThisMinute, isPrivateIp, overLimit, throttleExempt, throttleLocal } from '../common/rate-limit';
import { normalizeIp } from '../auth/ip';
import { isDevMode } from '../common/env';

/**
 * The Express app behind the whole API. Every request passes these layers, in this order, before any route:
 * proxy/IP settings → security headers → beacon bodies → flood limit → CORS → CSRF check → request context.
 * Routes (src/routes.ts) are added after this.
 */
export function createHttpApp(): { app: Express; lanAccess: boolean } {
  const app = express();
  app.use(cookieParser());

  // Behind a reverse proxy / CDN (nginx, Cloudflare) the real client IP is in X-Forwarded-For.
  // TRUST_PROXY must be set there, or req.ip would be the proxy — silently breaking the IP allowlist and every
  // rate limit (all clients would share one address). Value: "true", a hop count, or a CIDR list.
  const tp = process.env.TRUST_PROXY;
  if (tp) app.set('trust proxy', tp === 'true' ? true : /^\d+$/.test(tp) ? Number(tp) : tp.split(',').map((s) => s.trim()));
  app.disable('x-powered-by'); // don't advertise the framework
  // Routes match case-sensitively: otherwise /API/v1/... reached the tenant handlers while the auth guard (which
  // looks for the exact /api/v1 prefix) treated it as a non-tenant route and let it through.
  app.set('case sensitive routing', true);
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
  // Landing page heatmap beacons (7.1) arrive the same way, and the UBOS website's own page views (/public/track/site).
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
  // Scanner / guessing guard (toolkit point 17): an address that collects many refused answers (401 or 404) in a
  // minute — trying tokens, guessing ids or paths — is turned away for the rest of that minute. 403 is not counted
  // (the app asks for things a role may not see). Skipped when the address is a private one on a server: that means
  // TRUST_PROXY is missing and every visitor shares the proxy's address, so one scanner would lock everybody out.
  const refusedPerMin = Number(process.env.API_REFUSED_PER_MIN ?? 300);
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'OPTIONS') return next();
    const ip = normalizeIp(req.ip);
    if (throttleExempt(ip)) return next();
    const guessGuard = refusedPerMin > 0 && (!isPrivateIp(ip) || throttleLocal());
    if (guessGuard && hitsThisMinute(`refused:${ip}`) >= refusedPerMin) {
      return res.status(429).json({ code: 'RATE_LIMITED', message: 'Too many refused requests from your network. Please wait a minute.' });
    }
    if (floodPerMin > 0 && overLimit(`flood:${ip}`, floodPerMin)) {
      return res.status(429).json({ code: 'RATE_LIMITED', message: 'Too many requests. Please slow down.' });
    }
    if (guessGuard) res.on('finish', () => { if (res.statusCode === 401 || res.statusCode === 404) overLimit(`refused:${ip}`, Number.MAX_SAFE_INTEGER); });
    next();
  });

  // Content-Security-Policy violation reports from the web app and console (toolkit point 13). Browsers post them
  // with cookies and without our CSRF header, so this sits before the CSRF check; it only writes a short log line.
  app.post('/public/csp-report', (req: Request, res: Response) => readCspReport(req, res));

  // ALLOW_LAN_ORIGINS=true (testing on this computer's Wi-Fi / hotspot): the web app opened from any private address on
  // its own port is accepted too, so the address the network hands out does not matter. Never set it on a hosted server.
  const pagesOnly = pagesOnlyOrigin(), webOrigins = ownOrigins().filter((o) => o !== pagesOnly);
  const webPorts = webOrigins.map((o) => { try { const u = new URL(o); return u.port || (u.protocol === 'https:' ? '443' : '80'); } catch { return ''; } }).filter(Boolean);
  const lanAccess = process.env.ALLOW_LAN_ORIGINS === 'true';
  // Public pages also open on customers' own domains (8.9). Those may read the public pages, send the enquiry form and order in the store (8.33), never
  // with cookies, so nothing of a signed-in person can be reached from there.
  const openCors = cors({ origin: '*', credentials: false, allowedHeaders: ['Content-Type'], methods: ['GET', 'POST'] });
  app.use(/^\/public\/(?:lp|forms|site-images|store)(?=\/)/, (req: Request, res: Response, next: NextFunction) => (!req.headers.origin || webOrigins.includes(req.headers.origin) || req.headers.origin === pagesOnly ? next() : openCors(req, res, next)));
  const ourCors = cors({
    origin: (origin: string | undefined, done: (err: Error | null, allow?: boolean) => void) => done(null, !origin || webOrigins.includes(origin) || (lanAccess && isLanOrigin(origin, webPorts))),
    credentials: true,
    allowedHeaders: ['Authorization', 'Content-Type', 'X-Tenant', 'X-Workspace', 'X-UBOS-CSRF', 'X-Chat-Token', 'Content-Range'],
    exposedHeaders: ['X-Total-Count', 'X-Trace-Id'],
  });
  // The address with customers' public pages may use the public API, nothing of a signed-in person.
  const pagesCors = cors({ origin: pagesOnly ?? false, credentials: true, allowedHeaders: ['Content-Type', 'X-Tenant', 'X-UBOS-CSRF', 'X-Chat-Token'], exposedHeaders: ['X-Trace-Id'] });
  app.use((req: Request, res: Response, next: NextFunction) => (pagesOnly && req.headers.origin === pagesOnly && req.path.startsWith('/public/') ? pagesCors : ourCors)(req, res, next));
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
  app.use((req: Request, res: Response, next: NextFunction) => {
    const traceId = randomUUID();
    res.setHeader('X-Trace-Id', traceId);
    contextStore.run({ traceId, ip: req.ip ?? null }, next);
  });
  return { app, lanAccess };
}

/**
 * Reads one CSP report (application/csp-report or application/reports+json, at most 8 kB) and logs the blocked
 * address and directive. Limited per IP so nobody can fill the log; the reply is always an empty 204.
 */
function readCspReport(req: Request, res: Response) {
  const ip = normalizeIp(req.ip);
  if (!/^application\/(csp-report|reports\+json|json)/i.test(String(req.headers['content-type'] ?? '')) || (!throttleExempt(ip) && overLimit(`csp:${ip}`, 20))) {
    req.resume();
    return res.status(204).end();
  }
  let data = '';
  let tooBig = false;
  req.setEncoding('utf8');
  req.on('data', (chunk: string) => { if (tooBig) return; data += chunk; if (data.length > 8192) { tooBig = true; data = ''; } });
  req.on('end', () => {
    res.status(204).end();
    if (tooBig) return;
    try {
      const parsed = JSON.parse(data) as unknown;
      const items = Array.isArray(parsed) ? parsed.map((r: { body?: unknown }) => r?.body) : [(parsed as { 'csp-report'?: unknown })?.['csp-report']];
      for (const r of items.slice(0, 5) as Record<string, unknown>[]) {
        if (!r || typeof r !== 'object') continue;
        const pick = (...keys: string[]) => { for (const k of keys) if (typeof r[k] === 'string') return (r[k] as string).replace(/[\r\n]/g, ' ').slice(0, 200); return ''; };
        // Page address without its query string (it may hold tokens); the blocked item as the browser reports it.
        const page = pick('document-uri', 'documentURL').split(/[?#]/)[0];
        Logger.warn(`CSP blocked ${pick('blocked-uri', 'blockedURL') || '(inline)'} for ${pick('effective-directive', 'effectiveDirective', 'violated-directive')} on ${page}`, 'CSP');
      }
    } catch { /* not JSON: ignore */ }
  });
}
