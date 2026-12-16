/** Web helpers for the self-hosted edition (slice 7.7). Rules live in @ubos/shared/selfhost. */
import { LICENCE_GRACE_DAYS, LICENCE_LIMITS, type LicenceState } from '@ubos/shared';
import type { Tone } from '@/components/ui';

export { LICENCE_GRACE_DAYS, LICENCE_LIMITS };
export const STATE_TONE: Record<LicenceState, Tone> = { active: 'ok', grace: 'warn', expired: 'bad', invalid: 'bad', missing: 'grey' };

export interface SelfHostStatus {
  install: {
    selfHosted: boolean; version: string; state: LicenceState; stateText: string; error: string | null;
    licence: { id: string; customer: string; maxOrgs: number; maxUsers: number; expiresAt: string } | null;
    used: { users: number; orgs: number };
    update: { latest: string; available: boolean; checkedAt: string } | null;
  };
  issuer: { keyId: string; publicKey: string } | null;
  licences: IssuedLicence[];
}
export interface IssuedLicence { id: string; customer: string; email: string | null; note: string | null; maxOrgs: number; maxUsers: number; issuedAt: string; expiresAt: string; revokedAt: string | null }

export const day = (d: string) => new Date(d).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium' });
/** Usage as "12 of 50" with a share for a progress bar. */
export const usage = (used: number, max: number) => ({ text: `${used} of ${max}`, pct: max ? Math.min(100, Math.round((used / max) * 100)) : 0 });
/** Default end date for a new licence: one year from today, as yyyy-mm-dd. */
export const inOneYear = (now = new Date()) => new Date(now.getTime() + 365 * 86_400_000).toISOString().slice(0, 10);
