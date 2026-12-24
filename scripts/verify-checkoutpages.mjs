// End-to-end checks for slice 8.15: checkout pages with coupons, payment in parts and a second offer.
// A local server plays Razorpay on :4597, so a real test account must still be checked.
// Usage: yarn verify:checkoutpages   (API running, freshly seeded; run `yarn db:seed` afterwards).

import { createServer } from 'node:http';
import { createHash, createHmac } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
const HOOK_SECRET = 'rzp-webhook-secret';
const MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025';
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 500)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body, headers = {}, raw } = {}) {
  const h = { 'Content-Type': 'application/json', ...headers };
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  if (workspace) h['X-Workspace'] = workspace;
  const res = await fetch(path.startsWith('http') ? path : API + path, { method, headers: h, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}
const login = async (identifier, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier, password: PASSWORD } })).body.accessToken;

// ── A small Razorpay ──
const links = new Map(), cancelled = [];
let seq = 0;
const server = createServer((req, res) => {
  let data = ''; req.on('data', (c) => (data += c));
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json');
    const m = req.url.match(/^\/v1\/payment_links\/(\w+)\/cancel$/);
    if (m) { cancelled.push(m[1]); return res.end('{}'); }
    if (req.method === 'POST' && req.url === '/v1/payment_links') { const id = `plink_${++seq}`; links.set(id, JSON.parse(data)); return res.end(JSON.stringify({ id, short_url: `https://rzp.test/${id}` })); }
    res.statusCode = 404; res.end('{}');
  });
});
await new Promise((r) => server.listen(4597, r));

const db = new PrismaClient();
const admin = await login('admin@mycompany.local'), manager = await login('manager@mycompany.local'), rm = await login('arjun'), auditor = await login('auditor@mycompany.local'), other = await login('admin@abc.local', 'abc');
const me = (await call('/api/v1/auth/me', { token: admin })).body;
const VASTU = Object.fromEntries(me.workspaces.map((w) => [w.name, w.id]))['Vastu Consultation / Audit'];
const as = (token) => (method, path, body) => call(`/api/v1/${path}`, { token, workspace: VASTU, method, body });
const M = as(manager), A = as(admin), R = as(rm), V = as(auditor);
const stamp = Date.now();
const DAY = 86_400_000;

// ── Setting up ──
const course = (await A('POST', 'products', { name: `Vastu course ${stamp}`, mrpPaise: 599900, gstRate: 18, accessKind: 'course', validityDays: 365 })).body;
const notes = (await A('POST', 'products', { name: `Printed notes ${stamp}`, mrpPaise: 99900, gstRate: 5 })).body;
const draft = { packageId: course.id, title: `Vastu course ${stamp}`, pricePaise: 499900 };
check('a page needs billing details', (await A('POST', 'checkout/pages', draft)).body.code === 'NO_BILLING_PROFILE');
await M('PUT', 'billing-profile', { legalName: 'Batraa Vastu Pvt Ltd', gstin: '27AAPFU0939F1ZV', stateCode: '27', address: '12 MG Road, Pune', invoicePrefix: 'CO' });
check('an open page needs Razorpay', (await A('POST', 'checkout/pages', { ...draft, isOpen: true })).body.code === 'GATEWAY_OFF');
await call('/api/v1/integrations/razorpay/setup', { token: admin, method: 'PUT', body: { values: { keyId: 'rzp_test_abc', apiSecret: 'rzp-key-secret', webhookSecret: HOOK_SECRET, mode: 'test', apiBase: 'http://localhost:4597' }, activate: true } });
const hook = (await call('/api/v1/integrations/razorpay/setup', { token: admin })).body.webhookUrl.replace(/^https?:\/\/[^/]+/, API);
const deliver = (body, secret = HOOK_SECRET) => { const raw = JSON.stringify(body); return call(hook, { method: 'POST', raw, headers: { 'X-Razorpay-Signature': createHmac('sha256', secret).update(raw).digest('hex') } }); };
const paid = (id, amount = links.get(id).amount, pay = `pay_${id}_${stamp}`, secret) => deliver({ event: 'payment_link.paid', payload: { payment_link: { entity: { id } }, payment: { entity: { id: pay, amount } } } }, secret);

