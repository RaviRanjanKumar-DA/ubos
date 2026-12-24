// End-to-end checks for slice 8.5 (affiliate links): the program's rules, joining from the customer portal, links and
// visits, leads and paid event tickets counted for the right person, own purchases, cancelling, pay-to details,
// permissions, isolation, erasing. Razorpay is a local stand-in on :4597.
// Usage: yarn verify:affiliates   (freshly seeded API, Mailpit running)

import { createServer } from 'node:http';
import { createHmac } from 'node:crypto';

const API = process.env.API_URL ?? 'http://localhost:4000';
const MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
const HOOK_SECRET = 'whsec-affiliates-test';
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 500)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body, raw, headers = {} } = {}) {
  const h = { 'Content-Type': 'application/json', ...headers };
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  if (workspace) h['X-Workspace'] = workspace;
  const res = await fetch(path.startsWith('http') ? path : API + path, { method, headers: h, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}
const until = async (fn, ms = 10_000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await new Promise((r) => setTimeout(r, 300)); } };
const mails = async (to) => ((await (await fetch(`${MAILPIT}/api/v1/messages`)).json()).messages ?? []).filter((m) => m.To?.some((x) => x.Address === to));
const login = async (id, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier: id, password: PASSWORD } })).body.accessToken;

let seq = 0;
const server = createServer((req, res) => {
  req.resume(); req.on('end', () => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ id: `plink_af${++seq}`, short_url: `https://rzp.test/af${seq}`, status: 'created' })); });
});
await new Promise((r) => server.listen(4597, r));

const [admin, manager, rm, abc] = [await login('admin@mycompany.local'), await login('manager@mycompany.local'), await login('arjun'), await login('admin@abc.local', 'abc')];
const VASTU = (await call('/api/v1/auth/me', { token: admin })).body.workspaces.find((w) => w.name.startsWith('Vastu')).id;
const A = { token: admin, workspace: VASTU }, M = { token: manager, workspace: VASTU }, O = { token: admin };
const stamp = Date.now();
const hrs = (h) => new Date(Date.now() + h * 3_600_000).toISOString();
const mob = (n) => `94${String(stamp).slice(-6)}${String(n).padStart(2, '0')}`;
const email = (n) => `aff${n}.${stamp}@example.com`;
const P = (path, opts = {}) => call(`/portal/v1/mycompany${path}`, { tenant: null, ...opts });
const signIn = async (n) => {
  const l = await P('/login', { method: 'POST', body: { identifier: email(n) } });
  const code = await until(async () => (await mails(email(n))).map((m) => m.Subject?.match(/\b\d{6}\b/)?.[0]).find(Boolean));
  return (await P('/verify', { method: 'POST', body: { challenge: l.body.challenge, code } })).body.token;
};
const visit = (ref, page, org = 'mycompany') => call(`/public/affiliate/${org}/visit`, { tenant: null, method: 'POST', body: { ref, page } });
const partners = async () => (await call('/api/v1/partners', O)).body.partners;
const comms = async (id) => (await call(`/api/v1/partners/commissions?partnerId=${id}`, O)).body;
const PROGRAM = { isEnabled: true, selfJoin: true, review: true, commissionPct: 10, commissionFlatPaise: 0, linkDays: 45, terms: 'No spam.', allEvents: true, targets: [] };
const saveProgram = (body, who = O) => call('/api/v1/affiliates/settings', { ...who, method: 'PUT', body: { ...PROGRAM, ...body } });

