import { NextResponse, type NextRequest } from 'next/server';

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

export function middleware(req: NextRequest) {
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

export const config = { matcher: ['/((?!_next/|api/|favicon|.*\\.[a-z0-9]+$).*)'] };
