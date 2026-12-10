// End-to-end checks for slice 5.2: accounting sync. Tally (XML download, push to its HTTP port, cancellations, failures)
// and Zoho Books (OAuth, customers, invoices, payments, voids, payments pulled back, automatic sync, disconnect).
// A local server plays Zoho and Tally on :4597. Usage: npm run verify:accounting
// (test API with CONNECT_STANDIN_URL=http://localhost:4597, ZOHO_CLIENT_ID/SECRET set, freshly seeded; run `npm run db:seed` afterwards).
import http from 'node:http';

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 400)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body, headers = {} } = {}) {
  const h = { 'Content-Type': 'application/json', ...headers };
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  if (workspace) h['X-Workspace'] = workspace;
  const res = await fetch(API + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json, text, headers: res.headers };
}

// ── Stand-in for Zoho (accounts + Books API) and Tally ──
const Z = { contacts: {}, invoices: {}, payments: {}, puts: 0, refreshes: 0, revoked: 0, n: 0, dupNames: new Set(), lastAuth: '' };
const T = { bodies: [], posts: 0 };
const TAXES = [{ tax_id: 't-g18', tax_name: 'GST18', tax_percentage: 18, tax_type: 'tax_group' }, { tax_id: 't-i18', tax_name: 'IGST18', tax_percentage: 18, tax_type: 'tax', tax_specific_type: 'igst' },
  { tax_id: 't-g5', tax_name: 'GST5', tax_percentage: 5, tax_type: 'tax_group' }, { tax_id: 't-i5', tax_name: 'IGST5', tax_percentage: 5, tax_type: 'tax', tax_specific_type: 'igst' }];
