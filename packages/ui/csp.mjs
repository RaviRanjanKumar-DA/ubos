/**
 * Content-Security-Policy for the UBOS web app and the Platform Console (toolkit point 13).
 * Plain ESM so both next.config.mjs files can import it at build time; unit tested in csp.test.mjs.
 *
 * What it allows, and why:
 * - script-src: our own files, the API (website tracking script, chat button) and Cloudflare Turnstile (spam check on
 *   public forms). 'unsafe-inline' stays because Next.js writes small inline scripts into statically built pages and a
 *   per-request nonce would turn every cached page into a slow server-rendered one. The rest of the policy is what
 *   limits an injected script: it can't load code from, send data to, or submit forms to any other site.
 * - connect-src: only our own site and the API (plus Turnstile) — the main block on data being sent elsewhere.
 * - img/media/frame: https only (customer logos, course videos on YouTube/Vimeo, marketplace apps in a sandboxed frame).
 * - object-src 'none', base-uri 'self', form-action 'self': no plugins, no <base> hijack, no forms posting elsewhere.
 * - frame-ancestors is set per route by the caller (app pages: none, website: self, public forms: any site).
 */

const TURNSTILE = 'https://challenges.cloudflare.com';

/** The origin (scheme://host[:port]) of a URL, or null for an empty / bad value. */
export function originOf(url) {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.origin : null;
  } catch {
    return null;
  }
}

/**
 * Builds the policy string.
 * @param {{ apiUrl?: string, extraOrigins?: (string|undefined)[], frameAncestors?: string, reportUri?: string, extraSources?: Record<string, string[]> }} o
 * extraSources adds addresses to single directives (Google Tag Manager on the marketing pages, google-tag.mjs).
 */
export function contentSecurityPolicy(o = {}) {
  const api = originOf(o.apiUrl);
  const extra = (o.extraOrigins ?? []).map(originOf).filter(Boolean);
  const remote = [...new Set([api, ...extra].filter(Boolean))];
  const list = (...items) => [...new Set(items.flat().filter(Boolean))].join(' ');
  const d = {
    'default-src': "'self'",
    'script-src': list("'self'", "'unsafe-inline'", remote, TURNSTILE),
    'style-src': "'self' 'unsafe-inline'",
    'img-src': "'self' data: blob: https:",
    'font-src': "'self' data:",
    'connect-src': list("'self'", remote, TURNSTILE),
    'media-src': "'self' blob: https:",
    'frame-src': "'self' https:",
    'worker-src': "'self' blob:",
    'manifest-src': "'self'",
    'object-src': "'none'",
    'base-uri': "'self'",
    'form-action': "'self'",
    'frame-ancestors': o.frameAncestors ?? "'none'",
  };
  for (const [k, v] of Object.entries(o.extraSources ?? {})) {
    if (!d[k]) throw new Error(`Unknown CSP directive: ${k}`);
    d[k] = list(d[k].split(' '), v);
  }
  const parts = Object.entries(d).map(([k, v]) => `${k} ${v}`);
  // Only over HTTPS: on a plain-http test address it would break every request.
  if (api?.startsWith('https:')) parts.push('upgrade-insecure-requests');
  if (o.reportUri) parts.push(`report-uri ${o.reportUri}`);
  return parts.join('; ');
}

/** Where browsers send CSP violation reports: the API's public endpoint (logged, rate limited). */
export function cspReportUri(apiUrl) {
  const api = originOf(apiUrl);
  return api ? `${api}/public/csp-report` : undefined;
}
