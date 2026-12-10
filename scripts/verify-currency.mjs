// End-to-end checks for slice 6.5 (multi-currency): switching currencies on, exchange rates (typed and fetched
// from a stand-in rate feed on :4599), price lists in a currency, quotes in a currency (list prices, MRPs converted,
// no GST on exports, rupee total for reports), customer's preferred currency, invoice from a foreign quote in rupees.
// Usage: npm run verify:currency   (API running with FX_RATES_URL=http://localhost:4599/latest)
import http from 'node:http';

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 500)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body } = {}) {
  const h = { 'Content-Type': 'application/json' };
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  if (workspace) h['X-Workspace'] = workspace;
  const res = await fetch(API + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}
const login = async (id, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier: id, password: PASSWORD } })).body.accessToken;

// Stand-in rate feed (Frankfurter shape: units per rupee).
const asked = [];
const feed = http.createServer((req, res) => {
  asked.push(req.url);
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ amount: 1, base: 'INR', date: '2026-12-10', rates: { USD: 0.012, AED: 0.044 } }));
});
await new Promise((r) => feed.listen(4599, r));

const admin = await login('admin@mycompany.local');
const rm = await login('arjun');
const abc = await login('admin@abc.local', 'abc');
const me = (await call('/api/v1/auth/me', { token: admin })).body;
const WS = Object.fromEntries(me.workspaces.map((w) => [w.name, w.id]));
const VASTU = WS['Vastu Consultation / Audit'];
const A = { token: admin, workspace: VASTU };
const go = (path, method = 'GET', body, who = A) => call(path, { ...who, method, body });
const S = String(Date.now()).slice(-6);

