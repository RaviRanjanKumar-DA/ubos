import { BadRequestException } from '../http/exceptions';
import type { Tx } from '@ubos/database';
import { BASE_CURRENCY, CURRENCIES } from '@ubos/shared';
import { istDate } from './ist';

/** Midnight UTC of today's IST date: exchange rates are kept per IST day. */
export const istDay = (d = new Date()) => new Date(`${istDate(d)}T00:00:00.000Z`);

/** Currencies this organization uses: INR plus the ones switched on. */
export async function enabledCurrencies(tx: Tx) {
  const s = await tx.organizationSetting.findFirst({ select: { currencies: true } });
  return [BASE_CURRENCY, ...(s?.currencies ?? []).filter((c) => c !== BASE_CURRENCY && c in CURRENCIES)];
}

/** Rupees per one unit in force on a day; INR is 1. A currency with no rate yet cannot be quoted in. */
export async function rateFor(tx: Tx, currency: string, on = new Date()) {
  if (currency === BASE_CURRENCY) return 1;
  const r = await tx.exchangeRate.findFirst({ where: { currency, effectiveOn: { lte: istDay(on) } }, orderBy: { effectiveOn: 'desc' } });
  if (!r) throw new BadRequestException({ code: 'NO_EXCHANGE_RATE', message: `There is no exchange rate for ${currency} yet. Add one under Business lines → Currencies.`, details: { currency } });
  return r.rate;
}

/** Throws unless the currency is switched on for this organization. */
export async function assertCurrency(tx: Tx, currency: string) {
  if (!(await enabledCurrencies(tx)).includes(currency)) throw new BadRequestException({ code: 'CURRENCY_NOT_ENABLED', message: `${currency} is not switched on for this organization`, details: { currency } });
}
