// End-to-end checks for slice 5.4 (customer portal): settings and branding, one-time code and magic-link sign-in
// (same answer for unknown people, wrong-code lockout, rate limit), the customer's own invoices / receipts / Pay now,
// tickets (raise, reply, reopen, no internal notes), access with licence key, shared documents, sections switched off,
// sign-out, invites, isolation between customers and organizations, audit.
// Usage: npm run verify:portal   (API running, freshly seeded, Mailpit on :8025; uses a Razorpay stand-in on :4597)

import { createServer } from 'node:http';

const API = process.env.API_URL ?? 'http://localhost:4000';
const MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 400)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body, raw, type } = {}) {
  const h = {};
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  if (workspace) h['X-Workspace'] = workspace;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  if (raw) h['Content-Type'] = type ?? 'application/octet-stream';
  const res = await fetch(API + path, { method, headers: h, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  const buf = Buffer.from(await res.arrayBuffer());
  let json;
  try { json = JSON.parse(buf.toString()); } catch { json = buf; }
  return { status: res.status, body: json, type: res.headers.get('content-type') };
}
const login = async (id, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier: id, password: PASSWORD } })).body.accessToken;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mails = async (to) => ((await (await fetch(`${MAILPIT}/api/v1/messages`)).json()).messages ?? []).filter((m) => m.To?.some((x) => x.Address === to));
const mailBody = async (id) => (await (await fetch(`${MAILPIT}/api/v1/message/${id}`)).json()).Text ?? '';
const until = async (fn, ms = 10_000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await sleep(300); } };

// Razorpay stand-in for Pay now.
const made = [];
const server = createServer((req, res) => {
  let data = ''; req.on('data', (c) => (data += c));
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json');
    if (/\/cancel$/.test(req.url)) return res.end('{"status":"cancelled"}');
    if (req.url === '/v1/payment_links') { made.push(JSON.parse(data)); return res.end(JSON.stringify({ id: `plink_p${made.length}`, short_url: `https://rzp.test/p${made.length}` })); }
    res.statusCode = 404; res.end('{}');
  });
});
await new Promise((r) => server.listen(4597, r));

const admin = await login('admin@mycompany.local');
const manager = await login('manager@mycompany.local');
const me = (await call('/api/v1/auth/me', { token: admin })).body;
const VASTU = Object.fromEntries(me.workspaces.map((w) => [w.name, w.id]))['Vastu Consultation / Audit'];
const A = { token: admin, workspace: VASTU };
const M = { token: manager, workspace: VASTU };
const P = (path, opts = {}) => call(`/portal/v1/mycompany${path}`, { tenant: null, ...opts });
const stamp = Date.now();
const EMAIL = `portal.${stamp}@example.com`, EMAIL2 = `portal2.${stamp}@example.com`;
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');

