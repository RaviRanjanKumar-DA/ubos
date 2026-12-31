import { addressesFrom } from '@ubos/shared';

/** Where each part of UBOS is open (fixed at build time; rules in packages/shared/src/addresses.ts). */
export const ADDRESSES = addressesFrom({
  site: process.env.NEXT_PUBLIC_SITE_URL, app: process.env.NEXT_PUBLIC_APP_URL,
  pages: process.env.NEXT_PUBLIC_PAGES_URL, admin: process.env.NEXT_PUBLIC_ADMIN_URL,
});

/** Full address of a public page that a customer made ('/b/acme-demo'). */
export const pagesUrl = (path: string) => `${ADDRESSES.pages}${path}`;