check('the usual price must be higher than the price', (await A('POST', 'checkout/pages', { ...draft, wasPaise: 100000 })).body.code === 'WAS_TOO_LOW');
check('a second offer needs its price', (await A('POST', 'checkout/pages', { ...draft, offerPackageId: notes.id })).body.code === 'OFFER_PRICE');
check('paise are refused', (await A('POST', 'checkout/pages', { ...draft, pricePaise: 499950 })).status === 400);
const pg = (await A('POST', 'checkout/pages', { ...draft, wasPaise: 599900, parts: 3, gapDays: 30, offerPackageId: notes.id, offerPaise: 49900, offerText: 'Add the printed notes', isOpen: true })).body;
check('a page is made with its own address', /\/pay\/mycompany\/vastu-course/.test(pg.url ?? ''), pg);
check('a small edit leaves the rest alone', await A('PATCH', `checkout/pages/${pg.id}`, { description: 'Learn at home' }).then((r) => r.body.isOpen === true && r.body.parts === 3 && r.body.offerPaise === 49900 && r.body.takesCoupons === true));
check('a sales person cannot make pages or coupons', (await R('POST', 'checkout/pages', draft)).status === 403 && (await R('POST', 'checkout/coupons', { code: 'X10', value: 10 })).status === 403);

const coupon = (o) => A('POST', 'checkout/coupons', o).then((r) => r.body);
const ten = await coupon({ code: ' diwali 10 ', value: 10 });
check('a code is tidied up', ten.code === 'DIWALI10', ten);
check('the same code twice is refused', (await coupon({ code: 'Diwali10', value: 20 })).code === 'CODE_TAKEN');
check('more than 100% is refused', (await coupon({ code: 'TOOMUCH', value: 101 })).code === 'COUPON_VALUE');
await coupon({ code: 'ONCE', kind: 'flat', value: 100000, maxUses: 1 });
await coupon({ code: 'FREE', value: 100, perCustomer: null });
await coupon({ code: 'NOTES50', value: 50, packageIds: [notes.id] });
await coupon({ code: 'OLD', value: 50, endsAt: new Date(Date.now() - DAY).toISOString() });

// ── The public page ──
const pub = (path, body, tenantSlug = 'mycompany') => call(`/public/checkout/${tenantSlug}/${path}`, { tenant: null, method: body ? 'POST' : 'GET', body });
const page = (await pub(pg.slug)).body;
check('the page shows prices and the offer, no ids', page.pricePaise === 499900 && page.offer.pricePaise === 49900 && page.parts === 3 && !JSON.stringify(page).includes(course.id) && !('id' in page), page);
check('another organization does not have this page', (await pub(pg.slug, undefined, 'abc')).status === 404);
const price = (body) => pub(`${pg.slug}/price`, body).then((r) => r.body);
const q1 = await price({ coupon: 'diwali10', offer: true });
check('a coupon counts for both products, in whole rupees', q1.subtotalPaise === 549800 && q1.offPaise === 55000 && q1.totalPaise === 494800, q1);
check('a coupon for one product takes off only that one', (await price({ coupon: 'NOTES50', offer: true })).offPaise === 25000 && /not for this product/.test((await price({ coupon: 'NOTES50' })).message));
check('an old or unknown coupon says so', /expired/.test((await price({ coupon: 'OLD' })).message) && /not valid/.test((await price({ coupon: 'NOPE' })).message));

