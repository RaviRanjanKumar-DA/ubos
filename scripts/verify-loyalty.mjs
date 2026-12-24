// End-to-end checks for slice 8.6: loyalty points: rules, earning on payments, using points on an invoice, taking them back
// on a voided payment or a refund, expiry, two people at once, access, customer portal, merge, export and erasure.
// Usage: yarn verify:loyalty   (API running, freshly seeded, Mailpit on :8025, DATABASE_URL set).
import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient();

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 400)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body } = {}) {
  const h = { 'Content-Type': 'application/json', 'X-Tenant': tenant };
  if (token) h.Authorization = `Bearer ${token}`;
  if (workspace) h['X-Workspace'] = workspace;
  const res = await fetch(API + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}
const login = async (identifier, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier, password: PASSWORD } })).body.accessToken;

const [admin, manager, rm, auditor, abc] = [await login('admin@mycompany.local'), await login('manager@mycompany.local'), await login('arjun'), await login('auditor@mycompany.local'), await login('admin@abc.local', 'abc')];
const VASTU = (await call('/api/v1/auth/me', { token: admin })).body.workspaces.find((w) => w.name === 'Vastu Consultation / Audit').id;
const NEHA = (await call('/api/v1/users', { token: admin })).body.find((u) => u.email === 'manager@mycompany.local').id;
const req = (method) => (p, body, token = manager) => call(p, { token, workspace: VASTU, method, body: method === 'GET' ? undefined : body ?? {} });
const get = (p, token) => req('GET')(p, undefined, token), post = req('POST'), put = req('PUT');
const MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025';
const stamp = Date.now(), EMAIL = `points.${stamp}@example.com`;
const org = (p, method = 'GET', body, token = admin, tenant) => call(p, { token, method, body, tenant });
const RULES = { enabled: true, earnPer100: 5, valuePaise: 100, minRedeem: 50, maxPct: 20, expiryMonths: 12 };
await put('/api/v1/billing-profile', { legalName: 'Batraa Vastu Pvt Ltd', gstin: '27AAPFU0939F1ZV', stateCode: '27', address: '12 MG Road, Pune', invoicePrefix: 'VA' });
let seq = 0;
const newLead = async (email) => {
  const r = (await post('/api/v1/leads', { name: `Points ${stamp} ${++seq}`, mobile: `9${String(stamp + seq * 7).slice(-9)}`, ...(email ? { email } : {}), customFields: { property_type: 'Home' }, ownerId: NEHA })).body;
  const id = r.id ?? r.lead.id, l = (await get(`/api/v1/leads/${id}`)).body;
  return { lead: id, customer: l.customerId ?? l.customer.id };
};
const a = await newLead(EMAIL);
const one = async (id) => (await get(`/api/v1/invoices/${id}`)).body;
const invoice = async (lead, unitPaise, qty = 1) => { const d = (await post('/api/v1/invoices', { leadId: lead, items: [{ description: 'Site visit', hsnSac: '9983', qty, unitPaise, gstBp: 1800 }], placeOfSupply: '27' })).body; await post(`/api/v1/invoices/${d.id}/issue`); return one(d.id); };
const pay = async (id, amountPaise) => (await post(`/api/v1/invoices/${id}/payments`, { amountPaise, mode: 'upi' })).body;
const book = async (c = a.customer, token) => (await get(`/api/v1/customers/${c}/loyalty`, token)).body;
const use = (id, points, token) => post(`/api/v1/invoices/${id}/loyalty`, { points }, token);
const on = async (id) => (await get(`/api/v1/invoices/${id}/loyalty`)).body;

