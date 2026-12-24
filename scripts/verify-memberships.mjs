// End-to-end checks for slice 8.14: memberships that collect by themselves through Razorpay Subscriptions.
// A local server plays Razorpay on :4597, so a real test account must still be checked.
// Usage: yarn verify:memberships   (API running, freshly seeded; run `yarn db:seed` afterwards).

import { createServer } from 'node:http';
import { createHash, createHmac } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
const HOOK_SECRET = 'rzp-webhook-secret';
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
const plans = [], subs = new Map(), invoices = new Map();
let seq = 0, refuseCancel = false;
const server = createServer((req, res) => {
  let data = ''; req.on('data', (c) => (data += c));
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json');
    const b = data ? JSON.parse(data) : {}, url = new URL(req.url, 'http://x');
    const send = (o, code = 200) => { res.statusCode = code; res.end(JSON.stringify(o)); };
    if (req.method === 'POST' && url.pathname === '/v1/plans') { const id = `plan_${++seq}`; plans.push({ id, ...b }); return send({ id }); }
    if (req.method === 'POST' && url.pathname === '/v1/subscriptions') { const id = `sub_${++seq}`; subs.set(id, { id, status: 'created', ...b }); return send({ id, short_url: `https://rzp.test/${id}`, status: 'created' }); }
    const m = url.pathname.match(/^\/v1\/subscriptions\/(\w+)(\/cancel)?$/), s = m && subs.get(m[1]);
    if (s && m[2]) { if (refuseCancel || s.status === 'cancelled') return send({ error: { description: 'Subscription is not cancellable' } }, 400); s.status = 'cancelled'; return send(s); }
    if (s && req.method === 'GET') return send(s);
    if (url.pathname === '/v1/invoices') return send({ items: invoices.get(url.searchParams.get('subscription_id')) ?? [] });
    return send({}, 404);
  });
});
await new Promise((r) => server.listen(4597, r));

const db = new PrismaClient();
const admin = await login('admin@mycompany.local'), manager = await login('manager@mycompany.local'), rm = await login('arjun'), auditor = await login('auditor@mycompany.local'), other = await login('admin@abc.local', 'abc');
const me = (await call('/api/v1/auth/me', { token: admin })).body;
const VASTU = Object.fromEntries(me.workspaces.map((w) => [w.name, w.id]))['Vastu Consultation / Audit'];
const NEHA = (await call('/api/v1/users', { token: admin })).body.find((u) => u.email === 'manager@mycompany.local').id;
const as = (token) => (method, path, body) => call(`/api/v1/${path}`, { token, workspace: VASTU, method, body });
const M = as(manager), A = as(admin), R = as(rm), V = as(auditor);
const stamp = Date.now();
let n = 0;
const person = async () => { const i = ++n; const l = (await M('POST', 'leads', { name: `Member ${i} ${stamp}`, mobile: `9${String(stamp).slice(-7)}${String(i).padStart(2, '0')}`, email: `m${i}.${stamp}@example.com`, customFields: { property_type: 'Home' }, ownerId: NEHA })).body; const d = (await M('GET', `leads/${l.id ?? l.lead.id}`)).body; return { id: d.customerId ?? d.customer?.id }; };

const product = (await A('POST', 'products', { name: `Gold club ${stamp}`, mrpPaise: 499900, gstRate: 18, accessKind: 'course', validityDays: 30 })).body;
const plan = { packageId: product.id, name: `Gold club ${stamp}`, pricePaise: 49900, every: 'monthly' };
check('a plan needs billing details', (await A('POST', 'memberships/plans', plan)).body.code === 'NO_BILLING_PROFILE');
await M('PUT', 'billing-profile', { legalName: 'Batraa Vastu Pvt Ltd', gstin: '27AAPFU0939F1ZV', stateCode: '27', address: '12 MG Road, Pune', invoicePrefix: 'MB' });
check('an open page needs Razorpay', (await A('POST', 'memberships/plans', { ...plan, isOpen: true })).body.code === 'GATEWAY_OFF');
await call('/api/v1/integrations/razorpay/setup', { token: admin, method: 'PUT', body: { values: { keyId: 'rzp_test_abc', apiSecret: 'rzp-key-secret', webhookSecret: HOOK_SECRET, mode: 'test', apiBase: 'http://localhost:4597' }, activate: true } });
const hook = (await call('/api/v1/integrations/razorpay/setup', { token: admin })).body.webhookUrl.replace(/^https?:\/\/[^/]+/, API);
const deliver = (body, secret = HOOK_SECRET) => { const raw = JSON.stringify(body); return call(hook, { method: 'POST', raw, headers: { 'X-Razorpay-Signature': createHmac('sha256', secret).update(raw).digest('hex') } }); };
let clock = Math.floor(Date.now() / 1000);
const MONTH = 30 * 86_400;
const news = (event, id, sub = {}, payment) => deliver({ event, created_at: sub.at ?? ++clock, payload: { subscription: { entity: { id, ...subs.get(id), ...sub } }, ...(payment ? { payment: { entity: payment } } : {}) } });

