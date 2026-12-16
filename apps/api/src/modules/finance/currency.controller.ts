import { BadRequestException } from '../../http/exceptions';
import { Logger } from '../../common/logger';
import { z } from 'zod';
import { BASE_CURRENCY, CURRENCIES, CURRENCY_CODES, MAX_RATE, ratesFromFeed } from '@ubos/shared';
import { DbService } from '../../common/db.service';
import { auth, tenantId } from '../../common/context';
import { parse } from '../../common/errors';
import { enabledCurrencies, istDay } from '../../common/currency';
import { controller, query } from '../../http/router';

const Code = z.string().trim().toUpperCase().refine((c) => c in CURRENCIES && c !== BASE_CURRENCY, 'Choose a currency from the list');
const Settings = z.object({ currencies: z.array(Code).max(20) });
const RateIn = z.object({ currency: Code, rate: z.number().positive().max(MAX_RATE), effectiveOn: z.coerce.date().optional() });
const History = z.object({ currency: Code });
const manage = () => auth().permissions['org.workspace.manage'] === 'ORGANIZATION';

/**
 * Currencies and exchange rates (6.5). Everyone may read them (quotes show them); changing them needs the
 * organization-wide business-line management right. Rates are rupees per one unit, from an IST day on.
 */
export class CurrencyController {
  private readonly log = new Logger('Currencies');
  constructor(private db: DbService) {}

  list() {
    return this.db.tenant(async (tx) => {
      const enabled = await enabledCurrencies(tx);
      const latest = await Promise.all(enabled.filter((c) => c !== BASE_CURRENCY).map((c) => tx.exchangeRate.findFirst({ where: { currency: c, effectiveOn: { lte: istDay() } }, orderBy: { effectiveOn: 'desc' } })));
      return {
        base: BASE_CURRENCY, enabled, canManage: manage(), feed: !!this.feedUrl(),
        all: CURRENCY_CODES.map((code) => ({ code, ...CURRENCIES[code] })),
        rates: latest.filter(Boolean).map((r) => ({ currency: r!.currency, rate: r!.rate, effectiveOn: r!.effectiveOn, source: r!.source })),
      };
    });
  }

  save(body: unknown) {
    const { currencies } = parse(Settings, body);
    const list = [...new Set(currencies)];
    return this.db.tenant(async (tx) => {
      const old = await enabledCurrencies(tx);
      // A currency still used by a live price list stays on, so its quotes keep working.
      const dropped = old.filter((c) => c !== BASE_CURRENCY && !list.includes(c));
      if (dropped.length) {
        const inUse = await tx.priceList.findFirst({ where: { currency: { in: dropped }, isArchived: false }, select: { name: true, currency: true } });
        if (inUse) throw new BadRequestException({ code: 'CURRENCY_IN_USE', message: `${inUse.currency} is used by the price list “${inUse.name}”. Archive it or change its currency first.` });
      }
      await tx.organizationSetting.upsert({ where: { tenantId: tenantId() }, create: { tenantId: tenantId(), currencies: list }, update: { currencies: list } });
      await this.db.audit(tx, { entity: 'organization', entityId: tenantId(), action: 'organization.currencies_changed', oldValue: { currencies: old.slice(1) }, newValue: { currencies: list } });
      return { enabled: [BASE_CURRENCY, ...list] };
    });
  }

  addRate(body: unknown) {
    const input = parse(RateIn, body);
    return this.db.tenant(async (tx) => {
      if (!(await enabledCurrencies(tx)).includes(input.currency)) throw new BadRequestException({ code: 'CURRENCY_NOT_ENABLED', message: `Switch on ${input.currency} first` });
      const day = istDay(input.effectiveOn ?? new Date());
      const rate = Math.round(input.rate * 10000) / 10000;
      const row = await tx.exchangeRate.upsert({
        where: { tenantId_currency_effectiveOn: { tenantId: tenantId(), currency: input.currency, effectiveOn: day } },
        create: { tenantId: tenantId(), currency: input.currency, rate, effectiveOn: day, source: 'manual', createdById: auth().userId },
        update: { rate, source: 'manual', createdById: auth().userId },
      });
      await this.db.audit(tx, { entity: 'exchange_rate', entityId: row.id, action: 'exchange_rate.saved', newValue: { currency: input.currency, rate, effectiveOn: day.toISOString().slice(0, 10) } });
      return row;
    });
  }

  /** Today's rates for every switched-on currency from the rate feed (FX_RATES_URL; free ECB-based Frankfurter by default). */
  async fetchRates() {
    const url = this.feedUrl();
    if (!url) throw new BadRequestException({ code: 'NO_FEED', message: 'No rate feed is set up. Type the rates instead.' });
    const wanted = (await this.db.tenant((tx) => enabledCurrencies(tx))).filter((c) => c !== BASE_CURRENCY);
    if (!wanted.length) throw new BadRequestException({ code: 'NO_CURRENCIES', message: 'Switch on a currency first' });
    let body: unknown;
    try {
      const r = await fetch(`${url}${url.includes('?') ? '&' : '?'}base=INR&symbols=${wanted.join(',')}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
      if (!r.ok) throw new Error(`status ${r.status}`);
      body = await r.json();
    } catch (e) {
      this.log.warn(`Rate feed failed: ${(e as Error).message}`);
      throw new BadRequestException({ code: 'FEED_FAILED', message: 'The rate feed did not answer. Try again later or type the rates.' });
    }
    const rates = ratesFromFeed(body, wanted);
    const day = istDay();
    return this.db.tenant(async (tx) => {
      for (const [currency, rate] of Object.entries(rates)) {
        await tx.exchangeRate.upsert({
          where: { tenantId_currency_effectiveOn: { tenantId: tenantId(), currency, effectiveOn: day } },
          create: { tenantId: tenantId(), currency, rate, effectiveOn: day, source: 'feed', createdById: auth().userId }, update: { rate, source: 'feed', createdById: auth().userId },
        });
      }
      if (Object.keys(rates).length) await this.db.audit(tx, { entity: 'organization', entityId: tenantId(), action: 'exchange_rate.fetched', newValue: rates });
      return { rates, missing: wanted.filter((c) => !(c in rates)) };
    });
  }

  history(q: unknown) {
    const { currency } = parse(History, q);
    return this.db.tenant((tx) => tx.exchangeRate.findMany({ where: { currency }, orderBy: { effectiveOn: 'desc' }, take: 60, select: { rate: true, effectiveOn: true, source: true } }));
  }

  private feedUrl() {
    const v = process.env.FX_RATES_URL;
    return v === 'off' ? null : (v || 'https://api.frankfurter.dev/v1/latest');
  }
}

/** Routes of CurrencyController (Express). */
export const CurrencyRoutes = controller({ prefix: 'api/v1/currencies', create: (get) => new CurrencyController(get(DbService)) }, (r, c) => {
  r.get('', {}, () => c.list());
  r.put('', { perm: 'org.workspace.manage', minScope: 'ORGANIZATION' }, (req) => c.save(req.body));
  r.post('rates', { perm: 'org.workspace.manage', minScope: 'ORGANIZATION' }, (req) => c.addRate(req.body));
  r.post('rates/fetch', { perm: 'org.workspace.manage', minScope: 'ORGANIZATION', status: 200 }, () => c.fetchRates());
  r.get('rates', {}, (req) => c.history(query(req)));
});
