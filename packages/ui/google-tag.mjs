/**
 * Google Tag Manager on the public website: which container, which pages, and what the Content-Security-Policy must
 * allow for it. Plain ESM because apps/web/next.config.mjs (headers) and the GoogleTag component share it.
 *
 * A tag container can run any script its owner publishes, so it only goes on the marketing pages. Pages where people
 * type a password or see business data (sign-in, sign-up, buy, /app, /console, portals, customers' own public pages,
 * print views) never load it, and their policy blocks it. /welcome is where a sign-up or first purchase ends: it tells
 * the tag that this happened, without who it was. A new page is untagged until it is listed here.
 */

/** Marketing pages, as Next.js header sources. '/x/:path*' covers /x and everything below it. */
export const TAG_PAGES = ['/', '/pricing', '/features/:path*', '/industries/:path*', '/legal/:path*', '/welcome'];

/** The container id if it looks like one (GTM-XXXXXXX), otherwise null, so a wrong setting loads nothing. */
export function gtmId(raw) {
  const id = (raw ?? '').trim();
  return /^GTM-[A-Z0-9]{4,12}$/.test(id) ? id : null;
}

/** True for the marketing pages in TAG_PAGES. */
export function isTagPage(path) {
  return TAG_PAGES.some((p) => {
    const base = p.replace('/:path*', '');
    return path === base || (base !== p && path.startsWith(`${base}/`));
  });
}

/**
 * Extra policy sources for Tag Manager, its Preview mode and Google Analytics 4, from Google's list:
 * https://developers.google.com/tag-platform/security/guides/csp
 * Other tags (Google Ads, Meta Pixel, ...) need their own addresses added here first.
 */
export const TAG_CSP = {
  'script-src': ['https://www.googletagmanager.com', 'https://tagmanager.google.com'],
  'connect-src': ['https://www.googletagmanager.com', 'https://*.google-analytics.com', 'https://*.analytics.google.com', 'https://analytics.google.com', 'https://www.google.com'],
  'style-src': ['https://www.googletagmanager.com', 'https://tagmanager.google.com', 'https://fonts.googleapis.com'],
  'font-src': ['https://fonts.gstatic.com'],
};
