/**
 * UBOS Calling: the owner's own CallerDesk (partner) account, shared out to customers from the Platform Console. Each
 * customer gets its own number(s) and, if the owner wants, a monthly limit of talk minutes.
 */
export const MANAGED_CALLING = 'ubos_calling'; // Call.provider of these calls
export const MANAGED_CALLING_NAME = 'UBOS Calling';
export const MAX_MANAGED_NUMBERS = 20;

/** The same phone number however it is written (0120-4567890, +91 1204567890, 1204567890), or null when it is not one. */
export function numberKey(input: string | null | undefined): string | null {
  let d = (input ?? '').replace(/\D/g, '');
  if (d.startsWith('0091')) d = d.slice(4);
  else if (d.startsWith('91') && d.length >= 12) d = d.slice(2);
  d = d.replace(/^0+/, '');
  return d.length >= 8 && d.length <= 13 ? d : null;
}

/** Start of the current month in India: monthly minutes start again then. */
export function istMonthStart(now = new Date()): Date {
  const ist = new Date(now.getTime() + 19_800_000);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1) - 19_800_000);
}

/** Every started minute counts, the way calling providers bill. */
export const callMinutes = (talkSec: number) => (talkSec > 0 ? Math.ceil(talkSec / 60) : 0);

/** True when a monthly limit is set and used up (null = no limit). */
export const minutesUsedUp = (used: number, limit: number | null) => limit !== null && used >= limit;
