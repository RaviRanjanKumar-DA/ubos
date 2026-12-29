// End-to-end checks for slice 8.22: files for e-invoices and e-way bills, the portals' answers, blocked cancelling, the printed QR code, reminders, access and the owner's switch.
// Bills are back-dated straight in the database (DATABASE_URL, owner role), because the API only issues them today.
// Usage: yarn verify:taxdocs   (API running, freshly seeded, DATABASE_URL set).

import { PrismaClient } from '@prisma/client';

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 500)}` : ''}`);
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

const db = new PrismaClient();
const [admin, manager, rm, auditor, abc] = [await login('admin@mycompany.local'), await login('manager@mycompany.local'), await login('arjun'), await login('auditor@mycompany.local'), await login('admin@abc.local', 'abc')];
const ws = (await call('/api/v1/auth/me', { token: admin })).body.workspaces, VASTU = ws.find((w) => w.name === 'Vastu Consultation / Audit').id, OTHER = ws.find((w) => w.id !== VASTU).id;
const req = (method) => (p, body, token = admin, workspace = VASTU) => call(p, { token, workspace, method, body: method === 'GET' ? undefined : body ?? {} });
const get = (p, token, workspace) => req('GET')(p, undefined, token, workspace), post = req('POST'), put = req('PUT');
const E = '/api/v1/e-invoices', W = '/api/v1/eway-bills', OURS = '27AAPFU0939F1ZV', BUYER = '29AAGCB7383J1Z4';
const day = (back = 0) => new Date(Date.now() - back * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const profile = (prefix) => ({ legalName: 'Batraa Vastu Pvt Ltd', gstin: OURS, stateCode: '27', address: '12 MG Road, Pune 411001', invoicePrefix: prefix, creditPrefix: `C${prefix}`, debitPrefix: `D${prefix}` });
await put('/api/v1/billing-profile', profile('TA'));
const line = (rupees, hsnSac = '940360', qty = 1) => ({ description: 'Teak table', hsnSac, qty, unitPaise: rupees * 100, gstBp: 1800 });
async function bill(body, workspace = VASTU, back = 0) {
  const r = await post('/api/v1/direct-bills', { issue: true, ...body }, admin, workspace);
  if (r.status !== 201) throw new Error(`bill: ${JSON.stringify(r.body)}`);
  if (back) await db.invoice.update({ where: { id: r.body.id }, data: { issuedAt: new Date(Date.now() - back * 86_400_000) } });
  return (await get(`/api/v1/invoices/${r.body.id}`, admin, workspace)).body;
}
const company = { customerGstin: BUYER, customerAddress: '5 Brigade Road, Bengaluru' };
const trader = { name: 'Bengaluru Traders', mobile: '9876511101' };
const a = await bill({ buyer: trader, items: [line(30_000, '940360', 2), line(1_000, '998311')], ...company });
const walk = await bill({ buyer: { name: 'Walk in' }, items: [line(2_00_000)], customerAddress: '4 FC Road, Pune 411004' });
const noHsn = await bill({ buyer: trader, items: [line(500, '9403')], ...company });
const old = await bill({ buyer: trader, items: [line(700)], ...company }, VASTU, 27);
const tooOld = await bill({ buyer: trader, items: [line(800)], ...company }, VASTU, 40);

// Setting up
let list = (await get(E)).body;
check('nothing waits until e-invoices are switched on', list.waiting.length === 0 && list.settings.find((s) => s.gstin === OURS)?.eInvoice === 'none', list);
check('only a GSTIN of one’s own can be switched on', (await put(`${E}/settings`, { gstin: BUYER, eInvoice: 'over5', from: null })).status === 404);
check('switched on from a day', (await put(`${E}/settings`, { gstin: OURS, eInvoice: 'over10', from: day(60) })).status === 200);
list = (await get(E)).body;
const find = (id) => list.waiting.find((w) => w.id === id);
check('bills to a GSTIN wait, a walk-in customer’s does not', !!find(a.id) && !find(walk.id) && list.waiting.length === 4, list.waiting);
check('the PIN code in our address is found, the buyer’s has to be added', find(a.id).seller.pincode === '411001' && find(a.id).gaps.join() === 'SELLER_ADDRESS,BUYER_ADDRESS', find(a.id));
check('no file while something is missing', (await post(`${E}/file`, { docs: [{ type: 'INV', id: a.id }] })).body.code === 'INCOMPLETE');
const address = (gstin, x = {}) => put(`${E}/addresses`, { gstin, address: gstin === OURS ? '12 MG Road' : '5 Brigade Road', place: gstin === OURS ? 'Pune' : 'Bengaluru', pincode: gstin === OURS ? '411001' : '560001', ...x });
check('an address is saved once per GSTIN', (await address(OURS)).status === 200 && (await address(BUYER)).status === 200);
check('a wrong PIN code or a strange GSTIN is refused', (await address(OURS, { pincode: '011001' })).status === 400 && (await address('07AAACR5055K1Z7')).status >= 400);
list = (await get(E)).body;
check('now only real gaps are left', find(a.id).gaps.length === 0 && find(noHsn.id).gaps.join() === 'HSN' && find(tooOld.id).gaps.join() === 'TOO_OLD' && find(old.id).daysLeft === 3, list.waiting);

// The file and the answer
const f = await post(`${E}/file`, { docs: [{ type: 'INV', id: a.id }] }), j = f.body[0];
check('the file is a list in the portal’s format', f.status === 200 && f.body.length === 1 && j.Version === '1.1' && j.DocDtls.No === a.number && j.SellerDtls.Pin === 411001 && j.BuyerDtls.Gstin === BUYER && j.BuyerDtls.Pos === '29', f.body);
check('its lines add up to the bill', j.ValDtls.TotInvVal === a.totalPaise / 100 && j.ItemList.length === 2 && j.ItemList[1].IsServc === 'Y' && Math.abs(j.ItemList.reduce((n, i) => n + i.IgstAmt, 0) - j.ValDtls.IgstVal) < 0.01, j);
check('it is remembered that the file was made', !!(await get(E)).body.waiting.find((w) => w.id === a.id).sentAt);
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const irnOf = (n) => n.toString(16).padStart(64, '0');
const answer = (doc, irn, x = {}) => ({ irn, ackNo: '112410000000001', ackAt: `${day()} 10:00:00`, signedQr: `${b64({ alg: 'RS256' })}.${b64({ data: JSON.stringify({ SellerGstin: OURS, BuyerGstin: BUYER, DocNo: doc.number, DocTyp: 'INV', TotInvVal: doc.totalPaise / 100, Irn: irn, ...x }), iss: 'NIC' })}.c2lnbmF0dXJl` });
const answers = async (list, token) => (await post(`${E}/answers`, { answers: list }, token)).body;
check('an answer for another amount, seller or number is not taken', (await answers([answer(a, irnOf(1), { TotInvVal: 5 }), answer(a, irnOf(2), { SellerGstin: BUYER }), answer({ ...a, number: 'NOPE' }, irnOf(3))])).unknown?.length === 3);
check('nor one whose QR code carries another number', (await answers([{ ...answer(a, irnOf(1)), irn: irnOf(9) }])).unknown?.length === 1);
check('the portal’s answer finds its bill', (await answers([answer(a, irnOf(1))])).registered?.join() === a.number);
check('the same answer twice changes nothing', (await answers([answer(a, irnOf(1))])).already?.join() === a.number);
check('a registered bill gets no second file or number', (await post(`${E}/file`, { docs: [{ type: 'INV', id: a.id }] })).status === 409 && (await post(`${E}/typed`, { type: 'INV', id: a.id, irn: irnOf(5) })).status === 409);
const shown = (await get(`/api/v1/invoices/${a.id}`)).body;
check('number and QR code are on the printed bill', shown.eInvoice?.irn === irnOf(1) && shown.eInvoice.qrSvg.startsWith('<svg'), shown.eInvoice);
check('a number can be typed by hand, but not twice for two bills', (await post(`${E}/typed`, { type: 'INV', id: old.id, irn: irnOf(1) })).status === 409 && (await post(`${E}/typed`, { type: 'INV', id: old.id, irn: 'abc' })).status === 400 && (await post(`${E}/typed`, { type: 'INV', id: old.id, irn: irnOf(7), signedQr: answer(a, irnOf(7)).signedQr })).status === 400);
const blocked = await post(`/api/v1/invoices/${a.id}/cancel`, { reason: 'Wrong buyer' });
check('a registered bill cannot simply be cancelled', blocked.status === 400 && JSON.stringify(blocked.body).includes('HAS_IRN'), blocked.body);

// A credit note against it
const cn = (await post(`/api/v1/invoices/${a.id}/credit-notes`, { kind: 'credit', reason: 'return', withGst: true, lines: [{ itemId: a.items[0].id, taxablePaise: 1_000_00 }] })).body;
const cj = (await post(`${E}/file`, { docs: [{ type: 'CRN', id: cn.id }] })).body[0];
check('a credit note gets its own, pointing at the bill', cj?.DocDtls.Typ === 'CRN' && cj.RefDtls.PrecDocDtls[0].InvNo === a.number && cj.ValDtls.AssVal === 1000, cj);
check('its answer is taken and its cancelling blocked', (await answers([answer({ number: cn.number ?? cj.DocDtls.No, totalPaise: cj.ValDtls.TotInvVal * 100 }, irnOf(20), { DocTyp: 'CRN' })])).registered?.length === 1 && (await post(`/api/v1/credit-notes/${cn.id}/cancel`, { reason: 'Mistake' })).status === 400);

// E-way bills
let w = (await get(W)).body;
check('goods above the limit wait for an e-way bill', w.waiting.some((x) => x.invoiceId === a.id) && w.waiting.some((x) => x.invoiceId === walk.id) && !w.waiting.some((x) => x.invoiceId === old.id), w.waiting);
const start = (await get(`${W}/start?invoiceId=${a.id}`)).body;
check('the form starts with the known addresses', start.details.from.pincode === '411001' && start.details.to.place === 'Bengaluru' && start.id === null, start);
const details = { ...start.details, km: 840, vehicleNo: 'mh 12 ab 1234' };
check('a road trip needs a vehicle or a transporter', (await post(W, { invoiceId: a.id, details: { ...details, vehicleNo: null } })).status === 400 && (await post(W, { invoiceId: a.id, details: { ...details, transporterId: 'x' } })).status === 400 && (await post(W, { invoiceId: a.id, details: { ...details, mode: '2' } })).status === 400);
const onlyService = await bill({ buyer: trader, items: [line(90_000, '998311')], ...company });
check('services need none', (await post(W, { invoiceId: onlyService.id, details })).status === 400 && !(await get(W)).body.waiting.some((x) => x.invoiceId === onlyService.id));
const eb = await post(W, { invoiceId: a.id, details });
check('prepared once', eb.status === 201 && (await post(W, { invoiceId: a.id, details })).status === 409, eb.body);
const ef = (await get(`${W}/file.json?ids=${eb.body.id}`)).body, one = ef.billLists?.[0];
check('its file is in the portal’s format, with goods only', one?.docNo === a.number && one.itemList.length === 1 && one.vehicleNo === 'MH12AB1234' && one.transDistance === '840' && one.fromPincode === 411001 && one.totInvValue === a.totalPaise / 100, ef);
check('details can change until the number is there', (await put(`${W}/${eb.body.id}`, { details: { ...details, vehicleNo: 'MH14XY9999' } })).status === 200);
check('the number has 12 digits and cannot lie in the future', (await post(`${W}/${eb.body.id}/number`, { number: '123', madeOn: day() })).status === 400 && (await post(`${W}/${eb.body.id}/number`, { number: '271000000001', madeOn: day(-2) })).status === 400);
check('number and last day are kept', (await post(`${W}/${eb.body.id}/number`, { number: '2710 0000 0001', madeOn: day(), validTo: day(-1) })).status === 200 && (await get(`/api/v1/invoices/${a.id}`)).body.ewayBill?.number === '271000000001');
check('after that the details stay', (await put(`${W}/${eb.body.id}`, { details })).status === 400 && (await get(`${W}/file.json?ids=${eb.body.id}`)).status === 404);
w = (await get(W)).body;
check('the last day is worked out from the distance', w.rows[0].suggestTo === day(-5) && w.rows[0].status === 'active', w.rows[0]);

// Reminders
await call('/api/v1/automation/run-now', { token: admin, method: 'POST', body: {} });
const told = await db.notification.findMany({ where: { link: { startsWith: '/app/tax-docs' } } });
check('a reminder before an e-way bill ends', told.some((n) => n.title.includes('271000000001')), told);
check('and before the 30 days for an e-invoice are over', told.some((n) => n.title.includes(old.number)) && !told.some((n) => n.title.includes(tooOld.number)), told.map((n) => n.title));
await call('/api/v1/automation/run-now', { token: admin, method: 'POST', body: {} });
check('each only once', (await db.notification.count({ where: { link: { startsWith: '/app/tax-docs' } } })) === told.length);

// Cancelling, e-way bill first
const reg = (await get(E)).body.done.find((x) => x.number === a.number);
check('the e-way bill goes before the e-invoice', (await post(`${E}/${reg.id}/cancel`, { reason: 'Wrong buyer' })).status === 400 && (await post(`${W}/${eb.body.id}/cancel`, { reason: 'Wrong buyer' })).status === 200 && (await post(`${E}/${reg.id}/cancel`, { reason: 'Wrong buyer' })).status === 200);
check('a cancelled one is off the paper and cannot be registered again', (await get(`/api/v1/invoices/${a.id}`)).body.eInvoice === null && (await answers([answer(a, irnOf(33))])).unknown?.length === 1);
check('a new e-way bill can be made for the same bill', (await post(W, { invoiceId: a.id, details })).status === 201);

// Access
const ALL = [[E, 'GET'], [W, 'GET'], [`${W}/start?invoiceId=${a.id}`, 'GET'], [`${W}/file.json?ids=${eb.body.id}`, 'GET'], [`${E}/settings`, 'PUT'], [`${E}/addresses`, 'PUT'], [`${E}/file`, 'POST'], [`${E}/answers`, 'POST'], [`${E}/typed`, 'POST'], [`${E}/${reg.id}/cancel`, 'POST'], [W, 'POST'], [`${W}/${eb.body.id}`, 'PUT'], [`${W}/${eb.body.id}/number`, 'POST'], [`${W}/${eb.body.id}/cancel`, 'POST']];
const codes = async (token, extra = {}) => Promise.all(ALL.map(async ([p, method]) => (await call(p, { token, workspace: VASTU, method, body: method === 'GET' ? undefined : {}, ...extra })).status));
check('sales staff and the auditor have no way in', (await codes(rm)).every((c) => c === 403) && (await codes(auditor)).every((c) => c === 403));
check('nothing without signing in', (await codes(undefined)).every((c) => c === 401));
check('the manager can work with it', (await get(E, manager)).status === 200);
const elsewhere = await get(E, admin, OTHER);
check('another business line shows its own bills only', elsewhere.status === 200 && elsewhere.body.waiting.length === 0 && (await get(`${W}/start?invoiceId=${a.id}`, admin, OTHER)).status === 404 && (await post(`${E}/typed`, { type: 'INV', id: old.id, irn: irnOf(8) }, admin, OTHER)).status === 404);

// The owner's side
const owner = (await call('/platform/v1/auth/login', { method: 'POST', body: { email: 'owner@ubos.local', password: PASSWORD } })).body.accessToken;
const plat = (path, method = 'GET', body) => call(`/platform/v1${path}`, { token: owner, method, body });
const tenants = (await plat('/tenants')).body, all = tenants.items ?? tenants, abcId = all.find((x) => x.slug === 'abc').id, myId = all.find((x) => x.slug === 'mycompany').id;
const uses = (await plat('/usage')).body.rows.find((x) => x.tenantId === myId).uses;
check('the owner sees how much it is used', uses.einvoice >= 1 && uses.eway >= 1, uses);
const abcWs = (await call('/api/v1/auth/me', { token: abc, tenant: 'abc' })).body.workspaces[0].id;
const other = (p, x = {}) => call(p, { token: abc, tenant: 'abc', workspace: abcWs, ...x });
await plat(`/tenants/${abcId}/modules`, 'PUT', { modules: ['sales', 'finance'] });
await other('/api/v1/billing-profile', { method: 'PUT', body: profile('AB') });
const theirs = await other(E);
check('another organization with the same GSTIN sees none of this', theirs.status === 200 && theirs.body.waiting.length === 0 && theirs.body.done.length === 0 && theirs.body.addresses.length === 0 && theirs.body.settings[0].eInvoice === 'none' && (await other(`${W}/start?invoiceId=${a.id}`)).status === 404 && (await other(`${E}/${reg.id}/cancel`, { method: 'POST', body: { reason: 'Not yours' } })).status === 404, theirs.body);
await plat(`/tenants/${abcId}/modules`, 'PUT', { modules: ['sales', 'finance'], servicesOff: ['svc.einvoice'] });
check('the owner can leave it out of a licence', (await other(E)).status === 403 && (await other(W)).status === 403 && (await other('/api/v1/invoices')).status === 200);
await plat(`/tenants/${abcId}/modules`, 'PUT', { modules: null });

await db.$disconnect();
console.log(failures ? `\n${failures} check(s) failed` : '\nAll e-invoice and e-way bill checks passed');
process.exit(failures ? 1 : 0);
