/**
 * Slice 7.7: self-hosted UBOS. A self-hosted install carries a licence signed by the UBOS owner (Ed25519, checked
 * offline: nothing about the customer's data ever leaves their server). Pure rules here; signing lives in the API.
 */
export const LICENCE_PREFIX = 'UBOS1';
/** Days a self-hosted install keeps working normally after its licence ends. */
export const LICENCE_GRACE_DAYS = 14;
export const LICENCE_LIMITS = { maxOrgs: { min: 1, max: 1000 }, maxUsers: { min: 1, max: 100_000 }, years: 5 } as const;

export interface LicencePayload {
  v: 1;
  id: string;          // licence id (uuid)
  customer: string;    // the licensee, as on the contract
  maxOrgs: number;
  maxUsers: number;    // active users across every organization on the install
  issuedAt: string;    // ISO date
  expiresAt: string;   // ISO date
}

/** Checks the shape of a decoded payload (the signature is checked separately). */
export function licenceProblems(p: unknown): string[] {
  const out: string[] = [];
  const o = p as Partial<LicencePayload> | null;
  if (!o || typeof o !== 'object') return ['not a licence'];
  if (o.v !== 1) out.push('unknown licence version');
  if (typeof o.id !== 'string' || !/^[0-9a-f-]{36}$/.test(o.id)) out.push('bad id');
  if (typeof o.customer !== 'string' || !o.customer.trim() || o.customer.length > 120) out.push('bad customer');
  const L = LICENCE_LIMITS;
  if (!Number.isInteger(o.maxOrgs) || o.maxOrgs! < L.maxOrgs.min || o.maxOrgs! > L.maxOrgs.max) out.push('bad organization limit');
  if (!Number.isInteger(o.maxUsers) || o.maxUsers! < L.maxUsers.min || o.maxUsers! > L.maxUsers.max) out.push('bad user limit');
  const iss = Date.parse(o.issuedAt ?? ''), exp = Date.parse(o.expiresAt ?? '');
  if (Number.isNaN(iss) || Number.isNaN(exp) || exp <= iss) out.push('bad dates');
  return out;
}

export type LicenceState = 'missing' | 'invalid' | 'active' | 'grace' | 'expired';
export const LICENCE_STATE_TEXT: Record<LicenceState, string> = {
  missing: 'No licence', invalid: 'Licence not valid', active: 'Active', grace: 'Ended, in grace period', expired: 'Ended',
};

/** Where a licence stands today. Grace: the install still works for LICENCE_GRACE_DAYS after the end date. */
export function licenceState(p: Pick<LicencePayload, 'expiresAt'> | null, now = new Date()): LicenceState {
  if (!p) return 'missing';
  const end = Date.parse(p.expiresAt);
  if (now.getTime() <= end) return 'active';
  return now.getTime() <= end + LICENCE_GRACE_DAYS * 86_400_000 ? 'grace' : 'expired';
}

/** Whether one more user / organization may be added under this licence. */
export function licenceAllows(kind: 'user' | 'org', state: LicenceState, p: Pick<LicencePayload, 'maxOrgs' | 'maxUsers'> | null, used: number) {
  if (!p || state === 'missing' || state === 'invalid' || state === 'expired') return false;
  return used < (kind === 'user' ? p.maxUsers : p.maxOrgs);
}
