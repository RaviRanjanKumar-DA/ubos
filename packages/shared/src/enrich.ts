// Visitor tracking and company enrichment: which website a page view belongs to, how visits are counted, and what
// can be learned about a customer's company from an email address or a GSTIN without any paid service.
import { GST_STATES, validGstin } from './gst';

export const TRACK = {
  visitGapMs: 30 * 60 * 1000, // a page view more than 30 minutes after the last one starts a new visit
  maxDomains: 10,
  maxJourney: 200, // page views kept per visitor
  maxUrl: 500,
  maxTitle: 200,
} as const;

/** Mail services anyone can sign up to: an address there says nothing about the person's company. */
export const FREE_MAIL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.in', 'yahoo.in', 'ymail.com', 'rocketmail.com', 'hotmail.com', 'hotmail.co.in', 'outlook.com', 'outlook.in',
  'live.com', 'live.in', 'msn.com', 'icloud.com', 'me.com', 'mac.com', 'aol.com', 'protonmail.com', 'proton.me', 'zoho.com', 'zohomail.in', 'zohomail.com',
  'rediffmail.com', 'rediff.com', 'gmx.com', 'gmx.net', 'mail.com', 'yandex.com', 'yandex.ru', 'tutanota.com', 'hey.com', 'fastmail.com', 'inbox.com', 'sify.com', 'indiatimes.com',
]);

/** The domain of an email address, lower case, or null. */
export function emailDomain(email: string | null | undefined) {
  const m = /^[^@\s]+@([a-z0-9.-]+\.[a-z]{2,})$/i.exec(String(email ?? '').trim());
  return m ? m[1].toLowerCase().replace(/^www\./, '') : null;
}

/** A plain host name from a website address or domain ("https://www.acme.co.in/about" → "acme.co.in"). */
export function cleanDomain(value: string | null | undefined) {
  let v = String(value ?? '').trim().toLowerCase();
  if (!v) return null;
  v = v.replace(/^[a-z]+:\/\//, '').split(/[/?#]/)[0].replace(/:\d+$/, '').replace(/^www\./, '');
  if (v === 'localhost') return v; // a site being tested on this computer
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(v) && v.length <= 253 ? v : null;
}

const SUFFIXES = ['co.in', 'net.in', 'org.in', 'firm.in', 'gen.in', 'ind.in', 'co.uk', 'com.au', 'co.nz', 'com.sg'];

/** A readable company name guessed from a business domain ("sharma-traders.co.in" → "Sharma Traders"); null for free mail. */
export function companyFromDomain(domain: string | null | undefined) {
  const d = cleanDomain(domain);
  if (!d || FREE_MAIL_DOMAINS.has(d)) return null;
  const suffix = SUFFIXES.find((s) => d.endsWith(`.${s}`));
  const rest = suffix ? d.slice(0, -suffix.length - 1) : d.slice(0, d.lastIndexOf('.'));
  const name = rest.split('.').pop() ?? '';
  if (!name || name.length < 2) return null;
  return name.split(/[-_]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
}

/** What a business email tells us: its domain and a company name guess. Free mail gives nothing. */
export function companyFromEmail(email: string | null | undefined) {
  const domain = emailDomain(email);
  if (!domain || FREE_MAIL_DOMAINS.has(domain)) return null;
  const company = companyFromDomain(domain);
  return company ? { domain, company } : null;
}

const PAN_HOLDER: Record<string, string> = {
  P: 'Individual / proprietor', C: 'Company', H: 'Hindu undivided family', F: 'Firm / LLP', A: 'Association of persons', T: 'Trust',
  B: 'Body of individuals', L: 'Local authority', J: 'Artificial juridical person', G: 'Government', E: 'LLP', K: 'Krish (cooperative)',
};

/** What a GSTIN says on its face: state, PAN, kind of holder. Valid only when the check digit matches. */
export function parseGstin(value: string | null | undefined) {
  const g = String(value ?? '').trim().toUpperCase();
  if (!validGstin(g)) return { valid: false as const, gstin: g };
  const pan = g.slice(2, 12);
  return { valid: true as const, gstin: g, stateCode: g.slice(0, 2), state: GST_STATES[g.slice(0, 2)], pan, holderType: PAN_HOLDER[pan[3]] ?? 'Other', registrationNo: g[12] };
}

const KEEP_PARAMS = /^(utm_[a-z]+|gclid|gbraid|wbraid|fbclid|msclkid)$/;

/** A page address without fragments or personal query values: only campaign tags are kept. */
export function cleanUrl(value: string | null | undefined) {
  try {
    const u = new URL(String(value ?? ''));
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    const kept = new URLSearchParams();
    u.searchParams.forEach((v, k) => { if (KEEP_PARAMS.test(k.toLowerCase())) kept.set(k.toLowerCase(), v.slice(0, 200)); });
    const q = kept.toString();
    return `${u.protocol}//${u.host.toLowerCase()}${u.pathname}${q ? `?${q}` : ''}`.slice(0, TRACK.maxUrl);
  } catch {
    return null;
  }
}

/** True when the page's host is one of the site's domains or a subdomain of one. */
export function hostAllowed(host: string | null | undefined, domains: string[]) {
  const h = cleanDomain(host);
  if (!h) return false;
  return domains.some((d) => { const c = cleanDomain(d); return !!c && (h === c || h.endsWith(`.${c}`)); });
}

/** Whether a page view at `at` starts a new visit after the last one at `last`. */
export function isNewVisit(last: Date | null | undefined, at: Date, gapMs: number = TRACK.visitGapMs) {
  return !last || at.getTime() - last.getTime() > gapMs;
}

/** Visitor ids made by the tracking script: 16 to 64 letters, digits, dashes. */
export function validVisitorId(v: unknown): v is string {
  return typeof v === 'string' && /^[A-Za-z0-9-]{16,64}$/.test(v);
}