let n = 0;
const buyer = (o = {}) => { const i = ++n; return { name: `Buyer ${i}`, mobile: `9${String(stamp).slice(-7)}${String(i).padStart(2, '0')}`, email: `b${i}.${stamp}@example.com`, stateCode: '07', ...o }; };
// Ten orders a minute from one address: these checks make more than that, so they wait their turn like anybody else.
let limited = 0;
const order = async (body) => {
  const r = await pub(`${pg.slug}/order`, body);
  if (r.status !== 429 || limited > 20) return r;
  limited++; await new Promise((f) => setTimeout(f, 61_000));
  return order(body);
};
const orderOf = (email) => db.checkoutOrder.findFirst({ where: { email }, orderBy: { createdAt: 'desc' } });
const linkOf = (r) => r.body.payUrl?.split('/').pop();
const b1 = buyer();
check('the buyer pays what they were shown, or is told', (await order({ ...b1, seenPaise: 1 })).body.code === 'PRICE_CHANGED');
check('a state is needed for the GST bill', (await order({ ...b1, stateCode: undefined, seenPaise: 499900 })).status === 400);
check('a robot gets no payment page', !(await order({ ...b1, seenPaise: 499900, website: 'x' })).body.payUrl);
const o1 = await order({ ...b1, offer: true, coupon: 'DIWALI10', seenPaise: 494800 });
const L1 = linkOf(o1), l1 = links.get(L1);
check('Razorpay is asked for the whole amount', l1?.amount === 494800 && l1.accept_partial === false && l1.expire_by - Date.now() / 1000 > 15 * 60 && /\/pay\/mycompany\/o\//.test(l1.callback_url), l1 ?? o1.body);
const T1 = l1.callback_url.split('/').pop();
const row1 = await orderOf(b1.email);
check('nothing is billed and nothing opened before payment', !(await db.invoice.count({ where: { customerId: row1.customerId } })) && !(await db.customerAccess.count({ where: { customerId: row1.customerId } })));
check('starting to buy makes a lead', (await db.lead.count({ where: { id: row1.leadId, source: 'checkout' } })) === 1);
check('a wrong signature is refused', (await paid(L1, undefined, undefined, 'nope')).status === 401 && (await orderOf(b1.email)).status === 'pending');
check('the order page waits for the payment', await pub(`o/${T1}`).then((r) => r.body.status === 'pending' && !!r.body.payUrl));

await paid(L1);
const s1 = (await pub(`o/${T1}`)).body;
check('paid: the order says so', s1.status === 'paid' && s1.paidPaise === 494800 && !s1.due, s1);
check('the order link never shows who bought', !JSON.stringify(s1).includes(b1.mobile) && !JSON.stringify(s1).includes(b1.email) && !JSON.stringify(s1).includes(b1.name));
const inv1 = await db.invoice.findFirst({ where: { customerId: row1.customerId }, include: { items: { orderBy: { position: 'asc' } } } });
check('one GST bill for exactly the amount, with the coupon as a discount', inv1.status === 'issued' && inv1.totalPaise === 494800 && inv1.duePaise === 0 && inv1.items.length === 2 && inv1.items[0].gstBp === 1800 && inv1.items[1].gstBp === 500 && inv1.discountPaise > 0 && /DIWALI10/.test(inv1.notes), inv1);
check("the buyer's state decides the tax (IGST for Delhi)", inv1.placeOfSupply === '07' && inv1.igstPaise > 0 && inv1.cgstPaise === 0);
const acc1 = await db.customerAccess.findMany({ where: { customerId: row1.customerId } });
check('the course opens for its full time, the notes give no access', acc1.length === 1 && acc1[0].expiresAt - Date.now() > 363 * DAY, acc1);
check('the same news twice changes nothing', (await paid(L1)).body.duplicate === true && (await db.invoice.count({ where: { customerId: row1.customerId } })) === 1 && (await db.payment.count({ where: { customerId: row1.customerId } })) === 1);
const mails = async (to) => ((await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`).then((r) => r.json())).messages ?? []);
check('the buyer gets an email', (await mails(b1.email)).some((m) => /Your order/.test(m.Subject)));
check('a coupon works once per person', /already used/.test((await order({ ...b1, coupon: 'DIWALI10', seenPaise: 449900 })).body.message));

// ── A coupon that may be used once in all ──
const b2 = buyer(), b3 = buyer();
const o2 = await order({ ...b2, coupon: 'ONCE', seenPaise: 399900 });
check('a coupon being used is held for that buyer', !!linkOf(o2) && /used up/.test((await order({ ...b3, coupon: 'ONCE', seenPaise: 399900 })).body.message), o2.body);
const o2b = await order({ ...b2, coupon: 'ONCE', seenPaise: 399900 });
check('the same buyer can start again, and the old page is closed', !!linkOf(o2b) && cancelled.includes(linkOf(o2)), o2b.body);
await db.checkoutOrder.updateMany({ where: { email: b2.email, status: 'pending' }, data: { payExpiresAt: new Date(Date.now() - 1000) } });
const race = await Promise.all([b3, buyer(), buyer()].map((b) => order({ ...b, coupon: 'ONCE', seenPaise: 399900 })));
check('left unpaid, it is free again, and only one of three buyers at once gets it', race.filter((r) => r.body.payUrl).length === 1, race.map((r) => r.body));

// ── In parts ──
const b4 = buyer({ stateCode: '27' });
const o4 = await order({ ...b4, inParts: true, seenPaise: 499900 });
const L4 = linkOf(o4), T4 = links.get(L4).callback_url.split('/').pop();
check('the first part is asked for', links.get(L4).amount === 166700, links.get(L4));
await paid(L4);
let s4 = (await pub(`o/${T4}`)).body;
check('the order shows the plan', s4.status === 'parts' && s4.plan.length === 3 && s4.plan[0].paid && !s4.plan[1].paid && s4.due.amountPaise === 166600, s4);
const row4 = await orderOf(b4.email);
const inv4 = await db.invoice.findUnique({ where: { id: row4.invoiceId } });
check('one bill for the whole price, the rest due in 30 days', inv4.totalPaise === 499900 && inv4.duePaise === 333200 && Math.abs(inv4.dueAt - Date.now() - 30 * DAY) < DAY && inv4.cgstPaise > 0, inv4);
const access = () => db.customerAccess.findFirst({ where: { customerId: row4.customerId } });
const days = (d) => (d - Date.now()) / DAY;
check('access runs to the next part plus the days of grace', Math.abs(days((await access()).expiresAt) - 33) < 0.1, await access());
await db.invoice.update({ where: { id: inv4.id }, data: { dueAt: new Date(Date.now() + 2 * DAY) } });
await db.invoiceInstalment.updateMany({ where: { invoiceId: inv4.id, position: 1 }, data: { dueAt: new Date(Date.now() + 2 * DAY) } });
await call('/api/v1/automation/run-now', { token: admin, method: 'POST', body: {} });
await new Promise((r) => setTimeout(r, 1000));
const rem = (await mails(b4.email)).find((m) => /reminder/i.test(m.Subject));
const text = rem ? (await fetch(`${MAILPIT}/api/v1/message/${rem.ID}`).then((r) => r.json())).Text : '';
check('the reminder asks for the part, not the whole bill, with the order page', /₹1,666 is due/.test(text) && text.includes(`/o/${T4}`), text || 'no reminder');
check('access paid in parts opens no renewal lead', (await access()).renewalLeadId === null);
const p2 = (await pub(`o/${T4}/pay`, {})).body, L4b = p2.payUrl?.split('/').pop();
check('the next part has its own payment page', links.get(L4b)?.amount === 166600 && links.get(L4b).callback_url.endsWith(T4), p2);
await paid(L4b);
check('after the second part access runs to the third', Math.abs(days((await access()).expiresAt) - 63) < 0.1, await access());
await M('POST', `invoices/${inv4.id}/payments`, { amountPaise: 166600, mode: 'cash' });
s4 = (await pub(`o/${T4}`)).body;
check('the last part can also be paid in cash; then access is full', s4.status === 'paid' && !s4.due && days((await access()).expiresAt) > 363, [s4, await access()]);
check('nothing more can be paid', (await pub(`o/${T4}/pay`, {})).body.code === 'NOTHING_DUE');
const last = await db.payment.findFirst({ where: { invoiceId: inv4.id, mode: 'cash' } });
await A('POST', `payments/${last.id}/void`, { reason: 'Wrong entry' });
check('a payment taken back makes access wait again', Math.abs(days((await access()).expiresAt) - 63) < 0.1 && (await pub(`o/${T4}`)).body.status === 'parts', await access());
await db.customerAccess.updateMany({ where: { customerId: row4.customerId }, data: { status: 'revoked' } });
const held = (await access()).expiresAt.getTime();
await M('POST', `invoices/${inv4.id}/payments`, { amountPaise: 166600, mode: 'cash' });
check('access taken away by a person stays away', (await access()).status === 'revoked' && (await access()).expiresAt.getTime() === held);

// ── Buying again ──
const b5 = { ...b1, seenPaise: 499900 };
await paid(linkOf(await order({ ...b5, inParts: true })));
const again = await db.customerAccess.findMany({ where: { customerId: row1.customerId } });
check('buying again never shortens what the buyer had', again.length === 1 && again[0].expiresAt >= acc1[0].expiresAt, again);

// ── Free with a coupon ──
const b6 = buyer();
const o6 = await order({ ...b6, coupon: 'FREE', seenPaise: 0 });
const row6 = await orderOf(b6.email);
check('with 100% off there is no payment and no bill, but access', /\/o\//.test(o6.body.payUrl) && row6.status === 'paid' && !row6.invoiceId && (await db.customerAccess.count({ where: { customerId: row6.customerId } })) === 1, o6.body);

// ── A GSTIN typed by a stranger ──
await db.customer.update({ where: { id: row1.customerId }, data: { gstin: '27AAPFU0939F1ZV', billingAddress: 'The real address, Pune', stateCode: '27' } });
const g = { ...b1, gstin: '07AAGFF2194N1Z1', address: '5 Lodhi Road, Delhi', seenPaise: 499900 };
check('a GSTIN needs an address', (await order({ ...g, address: '' })).status === 400);
await paid(linkOf(await order(g)));
const row7 = await orderOf(b1.email), inv7 = await db.invoice.findUnique({ where: { id: row7.invoiceId } });
const c7 = await db.customer.findUnique({ where: { id: row1.customerId } });
check('the bill has the typed GSTIN; the customer record keeps its own', inv7.customerGstin === g.gstin && inv7.placeOfSupply === '07' && c7.gstin === '27AAPFU0939F1ZV' && c7.billingAddress === 'The real address, Pune', [inv7, c7]);
await paid(linkOf(await order({ ...b1, seenPaise: 499900 })));
const inv8 = await db.invoice.findUnique({ where: { id: (await orderOf(b1.email)).invoiceId } });
check("without one, the customer's stored details are not put on a stranger's bill", !inv8.customerGstin && !inv8.customerAddress && (await db.customer.findUnique({ where: { id: row1.customerId } })).gstin === '27AAPFU0939F1ZV', inv8);

// ── A bill that cannot be made ──
await db.package.update({ where: { id: course.id }, data: { gstRate: 17 } });
const b9 = buyer();
await paid(linkOf(await order({ ...b9, inParts: true, seenPaise: 499900 })));
const row9 = await orderOf(b9.email);
check('money and access are kept when the bill cannot be made', row9.status === 'paid' && row9.paidPaise === 166700 && !!row9.problem && !row9.invoiceId && (await db.customerAccess.count({ where: { customerId: row9.customerId } })) === 1, row9);
await db.package.update({ where: { id: course.id }, data: { gstRate: 18 } });
check('an auditor cannot make the bill', (await V('POST', `checkout/orders/${row9.id}/bill`)).status === 403);
await A('POST', `checkout/orders/${row9.id}/bill`); await A('POST', `checkout/orders/${row9.id}/bill`);
check('the bill can be made later, once', (await db.invoice.count({ where: { customerId: row9.customerId } })) === 1 && (await db.invoiceInstalment.count({ where: { invoiceId: (await orderOf(b9.email)).invoiceId } })) === 3);

// ── What the team sees ──
const list = (await A('GET', 'checkout')).body;
const mine = list.pages.find((p) => p.id === pg.id), dc = list.coupons.find((c) => c.code === 'DIWALI10');
check('pages and coupons are counted', mine.sold === 7 && mine.started > mine.sold && dc.uses === 1 && dc.offPaise === 55000 && dc.soldPaise === 494800, [mine, dc]);
const orders = (await A('GET', 'checkout/orders?state=parts')).body;
check('the order list knows what is open', orders.some((o) => o.email === b9.email && o.nextDueAt) && !orders.some((o) => o.email === b1.email && o.parts === 1), orders);
const RM = (await db.user.findFirst({ where: { email: 'rm@mycompany.local' } })).id, rmSees = (await R('GET', 'checkout/orders')).body;
check("a sales person does not see others' orders; an auditor reads", (await db.lead.count({ where: { id: { in: rmSees.map((o) => o.leadId) }, NOT: { ownerId: RM } } })) === 0 && (await A('GET', 'checkout/orders')).body.length > rmSees.length && (await V('GET', 'checkout/orders')).status === 200);
check('another organization sees nothing', !JSON.stringify((await call('/api/v1/checkout', { token: other, tenant: 'abc' })).body).includes(pg.id));

// ── Customer portal, affiliates, privacy ──
await call('/api/v1/portal/settings', { token: admin, method: 'PUT', body: { isEnabled: true, title: 'Desk', welcome: null, brandColor: '#0A7F5C', supportEmail: null, supportPhone: null, showInvoices: true, showTickets: true, showAccess: true, showDocuments: true, smsTemplateId: null, ticketWorkspaceId: VASTU } });
const T = (await db.tenant.findUnique({ where: { slug: 'mycompany' } })).id;
const tok = `checkout-check-${stamp}`;
await db.portalSession.create({ data: { tenantId: T, customerId: row9.customerId, tokenHash: createHash('sha256').update(tok).digest('hex'), expiresAt: new Date(Date.now() + 3_600_000) } });
const P = (method, path, body) => call(`/portal/v1/mycompany/${path}`, { token: tok, method, body });
const pinv = (await P('GET', 'invoices')).body[0];
const part = (await P('POST', `invoices/${pinv.id}/pay`, { part: true })).body, whole = (await P('POST', `invoices/${pinv.id}/pay`, {})).body;
check('in the portal the customer pays one part, or all', pinv.partPaise === 166600 && part.amountPaise === 166600 && whole.amountPaise === 333200, [pinv, part, whole]);
const exported = await call(`/api/v1/privacy/customers/${row9.customerId}/export`, { token: admin });
check("the customer's data export has the order", exported.status === 200 && JSON.stringify(exported.body).includes(pg.title), exported.status);
const partner = (await call('/api/v1/partners', { token: admin, method: 'POST', body: { name: `Affiliate ${stamp}`, mobile: `7${String(stamp).slice(-9)}`, commissionPct: 10, workspaceIds: [VASTU] } })).body;
await db.partner.update({ where: { id: partner.id }, data: { refCode: 'abcdefg', status: 'active' } });
await call('/api/v1/affiliates/settings', { token: admin, method: 'PUT', body: { isEnabled: true, selfJoin: false, review: true, commissionPct: 10, commissionFlatPaise: 0, linkDays: 30, terms: null, allEvents: false, targets: [`checkout:${pg.id}`] } });
const ba = buyer();
await paid(linkOf(await order({ ...ba, _ref: 'abcdefg', seenPaise: 499900 })));
const com = await db.partnerCommission.findFirst({ where: { partnerId: partner.id, sourceId: (await orderOf(ba.email)).id } });
check('a sale through a partner link earns them a commission', com?.amountPaise === 49990 && com.status === 'pending' && /Checkout/.test(com.note), com);

check('one address cannot place orders without end', limited > 0);
await A('PATCH', `checkout/pages/${pg.id}`, { isOpen: false });
check('a closed page is gone, an order on it stays', (await pub(pg.slug)).status === 404 && (await order({ ...buyer(), seenPaise: 499900 })).status === 404 && (await pub(`o/${T1}`)).status === 200);

await db.$disconnect(); server.close();
console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
