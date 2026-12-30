// End-to-end checks for slice 8.23: batches, serial numbers and expiry dates in receiving, counting, moving, sending, returns and purchases, plus reminders, access and the owner's switch.
// Two people sending at once, one number in two places and expired goods are the cases that must never slip through.
// Usage: yarn verify:lots   (API running, freshly seeded, DATABASE_URL set).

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
const I = '/api/v1/inventory', L = `${I}/lots`, O = '/api/v1/orders', B = '/api/v1/purchases';
const day = (ahead = 0) => new Date(Date.now() + ahead * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const must = (r, what) => { if (r.status >= 300) throw new Error(`${what}: ${JSON.stringify(r.body)}`); return r.body; };
const MAIN = must(await post(`${I}/locations`, { name: 'Main', isDefault: true }), 'location'), SHOP = must(await post(`${I}/locations`, { name: 'Shop' }), 'location');
const product = async (name, set) => { const p = must(await post('/api/v1/products', { name, mrpPaise: 100_00, gstRate: 18 }), 'product'); must(await put(`${I}/products/${p.id}`, { trackStock: true, ...set }), 'stock'); return p; };
const S = String(Date.now()).slice(-5);

// Switching on
const plain = await product(`Soap ${S}`), syrup = await product(`Syrup ${S}`), phone = await product(`Phone ${S}`, { lotKind: 'serial' });
must(await post(`${I}/receive`, { locationId: MAIN.id, items: [{ packageId: syrup.id, qty: 10 }] }), 'receive');
check('numbers need counted stock', (await put(`${I}/products/${must(await post('/api/v1/products', { name: `Visit ${S}`, mrpPaise: 100, gstRate: 18 }), 'p').id}`, { lotKind: 'batch' })).body.code === 'NOT_TRACKED');
check('switched on while goods are in stock', (await put(`${I}/products/${syrup.id}`, { lotKind: 'batch', expiryWarnDays: 20 })).body.lotKind === 'batch');
let list = (await get(L)).body;
check('those goods are shown as without a number', list.loose.length === 1 && list.loose[0].qty === 10 && list.rows.length === 0, list);
const lot = (code, qty, expiresOn = null, mfgOn = null) => ({ code, qty, expiresOn, mfgOn });
const assign = (lots, packageId = syrup.id) => post(`${L}/assign`, { packageId, locationId: MAIN.id, lots });
check('not more numbers than pieces', (await assign([lot('A1', 11)])).status === 400);
check('it cannot expire before it was made', (await assign([lot('A1', 1, '2026-01-01', '2026-02-01')])).status === 400);
check('numbers are given afterwards', (await assign([lot(' a1 ', 4, day(200)), lot('B1', 3, day(10))])).status === 200 && (await get(L)).body.loose[0].qty === 3);

// Receiving
const receive = (packageId, qty, lots, locationId = MAIN.id) => post(`${I}/receive`, { locationId, items: [{ packageId, qty, lots }] });
check('goods come in with their batch', (await receive(syrup.id, 5, [lot('OLD', 5, day(-3))])).status === 201);
check('the same batch with another date is refused', (await receive(syrup.id, 1, [lot('A1', 1, day(100))])).body.code === 'LOT_DATES_DIFFER');
check('a product without numbers takes none', (await receive(plain.id, 1, [lot('X', 1)])).body.code === 'NO_LOTS');
check('serial numbers are single pieces', (await receive(phone.id, 2, [lot('SN1', 2)])).status === 400 && (await receive(phone.id, 3, ['SN1', 'SN2', 'SN3'].map((c) => lot(c, 1)))).status === 201);
check('a serial number is in stock only once', (await receive(phone.id, 1, [lot('sn2', 1)])).body.code === 'SERIAL_IN_STOCK' && (await receive(phone.id, 1, [lot('SN2', 1)], SHOP.id)).body.code === 'SERIAL_IN_STOCK');
list = (await get(L)).body;
const id = (code) => list.rows.find((r) => r.code === code)?.id, qty = async (code, loc) => { const r = (await get(`${L}?view=all`)).body.rows.find((x) => x.code === code); return loc ? r.at.find((a) => a.locationId === loc.id)?.qty ?? 0 : r.qty; };
check('what ends first stands first', list.rows.map((r) => r.code).slice(0, 3).join() === 'OLD,B1,A1' && list.rows[0].state === 'expired' && list.rows[1].state === 'soon' && list.rows[2].state === 'fresh', list.rows);
check('views for soon and expired', (await get(`${L}?view=soon`)).body.rows.map((r) => r.code).join() === 'B1' && (await get(`${L}?view=expired`)).body.rows.map((r) => r.code).join() === 'OLD' && (await get(`${L}?q=sn3`)).body.rows.length === 1);

// Sending: ends first goes first, expired never
const lead = must(await post('/api/v1/leads', { name: `Lot Lead ${S}`, mobile: `98441${S}`, customFields: { property_type: 'Home' } }), 'lead');
const order = async (items) => { const o = must(await post(O, { leadId: lead.id, items, locationId: MAIN.id }), 'order'); must(await post(`${O}/${o.id}/confirm`), 'confirm'); return (await get(`${O}/${o.id}`)).body; };
const send = (o, lots, n) => post(`${O}/${o.id}/dispatches`, { items: [{ itemId: o.items[0].id, qty: n ?? o.items[0].qty, ...(lots ? { lots } : {}) }] });
const o1 = await order([{ packageId: syrup.id, qty: 5 }]);
const choice = (await get(`${O}/${o1.id}/lots`)).body[0];
check('expired batches are not offered', choice.lots.map((l) => l.code).join() === 'B1,A1' && choice.loose === 3, choice);
check('an expired batch cannot be chosen', (await send(o1, [{ lotId: id('OLD'), qty: 5 }])).body.code === 'LOT_EXPIRED' && (await send(o1, [{ lotId: id('B1'), qty: 4 }])).body.code === 'LOT_SHORT' && (await send(o1, [{ lotId: id('A1'), qty: 4 }, { lotId: id('B1'), qty: 3 }])).status === 400);
const d1 = await send(o1);
check('without choosing, what ends first is sent', d1.status === 201 && (await get(`${O}/${o1.id}`)).body.lots.map((l) => `${l.code}:${l.qty}`).sort().join() === 'A1:2,B1:3' && (await qty('B1')) === 0 && (await qty('A1')) === 2, d1.body);
check('a return brings the same numbers back', (await post(`/api/v1/dispatches/${d1.body.id}/returned`, { reason: 'Refused at the door' })).status === 200 && (await qty('B1')) === 3 && (await qty('A1')) === 4);
const o2 = await order([{ packageId: syrup.id, qty: 5 }]);
check('expired pieces are never sent, even when nothing else is left', (await send(o1)).status === 201 && (await send(o2)).status === 201 && (await (async () => { const o3 = await order([{ packageId: syrup.id, qty: 2 }]); return send(o3); })()).body.code === 'LOT_EXPIRED');

// Serial numbers
const p1 = await order([{ packageId: phone.id, qty: 2 }]);
check('which piece goes out has to be said', (await send(p1)).body.code === 'SERIAL_REQUIRED');
const two = await Promise.all([send(p1, [{ lotId: id('SN1'), qty: 1 }], 1), send(p1, [{ lotId: id('SN1'), qty: 1 }], 1)]);
check('the same piece cannot be sent twice at once', two.map((r) => r.status).sort().join() === '201,400', two.map((r) => r.body));
check('another product’s number is refused', (await send(p1, [{ lotId: id('A1'), qty: 1 }], 1)).body.code === 'LOT_SHORT');
const history = (await get(`${L}/${id('SN1')}`)).body;
check('its story tells who got it', history.moves[0].kind === 'dispatch' && history.moves[0].order?.customer === `Lot Lead ${S}` && history.moves.at(-1).kind === 'receive', history);

// On the bill
await put('/api/v1/billing-profile', { legalName: 'Batraa Vastu Pvt Ltd', gstin: '27AAPFU0939F1ZV', stateCode: '27', address: '12 MG Road, Pune', invoicePrefix: 'LO' });
const inv = must(await post(`${O}/${p1.id}/invoice`), 'invoice'), printed = (await get(`/api/v1/invoices/${inv.id}`)).body;
check('the bill names the serial number', printed.lots.length === 1 && printed.lots[0].code === 'SN1' && printed.lots[0].name === `Phone ${S}`, printed.lots);

// Moving and counting
const transfer = (packageId, n, lots) => post(`${I}/transfer`, { fromLocationId: MAIN.id, toLocationId: SHOP.id, packageId, qty: n, ...(lots ? { lots } : {}) });
check('a number moves with its piece', (await transfer(phone.id, 1)).body.code === 'SERIAL_REQUIRED' && (await transfer(phone.id, 1, [{ lotId: id('SN3'), qty: 1 }])).status === 201 && (await qty('SN3', SHOP)) === 1 && (await qty('SN3', MAIN)) === 0);
const count = (packageId, countedQty, lotId, loc = MAIN) => post(`${I}/adjust`, { locationId: loc.id, packageId, countedQty, lotId, reason: 'Expired, thrown away' });
const cut = await count(syrup.id, 3, id('OLD'));
check('one batch is counted alone', cut.status === 201 && cut.body.changed === -2 && (await qty('OLD')) === 3, cut.body);
const free = (await get(`${L}/at?packageId=${syrup.id}&locationId=${MAIN.id}`)).body;
check('pieces without a number are counted apart', (await count(syrup.id, free.loose + 2)).body.changed === 2 && (await get(`${L}/at?packageId=${syrup.id}&locationId=${MAIN.id}`)).body.loose === free.loose + 2 && (await qty('OLD')) === 3, free);
check('a number can be corrected, not doubled', (await put(`${L}/${id('OLD')}`, { code: 'OLD-2', expiresOn: day(-3) })).status === 200 && (await put(`${L}/${id('OLD')}`, { code: 'a1' })).status === 409);

// Purchases
const s = must(await post(`${B}/suppliers`, { name: `Pharma ${S}`, gstin: '29AAGCB7383J1Z4', stateCode: '29' }), 'supplier');
const buy = (packageId, n, lots, number) => post(`${B}/bills`, { supplierId: s.id, number, billedOn: day(), locationId: MAIN.id, items: [{ packageId, description: 'Goods', hsnSac: '3004', qty: n, unitPaise: 50_00, discountPaise: 0, gstBp: 1800, lots }] });
const b1 = await buy(syrup.id, 4, [lot('C1', 4, day(300))], 'P-1'), b2 = await buy(phone.id, 2, [lot('SN7', 1), lot('SN8', 1)], 'P-2');
check('a purchase bill brings its numbers', b1.status === 201 && b2.status === 201 && (await qty('C1')) === 4 && (await qty('SN7')) === 1, [b1.body, b2.body]);
list = (await get(`${L}?view=all`)).body;
check('the number knows its supplier', (await get(`${L}/${id('C1')}`)).body.moves[0].bill?.supplier === `Pharma ${S}`);
const bi = (await get(`${B}/bills/${b1.body.id}`)).body.items[0];
const back = (await get(`${B}/bills/${b1.body.id}`)).body.items.find((x) => x.id === bi.id);
check('the bill offers only its own batches to send back', back.lotKind === 'batch' && back.lots.lots.length === 1 && back.lots.lots[0].code === 'C1');
check('sent back: the pieces of that bill go first', (await post(`${B}/bills/${b1.body.id}/returns`, { reason: 'Broken seal', lines: [{ itemId: bi.id, qty: 1 }] })).status < 300 && (await qty('C1')) === 3);
check('a cancelled bill takes its serial numbers along', (await post(`${B}/bills/${b2.body.id}/cancel`, { reason: 'Entered twice' })).status === 200 && (await qty('SN7')) === 0 && (await qty('SN8')) === 0);
const po = must(await post(`${B}/orders`, { supplierId: s.id, items: [{ packageId: syrup.id, description: 'Syrup', hsnSac: '3004', qty: 6, unitPaise: 50_00, discountPaise: 0, gstBp: 1800 }] }), 'purchase order');
const poi = (await get(`${B}/orders/${po.id}`)).body;
check('goods of an order arrive with their batch', poi.items[0].lotKind === 'batch' && (await post(`${B}/orders/${po.id}/received`, { locationId: MAIN.id, lines: [{ itemId: poi.items[0].id, qty: 6, lots: [lot('D1', 6, day(400))] }] })).status === 200 && (await qty('D1')) === 6, poi.items);

// The books agree: numbers never exceed the stock
const levels = await db.stockLevel.findMany({ where: { packageId: { in: [syrup.id, phone.id] } } }), known = await db.stockLotLevel.groupBy({ by: ['packageId', 'locationId'], where: { packageId: { in: [syrup.id, phone.id] } }, _sum: { qty: true } });
check('numbers and stock agree in every place', known.every((k) => (levels.find((l) => l.packageId === k.packageId && l.locationId === k.locationId)?.onHand ?? 0) >= k._sum.qty), [levels, known]);

// Reminders
await call('/api/v1/automation/run-now', { token: admin, method: 'POST', body: {} });
const told = async () => db.notification.findMany({ where: { link: { startsWith: '/app/inventory?tab=lots' } } });
const first = await told();
// The server's own hourly round may have come first, when the batch was still called OLD (renamed to OLD-2 above).
check('a reminder names what has ended', first.length > 0 && first.every((n) => /\bOLD\b/.test(n.body)), first);
await call('/api/v1/automation/run-now', { token: admin, method: 'POST', body: {} });
check('only once', (await told()).length === first.length);

// Switching off
check('batch does not turn into serial while numbers are in stock', (await put(`${I}/products/${syrup.id}`, { lotKind: 'serial' })).body.code === 'HAS_LOTS');
const before = levels.find((l) => l.packageId === syrup.id && l.locationId === MAIN.id).onHand;
check('switched off, the stock stays', (await put(`${I}/products/${syrup.id}`, { lotKind: 'none' })).status === 200 && (await db.stockLevel.findFirst({ where: { packageId: syrup.id, locationId: MAIN.id } })).onHand === before && (await receive(syrup.id, 1)).status === 201);

// Access
const sn = id('SN8');
const ALL = [[L, 'GET'], [`${L}/at?packageId=${phone.id}&locationId=${MAIN.id}`, 'GET'], [`${L}/${sn}`, 'GET'], [`${L}/assign`, 'POST'], [`${L}/${sn}`, 'PUT']];
const codes = async (token, x = {}) => Promise.all(ALL.map(async ([p, method]) => (await call(p, { token, workspace: VASTU, method, body: method === 'GET' ? undefined : {}, ...x })).status));
check('nothing without signing in', (await codes(undefined)).every((c) => c === 401));
check('sales staff and the auditor may look, not change', (await codes(auditor)).join() === '200,200,200,403,403' && (await codes(rm)).slice(3).join() === '403,403');
check('the auditor sees no numbers of another business line', (await call(`${L}/${sn}`, { token: admin, workspace: OTHER })).status === 404 && (await get(L, admin, OTHER)).body.rows.length === 0);

// The owner's side
const owner = (await call('/platform/v1/auth/login', { method: 'POST', body: { email: 'owner@ubos.local', password: PASSWORD } })).body.accessToken;
const plat = (path, method = 'GET', body) => call(`/platform/v1${path}`, { token: owner, method, body });
const tenants = (await plat('/tenants')).body, all = tenants.items ?? tenants, abcId = all.find((x) => x.slug === 'abc').id, myId = all.find((x) => x.slug === 'mycompany').id;
check('the owner sees how much it is used', (await plat('/usage')).body.rows.find((x) => x.tenantId === myId).uses.lot >= 8);
const abcWs = (await call('/api/v1/auth/me', { token: abc, tenant: 'abc' })).body.workspaces[0].id, other = (p, x = {}) => call(p, { token: abc, tenant: 'abc', workspace: abcWs, ...x });
await plat(`/tenants/${abcId}/modules`, 'PUT', { modules: ['sales', 'finance'], servicesOn: ['module.inventory'] });
const theirs = await other(L);
check('another organization sees none of it', theirs.status === 200 && theirs.body.rows.length === 0 && (await other(`${L}/${sn}`)).status === 404 && (await other(`${L}/${sn}`, { method: 'PUT', body: { code: 'MINE' } })).status === 404, theirs.body);
await plat(`/tenants/${abcId}/modules`, 'PUT', { modules: ['sales', 'finance'], servicesOn: ['module.inventory'], servicesOff: ['svc.lots'] });
const ap = (await other('/api/v1/products', { method: 'POST', body: { name: 'Theirs', mrpPaise: 100, gstRate: 18 } })).body;
await other(`${I}/products/${ap.id}`, { method: 'PUT', body: { trackStock: true } });
check('the owner can leave it out of a licence', (await other(L)).status === 403 && (await other(`${I}/stock`)).status === 200 && (await other(`${I}/products/${ap.id}`, { method: 'PUT', body: { lotKind: 'batch' } })).body.code === 'NOT_IN_PLAN');
await plat(`/tenants/${abcId}/modules`, 'PUT', { modules: null });

await db.$disconnect();
console.log(failures ? `\n${failures} check(s) failed` : '\nAll batch, serial number and expiry checks passed');
process.exit(failures ? 1 : 0);
