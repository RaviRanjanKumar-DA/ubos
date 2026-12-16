/**
 * Where console links go. The console runs as its own app (admin.ubos.in, paths start at /) and, until that
 * address is live, also inside the website under /console. Links follow whichever address the page is open on.
 * Invoices print on the website (its print view knows the console session too); organization sign-in is there as well.
 */
const WEB_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3030').replace(/\/+$/, '');

/** '' on the console's own address, '/console' when shown inside the website. */
export function consoleBase() {
  return typeof window !== 'undefined' && /^\/console(\/|$)/.test(window.location.pathname) ? '/console' : '';
}

/** A console page: consolePath('/login') → '/login' or '/console/login'. */
export const consolePath = (path: string) => `${consoleBase()}${path === '/' && consoleBase() ? '' : path}`;

/** A website page: same-site path inside the website, full address from the console's own address. */
export const webPath = (path: string) => (consoleBase() ? path : `${WEB_URL}${path}`);

/** The printable tax invoice for a UBOS invoice. */
export const invoiceUrl = (id: string) => webPath(`/print/ubos-invoice/${encodeURIComponent(id)}?console=1`);
