import { CURRENCIES, formatMoney, toMinor } from '@ubos/shared';

/** ₹ amount from paise, Indian grouping. */
export const inr = (paise: number | null | undefined, digits = 0) =>
  `${(paise ?? 0) < 0 ? '-' : ''}₹${(Math.abs(paise ?? 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: 2 })}`;

/** A price as shops write it: ₹500, but ₹499.90 and not ₹499.9. */
export const priceInr = (paise: number) => inr(paise, paise % 100 ? 2 : 0);

/** Paise from a rupee amount typed by the user (empty → null). */
export const toPaise = (rupees: string | number) => {
  const n = Number(rupees);
  return Number.isFinite(n) && String(rupees).trim() !== '' ? Math.round(n * 100) : null;
};

export const QUOTE_STATUS: Record<string, { label: string; tone: string }> = {
  draft: { label: 'Draft', tone: 'grey' },
  pending_approval: { label: 'Waiting for approval', tone: 'warn' },
  approved: { label: 'Approved — ready to send', tone: '' },
  sent: { label: 'Sent', tone: '' },
  accepted: { label: 'Accepted', tone: 'ok' },
  rejected: { label: 'Declined', tone: 'bad' },
};

/** 6.5: an amount in any currency ("$1,250.00", "₹12,500"). Rupees drop paise when whole, like inr(). */
export const money = (minor: number | null | undefined, currency = 'INR') =>
  currency === 'INR' ? inr(minor) : formatMoney(minor ?? 0, currency);
/** Typed amount → minor units in that currency (empty → null). */
export const toAmount = (value: string | number, currency = 'INR') => toMinor(value, currency);
/** Minor units → the number to show in an input ("12.5"). */
export const amountText = (minor: number, currency = 'INR') => String(minor / 10 ** (CURRENCIES[currency]?.minor ?? 2));

export interface CurrencyInfo { base: string; enabled: string[]; canManage: boolean; feed: boolean; all: { code: string; name: string; symbol: string; minor: number }[]; rates: { currency: string; rate: number; effectiveOn: string; source: string }[] }
