/** Affiliate links (8.5): the code in a partner's link and the pages it can point to. */

export const AFFILIATE = { maxLinkDays: 180, codeLength: 7, daysShown: 30 } as const;
const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';

/** A new link code from random numbers between 0 and 1. */
export const newRefCode = (random: () => number) => Array.from({ length: AFFILIATE.codeLength }, () => LETTERS[Math.floor(random() * LETTERS.length)]).join('');
/** The code from a link or form field, or null when it cannot be one. */
export function cleanRef(raw: unknown): string | null {
  const c = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return c.length === AFFILIATE.codeLength && [...c].every((x) => LETTERS.includes(x)) ? c : null;
}

/** The first part of the address of each public page that can be shared: event, landing page, form, gallery, booking, chat, checkout. */
const PAGES = ['e', 'lp', 'f', 'g', 'b', 'chat', 'pay'];
/** The organization in the address of a shareable page (/e/<org>/<page>), or null for any other page. */
export function affiliateOrg(path: string): string | null {
  const [, kind, org, page, more] = path.split('/');
  return PAGES.includes(kind) && org && page && !more ? org : null;
}

export const withRef = (url: string, ref: string) => `${url}${url.includes('?') ? '&' : '?'}ref=${ref}`;

/** "10% of the sale + ₹500": how a partner is paid, in words. */
export function commissionWords(pct: number, flatPaise: number) {
  return [pct ? `${pct}% of the sale` : '', flatPaise ? `₹${(flatPaise / 100).toLocaleString('en-IN')} per sale` : ''].filter(Boolean).join(' + ');
}
