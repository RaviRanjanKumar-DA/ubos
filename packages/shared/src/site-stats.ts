/**
 * Visitor stats for the UBOS website itself (ubos.in), shown on the owner panel Dashboard. First-party and
 * cookie-free: the browser sends only the page path, the other website that sent the visitor and campaign tags.
 * The API turns the address + browser into a visitor id that changes every day and cannot be turned back (see
 * apps/api/src/platform/site-stats.ts). Pure functions here, so the API, the console and the tests agree.
 */
import { salesSource } from './sales-leads';
import type { Attribution } from './attribution';

export const SITE_STATS = { maxDays: 365, keepDays: 400, maxPath: 200 } as const;

/** Crawlers, link previews, uptime checks and headless browsers: not people, never counted. */
const BOT_RE = /bot|crawl|spider|slurp|preview|fetch|monitor|lighthouse|pagespeed|headless|phantom|puppeteer|playwright|selenium|python|curl|wget|httpclient|java\/|go-http|axios|node-fetch|postman|insomnia|facebookexternalhit|whatsapp|telegram|discord|skype|embedly|bitlybot|pingdom|uptime|statuscake|datadog|newrelic|semrush|ahrefs|mj12|dotbot|petal|yandex|baidu|bytespider|gptbot|claude|anthropic|perplexity|ccbot/i;
export function isBotAgent(ua: string | null | undefined): boolean {
  if (!ua || ua.length < 20 || ua.length > 600) return true;
  return BOT_RE.test(ua);
}

export type SiteDevice = 'mobile' | 'tablet' | 'desktop';
export function deviceOf(ua: string | null | undefined): SiteDevice {
  const u = ua ?? '';
  if (/iPad|Tablet|PlayBook|Silk|(Android(?!.*Mobile))/i.test(u)) return 'tablet';
  if (/Mobi|iPhone|iPod|Android|Opera Mini|IEMobile/i.test(u)) return 'mobile';
  return 'desktop';
}

/**
 * Only the page path is kept: no query string or #fragment (they can carry emails, tokens or codes), lower-case,
 * no trailing slash, and ids or codes in the path squashed so one page is one row ("/f/acme/demo" stays, a
 * 20-character token becomes ":id").
 */
export function cleanSitePath(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.startsWith('/') || raw.startsWith('//') || raw.length > 2000) return null;
  let p = raw.split(/[?#]/)[0];
  try { p = decodeURIComponent(p); } catch { return null; }
  if (/[\u0000-\u001f<>"'`\\]/.test(p)) return null;
  p = p.toLowerCase().replace(/\/{2,}/g, '/');
  p = p.split('/').map((seg) => (/^[0-9a-f-]{16,}$/.test(seg) || /^[a-z0-9_-]{24,}$/.test(seg) || /@/.test(seg) || /^\d{5,}$/.test(seg) ? ':id' : seg)).join('/');
  if (p.length > 1) p = p.replace(/\/$/, '');
  return p.slice(0, SITE_STATS.maxPath) || '/';
}

/** The other website that sent the visitor, as a bare host ("google.com"), or null for direct / the site itself. */
export function referrerHost(raw: unknown, ownHosts: string[]): string | null {
  if (typeof raw !== 'string' || !raw || raw.length > 2000) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    if (!/^[a-z0-9.-]{1,253}$/.test(host)) return null;
    if (ownHosts.some((h) => host === h || host.endsWith(`.${h}`))) return null;
    return host;
  } catch { return null; }
}

const TAG = (v: unknown, max = 100) => (typeof v === 'string' && v.trim() ? v.replace(/[\u0000-\u001f<>"'`\\]/g, '').trim().slice(0, max) : undefined);

export interface SiteHitInput { path: string; referrer: string | null; source: string; campaign: string | null; landing: boolean }

/**
 * Reads what the website's beacon sent: { p: path, r: referrer, l: 1 on the first page of a visit, utm_*, gclid, fbclid }.
 * Returns null for anything malformed. The source in words ("Google Ads", "Search (SEO)", "linkedin.com", "Direct")
 * is worked out only for the first page of a visit; later pages of the same visit say "Internal".
 */
export function parseSiteHit(raw: unknown, ownHosts: string[]): SiteHitInput | null {
  let b: Record<string, unknown>;
  try { b = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Record<string, unknown>; } catch { return null; }
  if (!b || typeof b !== 'object' || Array.isArray(b)) return null;
  const path = cleanSitePath(b.p);
  if (!path) return null;
  const landing = b.l === 1 || b.l === true;
  const ref = landing ? referrerHost(b.r, ownHosts) : null;
  const a: Attribution = {};
  if (landing) {
    for (const k of ['utm_source', 'utm_medium', 'utm_campaign'] as const) { const v = TAG(b[k]); if (v) a[k] = v; }
    for (const k of ['gclid', 'fbclid'] as const) if (TAG(b[k], 200)) a[k] = '1'; // only whether it was there
    if (ref) a.referrer = `https://${ref}/`;
  }
  return { path, referrer: ref, source: landing ? salesSource(a) : 'Internal', campaign: a.utm_campaign ?? null, landing };
}

/** "2026-12-01" … "2026-12-30": every IST day in the range, so days with no visitors still show as 0. */
export function dayList(from: string, to: string): string[] {
  const out: string[] = [];
  const end = Date.parse(`${to}T00:00:00Z`);
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= end && out.length <= SITE_STATS.maxDays + 1; t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

/** Share of a in b as a percentage with one decimal, 0 when b is 0. */
export const pctOf = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : 0);

export interface SiteFunnelStep { key: 'visitors' | 'started' | 'orgs' | 'paid'; label: string; count: number; pctOfPrev: number; pctOfFirst: number }
/** Website funnel: unique visitors → asked for a sign-up code → created the organization (trial) → paid. */
export function siteFunnel(c: { visitors: number; started: number; orgs: number; paid: number }): SiteFunnelStep[] {
  const steps: [SiteFunnelStep['key'], string, number][] = [
    ['visitors', 'Visitors', c.visitors], ['started', 'Started sign-up', c.started], ['orgs', 'Started a trial', c.orgs], ['paid', 'Paid', c.paid],
  ];
  return steps.map(([key, label, count], i) => ({ key, label, count, pctOfPrev: i ? pctOf(count, steps[i - 1][2]) : 100, pctOfFirst: i ? pctOf(count, steps[0][2]) : 100 }));
}
