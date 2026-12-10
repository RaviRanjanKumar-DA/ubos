// Customer portal: customers sign in with a one-time code or a magic link and see their own invoices, receipts,
// tickets, course/software access and documents. Shared so the API, the web app and the tests agree.
import { normalizeMobile } from './phone';

export const PORTAL = {
  codeMinutes: 10,        // a sign-in code or link works this long
  maxAttempts: 5,         // wrong codes before the code stops working
  sessionDays: 30,        // a signed-in device stays signed in this long without use
  docMaxBytes: 10 * 1024 * 1024,
} as const;

export interface PortalBranding { title: string; welcome: string | null; brandColor: string; supportEmail: string | null; supportPhone: string | null }
export const PORTAL_DEFAULT_COLOR = '#5b3fd6';

/** What a customer typed to sign in: an email address or an Indian/international mobile number. */
export function portalIdentifier(input: string): { kind: 'email'; value: string } | { kind: 'mobile'; value: string } | null {
  const v = (input ?? '').trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) && v.length <= 160) return { kind: 'email', value: v.toLowerCase() };
  if (/[a-z@]/i.test(v)) return null;
  const m = normalizeMobile(v);
  return m ? { kind: 'mobile', value: m } : null;
}

/** Documents shared in the portal: PDF and pictures only, told apart by their first bytes. */
export function portalDocType(b: Uint8Array): 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp' | null {
  const at = (i: number, bytes: number[]) => bytes.every((x, j) => b[i + j] === x);
  if (b.length > 4 && at(0, [0x25, 0x50, 0x44, 0x46])) return 'application/pdf';
  if (b.length > 3 && at(0, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (b.length > 8 && at(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (b.length > 12 && at(0, [0x52, 0x49, 0x46, 0x46]) && at(8, [0x57, 0x45, 0x42, 0x50])) return 'image/webp';
  return null;
}

/** A brand colour the portal can use: a 6-digit hex colour, otherwise the default. */
export const portalColor = (c: string | null | undefined) => (c && /^#[0-9a-f]{6}$/i.test(c) ? c.toLowerCase() : PORTAL_DEFAULT_COLOR);

/** A safe file name for a download header and the document list. */
export const safeDocName = (name: string) => (name ?? '').replace(/[\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'document';
