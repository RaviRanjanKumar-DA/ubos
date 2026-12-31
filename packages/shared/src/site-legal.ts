/**
 * Who stands behind the website: shown on the legal pages (terms, privacy, refunds) and under "Contact our team".
 * The owner writes it in the Platform Console (Settings → Legal pages). Nothing is public until `show` is on.
 */
export interface SiteLegal { name: string; address: string; email: string; phone: string; city: string; grievance: string }
export interface SiteLegalSetting extends SiteLegal { show: boolean }

export const LEGAL_LIMITS: Record<keyof SiteLegal, number> = { name: 160, address: 500, email: 160, phone: 20, city: 80, grievance: 120 };
export const LEGAL_KEYS = Object.keys(LEGAL_LIMITS) as (keyof SiteLegal)[];
/** What the pages cannot do without. */
export const LEGAL_NEEDED: Partial<Record<keyof SiteLegal, string>> = {
  name: 'Legal name', address: 'Registered address', email: 'Contact email', city: 'City of the courts', grievance: 'Grievance officer',
};

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** Reads whatever is stored into complete, one-line texts. */
export function cleanLegal(raw: unknown): SiteLegalSetting {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const v = Object.fromEntries(LEGAL_KEYS.map((k) => [k, text(o[k], LEGAL_LIMITS[k])])) as unknown as SiteLegal;
  return { ...v, show: o.show === true };
}
/** The names of the fields that still have to be filled in before the pages can show them. */
export const legalMissing = (l: SiteLegal): string[] => LEGAL_KEYS.filter((k) => LEGAL_NEEDED[k] && !l[k]).map((k) => LEGAL_NEEDED[k]!);
/** What everybody may see: the details once they are complete and switched on, otherwise nothing. */
export function publicLegal(raw: unknown): SiteLegal | null {
  const { show, ...l } = cleanLegal(raw);
  return show && !legalMissing(l).length ? l : null;
}