try {
  await fetch(`${MAILPIT}/api/v1/messages`, { method: 'DELETE' });
  // ── Off until switched on; admin-only settings ──
  const off = await P('');
  const offLogin = await P('/login', { method: 'POST', body: { identifier: `off.${stamp}@example.com` } });
  check('portal: not available until switched on', off.status === 404 && offLogin.status === 404, [off.status, offLogin.status]);
  const mgrGet = await call('/api/v1/portal/settings', M);
  const defaults = await call('/api/v1/portal/settings', { token: admin });
  check('settings: only organization admins; defaults offered before the first save', mgrGet.status === 403 && defaults.status === 200 && defaults.body.settings.isEnabled === false && /\/portal\/mycompany$/.test(defaults.body.url), [mgrGet.status, defaults.body.url]);
  const base = { isEnabled: true, title: 'Batraa Customer Desk', welcome: 'Welcome back', brandColor: '#0A7F5C', supportEmail: 'help@batraa.test', supportPhone: '98100 00000', showInvoices: true, showTickets: true, showAccess: true, showDocuments: true, smsTemplateId: null, ticketWorkspaceId: VASTU };
  const badColor = await call('/api/v1/portal/settings', { token: admin, method: 'PUT', body: { ...base, brandColor: 'red' } });
  const badSms = await call('/api/v1/portal/settings', { token: admin, method: 'PUT', body: { ...base, smsTemplateId: '00000000-0000-4000-8000-000000000000' } });
  const saved = await call('/api/v1/portal/settings', { token: admin, method: 'PUT', body: base });
  check('settings: colour and SMS template are validated; saving switches it on', badColor.status === 400 && badSms.body.code === 'INVALID_TEMPLATE' && saved.status === 200 && saved.body.settings.brandColor === '#0a7f5c', [badColor.status, badSms.body, saved.status]);
  const notPic = await call('/api/v1/portal/logo', { token: admin, method: 'POST', raw: Buffer.from('<svg onload=alert(1)>'), type: 'image/svg+xml' });
  const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
  const logo = await call('/api/v1/portal/logo', { token: admin, method: 'POST', raw: png, type: 'image/png' });
  const brand = await P('');
  const logoGet = await P('/logo');
  check('branding: title, colour, support details and logo are public; only real pictures are accepted as a logo',
    notPic.body.code === 'NOT_A_PICTURE' && logo.status === 200 && brand.body.title === 'Batraa Customer Desk' && brand.body.brandColor === '#0a7f5c' && brand.body.hasLogo && logoGet.status === 200 && logoGet.type === 'image/png' && brand.body.supportPhone === '+919810000000',
    [notPic.body, logo.status, brand.body, logoGet.status]);

  // ── Customer data (made by staff) ──
  await call('/api/v1/billing-profile', { ...M, method: 'PUT', body: { legalName: 'Batraa Vastu Pvt Ltd', gstin: '27AAPFU0939F1ZV', stateCode: '27', address: '12 MG Road, Pune', invoicePrefix: 'PT' } });
  const mkLead = async (name, email, n) => { const r = (await call('/api/v1/leads', { ...M, method: 'POST', body: { name, mobile: `97${String(stamp).slice(-6)}${n}${n}`, email, customFields: { property_type: 'Home' } } })).body; return r; };
  const lead = await mkLead('Portal Customer', EMAIL, 1);
  const lead2 = await mkLead('Other Customer', EMAIL2, 2);
  const cust = (await call(`/api/v1/leads/${lead.id}`, M)).body.customerId;
  const cust2 = (await call(`/api/v1/leads/${lead2.id}`, M)).body.customerId;
  const line = { description: 'Vastu audit', qty: 1, unitPaise: 1_000_000, gstBp: 1800 };
  const d1 = (await call('/api/v1/invoices', { ...M, method: 'POST', body: { leadId: lead.id, items: [line], placeOfSupply: '27' } })).body;
  const inv = (await call(`/api/v1/invoices/${d1.id}/issue`, { ...M, method: 'POST', body: {} })).body;
  const draft = (await call('/api/v1/invoices', { ...M, method: 'POST', body: { leadId: lead.id, items: [line], placeOfSupply: '27' } })).body;
  const d2 = (await call('/api/v1/invoices', { ...M, method: 'POST', body: { leadId: lead2.id, items: [line], placeOfSupply: '27' } })).body;
  const inv2 = (await call(`/api/v1/invoices/${d2.id}/issue`, { ...M, method: 'POST', body: {} })).body;
  const pay1 = (await call(`/api/v1/invoices/${inv.id}/payments`, { ...M, method: 'POST', body: { amountPaise: 300_000, mode: 'upi' } })).body;
  const product = (await call('/api/v1/products', { ...A, method: 'POST', body: { name: `Portal Course ${stamp}`, mrpPaise: 500_000, gstRate: 18, accessKind: 'course', validityDays: 365 } })).body;
  const acc = await call('/api/v1/access', { ...M, method: 'POST', body: { customerId: cust, packageId: product.id, leadId: lead.id, licenceKey: `LIC-${stamp}-WXYZ` } });
  const tk = (await call('/api/v1/tickets', { ...M, method: 'POST', body: { customerId: cust, subject: 'Report not received', priority: 'normal' } })).body;
  await call(`/api/v1/tickets/${tk.id}/messages`, { ...M, method: 'POST', body: { kind: 'reply', body: 'We are sending it today.', email: false } });
  await call(`/api/v1/tickets/${tk.id}/messages`, { ...M, method: 'POST', body: { kind: 'note', body: 'INTERNAL: customer is difficult', email: false } });
  await call(`/api/v1/tickets/${tk.id}`, { ...M, method: 'PATCH', body: { status: 'pending' } });
  const badDoc = await call(`/api/v1/customers/${cust}/portal/documents?name=x.html`, { ...M, method: 'POST', raw: Buffer.from('<html><script>alert(1)</script>'), type: 'text/html' });
  const doc = await call(`/api/v1/customers/${cust}/portal/documents?name=${encodeURIComponent('Vastu report.pdf')}`, { ...M, method: 'POST', raw: PDF, type: 'application/pdf' });
  const doc2 = await call(`/api/v1/customers/${cust}/portal/documents?name=old.pdf`, { ...M, method: 'POST', raw: PDF, type: 'application/pdf' });
  check('staff: invoices, payment, access, ticket and documents set up; only PDF and pictures can be shared',
    !!inv.number && acc.status === 201 && !!tk.id && badDoc.body.code === 'NOT_ALLOWED_FILE' && doc.status === 201 && doc2.status === 201, [inv.number, acc.status, badDoc.body, doc.status]);

  // ── Sign-in ──
  const unknown = await P('/login', { method: 'POST', body: { identifier: `nobody.${stamp}@example.com` } });
  const known = await P('/login', { method: 'POST', body: { identifier: EMAIL.toUpperCase() } });
  check('sign-in: unknown and known people get the same kind of answer', unknown.status === 200 && known.status === 200 && JSON.stringify(Object.keys(unknown.body)) === JSON.stringify(Object.keys(known.body)) && unknown.body.minutes === known.body.minutes, [unknown.body, known.body]);
  const bad = await P('/login', { method: 'POST', body: { identifier: 'not an email' } });
  check('sign-in: a typo is caught', bad.body.code === 'INVALID_IDENTIFIER', bad.body);
  const m1 = await until(async () => (await mails(EMAIL))[0]);
  const code1 = m1?.Subject?.match(/\d{6}/)?.[0];
  const text1 = m1 ? await mailBody(m1.ID) : '';
  check('sign-in: the code and a magic link arrive by email (local Mailpit)', !!code1 && /\/portal\/mycompany\?login=/.test(text1), m1?.Subject);
  const wrong = code1 === '000000' ? '111111' : '000000';
  let wrongs = [];
  for (let i = 0; i < 5; i++) wrongs.push((await P('/verify', { method: 'POST', body: { challenge: known.body.challenge, code: wrong } })).status);
  const afterLock = await P('/verify', { method: 'POST', body: { challenge: known.body.challenge, code: code1 } });
  check('sign-in: five wrong codes and the code stops working, even the right one', wrongs.every((s) => s === 401) && afterLock.status === 401, [wrongs, afterLock.status]);
  const fake = await P('/verify', { method: 'POST', body: { challenge: unknown.body.challenge, code: '123456' } });
  check('sign-in: a code for an unknown person never works', fake.status === 401, fake.status);
  await fetch(`${MAILPIT}/api/v1/messages`, { method: 'DELETE' });
  const l2 = await P('/login', { method: 'POST', body: { identifier: EMAIL } });
  const code2 = (await until(async () => (await mails(EMAIL))[0]))?.Subject?.match(/\d{6}/)?.[0];
  const ok = await P('/verify', { method: 'POST', body: { challenge: l2.body.challenge, code: code2 } });
  const again = await P('/verify', { method: 'POST', body: { challenge: l2.body.challenge, code: code2 } });
  const T = ok.body.token;
  check('sign-in: the right code gives a session once', ok.status === 200 && !!T && ok.body.name === 'Portal Customer' && again.status === 401, [ok.status, again.status]);
  await fetch(`${MAILPIT}/api/v1/messages`, { method: 'DELETE' });
  await P('/login', { method: 'POST', body: { identifier: EMAIL } });
  const linkText = await mailBody((await until(async () => (await mails(EMAIL))[0])).ID);
  const magic = linkText.match(/login=([A-Za-z0-9_-]+)/)?.[1];
  const viaLink = await P('/verify', { method: 'POST', body: { token: magic } });
  const linkAgain = await P('/verify', { method: 'POST', body: { token: magic } });
  check('sign-in: the magic link signs in once', viaLink.status === 200 && !!viaLink.body.token && linkAgain.status === 401, [viaLink.status, linkAgain.status]);
  const limited = await P('/login', { method: 'POST', body: { identifier: EMAIL } });
  check('sign-in: codes for one address are rate-limited', limited.status === 429, limited.status);
  const T2 = viaLink.body.token;

  // ── Signed-in reading ──
  const noToken = await P('/me');
  const meP = await P('/me', { token: T });
  check('me: needs a session; shows the customer and what is due', noToken.status === 401 && meP.status === 200 && meP.body.name === 'Portal Customer' && meP.body.summary.duePaise === inv.totalPaise - 300_000 && meP.body.summary.openTickets === 1 && meP.body.summary.documents === 2 && meP.body.workspaces.some((w) => w.id === VASTU), meP.body);
  const invs = await P('/invoices', { token: T });
  check('invoices: only issued invoices of this customer (no drafts, nobody else’s)', invs.status === 200 && invs.body.length === 1 && invs.body[0].id === inv.id && !invs.body.some((i) => i.id === draft.id || i.id === inv2.id) && invs.body[0].duePaise === inv.totalPaise - 300_000, invs.body);
  const one = await P(`/invoices/${inv.id}`, { token: T });
  const other = await P(`/invoices/${inv2.id}`, { token: T });
  const draftOne = await P(`/invoices/${draft.id}`, { token: T });
  check('invoice: printable detail with items and seller; another customer’s or a draft is not found', one.status === 200 && one.body.items.length === 1 && one.body.seller?.legalName && one.body.customer?.code && !('createdById' in one.body) && other.status === 404 && draftOne.status === 404, [one.status, other.status, draftOne.status]);
  const noGw = await P(`/invoices/${inv.id}/pay`, { token: T, method: 'POST' });
  check('pay now: a clear message when online payment is not set up', noGw.status === 400 && noGw.body.code === 'GATEWAY_OFF', noGw.body);
  await call('/api/v1/integrations/razorpay/setup', { token: admin, method: 'PUT', body: { values: { keyId: 'rzp_test_portal', apiSecret: 'secret', webhookSecret: 'whsec', mode: 'test', apiBase: 'http://localhost:4597' }, activate: true } });
  const pay = await P(`/invoices/${inv.id}/pay`, { token: T, method: 'POST' });
  const pay2 = await P(`/invoices/${inv.id}/pay`, { token: T, method: 'POST' });
  check('pay now: opens a Razorpay link for what is due; asking again reuses it', pay.status === 200 && pay.body.url === 'https://rzp.test/p1' && pay.body.amountPaise === inv.totalPaise - 300_000 && pay2.body.url === pay.body.url && made.length === 1 && made[0].notes.via === 'portal', [pay.body, pay2.body, made.length]);
  const otherPay = await P(`/invoices/${inv2.id}/pay`, { token: T, method: 'POST' });
  check('pay now: not for someone else’s invoice', otherPay.status === 404, otherPay.status);
  const recs = await P('/receipts', { token: T });
  const rec = await P(`/receipts/${pay1.id ?? recs.body[0]?.id}`, { token: T });
  check('receipts: listed with the invoice; printable detail', recs.body.length === 1 && recs.body[0].invoiceNumber === inv.number && rec.status === 200 && rec.body.amountPaise === 300_000 && !!rec.body.words, [recs.body, rec.status]);

  // ── Tickets ──
  const tks = await P('/tickets', { token: T });
  const tkd = await P(`/tickets/${tk.id}`, { token: T });
  check('tickets: the customer sees their ticket and replies, never internal notes', tks.body.some((t) => t.id === tk.id) && tkd.status === 200 && tkd.body.messages.some((m) => m.body === 'We are sending it today.') && !JSON.stringify(tkd.body).includes('INTERNAL'), tkd.body);
  const rep = await P(`/tickets/${tk.id}/messages`, { token: T, method: 'POST', body: { body: 'Still waiting, please check.' } });
  const staffTk = (await call(`/api/v1/tickets/${tk.id}`, M)).body;
  check('tickets: a customer reply reopens a ticket waiting on them and shows to staff as the customer',
    rep.status === 201 && staffTk.status === 'open' && staffTk.messages.some((m) => m.kind === 'customer' && m.author === 'Portal Customer' && m.body === 'Still waiting, please check.'), [rep.status, staffTk.status]);
  const newT = await P('/tickets', { token: T, method: 'POST', body: { subject: 'Change my visit date', description: 'Can we move it to Sunday?' } });
  const staffNew = (await call(`/api/v1/tickets/${newT.body.id}`, M)).body;
  check('tickets: the customer raises a ticket; staff see it from the portal with SLA targets', newT.status === 201 && staffNew.source === 'portal' && staffNew.createdBy === 'Portal Customer (portal)' && !!staffNew.firstResponseDueAt && staffNew.customer.id === cust, staffNew);
  await call(`/api/v1/tickets/${tk.id}`, { ...M, method: 'PATCH', body: { status: 'closed' } });
  const closedRep = await P(`/tickets/${tk.id}/messages`, { token: T, method: 'POST', body: { body: 'one more' } });
  const otherTk = await P(`/tickets/${tk.id}`, { token: (await (async () => { await fetch(`${MAILPIT}/api/v1/messages`, { method: 'DELETE' }); const l = await P('/login', { method: 'POST', body: { identifier: EMAIL2 } }); const c = (await until(async () => (await mails(EMAIL2))[0]))?.Subject?.match(/\d{6}/)?.[0]; return (await P('/verify', { method: 'POST', body: { challenge: l.body.challenge, code: c } })).body.token; })()) });
  check('tickets: a closed ticket takes no replies; another customer cannot open it', closedRep.body.code === 'TICKET_CLOSED' && otherTk.status === 404, [closedRep.body, otherTk.status]);

  // ── Access and documents ──
  const access = await P('/access', { token: T });
  check('access: course with dates, days left and the licence key while active', access.body.length === 1 && access.body[0].state === 'active' && access.body[0].licenceKey === `LIC-${stamp}-WXYZ` && access.body[0].daysLeft > 360, access.body);
  const docs = await P('/documents', { token: T });
  const file = await P(`/documents/${doc.body.id}/file`, { token: T });
  await call(`/api/v1/portal-documents/${doc2.body.id}/archive`, { ...M, method: 'POST' });
  const docsAfter = await P('/documents', { token: T });
  const staffPanel = (await call(`/api/v1/customers/${cust}/portal`, M)).body;
  check('documents: listed, opened as the same file (opening is recorded), removed ones disappear',
    docs.body.length === 2 && file.status === 200 && file.type === 'application/pdf' && Buffer.compare(file.body, PDF) === 0 && docsAfter.body.length === 1 && staffPanel.documents.find((d) => d.id === doc.body.id)?.viewedAt && staffPanel.devices >= 2,
    [docs.body.length, file.status, file.type, docsAfter.body.length, staffPanel.devices]);

  // ── Sections off, sign-out, invites ──
  await call('/api/v1/portal/settings', { token: admin, method: 'PUT', body: { ...base, showTickets: false, showAccess: false } });
  const b2 = await P('');
  const tOff = await P('/tickets', { token: T });
  const aOff = await P('/access', { token: T });
  check('settings: a section switched off disappears from the portal', b2.body.show.tickets === false && tOff.status === 404 && aOff.status === 404, [b2.body.show, tOff.status]);
  await call('/api/v1/portal/settings', { token: admin, method: 'PUT', body: base });
  const lo = await P('/logout', { token: T, method: 'POST' });
  const afterLo = await P('/me', { token: T });
  const stillT2 = await P('/me', { token: T2 });
  check('sign-out: ends this device only', lo.status === 200 && afterLo.status === 401 && stillT2.status === 200, [afterLo.status, stillT2.status]);
  const so = await call(`/api/v1/customers/${cust}/portal/sign-out`, { ...M, method: 'POST' });
  check('staff: sign the customer out everywhere', so.body.devices >= 1 && (await P('/me', { token: T2 })).status === 401, so.body);
  await fetch(`${MAILPIT}/api/v1/messages`, { method: 'DELETE' });
  const inv1 = await call(`/api/v1/customers/${cust}/portal/invite`, { ...M, method: 'POST' });
  const invMail = await until(async () => (await mails(EMAIL)).find((m) => /customer desk/i.test(m.Subject)));
  const noEmailLead = (await call('/api/v1/leads', { ...M, method: 'POST', body: { name: 'No Email', mobile: `96${String(stamp).slice(-8)}`, customFields: { property_type: 'Home' } } })).body;
  const noEmail = await call(`/api/v1/customers/${(await call(`/api/v1/leads/${noEmailLead.id}`, M)).body.customerId}/portal/invite`, { ...M, method: 'POST' });
  check('staff: email the portal link (needs an email on file)', inv1.status === 200 && !!invMail && noEmail.body.code === 'NO_EMAIL', [inv1.status, invMail?.Subject, noEmail.body]);

  // ── Isolation and audit ──
  const abcPortal = await call('/portal/v1/abc', { tenant: null });
  const crossOrg = await call('/portal/v1/abc/me', { tenant: null, token: T2 });
  check('isolation: another organization’s portal is separate (off, and tokens do not carry over)', abcPortal.status === 404 && crossOrg.status === 404, [abcPortal.status, crossOrg.status]);
  const audit = JSON.stringify((await call('/api/v1/audit-logs', { token: admin })).body);
  check('audit: settings, sign-ins, shared documents and invites are logged', ['portal.settings_saved', 'portal.signed_in', 'portal.document_shared', 'portal.invited', 'portal.signed_out'].every((a) => audit.includes(a)));
  void cust2;
} catch (e) {
  console.error(e);
  failures++;
}
server.close();
console.log(failures ? `\n${failures} check(s) failed` : '\nAll customer portal checks passed');
process.exit(failures ? 1 : 0);
