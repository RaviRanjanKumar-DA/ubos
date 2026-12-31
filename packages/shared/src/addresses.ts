/**
 * Which address each part of UBOS opens on (8.48): the website (ubos.in), the app and the customers' portal
 * (app.ubos.in), the public pages customers make (pages.ubos.in) and the Platform Console (admin.ubos.in). Every part
 * without an address of its own stays on the website, so nothing changes until one is set.
 */
export interface Addresses { site: string; app: string; pages: string; admin: string | null }

const origin = (raw: string | null | undefined): string | null => {
  try { const u = new URL((raw ?? '').trim()); return /^https?:$/.test(u.protocol) ? u.origin : null; } catch { return null; }
};

export function addressesFrom(raw: { site?: string | null; app?: string | null; pages?: string | null; admin?: string | null }): Addresses {
  const site = origin(raw.site) ?? 'http://localhost:3030';
  return { site, app: origin(raw.app) ?? site, pages: origin(raw.pages) ?? site, admin: origin(raw.admin) };
}

/** Pages whose words and pictures a customer writes for the public. Kept off the app's address: one bad page must not get the app flagged. */
const PAGES = ['/w', '/s', '/lp', '/f', '/e', '/b', '/g', '/jobs', '/join', '/pay', '/help', '/chat', '/survey', '/files'];
const APP = ['/app', '/login', '/oauth', '/print', '/counter', '/portal', '/partner', '/service-partner', '/sign', '/offer', '/certificate'];
/** Sign-up and buying stay on the website, so an ad and the sign-up it leads to are on one address. */
const SITE = ['/features', '/pricing', '/industries', '/legal', '/signup', '/buy', '/welcome', '/moved', '/sitemap.xml'];
const under = (path: string, roots: string[]) => roots.some((r) => path === r || path.startsWith(`${r}/`));

/** The page on the website that carries the chosen organization over to the app's address. */
export const MOVED = '/moved';

/**
 * Where a request belongs, when that is another address; null = answer it here. `search` starts with '?' or is empty.
 *
 * Old links keep working. The shop counter and the customers' portal are also answered on the website, because they keep
 * things on the device under that address: bills made without internet, the portal's sign-in and the installed app.
 */
export function moveTo(host: string, path: string, search: string, a: Addresses): string | null {
  const h = host.toLowerCase();
  const at = (o: string) => new URL(o).host === h;
  const onSite = at(a.site) || h === `www.${new URL(a.site).host}`;
  if (!onSite && !at(a.app) && !at(a.pages)) return null;
  const go = (o: string, p = path) => (at(o) || (o === a.site && onSite) ? null : `${o}${p}${search}`);

  if (under(path, ['/console'])) return a.admin ? `${a.admin}${path.slice('/console'.length) || '/'}${search}` : go(a.site);
  if (path === '/') return onSite ? null : at(a.app) ? `${a.app}/app/dashboard` : `${a.site}/`;
  if (under(path, SITE)) return go(a.site);
  if (under(path, PAGES)) return go(a.pages);
  if (!under(path, APP)) return null;
  if (onSite && a.app !== a.site) {
    if (under(path, ['/counter', '/portal']) || (under(path, ['/print']) && new URLSearchParams(search).has('portal'))) return null;
    if (path === '/login' || under(path, ['/app', '/print'])) return `${a.site}${MOVED}?to=${encodeURIComponent(path + search)}`;
  }
  return go(a.app);
}

/**
 * The next address for the /moved page: the asked page on the app's address, with the organization and business line
 * this browser had chosen (the sign-in itself is a cookie on the API's address and needs no moving). `moved` tells the app
 * to prefer the organization it already has; `fresh` (just signed up) leaves that out.
 */
export function movedTarget(to: string | null, had: { tenant: string; workspaceId: string | null } | null, lastOrg: string, a: Addresses, fresh = false): string {
  if (!to || !/^\/(app|print|login)(?=[/?]|$)[^\\]*$/.test(to)) return `${a.app}/login`;
  if (to.startsWith('/login')) return `${a.app}${to}${lastOrg && !/[?&]org=/.test(to) ? `${to.includes('?') ? '&' : '?'}org=${encodeURIComponent(lastOrg)}` : ''}`;
  if (!had) return `${a.app}${to}`;
  const q = new URLSearchParams({ org: had.tenant, to, ...(fresh ? {} : { moved: '1' }), ...(had.workspaceId ? { ws: had.workspaceId } : {}) });
  return `${a.app}/login/callback?${q}`;
}