// ── Plans ──
check('paise are refused', (await A('POST', 'memberships/plans', { ...plan, pricePaise: 49950 })).status === 400);
const p = (await A('POST', 'memberships/plans', { ...plan, isOpen: true })).body;
check('a plan is made with its own page', /\/join\/mycompany\/gold-club/.test(p.joinUrl ?? ''), p);
check('a plan never shows gateway ids', !('providerPlanId' in p) && !('providerKeyId' in p));
check('a sales person cannot make plans', (await R('POST', 'memberships/plans', plan)).status === 403);
const edited = (await A('PATCH', `memberships/plans/${p.id}`, { description: 'Live class every week' })).body;
check('a small edit leaves the rest alone', edited.isOpen === true && edited.pricePaise === 49900 && edited.graceDays === 3, edited);

// ── Added by the team ──
const a = await person();
const added = (await M('POST', 'memberships', { planId: p.id, customerId: a.id, sendEmail: true }));
check('a member gets a page to approve on', /^https:\/\/rzp\.test\/sub_/.test(added.body.url ?? ''), added.body);
const SUB = added.body.url.split('/').pop();
check('Razorpay is asked for the right amount and period', plans[0].item.amount === 49900 && plans[0].period === 'monthly' && plans[0].interval === 1 && subs.get(SUB).total_count === 120 && subs.get(SUB).customer_notify === true, [plans[0], subs.get(SUB)]);
check('asking again gives the same page', (await M('POST', 'memberships', { planId: p.id, customerId: a.id })).body.url === added.body.url);
const id = added.body.id;
check('nobody outside sees the member', (await call(`/api/v1/memberships/${id}`, { token: other, tenant: 'abc' })).status >= 400);
check('no access before payment', !(await db.customerAccess.count({ where: { customerId: a.id, packageId: product.id } })));