// Off until switched on
const early = await invoice(a.lead, 100_000);
await pay(early.id, early.totalPaise);
check('nothing is earned while points are off', (await book()).balance === 0 && (await on(early.id)).enabled === false);
check('points cannot be used or changed while off', (await use(early.id, 50)).body.code === 'LOYALTY_OFF' && (await post(`/api/v1/customers/${a.customer}/loyalty/adjust`, { points: 10, reason: 'gift' })).body.code === 'LOYALTY_OFF');
check('only an organization admin changes the rules', (await put('/api/v1/loyalty', RULES)).status === 403 && (await org('/api/v1/loyalty', 'PUT', RULES, rm)).status === 403);
check('rules that make no sense are refused', (await Promise.all([{ earnPer100: 0 }, { valuePaise: -5 }, { maxPct: 101 }, { earnPer100: 100, valuePaise: 100 }, { expiryMonths: 0 }, { extra: 1 }].map((x) => org('/api/v1/loyalty', 'PUT', { ...RULES, ...x })))).every((r) => r.status === 400));
const saved = await org('/api/v1/loyalty', 'PUT', RULES);
check('the admin switches points on', saved.status === 200 && saved.body.enabled && !!saved.body.startedAt, saved.body);
check('a manager sees the page but cannot edit', (await get('/api/v1/loyalty')).body.canEdit === false && (await org('/api/v1/loyalty')).body.canEdit === true);

// Earning
const inv = await invoice(a.lead, 1_000_000); // 10,000 + 18% = 11,800
const old = await post(`/api/v1/invoices/${early.id}/payments`, { amountPaise: 100, mode: 'upi' });
check('a paid invoice takes no more', old.status === 400);
const p1 = await pay(inv.id, 500_000), p2 = await pay(inv.id, 99_99);
let b = await book();
check('points come with each payment, parts of a point dropped', b.balance === 250 + 4 && b.entries.length === 2 && b.entries.every((e) => e.kind === 'earn'), b);
check('they expire after the months in the rules', new Date(b.entries[0].expiresAt) > new Date(Date.now() + 360 * 86_400_000), b.entries[0]);
const lp = await post(`/api/v1/leads/${a.lead}/payments`, { amountPaise: 100_000, kind: 'token', mode: 'cash' });
const back = await post(`/api/v1/leads/${a.lead}/payments`, { amountPaise: 100_000, kind: 'token', mode: 'cash', receivedAt: new Date(Date.now() - 3 * 86_400_000).toISOString() });
check('a payment without an invoice earns too, one from before the start does not', lp.status < 300 && back.status < 300 && (await book()).balance === 304, (await book()).balance);

// Using
let o = await on(inv.id);
check('the invoice says how many can be used', o.balance === 304 && o.usable === 304 && o.valuePaise === 100, o);
check('too many, too few and nonsense are refused', (await use(inv.id, 305)).body.code === 'TOO_MANY_POINTS' && (await use(inv.id, 49)).body.code === 'TOO_FEW_POINTS' && (await use(inv.id, -50)).status === 400 && (await use(inv.id, 60.5)).status === 400);
const race = await Promise.all([1, 2].map(() => use(inv.id, 200)));
check('two at once cannot use the same points', race.filter((r) => r.status === 201).length === 1 && race.some((r) => r.body.code === 'TOO_MANY_POINTS'), race.map((r) => r.body));
const used = race.find((r) => r.status === 201).body;
let cur = await one(inv.id);
check('₹200 less is due, GST stays', used.totalPaise === 20_000 && used.balance === 104 && cur.creditedPaise === 20_000 && cur.duePaise === 1_180_000 - 509_999 - 20_000 && cur.cgstPaise === inv.cgstPaise, cur.duePaise);
const cn = (await get(`/api/v1/credit-notes/${used.id}`)).body;
check('it is a credit note without GST that names the points', cn.withGst === false && cn.cgstPaise === 0 && cn.reasonText === 'Loyalty points used' && /200 loyalty points/.test(cn.note), cn);
check('nobody can make such a note by hand', (await post(`/api/v1/invoices/${inv.id}/credit-notes`, { reason: 'points', lines: [{ itemId: inv.items[0].id, taxablePaise: 100 }] })).status === 400);
const small = await invoice(a.lead, 40_000); // 472, 20% = 94
check('no more than the share of the invoice', (await on(small.id)).usable === 94, await on(small.id));
await use(small.id, 60);
check('what was already used on it counts', (await on(small.id)).usable === 0, await on(small.id));
const cancel = await post(`/api/v1/credit-notes/${used.id}/cancel`, { reason: 'customer changed their mind' });
const twice = await post(`/api/v1/credit-notes/${used.id}/cancel`, { reason: 'again please' });
check('cancelling the note gives the points back, once', cancel.status === 200 && twice.body.code === 'ALREADY_CANCELLED' && (await book()).balance === 244 && (await one(inv.id)).duePaise === 1_180_000 - 509_999, (await book()).balance);
const draft = (await post('/api/v1/invoices', { leadId: a.lead, items: [{ description: 'x', hsnSac: '9983', qty: 1, unitPaise: 100_000, gstBp: 1800 }], placeOfSupply: '27' })).body;
check('not on a draft', (await use(draft.id, 50)).body.code === 'TOO_MANY_POINTS' && (await on(draft.id)).usable === 0);

