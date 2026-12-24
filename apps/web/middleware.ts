import { NextResponse, type NextRequest } from 'next/server';
import { cleanHost, isOwnHost } from '@ubos/shared';

/**
 * Website / app split by host name. Active only when both SITE_HOST and APP_HOST are set
 * (e.g. SITE_HOST=ubos.localhost:3030, APP_HOST=app.ubos.localhost:3030). Any other host
 * (localhost, a LAN address) keeps serving everything, so nothing existing breaks.
 */
const SITE_ONLY = ['/features', '/pricing', '/industries'];
const APP_ONLY = ['/login', '/app', '/console', '/signup', '/buy'];
const under = (path: string, roots: string[]) => roots.some((r) => path === r || path.startsWith(r + '/'));

/** Once the Platform Console has its own address (NEXT_PUBLIC_ADMIN_URL, fixed at build time), /console here forwards there. */
const ADMIN_URL = (process.env.NEXT_PUBLIC_ADMIN_URL || '').replace(/\/+$/, '');

/**
 * Customers' own domains (8.9), on when NEXT_PUBLIC_SITE_URL is a real address. Every address of such a domain shows the
 * customer's website or landing page and nothing else: UBOS sign-in and the app never open there.
 */
const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || '';
const OUR_HOSTS = [process.env.SITE_HOST, process.env.APP_HOST, ADMIN_URL.replace(/^https?:\/\//, '')].filter(Boolean).map((h) => h!.toLowerCase());
const INTERNAL = ['/site-host', '/site-files'];

function customerDomain(req: NextRequest): NextResponse | null {
  const raw = (req.headers.get('host') ?? '').toLowerCase();
  const { pathname } = req.nextUrl;
  if (OUR_HOSTS.includes(raw) || isOwnHost(raw, SITE_URL)) return under(pathname, INTERNAL) ? NextResponse.rewrite(new URL('/not-here', req.url)) : null;
  const host = cleanHost(raw.replace(/:\d+$/, ''));
  if (!host) return new NextResponse('Not found', { status: 404 });
  if (pathname === '/.well-known/ubos-site') return NextResponse.json({ kind: 'ubos-site', host });
  // One address per page for search engines: www goes to the plain name.
  if (raw.startsWith('www.')) return NextResponse.redirect(`https://${host}${pathname}${req.nextUrl.search}`, 308);
  const to = pathname === '/robots.txt' ? `/site-files/${host}/robots` : pathname === '/sitemap.xml' ? `/site-files/${host}/sitemap` : `/site-host/${host}${pathname === '/' ? '' : pathname}`;
  return NextResponse.rewrite(new URL(`${to}${req.nextUrl.search}`, req.url));
}

export function middleware(req: NextRequest) {
  const own = customerDomain(req);
  if (own) return own;
  if (ADMIN_URL && under(req.nextUrl.pathname, ['/console'])) {
    return NextResponse.redirect(new URL(`${ADMIN_URL}${req.nextUrl.pathname.slice('/console'.length) || '/'}${req.nextUrl.search}`), 308);
  }
  const site = process.env.SITE_HOST?.toLowerCase();
  const app = process.env.APP_HOST?.toLowerCase();
  if (!site || !app) return NextResponse.next();
  const host = (req.headers.get('host') ?? '').toLowerCase();
  const { pathname, search } = req.nextUrl;
  const to = (h: string, path: string) => NextResponse.redirect(new URL(`${req.nextUrl.protocol}//${h}${path}${search}`));
  if (host === app) {
    if (pathname === '/') return to(app, '/login');
    if (under(pathname, SITE_ONLY)) return to(site, pathname);
  } else if (host === site) {
    if (under(pathname, APP_ONLY)) return to(app, pathname);
  }
  return NextResponse.next();
}

export const config = { matcher: ['/((?!_next/|api/|favicon|.*\\.[a-z0-9]+$).*)', '/robots.txt', '/sitemap.xml'] };