try {
  await fetch(`${MAILPIT}/api/v1/messages`, { method: 'DELETE' });
  await call('/api/v1/portal/settings', { token: admin, method: 'PUT', body: { isEnabled: true, title: 'Batraa Customer Desk', welcome: null, brandColor: '#0A7F5C', supportEmail: null, supportPhone: null, showInvoices: true, showTickets: true, showAccess: true, showDocuments: true, smsTemplateId: null, ticketWorkspaceId: VASTU } });
  await call('/api/v1/integrations/razorpay/setup', { token: admin, method: 'PUT', body: { values: { keyId: 'rzp_test_af', apiSecret: 'rzp-af-secret', webhookSecret: HOOK_SECRET, mode: 'test', apiBase: 'http://localhost:4597' }, activate: true } });
  const hookUrl = (await call('/api/v1/integrations/razorpay/setup', { token: admin })).body.webhookUrl;
  const pay = (n, amount) => { const raw = JSON.stringify({ event: 'payment_link.paid', payload: { payment_link: { entity: { id: `plink_af${n}`, amount_paid: amount, status: 'paid' } }, payment: { entity: { id: `pay_af_${stamp}_${n}`, amount, method: 'upi', captured: true } } } }); return call(hookUrl, { tenant: null, method: 'POST', raw, headers: { 'X-Razorpay-Signature': createHmac('sha256', HOOK_SECRET).update(raw).digest('hex') } }); };

  // ── Set-up: a form, a paid and a free event, a customer ──
  const mkEvent = async (title, pricePaise) => { const e = (await call('/api/v1/events', { ...M, method: 'POST', body: { title, kind: 'workshop', mode: 'online', startsAt: hrs(72), endsAt: hrs(74), pricePaise } })).body; await call(`/api/v1/events/${e.id}`, { ...M, method: 'PATCH', body: { status: 'published', pricePaise } }); return e; };
  const paid = await mkEvent(`Vastu Masterclass ${stamp}`, 100_000);
  const free = await mkEvent(`Free Talk ${stamp}`, 0);
  const form = (await call('/api/v1/forms', { ...A, method: 'POST', body: { name: `Enquiry ${stamp}`, title: 'Ask us', fields: [{ target: 'name', label: 'Name', required: true }, { target: 'mobile', label: 'Mobile', required: true }, { target: 'email', label: 'Email', required: false }] } })).body;
  const register = (e, n, name, ref) => call(`/public/events/mycompany/${e.slug}/register`, { tenant: null, method: 'POST', body: { name, mobile: mob(n), email: email(n), ...(ref ? { _ref: ref } : {}) } });
  const ask = (n, name, ref) => call(`/public/forms/mycompany/${form.slug}`, { tenant: null, method: 'POST', body: { name, mobile: mob(n), email: email(n), ...(ref ? { _ref: ref } : {}) } });
  const regs = async (e) => (await call(`/api/v1/events/${e.id}/registrations`, M)).body;
  await register(free, 1, 'Riya Sharma');
  await register(free, 2, 'Kabir Rao');

  // ── Rules ──
  const off = (await call('/api/v1/affiliates/settings', O)).body;
  check('the program is off until someone turns it on', off.settings.isEnabled === false && off.settings.targets.length === 0, off.settings);
  const noPerm = [await saveProgram({}, { token: rm, workspace: VASTU }), await saveProgram({}, M)];
  check('only someone who manages partners for the whole organization can change the rules', noPerm.every((r) => r.status === 403), noPerm.map((r) => r.status));
  const bad = [await saveProgram({ commissionPct: 90 }), await saveProgram({ linkDays: 0 }), await saveProgram({ targets: ['https://evil.example'] }), await saveProgram({ commissionPct: 0 })];
  check('wrong rules are refused', bad.every((r) => r.status === 400), bad.map((r) => r.status));
  const riya = await signIn(1);
  check('a customer sees nothing while the program is off', (await P('/affiliate', { token: riya })).body.status === 'off' && (await P('/affiliate/join', { token: riya, method: 'POST', body: { accept: true } })).status === 404);
  const set = await saveProgram({ targets: [`form:${form.id}`] });
  check('the rules are saved', set.status < 300 && (await call('/api/v1/affiliates/settings', O)).body.settings.linkDays === 45, set.body);

  // ── Joining ──
  const offer = (await P('/affiliate', { token: riya })).body;
  check('a customer sees the offer and its rules before joining', offer.status === 'none' && offer.commissionPct === 10 && offer.terms === 'No spam.', offer);
  const noAccept = await P('/affiliate/join', { token: riya, method: 'POST', body: {} });
  const [j1, j2] = await Promise.all([P('/affiliate/join', { token: riya, method: 'POST', body: { accept: true } }), P('/affiliate/join', { token: riya, method: 'POST', body: { accept: true } })]);
  const mine = (await partners()).filter((p) => p.name === 'Riya Sharma');
  check('joining needs a yes and makes one request, also when pressed twice', noAccept.status === 400 && j1.body.status === 'requested' && j2.body.status === 'requested' && mine.length === 1 && mine[0].kind === 'affiliate', [noAccept.status, j1.body, j2.body, mine.length]);
  const R = mine[0];
  const early = (await P('/affiliate', { token: riya })).body;
  check('no links before the request is accepted', early.status === 'requested' && !early.sharing, early);
  const yes = await call(`/api/v1/affiliates/requests/${R.id}`, { ...O, method: 'POST', body: { approve: true } });
  const twice = await call(`/api/v1/affiliates/requests/${R.id}`, { ...O, method: 'POST', body: { approve: false } });
  const told = await until(async () => (await mails(email(1))).find((m) => m.Subject?.includes('earn')));
  check('a request is answered once and the customer hears about it', yes.status === 200 && twice.status === 404 && !!told, [yes.status, twice.status]);
  const act = (await P('/affiliate', { token: riya })).body;
  const ref = new URL(act.sharing.links[0].url).searchParams.get('ref');
  check('the affiliate gets links to open events and the ticked form only', act.status === 'active' && act.sharing.links.length === 3 && act.sharing.links.every((l) => l.url.endsWith(`?ref=${ref}`)) && act.sharing.links.some((l) => l.url.includes(`/f/mycompany/${form.slug}`)), act.sharing.links);

  // ── Visits ──
  const v1 = await visit(ref, `/e/mycompany/${paid.slug}`); await visit(ref, `/e/mycompany/${paid.slug}`);
  const v2 = await visit('zzzzzzz', `/e/mycompany/${paid.slug}`);
  await visit(ref, '/app/leads'); await visit(ref, '/e/abc/something');
  check('visits through the link are counted, unknown codes and other pages are not', v1.body.days === 45 && v2.body.days === 0 && (await P('/affiliate', { token: riya })).body.sharing.visits === 2, [v1.body, v2.body]);

  // ── A lead from a form ──
  await ask(11, 'Meera Joshi', ref);
  await ask(12, 'Direct Person');
  await ask(13, 'Wrong Code', 'zzzzzzz');
  const detail = (await call(`/api/v1/partners/${R.id}`, O)).body;
  check('a new lead from the link is counted for the affiliate, others are not', detail.leads.length === 1 && detail.leads[0].name === 'Meera Joshi', detail.leads);
  const lead = (await call(`/api/v1/leads/${detail.leads[0].id}`, A)).body;
  check('the lead says whose link it came through, and the code is not kept as a field', JSON.stringify(lead).includes('Came through the link of Riya Sharma') && !JSON.stringify(lead.customFields ?? {}).includes(ref), null);
  await ask(12, 'Direct Person', ref);
  check('a lead the team already had stays with the team', (await call(`/api/v1/partners/${R.id}`, O)).body.leads.length === 1);

  // ── A paid ticket ──
  const t1 = await register(paid, 21, 'Suresh Nair', ref); const n1 = seq;
  check('no commission before the ticket is paid', !!t1.body.payUrl && (await comms(R.id)).length === 0, t1.body);
  await pay(n1, 100_000); await pay(n1, 100_000);
  const c1 = await comms(R.id);
  check('a paid ticket makes one commission from its price, also when the payment is reported twice', c1.length === 1 && c1[0].kind === 'ticket' && c1[0].basePaise === 100_000 && c1[0].amountPaise === 10_000 && c1[0].status === 'pending', c1);
  await register(free, 22, 'Free Guest', ref);
  check('a free ticket earns nothing', (await comms(R.id)).length === 1);
  await register(paid, 1, 'Riya Sharma', ref); await pay(seq, 100_000);
  check('nobody earns on their own ticket', (await comms(R.id)).length === 1);
  await register(paid, 12, 'Direct Person', ref); await pay(seq, 100_000);
  const c2 = await comms(R.id);
  check('a ticket bought through the link by someone the team already knew still earns', c2.length === 2 && (await call(`/api/v1/partners/${R.id}`, O)).body.leads.every((l) => l.name !== 'Direct Person'), c2.length);
  const known = (await regs(paid)).find((r) => r.name === 'Direct Person');
  await call(`/api/v1/event-registrations/${known.id}/cancel`, { ...M, method: 'POST', body: {} });
  check('a cancelled ticket takes its commission back', (await comms(R.id)).find((c) => c.leadName === 'Direct Person')?.status === 'cancelled', await comms(R.id));

  // ── Pay-to details ──
  await P('/affiliate/pay-to', { token: riya, method: 'PUT', body: { payTo: 'riya@upi' } });
  const adminView = (await call(`/api/v1/partners/${R.id}`, O)).body.partner; const mgrView = (await call(`/api/v1/partners/${R.id}`, M)).body.partner;
  check('pay-to details are shown to whoever pays, never in lists or in stored form', adminView.payTo === 'riya@upi' && !mgrView?.payTo && !JSON.stringify(await partners()).includes('payTo') && !('payToEnc' in adminView), [adminView.payTo, mgrView?.payTo]);
  const id = c1[0].id;
  await call(`/api/v1/partners/commissions/${id}/status`, { ...O, method: 'POST', body: { status: 'approved' } });
  await call(`/api/v1/partners/commissions/${id}/status`, { ...O, method: 'POST', body: { status: 'paid', paidRef: 'UTR123' } });
  const earned = (await P('/affiliate', { token: riya })).body.earnings;
  check('the affiliate follows the earnings and sees only first names', earned.paidPaise === 10_000 && earned.leads === 3 && earned.commissions.some((c) => c.who === 'Suresh' && c.paidRef === 'UTR123') && !JSON.stringify(earned).includes('Nair'), earned);

  // ── Others ──
  const kabir = await signIn(2);
  await saveProgram({ targets: [], review: false });
  const k = await P('/affiliate/join', { token: kabir, method: 'POST', body: { accept: true } });
  const kv = (await P('/affiliate', { token: kabir })).body;
  check('without review a customer can start at once and sees only their own numbers', k.body.status === 'active' && kv.earnings.leads === 0 && !kv.earnings.commissions.length && !JSON.stringify(kv).includes(ref), kv);
  check('nobody can look without signing in', (await P('/affiliate')).status === 401);
  await call(`/api/v1/partners/${R.id}`, { ...O, method: 'PATCH', body: { status: 'paused' } });
  await ask(14, 'After Pause', ref);
  check('a paused affiliate has no links and gets no new leads', (await P('/affiliate', { token: riya })).body.status === 'paused' && !(await call(`/api/v1/partners/${R.id}`, O)).body.leads.some((l) => l.name === 'After Pause') && (await visit(ref, `/e/mycompany/${paid.slug}`)).body.days === 0);
  await call(`/api/v1/partners/${R.id}`, { ...O, method: 'PATCH', body: { status: 'active' } });
  await saveProgram({ isEnabled: false });
  await ask(15, 'After Off', ref);
  check('with the program off the links count nothing', !(await call(`/api/v1/partners/${R.id}`, O)).body.leads.some((l) => l.name === 'After Off'));
  await saveProgram({});

  const X = { token: abc, tenant: 'abc' };
  await call('/api/v1/affiliates/settings', { ...X, method: 'PUT', body: PROGRAM });
  const other = [await call(`/api/v1/affiliates/requests/${R.id}`, { ...X, method: 'POST', body: { approve: true } }), await call(`/api/v1/partners/${R.id}`, X)];
  check('another organization cannot use, see or answer for this affiliate', other.every((r) => r.status === 404) && (await visit(ref, '/e/abc/x', 'abc')).body.days === 0, other.map((r) => r.status));

  const custId = (await call(`/api/v1/leads/${(await regs(free)).find((r) => r.name === 'Riya Sharma').leadId}`, A)).body.customerId;
  const cust = (await call(`/api/v1/customers/${custId}`, O)).body;
  const erase = await call(`/api/v1/privacy/customers/${custId}/erase`, { ...O, method: 'POST', body: { confirmCode: cust.code ?? cust.customer?.code } });
  const after = (await partners()).find((p) => p.id === R.id);
  check('erasing the customer clears the affiliate and stops the links', erase.status === 200 && after.name !== 'Riya Sharma' && !after.email && after.status === 'paused' && (await visit(ref, `/e/mycompany/${paid.slug}`)).body.days === 0, [erase.body, after]);
  const audit = JSON.stringify((await call('/api/v1/audit-logs', O)).body);
  check('rules, joining, answers and pay-to changes are audited, without the details', ['affiliate.settings_changed', 'affiliate.joined', 'affiliate.approved', 'partner.pay_to_changed'].every((a) => audit.includes(a)) && !audit.includes('riya@upi'), null);
} catch (e) {
  check('the suite ran to the end', false, String(e?.stack ?? e));
} finally {
  server.close();
}
console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
