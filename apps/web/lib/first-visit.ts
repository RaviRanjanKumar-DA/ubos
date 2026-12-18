/**
 * Where a visitor's first visit to the website came from (campaign tags, ad click ids, the other website that sent
 * them, the landing page), kept once in the browser's local storage and sent along when they start a trial, so the
 * owner panel can show "came from Google Ads" next to each sign-up. No personal data: addresses lose their query string.
 */
const KEY = 'ubos_fv';
const TAGS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'gclid', 'fbclid'] as const;
const bare = (u: string) => { try { const x = new URL(u); return `${x.origin}${x.pathname}`; } catch { return undefined; } };

export function rememberFirstVisit() {
  try {
    if (localStorage.getItem(KEY)) return;
    const q = new URLSearchParams(location.search);
    const fv: Record<string, string> = {};
    for (const k of TAGS) { const v = q.get(k); if (v) fv[k] = v.slice(0, 200); }
    const ref = document.referrer && new URL(document.referrer).host !== location.host ? bare(document.referrer) : undefined;
    if (ref) fv.referrer = ref;
    fv.landing_page = `${location.origin}${location.pathname}`;
    localStorage.setItem(KEY, JSON.stringify(fv));
  } catch { /* storage blocked: nothing to remember */ }
}

export function firstVisit(): Record<string, string> | undefined {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? 'null'); return v && typeof v === 'object' ? v : undefined; } catch { return undefined; }
}

let landed = false;
/**
 * One page view for the owner panel's website stats. Sent to the UBOS API without cookies (credentials: 'omit') as
 * text/plain, so no CORS pre-check is needed. Only the path is sent; the referrer and campaign tags only on the first
 * page of the visit. Nothing is sent when the browser asks not to be tracked (Do Not Track / Global Privacy Control).
 */
export function sendSiteHit(path: string) {
  const api = process.env.NEXT_PUBLIC_API_URL;
  if (!api || typeof window === 'undefined') return;
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  if (nav.doNotTrack === '1' || nav.globalPrivacyControl) return;
  const body: Record<string, string | number> = { p: path };
  if (!landed) {
    landed = true;
    body.l = 1;
    if (document.referrer) body.r = document.referrer;
    const q = new URLSearchParams(location.search);
    for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'gclid', 'fbclid']) { const v = q.get(k); if (v) body[k] = v.slice(0, 200); }
  }
  try {
    fetch(`${api.replace(/\/$/, '')}/public/track/site/hit`, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'text/plain' }, credentials: 'omit', keepalive: true, mode: 'cors' }).catch(() => undefined);
  } catch { /* offline or blocked: nothing to count */ }
}

/**
 * The workspace tracking script to load on the website, only if it is a UBOS tracking address on the UBOS API
 * (NEXT_PUBLIC_SITE_TRACKING_URL, set at build time: the address or the whole snippet from /app/tracking), so a wrong setting can never load someone else's script.
 */
export function trackingScriptUrl(raw: string | undefined, apiUrl: string | undefined): string | null {
  if (!raw || !apiUrl) return null;
  const pasted = raw.match(/src="([^"]+)"/)?.[1] ?? raw; // the whole <script src="…"> snippet works too
  try {
    const u = new URL(pasted.trim()), api = new URL(apiUrl);
    if (u.origin !== api.origin || !/^https?:$/.test(u.protocol) || u.search || u.hash) return null;
    return /^\/public\/track\/[a-z0-9-]{3,40}\/[A-Za-z0-9_-]{8,80}\/t\.js$/.test(u.pathname) ? u.toString() : null;
  } catch { return null; }
}
