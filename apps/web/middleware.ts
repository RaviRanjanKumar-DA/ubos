import { NextResponse, type NextRequest } from 'next/server';
import { cleanHost, isOwnHost, moveTo } from '@ubos/shared';
import { ADDRESSES } from './lib/addresses';

const under = (path: string, roots: string[]) => roots.some((r) => path === r || path.startsWith(r + '/'));

/**
 * Customers' own domains (8.9), on when NEXT_PUBLIC_SITE_URL is a real address. Every address of such a domain shows the
 * customer's website or landing page and nothing else: UBOS sign-in and the app never open there.
 */
const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || '';
const OUR_HOSTS = [ADDRESSES.site, ADDRESSES.app, ADDRESSES.pages, ADDRESSES.admin].flatMap((o) => (o ? [new URL(o).host] : []));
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

/**
 * One address per part of UBOS (8.48, rules in packages/shared/src/addresses.ts): old links move on, each address shows
 * only its own pages. The moves are temporary redirects, so an address can be taken back without browsers remembering.
 */
export function middleware(req: NextRequest) {
  const own = customerDomain(req);
  if (own) return own;
  const host = (req.headers.get('host') ?? '').toLowerCase(), to = moveTo(host, req.nextUrl.pathname, req.nextUrl.search, ADDRESSES);
  if (to) return NextResponse.redirect(to);
  const res = NextResponse.next();
  // The app and the portals are nobody's search result.
  if (ADDRESSES.app !== ADDRESSES.site && host === new URL(ADDRESSES.app).host) res.headers.set('X-Robots-Tag', 'noindex, nofollow');
  return res;
}

export const config = { matcher: ['/((?!_next/|api/|favicon|.*\\.[a-z0-9]+$).*)', '/robots.txt', '/sitemap.xml'] };