const pct = Object.fromEntries(TAXES.map((t) => [t.tax_id, t.tax_percentage]));
const r2 = (n) => Math.round(n * 100) / 100;
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  let raw = ''; for await (const c of req) raw += c;
  const send = (code, obj, type = 'application/json') => { res.writeHead(code, { 'Content-Type': type }); res.end(typeof obj === 'string' ? obj : JSON.stringify(obj)); };
  const p = u.pathname;
  // Tally
  if (p === '/tally' && req.method === 'GET') return send(200, '<RESPONSE>TallyPrime Server is Running</RESPONSE>', 'text/xml');
  if (p === '/tally' && req.method === 'POST') {
    T.posts++; T.bodies.push(raw);
    const msgs = raw.split('<TALLYMESSAGE').slice(1);
    let created = 0, cancelled = 0; const errs = [];
    for (const m of msgs) {
      if (m.includes('<LEDGERNAME>Missing Ledger</LEDGERNAME>')) { errs.push("Ledger 'Missing Ledger' does not exist!"); continue; }
      if (m.includes('ACTION="Cancel"')) cancelled++; else created++;
    }
    return send(200, `<RESPONSE><CREATED>${created}</CREATED><ALTERED>0</ALTERED><CANCELLED>${cancelled}</CANCELLED><ERRORS>${errs.length}</ERRORS>${errs.map((e) => `<LINEERROR>${e}</LINEERROR>`).join('')}</RESPONSE>`, 'text/xml');
  }
  // Zoho accounts
  if (p === '/zoho/accounts/oauth/v2/auth') { res.writeHead(302, { Location: `${u.searchParams.get('redirect_uri')}?code=zcode&state=${encodeURIComponent(u.searchParams.get('state'))}&accounts-server=x` }); return res.end(); }
  if (p === '/zoho/accounts/oauth/v2/token') {
    const f = new URLSearchParams(raw);
    if (f.get('client_id') !== 'test-zoho' || f.get('client_secret') !== 'test-zoho-secret') return send(400, { error: 'invalid_client' });
    if (f.get('grant_type') === 'authorization_code') return f.get('code') === 'zcode' ? send(200, { access_token: 'za1', refresh_token: 'zr-secret', expires_in: 30, api_domain: 'http://localhost:4597/zoho' }) : send(400, { error: 'invalid_code' });
    if (f.get('grant_type') === 'refresh_token' && f.get('refresh_token') === 'zr-secret') { Z.refreshes++; return send(200, { access_token: `za-r${Z.refreshes}`, expires_in: 3600 }); }
    return send(400, { error: 'invalid_code' });
  }
  if (p === '/zoho/accounts/oauth/v2/token/revoke') { Z.revoked++; return send(200, { status: 'success' }); }
  // Zoho Books
  if (!p.startsWith('/zoho/books/v3')) return send(404, {});
  Z.lastAuth = req.headers.authorization ?? '';
  if (!/^Zoho-oauthtoken za/.test(Z.lastAuth)) return send(401, { code: 57, message: 'You are not authorized' });
  const path = p.slice('/zoho/books/v3'.length);
  if (path === '/organizations') return send(200, { code: 0, organizations: [{ organization_id: '60001', name: 'Batraa Books' }] });
  if (u.searchParams.get('organization_id') !== '60001') return send(400, { code: 6041, message: 'Organization missing' });
  const body = raw ? JSON.parse(raw) : {};
  const id = () => String(++Z.n + 900000);
  if (path === '/settings/taxes') return send(200, { code: 0, taxes: TAXES });
  if (path === '/contacts' && req.method === 'POST') {
    if (Z.dupNames.has(body.contact_name) || Object.values(Z.contacts).some((c) => c.contact_name === body.contact_name)) return send(400, { code: 3062, message: 'The contact name already exists' });
    const c = { contact_id: id(), ...body }; Z.contacts[c.contact_id] = c; return send(201, { code: 0, contact: c });
  }
  let m;
  if ((m = /^\/contacts\/(\w+)$/.exec(path)) && req.method === 'PUT') { Z.puts++; Z.contacts[m[1]] = { ...Z.contacts[m[1]], ...body }; return send(200, { code: 0, contact: Z.contacts[m[1]] }); }
  if (path === '/invoices' && req.method === 'POST') {
    if (u.searchParams.get('ignore_auto_number_generation') !== 'true' || !Z.contacts[body.customer_id]) return send(400, { code: 4, message: 'Bad invoice' });
    if (Object.values(Z.invoices).some((i) => i.invoice_number === body.invoice_number)) return send(400, { code: 1001, message: 'Invoice number already exists' });
    const total = r2(body.line_items.reduce((s, l) => { const net = l.rate * l.quantity - (l.discount ?? 0); return s + net + r2(net * (pct[l.tax_id] ?? 0) / 100); }, 0) + (body.adjustment ?? 0));
    const inv = { invoice_id: id(), status: 'draft', total, ...body }; Z.invoices[inv.invoice_id] = inv; return send(201, { code: 0, invoice: inv });
  }
  if ((m = /^\/invoices\/(\w+)\/status\/(sent|void)$/.exec(path))) { Z.invoices[m[1]].status = m[2]; return send(200, { code: 0, message: 'ok' }); }
  if ((m = /^\/invoices\/(\w+)\/payments$/.exec(path))) {
    const list = Object.values(Z.payments).filter((x) => x.invoices?.some((a) => a.invoice_id === m[1])).map((x) => ({ payment_id: x.payment_id, payment_number: x.payment_number, payment_mode: x.payment_mode, date: x.date, reference_number: x.reference_number, amount: x.invoices.find((a) => a.invoice_id === m[1]).amount_applied }));
    return send(200, { code: 0, payments: list });
  }
  if (path === '/customerpayments' && req.method === 'POST') { const x = { payment_id: id(), payment_number: `PN-${Z.n}`, ...body }; Z.payments[x.payment_id] = x; return send(201, { code: 0, payment: x }); }
  if ((m = /^\/customerpayments\/(\w+)$/.exec(path)) && req.method === 'DELETE') { delete Z.payments[m[1]]; return send(200, { code: 0, message: 'deleted' }); }
  return send(404, { code: 404, message: `stand-in: ${req.method} ${path}` });
});
await new Promise((r) => server.listen(4597, r));