try {
  // ── Currencies ──
  const start = (await go('/api/v1/currencies')).body;
  check('currencies: INR is always on, the list is offered', start.enabled?.[0] === 'INR' && start.all?.some((c) => c.code === 'USD') && start.canManage === true, start);
  check('currencies: a salesperson can read but not manage', (await go('/api/v1/currencies', 'GET', undefined, { token: rm, workspace: VASTU })).body.canManage === false
    && (await go('/api/v1/currencies', 'PUT', { currencies: ['USD'] }, { token: rm, workspace: VASTU })).status === 403);
  check('currencies: an unknown code is refused', (await go('/api/v1/currencies', 'PUT', { currencies: ['USD', 'XYZ'] })).status === 400);
  const on = await go('/api/v1/currencies', 'PUT', { currencies: ['usd', 'AED', 'GBP'] });
  check('currencies: an admin switches on USD, AED, GBP', on.status === 200 && JSON.stringify(on.body.enabled) === '["INR","USD","AED","GBP"]', on.body);

  // ── Rates ──
  check('rates: not for a currency that is off', (await go('/api/v1/currencies/rates', 'POST', { currency: 'EUR', rate: 90 })).status === 400);
  check('rates: zero is refused', (await go('/api/v1/currencies/rates', 'POST', { currency: 'USD', rate: 0 })).status === 400);
  const f = await go('/api/v1/currencies/rates/fetch', 'POST');
  check('rates: fetched from the feed as rupees per unit', f.status === 200 && f.body.rates?.USD === 83.3333 && f.body.rates?.AED === 22.7273 && f.body.missing?.[0] === 'GBP', f.body);
  check('rates: the feed is asked for INR against the switched-on currencies', asked.some((u) => u.includes('base=INR') && u.includes('symbols=USD,AED,GBP')), asked);
  const past = new Date(Date.now() - 10 * 86400000).toISOString().slice(0, 10);
  await go('/api/v1/currencies/rates', 'POST', { currency: 'USD', rate: 80, effectiveOn: past });
  const typed = await go('/api/v1/currencies/rates', 'POST', { currency: 'USD', rate: 83.5 });
  check('rates: a typed rate replaces today\'s fetched one', typed.status === 201 && typed.body.rate === 83.5 && typed.body.source === 'manual', typed.body);
  const now = (await go('/api/v1/currencies')).body;
  check('rates: the current rate shows', now.rates.find((r) => r.currency === 'USD')?.rate === 83.5 && now.rates.find((r) => r.currency === 'AED')?.source === 'feed', now.rates);
  const hist = (await go('/api/v1/currencies/rates?currency=USD')).body;
  check('rates: history keeps older rates', hist.length === 2 && hist[1].rate === 80, hist);
  check('rates: another organization does not see them', !((await call('/api/v1/currencies', { tenant: 'abc', token: abc })).body.rates ?? []).length);

  // ── Price list in dollars ──
  const P1 = (await go('/api/v1/products', 'POST', { name: `Export audit ${S}`, mrpPaise: 835_000, gstRate: 18 })).body;
  const P2 = (await go('/api/v1/products', 'POST', { name: `Remote consult ${S}`, mrpPaise: 1_670_000, gstRate: 18 })).body;
  check('price list: not in a currency that is off', (await go('/api/v1/price-lists', 'POST', { name: `EUR ${S}`, currency: 'EUR', items: [] })).body.code === 'CURRENCY_NOT_ENABLED');
  const usd = await go('/api/v1/price-lists', 'POST', { name: `USD list ${S}`, currency: 'USD', isDefault: true, items: [{ packageId: P1.id, pricePaise: 9_900 }] });
  check('price list: a dollar list is saved', usd.status === 201 && usd.body.currency === 'USD', usd.body);
  const lists = (await go('/api/v1/price-lists')).body;
  check('price list: a default in dollars leaves the rupee default alone', lists.filter((l) => l.isDefault).every((l) => l.currency === 'USD' || l.currency === 'INR') && lists.filter((l) => l.isDefault && l.currency === 'USD').length === 1);
  check('currencies: one in use by a price list cannot be switched off', (await go('/api/v1/currencies', 'PUT', { currencies: ['AED'] })).body.code === 'CURRENCY_IN_USE');

  // ── Quotes ──
  const lead = (await go('/api/v1/leads')).body.find?.((l) => l.id) ?? (await go('/api/v1/leads')).body.items[0];
  const items = [{ packageId: P1.id, qty: 1 }, { packageId: P2.id, qty: 1 }];
  const inr = (await go(`/api/v1/leads/${lead.id}/quotes/preview`, 'POST', { currency: 'INR', items })).body;
  check('quote: in rupees GST is added as before', inr.currency === 'INR' && inr.totals.taxPaise === Math.round(2_505_000 * 0.18) && inr.totals.totalInrPaise === inr.totals.totalPaise, inr.totals);
  const pv = (await go(`/api/v1/leads/${lead.id}/quotes/preview`, 'POST', { currency: 'USD', items })).body;
  check('quote: in dollars the dollar list is picked', pv.currency === 'USD' && pv.priceListName === `USD list ${S}` && pv.fxRate === 83.5, { c: pv.currency, pl: pv.priceListName, r: pv.fxRate });
  check('quote: list price used, other MRPs converted at the rate', pv.items?.[0]?.listPricePaise === 9_900 && pv.items?.[1]?.listPricePaise === 20_000, pv.items?.map((i) => i.listPricePaise));
  check('quote: an export quote has no GST', pv.totals.taxPaise === 0 && pv.items.every((i) => i.gstRate === 0) && pv.exportNote === true, pv.totals);
  check('quote: the rupee total is worked out', pv.totals.totalPaise === 29_900 && pv.totals.totalInrPaise === Math.round(299 * 83.5 * 100), pv.totals);
  check('quote: a list in another currency cannot be forced', (await go(`/api/v1/leads/${lead.id}/quotes/preview`, 'POST', { currency: 'INR', priceListId: usd.body.id, items })).body.code === 'CURRENCY_MISMATCH');
  check('quote: a currency without a rate is refused', (await go(`/api/v1/leads/${lead.id}/quotes/preview`, 'POST', { currency: 'GBP', items })).body.code === 'NO_EXCHANGE_RATE');
  check('quote: a currency that is off is refused', (await go(`/api/v1/leads/${lead.id}/quotes/preview`, 'POST', { currency: 'EUR', items })).body.code === 'CURRENCY_NOT_ENABLED');
  const q = (await go(`/api/v1/leads/${lead.id}/quotes`, 'POST', { currency: 'USD', items })).body;
  check('quote: saved with its currency and rate', q.currency === 'USD' && q.fxRate === 83.5 && q.totalPaise === 29_900 && q.totalInrPaise === 2_496_650, q);
  const acts = JSON.stringify((await go(`/api/v1/leads/${lead.id}`)).body);
  check('quote: the lead timeline shows dollars', acts.includes(`Quote ${q.number} created: $299.00`));
  // A later rate does not change a saved quote.
  await go('/api/v1/currencies/rates', 'POST', { currency: 'USD', rate: 90 });
  check('quote: a saved quote keeps its rate', (await go(`/api/v1/quotes/${q.id}`)).body.fxRate === 83.5);
  await go('/api/v1/currencies/rates', 'POST', { currency: 'USD', rate: 83.5 });

  // ── Customer's currency ──
  check('customer: a currency that is off is refused', (await go(`/api/v1/customers/${lead.customerId}`, 'PATCH', { currency: 'EUR' }, { token: admin })).status === 400);
  const cu = await go(`/api/v1/customers/${lead.customerId}`, 'PATCH', { currency: 'USD' }, { token: admin });
  check('customer: preferred currency saved', cu.status === 200 && (await go(`/api/v1/customers/${lead.customerId}`, 'GET', undefined, { token: admin })).body.currency === 'USD');
  const pref = (await go(`/api/v1/leads/${lead.id}/quotes/preview`, 'POST', { items })).body;
  check('customer: new quotes start in their currency', pref.currency === 'USD', pref.currency);
  await go(`/api/v1/customers/${lead.customerId}`, 'PATCH', { currency: null }, { token: admin });
  check('customer: cleared again means rupees', (await go(`/api/v1/leads/${lead.id}/quotes/preview`, 'POST', { items })).body.currency === 'INR');

  // ── Invoice from a dollar quote ──
  await go('/api/v1/billing-profile', 'PUT', { legalName: 'Batraa Vastu Pvt Ltd', gstin: '27AAPFU0939F1ZV', stateCode: '27', address: '12 MG Road, Pune', invoicePrefix: 'FX' });
  const sent = await go(`/api/v1/quotes/${q.id}/send`, 'POST', {});
  check('invoice: the quote is sent', sent.status === 201 || sent.status === 200, sent.body);
  const inv = await go(`/api/v1/invoices/from-quote/${q.id}`, 'POST');
  check('invoice: made in rupees at the quote\'s rate, no GST', inv.status === 201 && inv.body.items?.[0]?.unitPaise === Math.round(99 * 83.5 * 100) && inv.body.cgstPaise === 0 && inv.body.sgstPaise === 0 && inv.body.igstPaise === 0 && Math.abs(inv.body.totalPaise - 2_496_650) <= 100, { status: inv.status, unit: inv.body.items?.[0]?.unitPaise, total: inv.body.totalPaise, c: inv.body.cgstPaise, i: inv.body.igstPaise });
  check('invoice: notes say what was quoted', String(inv.body.notes).includes('Quoted as $299.00 at ₹83.5 per USD'), inv.body.notes);

  // Clean-up: the dollar list is archived so other runs start fresh.
  await go(`/api/v1/price-lists/${usd.body.id}`, 'PUT', { isArchived: true });
} finally {
  feed.close();
}

console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll currency checks passed');
process.exit(failures ? 1 : 0);