// Money going back
const v = await Promise.all([1, 2].map(() => post(`/api/v1/payments/${p1.id}/void`, { reason: 'bounced' })));
b = await book();
check('a voided payment takes its points back, once', v.some((r) => r.status < 300) && b.balance === -6 && b.entries.filter((e) => e.kind === 'reverse').length === 1, [v.map((r) => r.status), b.balance]);
check('points already used are owed and cannot be used', (await on(inv.id)).usable === 0);
await post(`/api/v1/leads/${a.lead}/payments`, { amountPaise: 20_000, kind: 'token', mode: 'cash' });
check('new points settle that first', (await book()).balance === 4, (await book()).balance);
const r = await newLead();
const full = await invoice(r.lead, 1_000_000);
await pay(full.id, 1_180_000); // 590 points
const ret = (await post(`/api/v1/invoices/${full.id}/credit-notes`, { reason: 'return', lines: [{ itemId: full.items[0].id, taxablePaise: 500_000 }] })).body;
await post(`/api/v1/credit-notes/${ret.id}/refund`, { amountPaise: 590_000, mode: 'upi' });
check('a refund takes the same share of the points', (await book(r.customer)).balance === 295, await book(r.customer));
await post(`/api/v1/credit-notes/${ret.id}/refund/undo`, { reason: 'wrong entry' });
check('removing the refund gives them back', (await book(r.customer)).balance === 590, (await book(r.customer)).balance);

// By hand, and expiry
const adj = (points, reason, token, c = r.customer) => post(`/api/v1/customers/${c}/loyalty/adjust`, { points, reason }, token);
check('points by hand need a reason and enough points', (await adj(10, '')).status === 400 && (await adj(0, 'nothing')).status === 400 && (await adj(-591, 'too many')).body.code === 'NOT_ENOUGH');
check('they are added and taken away', (await adj(20, 'Diwali gift')).body.balance === 610 && (await adj(-10, 'mistake')).body.balance === 600);
await prisma.loyaltyEntry.updateMany({ where: { customerId: r.customer, left: { gt: 0 } }, data: { expiresAt: new Date(Date.now() - 1000) } });
check('expired points are gone', (await book(r.customer)).balance === 0);
const e = await newLead();
await adj(100, 'expires soon', manager, e.customer);
await prisma.loyaltyEntry.updateMany({ where: { customerId: e.customer }, data: { expiresAt: new Date(Date.now() + 5 * 86_400_000) } });
check('points about to expire are shown', (await book(e.customer)).expiring === 100 && !!(await book(e.customer)).expiringAt);