// ── Payments ──
const start = clock;
check('a wrong signature is refused', (await deliver({ event: 'subscription.charged', payload: { subscription: { entity: { id: SUB, status: 'active' } }, payment: { entity: { id: 'pay_x', amount: 49900 } } } }, 'nope')).status === 401);
const pay1 = { id: `pay_1${stamp}`, amount: 49900 };
const first = { status: 'active', current_start: start, current_end: start + MONTH, charge_at: start + MONTH };
await news('subscription.charged', SUB, first, pay1);
let m = (await M('GET', `memberships/${id}`)).body;
check('the first payment makes the member active', m.status === 'active' && m.paidCount === 1 && !!m.nextChargeAt, m);
const inv = (await M('GET', `invoices/${m.charges[0].invoiceId}`)).body;
check('a GST bill is made for exactly the amount, and is paid', inv.status === 'issued' && inv.totalPaise === 49900 && inv.duePaise === 0 && inv.cgstPaise + inv.sgstPaise + inv.igstPaise > 7000 && /^MB\//.test(inv.number), inv);
const acc = await db.customerAccess.findFirst({ where: { customerId: a.id, packageId: product.id } });
const graceEnd = new Date((start + MONTH + 3 * 86_400) * 1000);
check('access is open until the paid month and the days of grace are over', acc.status === 'active' && acc.expiresAt >= graceEnd && acc.expiresAt - graceEnd < 86_400_000, acc);
check('the same payment twice changes nothing', (await news('subscription.charged', SUB, first, pay1)).body.duplicate === true && (await M('GET', `memberships/${id}`)).body.paidCount === 1);
await call('/api/v1/automation/run-now', { token: admin, method: 'POST', body: {} });
check('a running membership does not open a renewal lead', (await db.customerAccess.findUnique({ where: { id: acc.id } })).renewalLeadId === null);
const second = { status: 'active', current_start: start + MONTH, current_end: start + 2 * MONTH, charge_at: start + 2 * MONTH };
await news('subscription.charged', SUB, second, { id: `pay_2${stamp}`, amount: 49900 });
const acc2 = await db.customerAccess.findUnique({ where: { id: acc.id } });
check('the next payment moves the end by a month, on the same access', acc2.expiresAt > acc.expiresAt && (await db.customerAccess.count({ where: { customerId: a.id, packageId: product.id } })) === 1);
check('two bills, two receipts', (await db.payment.count({ where: { customerId: a.id, source: 'gateway', receiptNumber: { not: null } } })) === 2);
check('one person cannot be signed up twice', (await M('POST', 'memberships', { planId: p.id, customerId: a.id })).body.code === 'ALREADY_MEMBER');

// ── A failing payment ──
await news('subscription.pending', SUB, { status: 'pending', charge_at: clock + 86_400 });
m = (await M('GET', `memberships/${id}`)).body;
check('a failed payment is shown, and access stays', m.status === 'pending' && !!m.failedAt && m.access.status === 'active', m);
await news('subscription.activated', SUB, { status: 'active', at: start - 500 });
check('old news does not undo new news', (await M('GET', `memberships/${id}`)).body.status === 'pending');
await news('subscription.halted', SUB, { status: 'halted' });
check('a stopped membership can be paid again on its page', (await M('GET', `memberships/${id}`)).body.url?.endsWith(SUB));
const stats = (await M('GET', 'memberships')).body.stats;
check('the list counts what needs care', stats.failing === 1, stats);
await news('subscription.activated', SUB, { status: 'active', charge_at: clock + MONTH });

// ── A bill that cannot be made ──
await db.package.update({ where: { id: product.id }, data: { gstRate: 17 } });
await news('subscription.charged', SUB, second, { id: `pay_3${stamp}`, amount: 49900 });
m = (await M('GET', `memberships/${id}`)).body;
check('money is kept when its bill cannot be made', m.paidCount === 3 && !!m.charges[0].problem && !m.charges[0].invoiceId, m.charges[0]);
await db.package.update({ where: { id: product.id }, data: { gstRate: 18 } });
check('the bill can be made later', (await M('POST', `memberships/${id}/charges/${m.charges[0].id}/bill`)).status === 200 && !!(await M('GET', `memberships/${id}`)).body.charges[0].invoiceId);
await M('POST', `memberships/${id}/charges/${m.charges[0].id}/bill`);
check('and only once', (await db.invoice.count({ where: { customerId: a.id } })) === 3);

// ── News that never came ──
invoices.set(SUB, [{ status: 'paid', payment_id: `pay_4${stamp}`, amount_paid: 49900, paid_at: clock, billing_start: start + 2 * MONTH, billing_end: start + 3 * MONTH }, { status: 'paid', payment_id: pay1.id, amount_paid: 49900, paid_at: start }, { status: 'issued', payment_id: null, amount_paid: 0 }]);
Object.assign(subs.get(SUB), { status: 'active', charge_at: start + 3 * MONTH });
const checked = (await M('POST', `memberships/${id}/check`)).body;
check('a check with Razorpay finds the missing payment only', checked.found === 1 && (await M('GET', `memberships/${id}`)).body.paidCount === 4, checked);

// ── Rights ──
check('an auditor reads but cannot cancel', (await V('GET', 'memberships')).status === 200 && (await V('POST', `memberships/${id}/cancel`, {})).status === 403);
check("a sales person does not see a colleague's member", (await R('GET', `memberships/${id}`)).status >= 400);

// ── A new price ──
await A('PATCH', `memberships/plans/${p.id}`, { pricePaise: 59900 });
const b = await person();
const nb = (await M('POST', 'memberships', { planId: p.id, customerId: b.id })).body;
check('a new price is for new members only', plans.length === 2 && plans[1].item.amount === 59900 && (await M('GET', `memberships/${id}`)).body.pricePaise === 49900 && (await M('GET', `memberships/${nb.id}`)).body.pricePaise === 59900);
check('the product of a plan with members stays', (await A('PATCH', `memberships/plans/${p.id}`, { packageId: (await A('POST', 'products', { name: `Other ${stamp}`, mrpPaise: 100, gstRate: 18 })).body.id })).body.code === 'HAS_MEMBERS');
check('a plan with members is not removed', (await A('POST', `memberships/plans/${p.id}/archive`)).body.code === 'HAS_MEMBERS');

// ── Customer portal ──
await call('/api/v1/portal/settings', { token: admin, method: 'PUT', body: { isEnabled: true, title: 'Desk', welcome: null, brandColor: '#0A7F5C', supportEmail: null, supportPhone: null, showInvoices: true, showTickets: true, showAccess: true, showDocuments: true, smsTemplateId: null, ticketWorkspaceId: VASTU } });
const T = (await db.tenant.findUnique({ where: { slug: 'mycompany' } })).id;
const session = async (customerId) => { const token = `member-check-${customerId}`; await db.portalSession.create({ data: { tenantId: T, customerId, tokenHash: createHash('sha256').update(token).digest('hex'), expiresAt: new Date(Date.now() + 3_600_000) } }); return (method, path) => call(`/portal/v1/mycompany/${path}`, { token, method }); };
const PA = await session(a.id), PB = await session(b.id);
const own = (await PA('GET', 'memberships')).body;
check('the customer sees the membership and the next payment', own.length === 1 && own[0].canCancel && !!own[0].nextChargeAt && !('customerId' in own[0]), own);
check('nobody cancels for someone else', (await PB('POST', `memberships/${id}/cancel`)).status === 404 && subs.get(SUB).status === 'active');
check('data is not erased while money is still taken', (await call(`/api/v1/privacy/customers/${a.id}/erase`, { token: admin, method: 'POST', body: { confirmCode: (await db.customer.findUnique({ where: { id: a.id } })).code } })).body.code === 'HAS_MEMBERSHIP');
refuseCancel = true;
check('a refused cancel is not shown as done', (await PA('POST', `memberships/${id}/cancel`)).status === 502 && (await M('GET', `memberships/${id}`)).body.status === 'active');
refuseCancel = false;
const gone = await PA('POST', `memberships/${id}/cancel`);
m = (await M('GET', `memberships/${id}`)).body;
check('the customer cancels, Razorpay stops, what is paid stays', gone.status === 200 && subs.get(SUB).status === 'cancelled' && m.status === 'cancelled' && m.endedBy === 'customer' && m.access.status === 'active', m);
await news('subscription.activated', SUB, { status: 'active' });
check('a cancelled membership stays cancelled', (await M('GET', `memberships/${id}`)).body.status === 'cancelled');
subs.get(nb.url.split('/').pop()).status = 'cancelled';
check('cancelling what is already over at Razorpay works', (await M('POST', `memberships/${nb.id}/cancel`, { reason: 'Changed their mind' })).status === 200);

// ── Public page, with free days ──
const trial = (await A('POST', 'memberships/plans', { ...plan, name: `Trial ${stamp}`, trialDays: 7, cycles: 6, isOpen: true })).body;
const pub = (path, body) => call(`/public/memberships/mycompany/${path}`, { method: body ? 'POST' : 'GET', body });
const page = (await pub(trial.slug)).body;
check('the page shows the price and the free days, nothing else', page.pricePaise === 49900 && page.trialDays === 7 && !('id' in page) && !('packageId' in page), page);
const mob = `8${String(stamp).slice(-7)}77`;
const form = { name: 'Walk In', mobile: mob, email: `walk.${stamp}@example.com`, agreed: true };
check('nobody joins without agreeing', (await pub(`${trial.slug}/join`, { ...form, agreed: false })).status === 400);
check('a robot gets no payment page', !(await pub(`${trial.slug}/join`, { ...form, website: 'x' })).body.payUrl);
const joined = (await pub(`${trial.slug}/join`, form)).body;
const TSUB = joined.payUrl?.split('/').pop(), t = subs.get(TSUB);
check('joining makes a lead and opens the payment page', !!t && t.total_count === 6 && t.start_at - t.expire_by === 7 * 86_400 && (await db.lead.count({ where: { customer: { mobile: { contains: mob } }, source: 'membership' } })) === 1, joined);
await news('subscription.authenticated', TSUB, { status: 'authenticated', charge_at: t.start_at });
const tm = await db.membership.findFirst({ where: { providerId: TSUB } });
check('free days open the access without a bill', tm.status === 'authenticated' && !!tm.accessId && !!tm.consentAt && !(await db.invoice.count({ where: { customerId: tm.customerId } })), tm);
const again = (await pub(`${trial.slug}/join`, form)).body;
check('a stranger cannot find out who is a member', again.ok && !again.payUrl && !/already/i.test(again.message), again);
await A('PATCH', `memberships/plans/${trial.id}`, { isOpen: false });
check('a closed page is gone', (await pub(trial.slug)).status === 404 && (await pub(`${trial.slug}/join`, form)).status === 404);
const exported = await call(`/api/v1/privacy/customers/${tm.customerId}/export`, { token: admin });
check("the customer's data export has the membership", exported.status === 200 && JSON.stringify(exported.body).includes(trial.name), exported.status);

await db.$disconnect(); server.close();
console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
