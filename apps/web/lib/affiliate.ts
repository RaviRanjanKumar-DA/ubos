import { AFFILIATE, affiliateOrg, cleanRef } from '@ubos/shared';
import { API_URL } from './api';

/**
 * Affiliate links (8.5) on public pages: a page opened with ?ref=<code> tells the server once (a visit) and remembers
 * the code on this device for as long as the organization allows. The last link opened counts.
 */
const KEY = (org: string) => `ubos.ref.${org.toLowerCase()}`;
interface Saved { ref: string; until: number; seen: string[] }
const read = (org: string): Saved | null => { try { const s = JSON.parse(localStorage.getItem(KEY(org)) ?? 'null') as Saved | null; return s && s.until > Date.now() && cleanRef(s.ref) ? s : null; } catch { return null; } };
/** Code used in this tab when the browser keeps nothing (private window, or before the server has answered). */
let current: { org: string; ref: string } | null = null;

export function noteAffiliateLink() {
  const page = location.pathname.replace(/\/+$/, '');
  const org = affiliateOrg(page);
  const ref = cleanRef(new URLSearchParams(location.search).get('ref'));
  if (!org || !ref) return;
  current = { org, ref };
  const old = read(org);
  const seen = old?.ref === ref ? old.seen : [];
  if (seen.includes(page)) return; // the same person opening the page again is not a new visit
  fetch(`${API_URL}/public/affiliate/${encodeURIComponent(org)}/visit`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ref, page: page.slice(0, 200) }) })
    .then((r) => (r.ok ? r.json() : { days: 0 })).then(({ days }: { days: number }) => {
      if (!(days > 0)) return;
      localStorage.setItem(KEY(org), JSON.stringify({ ref, until: Date.now() + Math.min(days, AFFILIATE.maxLinkDays) * 86_400_000, seen: [...seen, page].slice(-50) } satisfies Saved));
    }).catch(() => undefined);
}

/** The extra form field naming the link this visitor came through, if any. */
export function affiliateRef(): { _ref?: string } {
  const org = affiliateOrg(location.pathname.replace(/\/+$/, ''));
  const ref = org ? (current?.org === org ? current.ref : read(org)?.ref) : null;
  return ref ? { _ref: ref } : {};
}
