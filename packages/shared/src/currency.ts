// Multi-currency (6.5): quotes and price lists in other currencies, exchange rates stored as rupees per one unit,
// and every report in rupees. Amounts are whole minor units (paise, cents, fils...); yen has none.

export const BASE_CURRENCY = 'INR';

export const CURRENCIES: Record<string, { name: string; symbol: string; minor: number }> = {
  INR: { name: 'Indian rupee', symbol: '₹', minor: 2 },
  USD: { name: 'US dollar', symbol: '$', minor: 2 },
  EUR: { name: 'Euro', symbol: '€', minor: 2 },
  GBP: { name: 'British pound', symbol: '£', minor: 2 },
  AED: { name: 'UAE dirham', symbol: 'AED ', minor: 2 },
  SAR: { name: 'Saudi riyal', symbol: 'SAR ', minor: 2 },
  QAR: { name: 'Qatari riyal', symbol: 'QAR ', minor: 2 },
  KWD: { name: 'Kuwaiti dinar', symbol: 'KWD ', minor: 3 },
  OMR: { name: 'Omani rial', symbol: 'OMR ', minor: 3 },
  SGD: { name: 'Singapore dollar', symbol: 'S$', minor: 2 },
  AUD: { name: 'Australian dollar', symbol: 'A$', minor: 2 },
  CAD: { name: 'Canadian dollar', symbol: 'C$', minor: 2 },
  NZD: { name: 'New Zealand dollar', symbol: 'NZ$', minor: 2 },
  CHF: { name: 'Swiss franc', symbol: 'CHF ', minor: 2 },
  JPY: { name: 'Japanese yen', symbol: '¥', minor: 0 },
  CNY: { name: 'Chinese yuan', symbol: 'CN¥', minor: 2 },
  HKD: { name: 'Hong Kong dollar', symbol: 'HK$', minor: 2 },
  MYR: { name: 'Malaysian ringgit', symbol: 'RM ', minor: 2 },
  THB: { name: 'Thai baht', symbol: '฿', minor: 2 },
  ZAR: { name: 'South African rand', symbol: 'R ', minor: 2 },
  NPR: { name: 'Nepalese rupee', symbol: 'NPR ', minor: 2 },
  BDT: { name: 'Bangladeshi taka', symbol: '৳', minor: 2 },
  LKR: { name: 'Sri Lankan rupee', symbol: 'LKR ', minor: 2 },
};
export const CURRENCY_CODES = Object.keys(CURRENCIES);
export const isCurrency = (c: unknown): c is string => typeof c === 'string' && c in CURRENCIES;
export const MAX_RATE = 100_000; // rupees per unit (KWD is about 280)

const scale = (currency: string) => 10 ** (CURRENCIES[currency]?.minor ?? 2);

/** Rupee paise for an amount in a currency, at `rate` rupees per one unit. */
export function toInrPaise(amountMinor: number, currency: string, rate: number) {
  if (currency === BASE_CURRENCY) return Math.round(amountMinor);
  return Math.round((amountMinor / scale(currency)) * rate * 100);
}

/** An amount in a currency for rupee paise, at `rate` rupees per one unit (e.g. a product's MRP on a dollar quote). */
export function fromInrPaise(paise: number, currency: string, rate: number) {
  if (currency === BASE_CURRENCY) return Math.round(paise);
  if (!(rate > 0)) throw new Error('Exchange rate must be above zero');
  return Math.round((paise / 100 / rate) * scale(currency));
}

/** "$1,250.00", "₹12,500", "¥5,000". Rupees use Indian grouping. */
export function formatMoney(amountMinor: number | null | undefined, currency = BASE_CURRENCY, opts: { decimals?: boolean } = {}) {
  const c = CURRENCIES[currency] ?? { symbol: `${currency} `, minor: 2 };
  const v = (amountMinor ?? 0) / 10 ** c.minor;
  const digits = opts.decimals === false && currency === BASE_CURRENCY ? 0 : c.minor;
  const text = Math.abs(v).toLocaleString(currency === BASE_CURRENCY ? 'en-IN' : 'en-US', { minimumFractionDigits: digits, maximumFractionDigits: c.minor });
  return `${v < 0 ? '-' : ''}${c.symbol}${text}`;
}

/** Minor units from a typed amount ("1250.5" dollars → 125050 cents); null when it is not a number. */
export function toMinor(value: string | number, currency = BASE_CURRENCY) {
  const n = Number(value);
  return Number.isFinite(n) && String(value).trim() !== '' ? Math.round(n * scale(currency)) : null;
}

export function validRate(rate: unknown): rate is number {
  return typeof rate === 'number' && Number.isFinite(rate) && rate > 0 && rate <= MAX_RATE;
}

/** The rate in force on `day` (YYYY-MM-DD): the latest one dated on or before it. */
export function rateOn<T extends { effectiveOn: Date | string; rate: number }>(rates: T[], day: Date) {
  const t = day.getTime();
  return [...rates].filter((r) => new Date(r.effectiveOn).getTime() <= t).sort((a, b) => new Date(b.effectiveOn).getTime() - new Date(a.effectiveOn).getTime())[0] ?? null;
}

/**
 * Rupees per unit from a rate feed that quotes "units per rupee" (base INR), as free feeds like Frankfurter do:
 * { rates: { USD: 0.012 } } → USD 83.33. Rounded to 4 decimals. Unknown or bad values are left out.
 */
export function ratesFromFeed(body: unknown, wanted: string[]) {
  const rates = (body && typeof body === 'object' ? (body as { rates?: Record<string, unknown> }).rates : null) ?? {};
  const out: Record<string, number> = {};
  for (const c of wanted) {
    const per = Number(rates[c]);
    if (Number.isFinite(per) && per > 0) { const r = Math.round((1 / per) * 10000) / 10000; if (validRate(r)) out[c] = r; }
  }
  return out;
}
