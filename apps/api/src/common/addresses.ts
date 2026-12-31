import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { addressesFrom, type Addresses } from '@ubos/shared';

/**
 * The addresses of UBOS's parts, for links in mails, copy buttons and redirects (rules: packages/shared/src/addresses.ts).
 * The website is the first entry of WEB_ORIGIN. The others come from APP_URL, PAGES_URL and ADMIN_URL, or else from the
 * addresses.json that the server package carries, so the website build and the API always agree.
 */
const env = process.env;
let shipped: Record<string, string> | null = null;
function fromPackage(): Record<string, string> {
  for (let dir = typeof __dirname === 'string' ? __dirname : process.cwd(), i = 0; !shipped && i < 5; dir = join(dir, '..'), i++) {
    try { shipped = JSON.parse(readFileSync(join(dir, 'addresses.json'), 'utf8')) as Record<string, string>; } catch { /* not here */ }
  }
  return (shipped ??= {});
}
/** WEB_ORIGIN as a list, the website first. */
export const webOrigins = () => (env.WEB_ORIGIN ?? 'http://localhost:3030').split(',').map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean);

export function addresses(): Addresses {
  const p = fromPackage();
  return addressesFrom({ site: webOrigins()[0], app: env.APP_URL || p.app, pages: env.PAGES_URL || p.pages, admin: env.ADMIN_URL || p.admin });
}

/** The public website. */
export const siteBase = () => addresses().site;
/** The signed-in app, sign-in and the portals of customers and partners. */
export const appBase = () => addresses().app;
/** Public pages that customers make: forms, stores, websites, events, booking. */
export const pagesBase = () => addresses().pages;
export const consoleBase = () => addresses().admin ?? `${siteBase()}/console`;
/** Every address of ours that a browser may show. */
export const ownOrigins = () => { const a = addresses(); return [...new Set([...webOrigins(), a.app, a.pages, ...(a.admin ? [a.admin] : [])])]; };
/** The address of the public pages, when it is not also the website's or the app's. It may use the public API only. */
export const pagesOnlyOrigin = () => { const a = addresses(); return a.pages !== a.site && a.pages !== a.app && !webOrigins().includes(a.pages) ? a.pages : null; };