try {
  const login = async (identifier, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier, password: PASSWORD } })).body.accessToken;
  const admin = await login('admin@mycompany.local');
  const manager = await login('manager@mycompany.local');
  const abc = await login('admin@abc.local', 'abc');
  const me = (await call('/api/v1/auth/me', { token: admin })).body;
  const VASTU = me.workspaces.find((w) => w.name === 'Vastu Consultation / Audit').id;
  const A = { token: admin }, M = { token: manager, workspace: VASTU };
  const post = (p, o, body) => call(p, { ...o, method: 'POST', body: body ?? {} });
  const put = (p, o, body) => call(p, { ...o, method: 'PUT', body });
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const stamp = Date.now();
  let n = 0;
  const mkLead = async () => { const r = (await post('/api/v1/leads', M, { name: `Acct Lead ${++n} ${stamp}`, mobile: `9${String(stamp).slice(-7)}${String(n).padStart(2, '0')}`, customFields: { property_type: 'Home' } })).body; return r.id ?? r.lead?.id; };
  const line = { description: 'Vastu audit', hsnSac: '998399', qty: 2, unitPaise: 500_000, discountPaise: 100_000, gstBp: 1800 };
  const issue = async (body) => { const d = (await post('/api/v1/invoices', M, body)).body; return (await post(`/api/v1/invoices/${d.id}/issue`, M)).body; };

  // ── Access ──
  check('a manager cannot open accounting sync', (await call('/api/v1/accounting', M)).status === 403);
  check('a plan without Finance cannot open it', (await call('/api/v1/accounting', { tenant: 'abc', token: abc })).status === 403);
  const o0 = await call('/api/v1/accounting', A);
  check('an admin sees both providers, Zoho set up on the server, sync from the start of the financial year', o0.status === 200 && o0.body.zoho.configured && o0.body.zoho.status === 'none' && !o0.body.tally.saved && o0.body.defaultFrom.endsWith('-03-31T18:30:00.000Z'), o0.body);

  // ── Data: two issued invoices (same state, other state with two rates), one cancelled, a payment, an expense ──
  await put('/api/v1/billing-profile', M, { legalName: 'Batraa Vastu Pvt Ltd', gstin: '27AAPFU0939F1ZV', stateCode: '27', address: '12 MG Road, Pune', invoicePrefix: 'AC' });
  const lead1 = await mkLead(), lead2 = await mkLead(), lead3 = await mkLead();
  const inv1 = await issue({ leadId: lead1, items: [line], placeOfSupply: '27' });
  const inv2 = await issue({ leadId: lead2, items: [line, { description: 'Report book', qty: 3, unitPaise: 33_333, gstBp: 500 }], customerGstin: '29GGGGG1314R9ZA' });
  const inv3 = await issue({ leadId: lead3, items: [line], placeOfSupply: '27' });
  await post(`/api/v1/invoices/${inv3.id}/cancel`, M, { reason: 'typed wrongly' });
  const pay1 = (await post(`/api/v1/invoices/${inv1.id}/payments`, M, { amountPaise: 200_000, mode: 'upi', reference: 'UPI-1' })).body;
  const cats = (await call('/api/v1/expense-categories', M)).body;
  const cat = cats[0];
  const exp1 = (await post('/api/v1/expenses', M, { categoryId: cat.id, spentOn: today, amountPaise: 118_000, gstPaise: 18_000, description: 'Office rent', mode: 'bank' })).body;
  check('test data is ready', !!inv1.number && !!inv2.number && inv2.igstPaise > 0 && !!pay1.id && !!exp1.id, [inv1.number, inv2.number, pay1, exp1]);

  // ── Tally ──
  check('sending to Tally before saving the address is refused', (await post('/api/v1/accounting/tally/push', A)).body.code === 'NOT_SET_UP');
  const map = { ...o0.body.defaults.tally, expenseLedgers: { [cat.id]: 'Missing Ledger' } };
  check('a non-web Tally address is refused', (await put('/api/v1/accounting/tally', A, { url: 'ftp://192.168.1.2', syncFrom: '2026-04-01', mapping: map })).status === 400);
  check('a manager cannot change Tally settings', (await put('/api/v1/accounting/tally', M, { url: 'http://localhost:4597/tally', syncFrom: '2026-04-01', mapping: map })).status === 403);
  check('an admin saves the Tally address and ledger names', (await put('/api/v1/accounting/tally', A, { url: 'http://localhost:4597/tally', syncFrom: '2026-04-01', mapping: map })).status === 200);
  const tt = await post('/api/v1/accounting/tally/test', A);
  check('the connection check reaches Tally', tt.body.ok === true && /Running/.test(tt.body.message), tt.body);

  const q = (part, fixed = '0') => call(`/api/v1/accounting/tally/export?${new URLSearchParams({ part, from: '2026-04-01', to: today, fixed })}`, A);
  const xm = await q('masters');
  const custs = (await call('/api/v1/customers', A)).body;
  const c1 = custs.find((c) => c.id === inv1.customerId);
  check('the ledger file has the customer as "Name (Customer ID)" under Sundry Debtors, as a download', xm.status === 200 && /attachment; filename="tally-masters-/.test(xm.headers.get('content-disposition')) && xm.text.includes(`LEDGER NAME="${c1.name} (${c1.code})"`) && xm.text.includes('<PARENT>Sundry Debtors</PARENT>') && !xm.text.includes('Output CGST'), xm.text.slice(0, 300));
  check('"create the other ledgers" adds sales, GST and bank ledgers', (await q('masters', '1')).text.includes('LEDGER NAME="Output CGST"'));
  const xv = await q('vouchers');
  const vouchers = xv.text.split('<VOUCHER ').slice(1);
  const balanced = vouchers.every((v) => Math.abs([...v.matchAll(/<\/LEDGERNAME><ISDEEMEDPOSITIVE>\w+<\/ISDEEMEDPOSITIVE><ISPARTYLEDGER>\w+<\/ISPARTYLEDGER><AMOUNT>(-?[\d.]+)<\/AMOUNT>/g)].reduce((s, x) => s + Number(x[1]), 0)) < 0.001);
  check('the voucher file has both invoices, the receipt and the expense, but not the cancelled invoice', xv.text.includes(inv1.number) && xv.text.includes(inv2.number) && !xv.text.includes(inv3.number) && xv.text.includes(pay1.receiptNumber) && xv.text.includes('Office rent'), vouchers.length);
  check('every voucher balances (debits equal credits)', vouchers.length === 4 && balanced, vouchers.length);
  check('the other-state invoice uses IGST and the receipt is against its invoice', xv.text.includes('<LEDGERNAME>Output IGST</LEDGERNAME>') && xv.text.includes(`<NAME>${inv1.number}</NAME><BILLTYPE>Agst Ref</BILLTYPE>`));

  const p1 = (await post('/api/v1/accounting/tally/push', A)).body;
  check('sending to Tally sends ledgers then 2 invoices and 1 receipt; the expense with an unknown ledger fails alone', p1.status === 'partial' && p1.counts.invoices === 2 && p1.counts.receipts === 1 && p1.counts.expenses === 0 && p1.counts.failed === 1 && p1.errors.some((e) => e.entity === 'expense' && /Missing Ledger/.test(e.message)), p1);
  const fails = (await call('/api/v1/accounting/records?provider=tally&state=failed', A)).body;
  check('the failed expense is listed with the reason', fails.length === 1 && fails[0].label === 'Office rent' && /Missing Ledger/.test(fails[0].error), fails);
  const sentBefore = T.posts;
  const p2 = (await post('/api/v1/accounting/tally/push', A)).body;
  check('sending again sends nothing twice; only the failed one is tried again', p2.counts.invoices === 0 && p2.counts.receipts === 0 && p2.counts.failed === 1, p2);
  await put('/api/v1/accounting/tally', A, { url: 'http://localhost:4597/tally', syncFrom: '2026-04-01', mapping: { ...map, expenseLedgers: {} } });
  const p3 = (await post('/api/v1/accounting/tally/push', A)).body;
  check('after fixing the ledger name, the expense goes through', p3.status === 'ok' && p3.counts.expenses === 1, p3);
  await post(`/api/v1/payments/${pay1.id}/void`, M, { reason: 'wrong entry' });
  const p4 = (await post('/api/v1/accounting/tally/push', A)).body;
  check('a voided payment is cancelled in Tally by its id', p4.counts.cancelled === 1 && T.bodies.at(-1).includes(`REMOTEID="ubos-pay-${pay1.id}" VCHTYPE="Receipt" ACTION="Cancel"`), [p4, T.posts - sentBefore]);

  // ── Zoho Books: connecting ──
  check('a manager cannot connect Zoho', (await post('/api/v1/accounting/zoho/start', M, { dc: 'in' })).status === 403);
  check('an unknown data centre is refused', (await post('/api/v1/accounting/zoho/start', A, { dc: 'mars' })).status === 400);
  const connect = async () => {
    const s = await post('/api/v1/accounting/zoho/start', A, { dc: 'in' });
    const cookie = (s.headers.get('set-cookie') ?? '').split(';')[0];
    const auth = await fetch(s.body.url, { redirect: 'manual' });
    return { cookie, callback: auth.headers.get('location'), url: s.body.url };
  };
  const finish = async ({ cookie, callback }, useCookie = true) => (await fetch(callback, { redirect: 'manual', headers: useCookie ? { Cookie: cookie } : {} })).headers.get('location') ?? '';
  const c0 = await connect();
  check('the Zoho link asks for Books access with offline refresh', /scope=ZohoBooks\.contacts\.ALL/.test(c0.url) && c0.url.includes('access_type=offline'), c0.url);
  check('a callback from another browser (no cookie) is refused', (await finish(c0, false)).endsWith('/app/accounting?result=STATE_INVALID'));
  const done = await finish(await connect());
  check('connecting comes back to the accounting page as connected', done.endsWith('/app/accounting?result=ZOHO_OK'), done);
  const o1 = await call('/api/v1/accounting', A);
  check('the only Zoho organization is chosen, and no token is ever shown', o1.body.zoho.status === 'active' && o1.body.zoho.orgName === 'Batraa Books' && !/za1|zr-secret/.test(o1.text), o1.body.zoho);

  // ── Zoho: first sync without tax choices ──
  const pay2 = (await post(`/api/v1/invoices/${inv1.id}/payments`, M, { amountPaise: 300_000, mode: 'cash', reference: 'CASH-2' })).body;
  const s1 = (await post('/api/v1/accounting/zoho/sync', A)).body;
  check('without tax choices, customers go but invoices wait with a clear reason', s1.status === 'partial' && s1.counts.customers === 2 && s1.counts.invoices === 0 && s1.errors.some((e) => /No Zoho tax chosen for 18% GST/.test(e.message)), s1);
  check('the expired Zoho token was refreshed on its own', Z.refreshes >= 1 && /za-r/.test(Z.lastAuth), [Z.refreshes, Z.lastAuth]);
  const tx = (await call('/api/v1/accounting/zoho/taxes', A)).body;
  check('taxes are read from Zoho with a guess per GST rate', tx.guess['1800']?.intra === 't-g18' && tx.guess['1800']?.inter === 't-i18' && tx.guess['500']?.inter === 't-i5', tx.guess);
  const zbody = { syncFrom: '2026-04-01', autoSync: false, mapping: { ...o1.body.zoho.mapping, taxes: tx.guess } };
  check('a manager cannot change Zoho settings', (await put('/api/v1/accounting/zoho', M, zbody)).status === 403);
  check('an admin saves the tax choices', (await put('/api/v1/accounting/zoho', A, zbody)).status === 200);

  const s2 = (await post('/api/v1/accounting/zoho/sync', A)).body;
  const zi1 = Object.values(Z.invoices).find((i) => i.invoice_number === inv1.number), zi2 = Object.values(Z.invoices).find((i) => i.invoice_number === inv2.number);
  check('then both invoices and the payment go to Zoho, the voided one does not', s2.status === 'ok' && s2.counts.invoices === 2 && s2.counts.payments === 1 && s2.counts.mismatched === 0, s2);
  check('Zoho invoices keep the UBOS number and totals, are marked sent, with the right place of supply', !!zi1 && !!zi2 && Math.round(zi1.total * 100) === inv1.totalPaise && Math.round(zi2.total * 100) === inv2.totalPaise && zi1.status === 'sent' && zi1.place_of_supply === 'MH' && zi2.place_of_supply === 'KA' && zi2.gst_no === '29GGGGG1314R9ZA', [zi1, zi2]);
  const zp = Object.values(Z.payments);
  check('the payment is applied to its Zoho invoice with the mapped mode and the receipt number', zp.length === 1 && zp[0].invoices[0].invoice_id === zi1.invoice_id && zp[0].amount === 3000 && zp[0].payment_mode === 'Cash' && zp[0].reference_number.startsWith(pay2.receiptNumber), zp);
  const s3 = (await post('/api/v1/accounting/zoho/sync', A)).body;
  check('syncing again sends nothing twice', s3.status === 'ok' && s3.counts.invoices === 0 && s3.counts.payments === 0 && s3.counts.customers === 0, s3);

  // ── Zoho: payments recorded there come back ──
  Z.payments.zb77 = { payment_id: 'zb77', payment_number: 'ZP-77', payment_mode: 'Bank Transfer', date: today, reference_number: 'NEFT-77', invoices: [{ invoice_id: zi2.invoice_id, amount_applied: 1000 }] };
  const s4 = (await post('/api/v1/accounting/zoho/sync', A)).body;
  const inv2b = (await call(`/api/v1/invoices/${inv2.id}`, M)).body;
  const pulled = inv2b.payments.find((p) => p.reference === 'NEFT-77');
  check('a payment your accountant recorded in Zoho is added to the invoice here', s4.counts.pulled === 1 && inv2b.paidPaise === 100_000 && pulled?.mode === 'bank', [s4.counts, inv2b.paidPaise, pulled]);
  check('and it is not sent back to Zoho', Object.keys(Z.payments).length === 2);
  Z.payments.zb78 = { payment_id: 'zb78', payment_number: 'ZP-78', payment_mode: 'Cash', date: today, reference_number: 'TOO-MUCH', invoices: [{ invoice_id: zi2.invoice_id, amount_applied: 999999 }] };
  const s5 = (await post('/api/v1/accounting/zoho/sync', A)).body;
  check('a Zoho payment larger than what is due is not recorded, and says why', s5.counts.pulled === 0 && s5.errors.some((e) => /more than what is due/.test(e.message)) && (await call(`/api/v1/invoices/${inv2.id}`, M)).body.paidPaise === 100_000, s5);
  delete Z.payments.zb78;

  // ── Zoho: cancellations and changes ──
  const lead4 = await mkLead();
  const inv4 = await issue({ leadId: lead4, items: [line], placeOfSupply: '27' });
  await post('/api/v1/accounting/zoho/sync', A);
  await post(`/api/v1/invoices/${inv4.id}/cancel`, M, { reason: 'duplicate' });
  await post(`/api/v1/payments/${pay2.id}/void`, M, { reason: 'bounced' });
  const s6 = (await post('/api/v1/accounting/zoho/sync', A)).body;
  const zi4 = Object.values(Z.invoices).find((i) => i.invoice_number === inv4.number);
  check('a cancelled invoice is voided in Zoho and a voided payment is removed there', s6.counts.cancelled === 2 && zi4?.status === 'void' && !Object.values(Z.payments).some((p) => p.reference_number?.startsWith(pay2.receiptNumber)), [s6, zi4?.status]);
  await call(`/api/v1/customers/${inv1.customerId}`, { ...A, method: 'PATCH', body: { email: `acct${stamp}@example.com` } });
  const putsBefore = Z.puts;
  const lead5 = await mkLead();
  await post(`/api/v1/invoices/${inv1.id}/payments`, M, { amountPaise: 1_000, mode: 'upi' });
  await post('/api/v1/accounting/zoho/sync', A);
  check('a changed customer is updated in Zoho, not created again', Z.puts === putsBefore + 1 && Object.keys(Z.contacts).length === 3, [Z.puts - putsBefore, Object.keys(Z.contacts).length]);
  void lead5;

  // ── Automatic sync, log, audit ──
  const zb2 = { ...zbody, autoSync: true };
  await put('/api/v1/accounting/zoho', A, zb2);
  await post(`/api/v1/invoices/${inv1.id}/payments`, M, { amountPaise: 2_000, mode: 'upi' });
  await new Promise((r) => setTimeout(r, Number(process.env.ACCOUNTING_SYNC_MS ?? 2000) + 500));
  await call('/api/v1/automation/run-now', { token: admin, method: 'POST' });
  const runs = (await call('/api/v1/accounting/runs', A)).body;
  check('with automatic sync on, the scheduler syncs Zoho by itself', runs.some((r) => r.provider === 'zoho' && r.trigger === 'auto' && r.counts.payments >= 1), runs.slice(0, 3).map((r) => [r.trigger, r.counts]));
  check('the sync log shows Tally downloads, checks and pushes with who ran them', ['export', 'test', 'push'].every((k) => runs.some((r) => r.provider === 'tally' && r.kind === k)) && !!runs.find((r) => r.trigger === 'manual')?.by, runs[0]);
  check('a manager cannot read the sync log', (await call('/api/v1/accounting/runs', M)).status === 403);
  const audit = JSON.stringify((await call('/api/v1/audit-logs', A)).body);
  check('connecting and settings changes are audited, without tokens', audit.includes('accounting.zoho_connected') && audit.includes('accounting.tally_saved') && audit.includes('accounting.zoho_saved') && !/zr-secret|za1/.test(audit));

  // ── Disconnect ──
  const synced = (await call('/api/v1/accounting', A)).body.zoho.records.synced;
  check('disconnecting is allowed for an admin', (await post('/api/v1/accounting/zoho/disconnect', A)).status === 200);
  const o2 = (await call('/api/v1/accounting', A)).body;
  check('after disconnecting, the token is revoked at Zoho and what was sent is remembered', o2.zoho.status === 'disconnected' && Z.revoked === 1 && o2.zoho.records.synced === synced && !o2.zoho.autoSync, [o2.zoho, Z.revoked]);
  check('syncing after disconnecting asks to connect again', (await post('/api/v1/accounting/zoho/sync', A)).body.code === 'NOT_CONNECTED');
} finally {
  server.close();
}
console.log(`\n${failures ? `${failures} FAILED` : 'ALL PASSED'}`);
process.exit(failures ? 1 : 0);
