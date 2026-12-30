// End-to-end checks for slice 8.33: the online store. Cart, payment, cash on delivery, stock, bills, cancelling, returns, refunds and access.
// A price changed in the browser, the last piece sold twice, a payment told twice and a refund pressed twice must never slip through.
// A local server plays Razorpay on :4597, so a real test account must still be checked.
// Usage: yarn verify:store   (API running, freshly seeded, DATABASE_URL set, Mailpit on :8025).

import { createServer } from 'node:http';
import { createHmac } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

const API = process.env.API_URL ?? 'http://localhost:4000', MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025', HOOK_SECRET = 'rzp-webhook-secret';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 600)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body, headers = {}, raw } = {}) {
  const h = { 'Content-Type': 'application/json', ...headers };
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  if (workspace) h['X-Workspace'] = workspace;
  const res = await fetch(API + path, { method, headers: h, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}
const login = async (identifier, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier, password: PASSWORD } })).body.accessToken;

// ── A small Razorpay ──
const links = new Map(), closed = [], refunds = new Map();
let seq = 0;
const server = createServer((req, res) => {
  let data = ''; req.on('data', (c) => (data += c));
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json');
    const c = req.url.match(/^\/v1\/payment_links\/(\w+)\/cancel$/), r = req.url.match(/^\/v1\/payments\/(\w+)\/refund$/);
    if (c) { closed.push(c[1]); return res.end('{}'); }
    if (r) { const key = req.headers['x-refund-idempotency']; if (!refunds.has(key)) refunds.set(key, { id: `rfnd_${refunds.size + 1}`, status: 'processed', payment: r[1], amount: JSON.parse(data).amount }); return res.end(JSON.stringify(refunds.get(key))); }
    if (req.method === 'POST' && req.url === '/v1/payment_links') { const id = `plink_s${++seq}`; links.set(id, JSON.parse(data)); return res.end(JSON.stringify({ id, short_url: `https://rzp.test/${id}` })); }
    res.statusCode = 404; res.end('{}');
  });
});
await new Promise((r) => server.listen(4597, r));

