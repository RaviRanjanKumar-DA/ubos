// End-to-end checks for online payment of UBOS licences: gateways managed in the Platform Console (Razorpay, Cashfree),
// special offers, website checkout for a new visitor, renewal from Billing, webhooks (signature, amount, repeats).
// Usage: yarn verify:checkout   (API running in development mode, freshly seeded, Mailpit on :8025; run `yarn db:seed` afterwards).
import { createServer } from 'node:http';
import { createHmac } from 'node:crypto';

const API = process.env.API_URL ?? 'http://localhost:4000';
const MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
const STANDIN = 'http://localhost:4598';
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 400)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = null, token, method = 'GET', body, raw, headers = {} } = {}) {
  const h = { 'Content-Type': 'application/json', ...headers };
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  const res = await fetch(API + path, { method, headers: h, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json, text };
}

// ---- Gateway stand-ins: Razorpay and Cashfree payment links ----
const made = []; // every link the API created
const RUN = Date.now().toString(36);
const server = createServer((req, res) => {
  let b = '';
  req.on('data', (c) => (b += c));
  req.on('end', () => {
    const send = (status, o) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    const body = b ? JSON.parse(b) : {};
    if (req.url.startsWith('/v1/payment_links')) {
      if (req.headers.authorization !== `Basic ${Buffer.from('rzp_test_ubosAbc123:rzp-secret').toString('base64')}`) return send(401, { error: { description: 'Authentication failed' } });
      if (req.method === 'GET') return send(200, { items: [] });
      const id = `plink_${RUN}${made.length + 1}`;
      made.push({ provider: 'razorpay', id, body });
      return send(200, { id, short_url: `https://rzp.io/i/${id}` });
    }
    if (req.url.startsWith('/pg/links')) {
      if (req.headers['x-client-id'] !== 'CF_APP_123456' || req.headers['x-client-secret'] !== 'cf-secret') return send(401, { message: 'authentication Failed' });
      if (req.method === 'GET') return send(404, { message: 'link does not exist' });
      made.push({ provider: 'cashfree', id: body.link_id, body });
      return send(200, { link_id: body.link_id, link_url: `https://payments-test.cashfree.com/links/${body.link_id}` });
    }
    send(404, {});
  });
});
await new Promise((r) => server.listen(4598, r));

const HOOK = 'rzp-hook-secret';
const rzpHook = (body, sig, path = '/public/v1/payments/razorpay/webhook') => { const raw = JSON.stringify(body); return call(path, { method: 'POST', raw, headers: { 'X-Razorpay-Signature': sig ?? createHmac('sha256', HOOK).update(raw).digest('hex') } }); };
const rzpPaid = (linkId, amount, payId, currency = 'INR') => ({ event: 'payment_link.paid', payload: { payment_link: { entity: { id: linkId, status: 'paid' } }, payment: { entity: { id: payId, amount, currency, status: 'captured' } } } });
const cfHook = (body, secret = 'cf-secret') => { const raw = JSON.stringify(body); const ts = String(Date.now()); return call('/public/v1/payments/cashfree/webhook', { method: 'POST', raw, headers: { 'x-webhook-timestamp': ts, 'x-webhook-signature': createHmac('sha256', secret).update(ts + raw).digest('base64') } }); };

try {
  const owner = (await call('/platform/v1/auth/login', { method: 'POST', body: { email: 'owner@ubos.local', password: PASSWORD } })).body.accessToken;
  const plat = (path, method = 'GET', body) => call(`/platform/v1${path}`, { token: owner, method, body });
  await fetch(`${MAILPIT}/api/v1/messages`, { method: 'DELETE' });

  // ---- Gateways in the owner panel ----
  let gw = (await plat('/payments/gateways')).body;
  check('online payment starts off, with Razorpay and Cashfree offered', gw.active === null && gw.gateways.map((g) => g.provider).join() === 'razorpay,cashfree', gw);
  check('the webhook address to paste into the gateway is shown', gw.gateways[0].webhookUrl.endsWith('/public/v1/payments/razorpay/webhook'), gw.gateways[0]);
  check('a gateway without keys cannot be switched on', (await plat('/payments/active', 'PUT', { provider: 'razorpay' })).body.code === 'GATEWAY_NOT_SET');
  check('a badly formed Razorpay key is refused', (await plat('/payments/gateways/razorpay', 'PUT', { mode: 'test', keyId: 'abc123456', secret: 'x' })).body.code === 'BAD_KEY_ID');
  check('a test key saved as live is refused', (await plat('/payments/gateways/razorpay', 'PUT', { mode: 'live', keyId: 'rzp_test_ubosAbc123', secret: 'x', webhookSecret: 'y' })).body.code === 'MODE_MISMATCH');
  check('Razorpay needs its webhook secret', (await plat('/payments/gateways/razorpay', 'PUT', { mode: 'test', keyId: 'rzp_test_ubosAbc123', secret: 'rzp-secret' })).body.code === 'WEBHOOK_SECRET_NEEDED');
  check('an unknown gateway is refused', (await plat('/payments/gateways/paypal', 'PUT', { mode: 'test', keyId: 'abcdefg', secret: 'x' })).status === 404);
  const saved = await plat('/payments/gateways/razorpay', 'PUT', { mode: 'test', keyId: 'rzp_test_ubosAbc123', secret: 'wrong-secret', webhookSecret: HOOK, apiBase: STANDIN });
  check('Razorpay keys are saved', saved.status === 200 && saved.body.gateways[0].configured && saved.body.gateways[0].hasSecret && saved.body.gateways[0].hasWebhookSecret, saved.body);
  check('secrets are never sent back', !saved.text.includes('wrong-secret') && !saved.text.includes(HOOK) && !saved.text.includes('secretEnc'));
  check('the connection test catches a wrong secret', (await plat('/payments/gateways/razorpay/test', 'POST')).body.code === 'GATEWAY_REFUSED');
  check('a new key ID needs its secret too', (await plat('/payments/gateways/razorpay', 'PUT', { mode: 'test', keyId: 'rzp_test_otherKey99', apiBase: STANDIN })).body.code === 'SECRET_NEEDED');
  await plat('/payments/gateways/razorpay', 'PUT', { mode: 'test', keyId: 'rzp_test_ubosAbc123', secret: 'rzp-secret', apiBase: STANDIN });
  check('blank secret fields keep the saved ones, and the test passes', (await plat('/payments/gateways/razorpay/test', 'POST')).body.ok === true);
  gw = (await plat('/payments/active', 'PUT', { provider: 'razorpay' })).body;
  check('Razorpay is switched on', gw.active === 'razorpay', gw);

  // ---- Offers ----
  const products = (await call('/public/v1/signup/pricing')).body.licences;
  const lic = products[0];
  check('the price list has a licence to sell', !!lic?.code, products);
  check('a percent offer above 90% is refused', (await plat('/offers', 'POST', { code: 'HUGE95', name: 'Too much', kind: 'percent', value: 95 })).status === 400);
  check('auto-apply needs an organization', (await plat('/offers', 'POST', { code: 'AUTOX', name: 'x', kind: 'percent', value: 10, autoApply: true })).status === 400);
  const stamp = Date.now().toString(36).toUpperCase();
  const LAUNCH = `LAUNCH${stamp}`;
  const launch = await plat('/offers', 'POST', { code: LAUNCH.toLowerCase(), name: 'Launch offer', kind: 'percent', value: 20, cycles: ['annual'] });
  check('a public offer is created, code in capitals', launch.status === 201 && launch.body.code === LAUNCH, launch.body);
  check('the same code cannot be used twice', (await plat('/offers', 'POST', { code: LAUNCH, name: 'Dup', kind: 'percent', value: 5 })).body.code === 'OFFER_CODE_TAKEN');
  const tenants = (await plat('/tenants')).body;
  const other = tenants.find((t) => t.slug === 'abc') ?? tenants.find((t) => !t.isInternal);
  const theirs = await plat('/offers', 'POST', { code: `ABC${stamp}`, name: 'For ABC only', kind: 'amount', value: 500_00, tenantId: other.id });

  // ---- Website checkout quote (no login) ----
  const quote = (b) => call('/public/v1/checkout/quote', { method: 'POST', body: { productCode: lic.code, users: 3, cycle: 'annual', ...b } });
  const q0 = (await quote({})).body;
  check('a visitor sees the price with GST', q0.lines?.[0]?.quantity === 3 && q0.discountPaise === 0 && q0.totalPaise === q0.subtotalPaise + q0.gstPaise && q0.onlinePay === true, q0);
  const q1 = (await quote({ offerCode: LAUNCH.toLowerCase() })).body;
  check('the offer code takes 20% off before GST', q1.discountPaise === Math.round(q0.subtotalPaise * 0.2) && q1.subtotalPaise === q0.subtotalPaise - q1.discountPaise && q1.offer?.label === '20% off', q1);
  check('an annual-only offer does not work quarterly', (await quote({ offerCode: LAUNCH, cycle: 'quarterly' })).body.offerError?.code === 'OFFER_WRONG_CYCLE');
  check('another organization\'s code answers exactly like an unknown one', (await quote({ offerCode: theirs.body.code })).body.offerError?.code === 'OFFER_INACTIVE' && (await quote({ offerCode: theirs.body.code })).body.offerError?.message === 'This offer code is not valid');
  check('an unknown code reads as not valid', (await quote({ offerCode: 'NOPE123' })).body.offerError?.message === 'This offer code is not valid');
  check('a service cannot be checked out as a licence', (await call('/public/v1/checkout/quote', { method: 'POST', body: { productCode: 'nope', users: 1 } })).body.code === 'UNKNOWN_PRODUCT');

  // ---- New visitor buys: sign-up, order with the offer, pay online ----
  const SLUG = `buyer-${stamp.toLowerCase()}`, EMAIL = `buyer-${stamp.toLowerCase()}@example.com`;
  await call('/public/v1/signup/code', { method: 'POST', body: { email: EMAIL } });
  let code = null;
  for (let i = 0; i < 20 && !code; i++) { const m = ((await (await fetch(`${MAILPIT}/api/v1/messages?limit=200`)).json()).messages ?? []).find((x) => x.To?.[0]?.Address === EMAIL); code = m?.Subject.match(/\d{6}/)?.[0] ?? null; if (!code) await new Promise((r) => setTimeout(r, 250)); }
  const su = await call('/public/v1/signup', { method: 'POST', body: { email: EMAIL, code, orgName: 'Buyer Traders', slug: SLUG, name: 'Buyer Shah', password: 'Buyer@2026x', businessLines: [{ name: 'Sales' }] } });
  check('the visitor\'s organization is created', su.status === 201, su.body);
  const tok = (await call('/api/v1/auth/login', { tenant: SLUG, method: 'POST', body: { identifier: EMAIL, password: 'Buyer@2026x' } })).body.accessToken;
  const T = (path, method = 'GET', body) => call(path, { tenant: SLUG, token: tok, method, body });
  await T('/api/v1/billing/details', 'PUT', { billingName: 'Buyer Traders Pvt Ltd', gstin: null, billingStateCode: '09', billingAddress: '12 MG Road, Lucknow' });
  const order = (await T('/api/v1/billing/orders', 'POST', { cycle: 'annual', items: [{ productCode: lic.code, quantity: 3 }], offerCode: LAUNCH })).body;
  check('the order carries the offer and the same total as the quote', order.discountPaise === q1.discountPaise && order.totalPaise === q1.totalPaise && order.offerCode === LAUNCH && order.purpose === 'buy', order);
  check('a bad code stops the order instead of charging full price silently', (await T('/api/v1/billing/orders', 'POST', { cycle: 'annual', items: [{ productCode: lic.code, quantity: 3 }], offerCode: 'NOPE123' })).status === 400);
  const pay = await T(`/api/v1/billing/orders/${order.id}/pay`, 'POST', {});
  const link = made.at(-1);
  check('paying opens a Razorpay link for the exact total', pay.body.url === `https://rzp.io/i/${link.id}` && link.body.amount === order.totalPaise && link.body.callback_url.includes(`/app/billing?paid=${order.number}`), { pay: pay.body, link });
  check('asking again reuses the open link', (await T(`/api/v1/billing/orders/${order.id}/pay`, 'POST', {})).body.url === pay.body.url && made.length === 1);
  check('a webhook with a wrong signature is refused', (await rzpHook(rzpPaid(link.id, order.totalPaise, 'pay_1'), 'deadbeef')).status === 400);
  check('a short payment is not applied', (await rzpHook(rzpPaid(link.id, order.totalPaise - 100, 'pay_short'))).body.ignored === true);
  check('a payment in another currency is not applied', (await rzpHook(rzpPaid(link.id, order.totalPaise, 'pay_usd', 'USD'))).body.ignored === true);
  const paid = await rzpHook(rzpPaid(link.id, order.totalPaise, 'pay_full1'), undefined, '/public/v1/razorpay');
  check('the paid webhook (old Razorpay address too) applies the order', paid.body.applied === true, paid.body);
  check('a repeated webhook changes nothing', (await rzpHook(rzpPaid(link.id, order.totalPaise, 'pay_full1'))).body.applied === false);
  let cat = (await T('/api/v1/billing/catalog')).body;
  check('the trial became a paid licence for 3 users', cat.subscription.status === 'active' && cat.subscription.licences === 3, cat.subscription);
  const inv = (await T('/api/v1/billing/invoices')).body[0];
  const invFull = (await T(`/api/v1/billing/invoices/${inv.id}`)).body;
  check('the tax invoice shows the discount and GST on the discounted amount', invFull.discountPaise === order.discountPaise && invFull.taxablePaise === order.subtotalPaise && invFull.amountPaise === order.subtotalPaise + order.discountPaise && invFull.discountLabel === `Offer ${LAUNCH}` && invFull.totalPaise === order.totalPaise && invFull.paymentRef === 'pay_full1', invFull);
  const offers = (await plat('/offers')).body;
  check('the offer counts one use', offers.find((o) => o.code === LAUNCH)?.usedCount === 1);

  // ---- Renewal with this organization's own special price ----
  const tenantId = (await plat('/tenants')).body.find((t) => t.slug === SLUG).id;
  await plat('/offers', 'POST', { code: `VIP${stamp}`, name: 'Loyal customer price', kind: 'amount', value: 1000_00, tenantId, autoApply: true, note: 'Promised on call' });
  const rq = (await T('/api/v1/billing/renew/quote', 'POST', { cycle: 'annual' })).body;
  check('the renewal quote is the current plan and licences, with the special price on its own', rq.lines[0].quantity === 3 && rq.discountPaise === 1000_00 && rq.offer?.code === null && rq.offer?.name === 'Loyal customer price', rq);
  check('the owner\'s note never reaches the customer', !JSON.stringify(rq).includes('Promised'));
  const endBefore = new Date(cat.subscription.expiresAt);
  const ren = (await T('/api/v1/billing/renew', 'POST', { cycle: 'annual' })).body;
  check('a renewal order is placed', ren.purpose === 'renewal' && ren.totalPaise === rq.totalPaise && ren.offerCode === null, ren);
  const rpay = (await T(`/api/v1/billing/orders/${ren.id}/pay`, 'POST', {})).body;
  const rlink = made.at(-1);
  check('the renewal opens its own link', rpay.url?.includes(rlink.id) && rlink.id !== link.id, rpay);

  // ---- Switch to Cashfree; links made on Razorpay still count ----
  await plat('/payments/gateways/cashfree', 'PUT', { mode: 'test', keyId: 'CF_APP_123456', secret: 'cf-secret', apiBase: STANDIN });
  check('Cashfree keys test fine', (await plat('/payments/gateways/cashfree/test', 'POST')).body.ok === true);
  gw = (await plat('/payments/active', 'PUT', { provider: 'cashfree' })).body;
  check('the owner switches to Cashfree', gw.active === 'cashfree', gw);
  check('a gateway with open links cannot be removed', (await plat('/payments/gateways/razorpay', 'DELETE')).body.code === 'GATEWAY_HAS_OPEN_LINKS');
  check('the gateway in use cannot be removed', (await plat('/payments/gateways/cashfree', 'DELETE')).body.code === 'GATEWAY_IN_USE');
  check('the renewal paid on the old Razorpay link still applies', (await rzpHook(rzpPaid(rlink.id, ren.totalPaise, 'pay_renew1'))).body.applied === true);
  cat = (await T('/api/v1/billing/catalog')).body;
  const endAfter = new Date(cat.subscription.expiresAt);
  const months = (endAfter.getFullYear() - endBefore.getFullYear()) * 12 + endAfter.getMonth() - endBefore.getMonth();
  check('renewal keeps 3 licences and adds a year from the old end date', cat.subscription.licences === 3 && months === 12 && endAfter.getDate() === endBefore.getDate(), { before: endBefore, after: endAfter, sub: cat.subscription });
  const renInv = (await T('/api/v1/billing/invoices')).body[0];
  check('the renewal invoice says "Special price"', (await T(`/api/v1/billing/invoices/${renInv.id}`)).body.discountLabel === 'Special price');

  // Add 2 users through Cashfree
  const add = (await T('/api/v1/billing/orders', 'POST', { cycle: 'monthly', adding: 'extend', items: [{ productCode: lic.code, quantity: 2 }] })).body;
  check('extending by a month costs one month for all 5 users', add.cycle === 'monthly' && add.purpose === 'extend' && add.items[1].quantity === 5 && add.items[1].unitPaise === lic.monthlyPaise, add);
  check('Cashfree asks for a mobile number when the profile has none', (await T(`/api/v1/billing/orders/${add.id}/pay`, 'POST', {})).body.code === 'PHONE_NEEDED');
  check('a bad mobile number is refused', (await T(`/api/v1/billing/orders/${add.id}/pay`, 'POST', { phone: '12345' })).status === 400);
  const cpay = (await T(`/api/v1/billing/orders/${add.id}/pay`, 'POST', { phone: '9876543210' })).body;
  const clink = made.at(-1);
  check('paying opens a Cashfree link in rupees', clink.provider === 'cashfree' && cpay.url.endsWith(clink.id) && clink.body.link_amount === add.totalPaise / 100 && clink.body.customer_details.customer_phone === '9876543210' && clink.body.link_meta.notify_url.endsWith('/public/v1/payments/cashfree/webhook'), { cpay, clink });
  const cfPaid = { type: 'PAYMENT_LINK_EVENT', data: { link_id: clink.id, link_status: 'PAID', link_currency: 'INR', link_amount_paid: String(add.totalPaise / 100), order: { order_id: 'CFPay_x', transaction_id: 77001, transaction_status: 'SUCCESS' } } };
  check('a Cashfree webhook signed with another key is refused', (await cfHook(cfPaid, 'other')).status === 400);
  check('a Razorpay-signed call cannot pose as Cashfree', (await call('/public/v1/payments/cashfree/webhook', { method: 'POST', raw: JSON.stringify(cfPaid), headers: { 'X-Razorpay-Signature': createHmac('sha256', HOOK).update(JSON.stringify(cfPaid)).digest('hex') } })).status === 400);
  check('the Cashfree paid webhook applies the order', (await cfHook(cfPaid)).body.applied === true);
  cat = (await T('/api/v1/billing/catalog')).body;
  check('the 2 users are added to the 3', cat.subscription.licences === 5, cat.subscription);
  const lastDay = new Date(Date.UTC(endAfter.getUTCFullYear(), endAfter.getUTCMonth() + 2, 0)).getUTCDate();
  const monthOn = new Date(endAfter); monthOn.setUTCDate(1); monthOn.setUTCMonth(monthOn.getUTCMonth() + 1); monthOn.setUTCDate(Math.min(endAfter.getUTCDate(), lastDay));
  check('a monthly order adds one month, to the last day of a shorter one', new Date(cat.subscription.expiresAt).getTime() === monthOn.getTime(), { before: endAfter, after: cat.subscription.expiresAt });
  check('online payment can be turned off', (await plat('/payments/active', 'PUT', { provider: null })).body.active === null);
  check('with it off, Pay online explains the bank transfer route', (await T(`/api/v1/billing/orders/${(await T('/api/v1/billing/orders', 'POST', { cycle: 'annual', items: [{ productCode: lic.code, quantity: 1 }] })).body.id}/pay`, 'POST', {})).body.code === 'ONLINE_PAY_OFF');
  check('an organization cannot reach the owner\'s gateway settings', (await T('/platform/v1/payments/gateways')).status === 401);
} finally {
  server.close();
}
console.log(failures ? `\n${failures} check(s) failed` : '\nAll checkout checks passed');
process.exit(failures ? 1 : 0);