// Who can do what
check('an auditor can look but not change', (await book(a.customer, auditor)).canAdjust === false && (await adj(10, 'let me', auditor)).status === 403 && (await use(inv.id, 50, auditor)).status === 403, (await book(a.customer, auditor)));
check('someone else\'s customer is not shown to a salesperson', (await get(`/api/v1/customers/${a.customer}/loyalty`, rm)).status === 404 && (await use(inv.id, 50, rm)).status === 404 && (await adj(10, 'please', rm)).status === 403, (await get(`/api/v1/customers/${a.customer}/loyalty`, rm)).status);
check('nor on their list', !(await get('/api/v1/loyalty', rm)).body.customers.some((c) => c.id === e.customer));
const other = (p, method, body) => call(p, { token: abc, tenant: 'abc', method, body });
// Their plan has no invoices; switched on here so the answer comes from the data, not the plan.
const abcId = (await prisma.tenant.findUniqueOrThrow({ where: { slug: 'abc' } })).id;
for (const featureKey of ['module.finance', 'svc.invoices', 'svc.loyalty']) await prisma.tenantEntitlement.upsert({ where: { tenantId_featureKey: { tenantId: abcId, featureKey } }, create: { tenantId: abcId, featureKey, enabled: true }, update: { enabled: true } });
const [oc, oi, ol] = await Promise.all([other(`/api/v1/customers/${a.customer}/loyalty`), other(`/api/v1/invoices/${inv.id}/loyalty`, 'POST', { points: 50 }), other('/api/v1/loyalty')]);
check('another organization sees nothing', oc.status === 404 && oi.status === 404 && ol.body.settings?.enabled === false && ol.body.customers.length === 0, [oc, oi, ol]);
await prisma.tenantEntitlement.deleteMany({ where: { tenantId: abcId, featureKey: { in: ['module.finance', 'svc.invoices', 'svc.loyalty'] } } });
const list = (await org(`/api/v1/loyalty?q=${encodeURIComponent(`Points ${stamp} 3`)}`)).body;
check('the list finds a customer and adds up', list.customers.length === 1 && list.customers[0].points === 100 && list.stats.balance === 104 && list.stats.worthPaise === 10_400, list);

// Customer portal
const P = async (path, body, token) => { const x = await fetch(`${API}/portal/v1/mycompany${path}`, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) }); return { status: x.status, body: await x.json().catch(() => null) }; };
const savedPortal = await org('/api/v1/portal/settings', 'PUT', { isEnabled: true, title: 'Customer Desk', welcome: 'Welcome', brandColor: '#0A7F5C', supportEmail: null, supportPhone: null, showInvoices: true, showTickets: true, showAccess: true, showDocuments: true, smsTemplateId: null, ticketWorkspaceId: VASTU });
const l = await P('/login', { identifier: EMAIL });
let code; for (let i = 0; i < 30 && !code; i++) { const m = (await (await fetch(`${MAILPIT}/api/v1/messages`)).json()).messages.find((x) => x.To?.some((t) => t.Address === EMAIL) && /\d{6}/.test(x.Subject)); code = m?.Subject.match(/\d{6}/)[0]; if (!code) await new Promise((z) => setTimeout(z, 300)); }
const s = await P('/verify', { challenge: l.body?.challenge, code });
const mine = await P('/points', undefined, s.body?.token);
check('the customer sees their points in the portal, without the team\'s notes', mine.body?.points?.balance === 4 && mine.body.points.entries.length > 5 && mine.body.points.entries.every((x) => !('note' in x)), [savedPortal.status, l.status, s.status, mine]);
check('not without signing in', (await P('/points')).status === 401);

// Merge, export, erase
const m = await org('/api/v1/customers/merge', 'POST', { primaryId: a.customer, duplicateId: e.customer, reason: 'same person' });
check('points move with a merged customer', m.status === 200 && (await book()).balance === 104, [m.body, (await book()).balance]);
await org(`/api/v1/customers/merges/${m.body.mergeId}/undo`, 'POST', {});
const exp = await org(`/api/v1/privacy/customers/${r.customer}/export`);
check('points are in the customer\'s data export', exp.body.loyaltyPoints?.some((x) => x.note === 'Diwali gift'), Object.keys(exp.body));
const c = (await org(`/api/v1/customers/${r.customer}`)).body;
await org(`/api/v1/privacy/customers/${r.customer}/erase`, 'POST', { confirmCode: c.code });
check('erasing clears the notes and stops new points', !(await book(r.customer)).entries.some((x) => x.note === 'Diwali gift') && (await adj(10, 'after erase')).body.code === 'ERASED');
await org('/api/v1/loyalty', 'PUT', { ...RULES, enabled: false });
await post(`/api/v1/leads/${a.lead}/payments`, { amountPaise: 100_000, kind: 'token', mode: 'cash' });
b = await book();
check('switched off: nothing new, old points kept', b.enabled === false && b.balance === 4, b.balance);
const log = (await org('/api/v1/audit-logs?entity=loyalty')).body;
check('rule changes are in the audit log', JSON.stringify(log).includes('loyalty.settings_changed'), log);

await prisma.$disconnect();
console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll loyalty checks passed');
process.exit(failures ? 1 : 0);