const db = new PrismaClient(), stamp = Date.now(), S = String(stamp).slice(-6), DAY = 86_400_000;
const ABC = await db.tenant.findFirst({ where: { slug: 'abc' } });
for (const featureKey of ['svc.orders', 'svc.store']) await db.tenantEntitlement.upsert({ where: { tenantId_featureKey: { tenantId: ABC.id, featureKey } }, create: { tenantId: ABC.id, featureKey, enabled: true }, update: { enabled: true } });
const [admin, manager, rm, auditor, abc] = [await login('admin@mycompany.local'), await login('manager@mycompany.local'), await login('arjun'), await login('auditor@mycompany.local'), await login('admin@abc.local', 'abc')];
const VASTU = (await call('/api/v1/auth/me', { token: admin })).body.workspaces.find((w) => w.name === 'Vastu Consultation / Audit').id;
const as = (token) => (method, path, body) => call(`/api/v1/${path}`, { token, workspace: VASTU, method, body });
const M = as(manager), A = as(admin), R = as(rm), V = as(auditor);
const must = (r, what) => { if (r.status >= 300) throw new Error(`${what}: ${JSON.stringify(r.body)}`); return r.body; };
const mails = async (to) => (await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`).then((r) => r.json())).messages ?? [];

// ── Setting up ──
const shop = must(await A('POST', 'inventory/locations', { name: `Store ${S}`, isDefault: true }), 'location');
const product = async (name, mrpPaise, gstRate, qty, more = {}) => { const p = must(await A('POST', 'products', { name: `${name} ${S}`, mrpPaise, gstRate, hsnSac: '9014', ...more }), 'product'); if (qty !== null) { must(await A('PUT', `inventory/products/${p.id}`, { trackStock: true }), 'track'); if (qty) must(await A('POST', 'inventory/receive', { locationId: shop.id, items: [{ packageId: p.id, qty }] }), 'receive'); } return p; };
const compass = await product('Compass', 500_00, 18, 10), camphor = await product('Camphor', 100_00, 5, 1), book = await product('Book', 299_00, 0, null), secret = await product('Secret', 100_00, 18, 5), small = await product('Shirt S', 400_00, 5, 0), big = await product('Shirt L', 400_00, 5, 5);
const settings = { name: `Batraa Shop ${S}`, slug: `batraa-${S}`, intro: 'Vastu things', color: '#0f5c4a', language: 'en', isOpen: false, pricesWithGst: false, locationId: shop.id, takesOnline: true, takesCod: true, codFeePaise: 30_00, codMaxPaise: 3000_00, ships: true, shipPaise: 50_00, freeFromPaise: 2000_00, minOrderPaise: 200_00, areas: '', sendDays: 2, pickup: true, pickupText: 'Every day 10 to 6', returnDays: 7, returnText: null, careName: null, careMobile: null, careEmail: null, whatsapp: null };
check('no store yet', (await M('GET', 'store')).body.store === null);
check('a sales person cannot change the store', (await R('PUT', 'store', settings)).status === 403 && (await V('PUT', 'store', settings)).status === 403);
check('PIN codes must be PIN codes', (await M('PUT', 'store', { ...settings, areas: 'Pune' })).status === 400);
must(await M('PUT', 'store', settings), 'store');
await db.billingProfile.deleteMany({ where: { workspaceId: VASTU } });
const open = () => M('PUT', 'store', { isOpen: true }).then((r) => r.body.code);
check('opening needs billing details', (await open()) === 'NO_BILLING_PROFILE');
must(await M('PUT', 'billing-profile', { legalName: 'Batraa Vastu Pvt Ltd', gstin: '27AAPFU0939F1ZV', stateCode: '27', address: '12 MG Road, Pune', invoicePrefix: 'ST' }), 'profile');
check('opening with online payment needs Razorpay', (await open()) === 'GATEWAY_OFF');
await call('/api/v1/integrations/razorpay/setup', { token: admin, method: 'PUT', body: { values: { keyId: 'rzp_test_abc', apiSecret: 'rzp-key-secret', webhookSecret: HOOK_SECRET, mode: 'test', apiBase: 'http://localhost:4597' }, activate: true } });
const hook = (await call('/api/v1/integrations/razorpay/setup', { token: admin })).body.webhookUrl.replace(/^https?:\/\/[^/]+/, '');
const paid = (id, amount = links.get(id).amount, pay = `pay_${id}`, secretKey = HOOK_SECRET) => { const raw = JSON.stringify({ event: 'payment_link.paid', payload: { payment_link: { entity: { id } }, payment: { entity: { id: pay, amount } } } }); return call(hook, { method: 'POST', raw, headers: { 'X-Razorpay-Signature': createHmac('sha256', secretKey).update(raw).digest('hex') } }); };
check('opening needs somebody for complaints', (await open()) === 'NO_CARE');
must(await M('PUT', 'store', { careName: 'Asha Rao', careMobile: '9820000001', careEmail: 'care@example.com' }), 'care');
const pub = (path, body, org = 'mycompany') => call(`/public/store/${org}/${path}`, { tenant: null, method: body ? 'POST' : 'GET', body }), SLUG = settings.slug;
check('a closed store shows nothing', (await pub(SLUG)).status === 404);
check('a small change leaves the rest alone', (await open()) === undefined && (await M('GET', 'store')).body.store.shipPaise === 50_00);
must(await A('POST', 'store/products', { ids: [compass.id, camphor.id, book.id, small.id, big.id], inStore: true }), 'in store');
must(await A('PATCH', `store/products/${small.id}`, { variantGroup: `Shirt ${S}`, variantName: 'S' }), 'variant'); must(await A('PATCH', `store/products/${big.id}`, { variantGroup: `Shirt ${S}`, variantName: 'L' }), 'variant');
check('a sales person cannot put products in the store', (await R('POST', 'store/products', { ids: [secret.id], inStore: true })).status === 403);

// ── What visitors see ──
const seen = (await pub(SLUG)).body, inShop = (p) => seen.products?.find((x) => x.id === p.id);
check('prices have GST in them, stock is told', inShop(compass)?.pricePaise === 590_00 && inShop(compass).left === 10 && inShop(book).left === null && inShop(small).left === 0 && inShop(small).group === inShop(big).group, seen.products);
check('only what is in the store is shown', !inShop(secret) && !JSON.stringify(seen).includes(secret.id));
check('the seller and the person for complaints are named', seen.seller.legalName === 'Batraa Vastu Pvt Ltd' && seen.store.careName === 'Asha Rao' && !('createdById' in seen.store) && !('tenantId' in seen.store) && !('locationId' in seen.store), seen.store);
check('another organization does not have this store', (await pub(SLUG, undefined, 'abc')).status === 404);
check('a product that is not in the store has no page', (await pub(`${SLUG}/product/${secret.id}`)).status === 404 && (await pub(`${SLUG}/product/${compass.id}`)).status === 200);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const photo = (id, body, token = admin) => fetch(`${API}/api/v1/store/products/${id}/photos`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'X-Tenant': 'mycompany', 'X-Workspace': VASTU, 'Content-Type': 'application/octet-stream' }, body });
check('only real photos are taken', (await photo(compass.id, Buffer.from('<svg onload=alert(1)>'))).status === 400);
await photo(compass.id, PNG); await photo(compass.id, PNG); await photo(secret.id, PNG);
const shown = (await pub(SLUG)).body.products.find((p) => p.id === compass.id).photos, hidden = await db.package.findUnique({ where: { id: secret.id } });
check('photos show, but not those of other products', shown.length === 2 && (await fetch(`${API}/public/store/mycompany/${SLUG}/photo/${shown[1]}`)).headers.get('content-type') === 'image/png' && !!hidden.photoKey && (await pub(`${SLUG}/photo/${secret.id}`)).status === 404, shown);
must(await A('DELETE', `store/products/${compass.id}/photos/${compass.id}`), 'photo');
check('when the first photo goes, the next takes its place', (await pub(SLUG)).body.products.find((p) => p.id === compass.id).photos.length === 1);

// ── The cart ──
const quote = (items, o = {}) => pub(`${SLUG}/quote`, { items, ...o }).then((r) => r.body), one = (p, qty = 1) => ({ id: p.id, qty });
const q1 = await quote([one(compass, 2), one(camphor)]);
check('goods and delivery add up', q1.goodsPaise === 1285_00 && q1.shipPaise === 50_00 && q1.totalPaise === 1335_00 && q1.gstPaise > 0, q1);
check('delivery is free from the amount set, and at the shop', (await quote([one(compass, 4)])).shipPaise === 0 && (await quote([one(compass)], { way: 'pickup' })).shipPaise === 0);
check('cash on delivery costs its fee, up to a limit', (await quote([one(compass)], { pay: 'cod' })).totalPaise === 670_00 && (await quote([one(compass, 6)], { pay: 'cod' })).problem?.code === 'COD_LIMIT');
check('too little is told, too many is told', (await quote([one(camphor)])).problem?.code === 'MIN_ORDER' && (await quote([one(compass, 11)])).short[0]?.left === 10);
check('something not for sale is not sold', (await quote([one(secret), one(compass)])).gone[0] === secret.id);
must(await A('POST', 'checkout/coupons', { code: `SHOP${S}`, value: 10, maxUses: 1 }), 'coupon');
const q2 = await quote([one(compass, 2)], { coupon: `shop${S}` });
check('a coupon counts, a wrong one says why', q2.offPaise === 118_00 && q2.totalPaise === 1112_00 && /not valid/.test((await quote([one(compass)], { coupon: 'NOPE' })).couponProblem), q2);
must(await M('PUT', 'store', { areas: '4110, 400001' }), 'areas');
check('outside the delivery area is told', (await quote([one(compass)], { pincode: '560001' })).problem?.code === 'PIN' && (await quote([one(compass)], { pincode: '411045' })).problem === null);
must(await M('PUT', 'store', { areas: '' }), 'areas');

// ── Ordering ──
let n = 0;
const buyer = (o = {}) => { const i = ++n; return { name: `Buyer ${i} ${S}`, mobile: `9${S}${String(i).padStart(3, '0')}`, email: `b${i}.${stamp}@example.com`, address: '4 Lake Road, near the temple', city: 'Mumbai', pincode: '400001', stateCode: '27', ...o }; };
const order = async (items, who, o = {}) => { // ten orders a minute from one address: these checks wait their turn like anybody else
  const body = { items, seenPaise: (await quote(items, o)).totalPaise, ...who, ...o };
  for (;;) { const r = await pub(`${SLUG}/order`, body); if (r.status !== 429) return r; await new Promise((d) => setTimeout(d, 3000)); }
};
const row = (token) => pub(`o/${token}`).then((r) => r.body), dbOrder = (email) => db.storeOrder.findFirst({ where: { email }, orderBy: { createdAt: 'desc' }, include: { invoice: { include: { items: true } }, salesOrder: { include: { items: true } } } });
const stock = async (p) => { const l = await db.stockLevel.findFirst({ where: { packageId: p.id, locationId: shop.id } }); return `${l.onHand}/${l.reserved}`; };
check('an order without an address is refused', (await order([one(compass)], buyer({ address: '' }))).status === 400);
check('a price changed in the browser is refused', (await pub(`${SLUG}/order`, { items: [one(compass)], ...buyer(), seenPaise: 100 })).body.code === 'PRICE_CHANGED');

const b1 = buyer({ stateCode: '29', pincode: '560001', city: 'Bengaluru' }), o1 = (await order([one(compass, 2), one(camphor)], b1, { coupon: `SHOP${S}`, stateCode: '29' })).body, link1 = [...links.keys()].at(-1);
check('an online order goes to Razorpay with the right amount', o1.payUrl === `https://rzp.test/${link1}` && links.get(link1).amount === 1206_00 + 0 && links.get(link1).callback_url.endsWith(`/o/${o1.token}`), [o1, links.get(link1)]);
check('nothing is sold before it is paid, but the last piece is held', (await stock(camphor)) === '1/0' && (await pub(SLUG)).body.products.find((p) => p.id === camphor.id).left === 0 && (await row(o1.token)).state === 'unpaid');
check('the coupon is used up while it is being paid', /used up/.test((await quote([one(compass)], { coupon: `SHOP${S}` })).couponProblem));
check('a payment with a wrong signature is refused', (await paid(link1, undefined, 'pay_x', 'wrong')).status >= 400 && (await row(o1.token)).state === 'unpaid');
const news = await Promise.all([paid(link1), paid(link1)]);
let d1 = await dbOrder(b1.email);
check('a payment told twice counts once', news.every((r) => r.status === 200) && (await db.payment.count({ where: { reference: `pay_${link1}` } })) === 1 && news.filter((r) => r.body.duplicate).length === 1, news.map((r) => r.body));
check('the bill is the amount paid, taxed where the goods go', d1.invoice.totalPaise === d1.paidPaise && d1.invoice.duePaise === 0 && d1.invoice.placeOfSupply === '29' && d1.invoice.igstPaise > 0 && d1.invoice.cgstPaise === 0 && d1.invoice.items[0].hsnSac === '9014' && d1.invoice.customerAddress.includes('560001'), d1.invoice);
check('delivery is taxed at the rates of the goods', d1.invoice.items.filter((i) => i.description === 'Delivery').map((i) => i.gstBp).sort().join() === '1800,500', d1.invoice.items);
check('the stock is reserved by a sales order', (await stock(compass)) === '10/3' || (await stock(compass)) === '10/2', await stock(compass));
const cust = await db.customer.findUnique({ where: { id: d1.customerId } });
check('what a stranger typed does not change the customer', !cust.billingAddress && !cust.gstin && cust.stateCode !== '29', cust);
const page1 = await row(o1.token);
check('the private page shows the order, not the person', page1.state === 'new' && page1.number === d1.salesOrder.number && page1.paid && !JSON.stringify(page1).includes(b1.name) && !JSON.stringify(page1).includes('Lake Road') && !JSON.stringify(page1).includes(b1.email), page1);
check('a guessed link opens nothing', (await pub('o/abcdefabcdefabcdefabcdef')).status === 404 && (await pub(`o/${o1.token}`, undefined, 'abc')).status === 404);
const m1 = await mails(b1.email);
check('the buyer gets one email with the link', m1.length === 1 && m1[0].Subject.includes(d1.salesOrder.number), m1.map((m) => m.Subject));

// The last piece, wanted by two at once
const last = await product('Last', 300_00, 18, 1); must(await A('POST', 'store/products', { ids: [last.id], inStore: true }), 'last');
const race = await Promise.all([1, 2].map(() => order([one(last)], buyer(), { pay: 'cod' })));
check('the last piece is sold once', race.map((r) => r.status).sort().join() === '200,409' && race.find((r) => r.status === 409).body.code === 'SHORT' && (await stock(last)) === '1/1', race.map((r) => r.body));

// ── Cash on delivery ──
const b2 = buyer(), o2 = (await order([one(compass, 3)], b2, { pay: 'cod' })).body, d2 = await dbOrder(b2.email);
check('a cash order starts at once, without a bill', o2.token && !o2.payUrl && d2.status === 'placed' && d2.salesOrder.status === 'confirmed' && !d2.invoiceId && d2.totalPaise === 1850_00, o2);
check('its order knows where it goes', d2.salesOrder.shipTo.includes('400001') && d2.salesOrder.totalPaise === 1850_00, d2.salesOrder);
const list = (view, token = M) => token('GET', `store/orders?view=${view}`).then((r) => r.body), has = (rows, d) => Array.isArray(rows) && rows.some((x) => x.id === d.id);
check('the team sees it under "to send"', has(await list('todo'), d2) && has(await list('todo'), d1) && !has(await list('cod'), d2));
check('cancelling it as a sales order is refused, so the money stays right', (await M('POST', `orders/${d2.salesOrderId}/cancel`, { reason: 'No reason' })).body.code === 'STORE_ORDER' && (await M('POST', `orders/${d2.salesOrderId}/invoice`)).body.code === 'STORE_ORDER');
const send = async (d, take = d.salesOrder.items.map((i) => i.qty)) => must(await M('POST', `orders/${d.salesOrderId}/dispatches`, { items: d.salesOrder.items.map((i, k) => ({ itemId: i.id, qty: take[k] })), carrier: 'Hand' }), 'dispatch');
const p1 = await send(d2, [1]), start1 = (await M('GET', `shipments/start/${p1.id}`)).body;
check('the courier form knows the address and what to collect', start1.valuePaise === 590_00 && start1.cod === true && start1.to.pincode === '400001' && start1.to.phone.endsWith(b2.mobile), start1);
let d2b = await dbOrder(b2.email);
check('the bill is made when the first parcel leaves', d2b.invoice?.totalPaise === 1850_00 && d2b.invoice.duePaise === 1850_00 && (await row(o2.token)).state === 'part', d2b.invoice);
const p2 = await send(d2b, [2]);
check('the parcels together come to the order', start1.valuePaise + (await M('GET', `shipments/start/${p2.id}`)).body.valuePaise === 1850_00);
check('a sent order cannot be cancelled by the buyer', (await pub(`o/${o2.token}/cancel`, {})).body.code === 'ALREADY_SENT');
for (const p of [p1, p2]) must(await M('POST', `dispatches/${p.id}/delivered`), 'delivered');
check('money still with the courier is listed', has(await list('cod'), d2) && (await M('GET', 'store')).body.counts.cod >= 1);
const got = await Promise.all([1, 2].map(() => M('POST', 'store/cod', { ids: [d2.id], mode: 'bank', reference: 'UTR99' })));
d2b = await dbOrder(b2.email);
check('the money is taken in once', got.reduce((s, r) => s + r.body.done, 0) === 1 && d2b.invoice.duePaise === 0 && (await db.payment.count({ where: { invoiceId: d2b.invoiceId } })) === 1 && !has(await list('cod'), d2), got.map((r) => r.body));
check('a sales person cannot take money in', (await R('POST', 'store/cod', { ids: [d2.id] })).status === 403);

// ── Sending back ──
const page2 = await row(o2.token);
check('the buyer can ask to send it back', !!page2.returnUntil && page2.lines[0].canComeBack === 3);
check('more than was sent is refused', (await pub(`o/${o2.token}/return`, { reason: 'damaged', items: [{ line: 0, qty: 4 }] })).body.code === 'TOO_MANY');
must(await pub(`o/${o2.token}/return`, { reason: 'damaged', note: 'Glass broken', items: [{ line: 0, qty: 1 }] }), 'ask');
check('one return at a time', (await pub(`o/${o2.token}/return`, { reason: 'mind', items: [{ line: 0, qty: 1 }] })).body.code === 'NO_RETURN' && has(await list('returns'), d2));
let full = (await M('GET', `store/orders/${d2.id}`)).body, ret = full.returns[0];
check('a refusal needs a reason', (await M('POST', `store/returns/${ret.id}/answer`, { agree: false })).body.code === 'REASON');
must(await M('POST', `store/returns/${ret.id}/answer`, { agree: true, reply: 'Send it to our shop' }), 'agree');
const before = await stock(compass), backs = await Promise.all([1, 2].map(() => M('POST', `store/returns/${ret.id}/arrived`, { items: [{ line: 0, qty: 1, toStock: true }] }))), back = backs.find((r) => r.status === 200)?.body;
check('goods back once: credit note, stock, money owed', backs.map((r) => r.status).sort().join() === '200,400' && back.totalPaise === 590_00 && back.owedPaise === 590_00 && Number((await stock(compass)).split('/')[0]) === Number(before.split('/')[0]) + 1, [backs.map((r) => r.body), before, await stock(compass)]);
check('it waits under "money back"', has(await list('refund'), d2) && (await M('POST', `store/orders/${d2.id}/refund`, { mode: 'razorpay', amountPaise: 590_00 })).body.code === 'NOT_ONLINE');
must(await M('POST', `store/orders/${d2.id}/refund`, { mode: 'upi', reference: 'UPI5', amountPaise: 590_00 }), 'refund');
check('paid back by hand and written down', (await dbOrder(b2.email)).invoice.refundedPaise === 590_00 && !has(await list('refund'), d2));
must(await M('PUT', 'store', { returnDays: 0 }), 'days');
check('no returns when the shop takes nothing back', (await row(o2.token)).returnUntil === null);
const phone = must(await M('POST', `store/orders/${d2.id}/returns`, { reason: 'wrong', items: [{ line: 0, qty: 2 }] }), 'noted');
const rest = must(await M('POST', `store/returns/${phone.id}/arrived`, { items: [{ line: 0, qty: 2, toStock: false }], withDelivery: true }), 'rest');
check('the shop can take back what it wants, with the fees', rest.owedPaise === 1850_00 - 590_00, rest);

// ── Cancelling ──
const c1 = await pub(`o/${o1.token}/cancel`, {});
d1 = await dbOrder(b1.email);
check('the buyer cancels before it is sent: stock free, credit note, money owed', c1.status === 200 && c1.body.owedPaise === d1.paidPaise && d1.status === 'cancelled' && d1.salesOrder.status === 'cancelled' && (await stock(camphor)) === '1/0', [c1.body, await stock(camphor)]);
check('cancelling twice is refused', (await pub(`o/${o1.token}/cancel`, {})).body.code === 'CANNOT_CANCEL');
check('the coupon is free again', (await quote([one(compass)], { coupon: `SHOP${S}` })).coupon === `SHOP${S}`);
check('a wrong amount is not paid back', (await M('POST', `store/orders/${d1.id}/refund`, { mode: 'razorpay', amountPaise: 1 })).body.code === 'CHANGED');
const rf = await Promise.all([1, 2].map(() => M('POST', `store/orders/${d1.id}/refund`, { mode: 'razorpay', amountPaise: d1.paidPaise })));
d1 = await dbOrder(b1.email);
check('pressed twice, Razorpay pays back once', refunds.size === 1 && [...refunds.values()][0].amount === d1.paidPaise && d1.invoice.refundedPaise === d1.paidPaise && rf.filter((r) => r.status === 200).length === 1, [rf.map((r) => r.body), [...refunds]]);
check('the buyer sees it', (await row(o1.token)).refunded === true && (await row(o1.token)).state === 'cancelled');

// ── When something is missing ──
const b3 = buyer(), o3 = (await order([one(compass)], b3)).body, link3 = [...links.keys()].at(-1);
await db.stockLevel.updateMany({ where: { packageId: compass.id, locationId: shop.id }, data: { onHand: 0, reserved: 0 } });
await paid(link3);
const d3 = await dbOrder(b3.email);
check('paid but sold out: the order is kept and somebody is told', d3.status === 'placed' && d3.invoice.duePaise === 0 && /Not enough stock/.test(d3.problem) && d3.salesOrder.status === 'draft' && (await db.notification.count({ where: { title: { startsWith: 'Look at an order' }, body: { contains: b3.name } } })) >= 1, d3.problem);
check('trying again tells the same', (await M('POST', `store/orders/${d3.id}/again`)).body.code === 'STILL');
must(await A('POST', 'inventory/receive', { locationId: shop.id, items: [{ packageId: compass.id, qty: 5 }] }), 'receive');
check('with new stock it goes on', (await M('POST', `store/orders/${d3.id}/again`)).status === 200 && !(await dbOrder(b3.email)).problem && (await stock(compass)) === '5/1');
const b4 = buyer(), o4a = (await order([one(compass)], b4)).body, first4 = [...links.keys()].at(-1), o4b = (await order([one(compass, 2)], b4)).body;
check('starting again closes the first payment page', closed.includes(first4) && o4a.token !== o4b.token && (await pub(`o/${o4a.token}`)).status === 404);
await db.storeOrder.updateMany({ where: { email: b4.email, status: 'pending' }, data: { payExpiresAt: new Date(Date.now() - 1000) } });
check('an order left unpaid holds nothing', (await row(o4b.token)).state === 'left' && (await pub(SLUG)).body.products.find((p) => p.id === compass.id).left === 4 && has(await list('left'), await dbOrder(b4.email)));

// ── On the business's own website (8.9) ──
const web = must(await A('POST', 'website', { name: `Batraa ${S}` }), 'website');
const siteNow = async () => (await call(`/public/sites/mycompany/site-${S}`, { tenant: null })).body;
must(await A('PATCH', 'website', { slug: `site-${S}`, isPublished: true }), 'publish');
check('the website opens the store at /shop', (await siteNow()).shop === SLUG, await siteNow());
const page = must(await A('POST', 'website/pages', { title: 'Shop' }), 'page');
must(await A('PATCH', `website/pages/${page.id}`, { isHidden: false }), 'page');
check('a page of its own called "shop" wins', (await siteNow()).shop === null);
await A('DELETE', `website/pages/${page.id}`);
const cors = await fetch(`${API}/public/store/mycompany/${SLUG}/quote`, { method: 'OPTIONS', headers: { Origin: 'https://my-own-shop.in', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' } });
check('it can be ordered from the business\'s own domain, without cookies', cors.headers.get('access-control-allow-origin') === '*' && !cors.headers.get('access-control-allow-credentials'));

// ── Access ──
check('another organization sees and changes nothing', !has((await call('/api/v1/store/orders?view=all', { token: abc, tenant: 'abc', workspace: (await call('/api/v1/auth/me', { token: abc, tenant: 'abc' })).body.workspaces[0].id })).body, d2) && (await call(`/api/v1/store/orders/${d2.id}/cancel`, { token: abc, tenant: 'abc', workspace: (await call('/api/v1/auth/me', { token: abc, tenant: 'abc' })).body.workspaces[0].id, method: 'POST', body: { reason: 'attack' } })).status === 404);
check('the auditor reads but changes nothing', (await V('GET', 'store/orders?view=all')).status === 200 && (await V('POST', `store/orders/${d3.id}/cancel`, { reason: 'attack' })).status === 403);
const T = (await db.tenant.findFirst({ where: { slug: 'mycompany' } })).id, off = (enabled) => db.tenantEntitlement.upsert({ where: { tenantId_featureKey: { tenantId: T, featureKey: 'svc.store' } }, create: { tenantId: T, featureKey: 'svc.store', enabled }, update: { enabled } });
await off(false);
check('without the licence the store and its orders are closed', (await pub(SLUG)).status >= 400 && (await M('GET', 'store')).status === 403 && (await pub(`${SLUG}/quote`, { items: [one(compass)] })).status >= 400);
await paid([...links.keys()].at(-1));
check('money that still comes in is not lost', !!(await dbOrder(b4.email)).paidAt);
await off(true);

await db.integrationConnection.deleteMany({ where: { key: 'razorpay' } });
await db.$disconnect(); server.close();
console.log(failures ? `\n${failures} checks failed` : '\nAll online store checks passed');
process.exit(failures ? 1 : 0);
