// End-to-end checks for slice 8.32: the shop counter. Bills, split payments, stock, returns, bills made without internet, the drawer, barcodes and access.
// A sale sent twice, two counters selling the last piece and a number printed twice are the cases that must never slip through.
// Usage: yarn verify:pos   (API running, freshly seeded, DATABASE_URL set).

import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { PrismaClient } from '@prisma/client';

const { posBill, isEan13 } = createRequire(import.meta.url)('../packages/shared/dist/index.js');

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
// Arjun is a cashier in this test: the right to sell and nothing else about the counter.
const arjun = await db.user.findFirst({ where: { email: 'rm@mycompany.local' }, include: { roles: true } });
const sellRight = await db.permission.findFirst({ where: { key: 'pos.sell' } });
for (const r of arjun.roles) if (!(await db.rolePermission.findFirst({ where: { roleId: r.roleId, permissionId: sellRight.id } }))) await db.rolePermission.create({ data: { roleId: r.roleId, permissionId: sellRight.id, scope: 'WORKSPACE' } });
// The other organization has the counter too, so that a refusal there is about the data and not about the plan.
const ABC = await db.tenant.findFirst({ where: { slug: 'abc' } });
for (const featureKey of ['svc.invoices', 'svc.pos']) await db.tenantEntitlement.upsert({ where: { tenantId_featureKey: { tenantId: ABC.id, featureKey } }, create: { tenantId: ABC.id, featureKey, enabled: true }, update: { enabled: true } });
const [admin, manager, rm, auditor, abc] = [await login('admin@mycompany.local'), await login('manager@mycompany.local'), await login('arjun'), await login('auditor@mycompany.local'), await login('admin@abc.local', 'abc')];
const ws = (await call('/api/v1/auth/me', { token: admin })).body.workspaces, VASTU = ws.find((w) => w.name === 'Vastu Consultation / Audit').id, OTHER = ws.find((w) => w.id !== VASTU).id;
const req = (method) => (p, body, token = manager, workspace = VASTU) => call(p, { token, workspace, method, body: method === 'GET' ? undefined : body ?? {} });
const get = (p, token, workspace) => req('GET')(p, undefined, token, workspace), post = req('POST'), put = req('PUT'), patch = req('PATCH');
const must = (r, what) => { if (r.status >= 300) throw new Error(`${what}: ${JSON.stringify(r.body)}`); return r.body; };
const P = '/api/v1/pos', I = '/api/v1/inventory', S = String(Date.now()).slice(-5), DEVICE = randomUUID(), OLD = randomUUID(), RM_DEVICE = randomUUID();
const day = (ahead = 0) => new Date(Date.now() + ahead * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

// Setting up
const MAIN = must(await post(`${I}/locations`, { name: `Shop ${S}`, isDefault: true }), 'location');
const product = async (name, mrpPaise, gstRate, set, more = {}) => { const p = must(await post('/api/v1/products', { name: `${name} ${S}`, mrpPaise, gstRate, ...more }, admin), 'product'); if (set) must(await put(`${I}/products/${p.id}`, { trackStock: true, ...set }), 'stock'); return p; };
const soap = await product('Soap', 100_00, 18, {}, { barcode: `SOAP-${S}`, hsnSac: '3401', priceTiers: [{ minQty: 10, pricePaise: 90_00 }] }), syrup = await product('Syrup', 50_00, 12, { lotKind: 'batch' }), phone = await product('Phone', 10_000_00, 18, { lotKind: 'serial' }), visit = await product('Visit', 200_00, 18, null);
const lot = (code, qty, expiresOn = null) => ({ code, qty, expiresOn, mfgOn: null });
must(await post(`${I}/receive`, { locationId: MAIN.id, items: [{ packageId: soap.id, qty: 20 }, { packageId: syrup.id, qty: 5, lots: [lot(`A${S}`, 2, day(20)), lot(`B${S}`, 2, day(200)), lot(`X${S}`, 1, day(-2))] }, { packageId: phone.id, qty: 3, lots: [lot(`SN1${S}`, 1), lot(`SN2${S}`, 1), lot(`SN3${S}`, 1)] }] }), 'receive');
check('one barcode, one product', (await post('/api/v1/products', { name: `Copy ${S}`, mrpPaise: 100, gstRate: 18, barcode: `SOAP-${S}` }, admin)).body.code === 'BARCODE_TAKEN');
const counter = must(await post(`${P}/counters`, { name: 'Front desk', locationId: MAIN.id, upiVpa: 'shop@okaxis' }), 'counter');
check('a counter gets a code of its own', /^C\d+$/.test(counter.code) && (await post(`${P}/counters`, { name: 'Bad', upiVpa: 'nonsense' })).status === 400, counter);
await db.billingProfile.deleteMany({ where: { workspaceId: VASTU } });
check('no shift before the billing details are filled', (await post(`${P}/counters/${counter.id}/open`, { device: DEVICE })).body.code === 'NO_BILLING_PROFILE');
must(await put('/api/v1/billing-profile', { legalName: 'Batraa Vastu Pvt Ltd', gstin: '27AAPFU0939F1ZV', stateCode: '27', address: '12 MG Road, Pune', invoicePrefix: 'PS' }), 'profile');
check('bills cannot begin with the letters of a counter', (await put('/api/v1/billing-profile', { legalName: 'Batraa Vastu Pvt Ltd', gstin: '27AAPFU0939F1ZV', stateCode: '27', address: '12 MG Road, Pune', invoicePrefix: counter.code })).body.code === 'PREFIX_TAKEN');
const opens = await Promise.all([1, 2].map(() => post(`${P}/counters/${counter.id}/open`, { device: DEVICE, openingPaise: 1000_00 }))), shift = opens.find((o) => o.status === 201).body;
check('a counter is open only once', opens.map((o) => o.status).sort().join() === '201,409', opens.map((o) => o.body));
const start = async (device = DEVICE, token) => (await post(`${P}/counters/${counter.id}/start`, { device }, token)).body;
let now = await start();
const inList = (p) => now.products.find((x) => x.id === p.id);
check('the device gets products, stock and its shift', now.shift.mine === true && inList(soap).left === 20 && inList(soap).barcode === `SOAP-${S}` && inList(soap).gstBp === 1800 && inList(visit).left === null && !JSON.stringify(now).includes('mobile'), now.shift);

// Selling
const line = (p, qty, unitPaise, more = {}) => ({ packageId: p.id, name: p.name, qty, unitPaise, gstBp: p.gstRate * 100, ...more });
const sale = (lines, given, more = {}) => ({ clientId: randomUUID(), shiftId: shift.id, device: DEVICE, soldAt: new Date().toISOString(), lines, given, totalPaise: posBill(lines.map((l) => ({ offPaise: 0, ...l })), more.billOffPaise ?? 0, true).totalPaise, ...more });
const sell = (s, token) => post(`${P}/sales`, s, token), receipt = async (id, token) => (await get(`${P}/sales/${id}`, token)).body;
const stock = async (p) => (await db.stockLevel.findFirst({ where: { packageId: p.id, locationId: MAIN.id } })).onHand;
const first = sale([line(soap, 2, 118_00), line(visit, 1, 236_00)], [{ mode: 'upi', amountPaise: 200_00, reference: 'UTR1' }, { mode: 'cash', amountPaise: 500_00 }]);
const twice = await Promise.all([sell(first), sell(first)]), s1 = twice[0].body, r1 = await receipt(s1.id);
check('a sale sent twice is one sale', twice.every((r) => r.status === 201) && twice[0].body.id === twice[1].body.id && twice.filter((r) => r.body.again).length === 1, twice.map((r) => r.body));
check('GST is inside the price, the change is right', /^PS\//.test(s1.number) && r1.totalPaise === 472_00 && r1.changePaise === 228_00 && r1.paid.map((p) => `${p.mode}:${p.amountPaise}`).join() === 'cash:27200,upi:20000' && r1.byRate[0].taxablePaise === 400_00 && r1.lines[0].hsnSac === '3401', r1);
check('the goods left the stock', (await stock(soap)) === 18);
const moves = (await get(`${I}/moves?packageId=${soap.id}`)).body;
check('the stock says where they went', JSON.stringify(moves).includes(`"kind":"sale"`) && JSON.stringify(moves).includes(s1.number), moves);
const inv1 = (await get(`/api/v1/invoices/${r1.invoiceId}`)).body;
check('it is a real GST bill with two receipts', inv1.status === 'issued' && inv1.duePaise === 0 && inv1.payments.length === 2 && inv1.cgstPaise === 36_00 && inv1.customer.isWalkIn, inv1);
check('ten pieces cost less', (await sell(sale([line(soap, 10, 118_00)], [{ mode: 'cash', amountPaise: 1180_00 }]))).body.code === 'PRICE_CHANGED' && (await sell(sale([line(soap, 10, 106_20)], [{ mode: 'card', amountPaise: 1062_00 }]))).status === 201);
check('a price made up on the device is refused', (await sell(sale([line(soap, 1, 1_00)], [{ mode: 'cash', amountPaise: 100 }]))).body.code === 'PRICE_CHANGED' && (await sell({ ...sale([line(soap, 1, 118_00)], []), totalPaise: 50_00 })).body.code === 'PRICE_CHANGED');
check('no more than is there', (await sell(sale([line(soap, 9, 118_00)], [{ mode: 'cash', amountPaise: 1062_00 }]))).body.code === 'INSUFFICIENT_STOCK' && (await stock(soap)) === 8);
check('too much by card is refused, too little as well', (await sell(sale([line(soap, 1, 118_00)], [{ mode: 'card', amountPaise: 119_00 }]))).body.code === 'TOO_MUCH' && (await sell(sale([line(soap, 1, 118_00)], [{ mode: 'cash', amountPaise: 100_00 }]))).body.code === 'NOT_PAID');
const off = sale([line(soap, 1, 118_00, { offPaise: 8_00 })], [{ mode: 'cash', amountPaise: 100_00 }], { billOffPaise: 10_00 }), offR = await receipt((await sell(off)).body.id);
check('discounts on a line and on the bill', offR.totalPaise === 100_00 && offR.offPaise === 18_00 && offR.shelfPaise === 118_00, offR);
check('batches: what ends first goes first, expired never', (await sell(sale([line(syrup, 3, 56_00)], [{ mode: 'cash', amountPaise: 168_00 }]))).status === 201 && (await sell(sale([line(syrup, 2, 56_00)], [{ mode: 'cash', amountPaise: 112_00 }]))).body.code === 'LOT_EXPIRED' && (await stock(syrup)) === 2);
const phoneLine = (codes) => line(phone, codes.length || 1, 11_800_00, { serials: codes }), pay = (n) => [{ mode: 'card', amountPaise: n * 11_800_00 }];
check('a serial number has to be known', (await sell(sale([phoneLine([])], pay(1)))).body.code === 'SERIAL_REQUIRED' && (await sell(sale([phoneLine(['NOPE'])], pay(1)))).body.code === 'LOT_SHORT');
const buyer = { name: 'Riya Shah', mobile: `98${S}123`.slice(0, 10), gstin: '29AAGCB7383J1Z4', address: '4 Brigade Road, Bengaluru' };
const s2 = must(await sell(sale([phoneLine([`SN1${S}`, `sn2${S}`])], pay(2), { buyer })), 'phones'), r2 = await receipt(s2.id), inv2 = (await get(`/api/v1/invoices/${r2.invoiceId}`)).body;
check('bought at the counter: the GST of the shop’s state, also for a buyer from elsewhere', inv2.placeOfSupply === '27' && inv2.igstPaise === 0 && inv2.customerGstin === buyer.gstin && inv2.lots.length === 2, inv2);
check('a scanned serial number finds its product', (await get(`${P}/lot?code=SN3${S}`)).body.packageId === phone.id && (await get(`${P}/lot?code=SN1${S}`)).body.packageId === null);
check('a whole mobile number gives the name and nothing else', JSON.stringify((await get(`${P}/customer?mobile=${buyer.mobile}`)).body) === '{"name":"Riya Shah"}' && (await get(`${P}/customer?mobile=98${S}`)).body.name === null);
check('₹50,000 and more needs a name and address', (await sell(sale([{ packageId: null, name: 'Sofa', qty: 1, unitPaise: 70_000_00, gstBp: 1800 }], [{ mode: 'card', amountPaise: 70_000_00 }]))).body.code === 'BUYER_DETAILS');
must(await patch(`${P}/counters/${counter.id}`, { allowCredit: true }), 'credit');
check('paying later needs a mobile number', (await sell(sale([line(visit, 1, 236_00)], []))).body.code === 'NAME_NEEDED');
const owes = must(await sell(sale([line(visit, 2, 236_00)], [{ mode: 'cash', amountPaise: 72_00 }], { buyer: { mobile: buyer.mobile } })), 'later'), owesR = await receipt(owes.id);
check('a known customer may pay the rest later', owesR.duePaise === 400_00 && owesR.customer.name === 'Riya Shah', owesR);

// Coming back
const back = (id, items, more = {}) => post(`${P}/sales/${id}/return`, { shiftId: shift.id, device: DEVICE, items, ...more });
const b1 = await back(s1.id, [{ itemId: r1.lines[0].id, qty: 1 }]);
check('goods back: credit note, money and stock', b1.status === 201 && /^CN\//.test(b1.body.number) && b1.body.refundPaise === 118_00 && (await stock(soap)) === 8, b1.body);
check('not more pieces than were bought', (await back(s1.id, [{ itemId: r1.lines[0].id, qty: 2 }])).body.code === 'TOO_MANY');
const race = await Promise.all([1, 2].map(() => back(s1.id, [{ itemId: r1.lines[0].id, qty: 1, toStock: false }])));
check('the last piece comes back once; broken goods stay out of the stock', race.map((r) => r.status).sort().join() === '201,400' && (await stock(soap)) === 8, race.map((r) => r.body));
check('which phone came back has to be said', (await back(s2.id, [{ itemId: r2.lines[0].id, qty: 1 }])).body.code === 'SERIAL_REQUIRED' && (await back(s2.id, [{ itemId: r2.lines[0].id, qty: 1, serials: [`SN2${S}`] }], { refundMode: 'card' })).status === 201 && (await get(`${P}/lot?code=SN2${S}`)).body.packageId === phone.id);
const b3 = await back(owes.id, [{ itemId: owesR.lines[0].id, qty: 1 }]);
check('what is still owed goes down before any money is paid back', b3.body.refundPaise === 0 && (await receipt(owes.id)).duePaise === 164_00, b3.body);
check('a counter bill is not cancelled behind the counter’s back', (await post(`/api/v1/invoices/${r1.invoiceId}/cancel`, { reason: 'Mistake' })).body.code === 'COUNTER_SALE');

// Without internet
now = await start();
const fy = now.series.fy, offline = (lines, given, n, more = {}) => sale(lines, given, { offline: { fy, n }, soldAt: new Date(Date.now() - 60_000).toISOString(), ...more });
const o1 = await sell(offline([line(soap, 1, 118_00)], [{ mode: 'cash', amountPaise: 118_00 }], 1)), o3 = await sell(offline([line(soap, 1, 118_00)], [{ mode: 'cash', amountPaise: 118_00 }], 3)), o2 = await sell(offline([line(soap, 1, 118_00)], [{ mode: 'cash', amountPaise: 118_00 }], 2));
check('bills made without internet keep the number that was printed', [o1, o2, o3].map((o) => o.body.number).join() === [1, 2, 3].map((n) => `${counter.code}/${fy}/000${n}`).join() && [o1, o2, o3].every((o) => o.body.flags.length === 0), [o1.body, o2.body, o3.body]);
const clash = await sell(offline([line(soap, 1, 118_00)], [{ mode: 'cash', amountPaise: 118_00 }], 2));
check('a number that is taken gets the next one, and somebody is told', clash.body.number === `${counter.code}/${fy}/0004` && clash.body.flags.join() === 'number' && (await start()).series.next === 5, clash.body);
const lost = sale([line(visit, 1, 236_00)], [{ mode: 'cash', amountPaise: 236_00 }]), lostA = await sell(lost), lostB = await sell({ ...lost, offline: { fy, n: 5 } });
check('an answer that got lost does not make a second bill, and the printed number is noted', lostA.body.number === lostB.body.number && lostB.body.flags.join() === 'number' && (await receipt(lostA.body.id)).flagNote.includes(`${counter.code}/${fy}/0005`), lostB.body);
const short = await sell(offline([line(soap, 9, 100_00), line(phone, 1, 11_800_00)], [{ mode: 'cash', amountPaise: 12_700_00 }], 5)), shortR = await receipt(short.body.id);
check('goods that are gone are billed; what does not fit is marked', short.status === 201 && short.body.flags.sort().join() === 'price,stock' && (await stock(soap)) === 0 && shortR.flagNote.includes('5 of 9'), [short.body, shortR.flagNote]);
const future = await sell(offline([line(visit, 1, 236_00)], [{ mode: 'cash', amountPaise: 236_00 }], 6, { soldAt: new Date(Date.now() + 86_400_000 * 3).toISOString() }));
check('a wrong clock does not date the bill', future.body.flags.join() === 'clock' && new Date((await receipt(future.body.id)).soldAt) <= new Date(), future.body);
const list = (await get(`${P}/sales?view=check`)).body;
check('the manager sees what to look at and ticks it off', list.toCheck === 4 && (await post(`${P}/sales/${short.body.id}/checked`)).status === 200 && (await get(`${P}/sales?view=check`)).body.toCheck === 3, list);
const gone = await back(short.body.id, [{ itemId: shortR.lines[0].id, qty: 9 }]);
check('only pieces that left the stock come back into it', gone.status === 201 && (await stock(soap)) === 4, gone.body);

// Two counters at once
const second = must(await post(`${P}/counters`, { name: 'Back desk', locationId: MAIN.id, maxDiscountPct: 5 }), 'second'), shift2 = must(await post(`${P}/counters/${second.id}/open`, { device: RM_DEVICE, openingPaise: 0 }, rm), 'second shift');
must(await post(`${I}/receive`, { locationId: MAIN.id, items: [{ packageId: soap.id, qty: 1 }] }), 'more');
const rmSale = (lines, given, more) => ({ ...sale(lines, given, more), shiftId: shift2.id, device: RM_DEVICE });
const five = line(soap, 5, 118_00), cash5 = [{ mode: 'cash', amountPaise: 590_00 }], both = await Promise.all([sell(sale([five], cash5)), sell(rmSale([five], cash5), rm)]);
check('the last pieces are sold once', both.map((r) => r.status).sort().join() === '201,400' && (await stock(soap)) === 0, both.map((r) => r.body));
const many = await Promise.all(Array.from({ length: 6 }, (_, i) => (i % 2 ? sell(rmSale([line(visit, 1, 236_00)], [{ mode: 'cash', amountPaise: 236_00 }]), rm) : sell(sale([line(visit, 1, 236_00)], [{ mode: 'cash', amountPaise: 236_00 }])))));
check('six bills at the same moment have six numbers', many.every((r) => r.status === 201) && new Set(many.map((r) => r.body.number)).size === 6, many.map((r) => r.body));

// The cashier
const cut = (n) => rmSale([line(visit, 1, 236_00, { offPaise: n })], [{ mode: 'cash', amountPaise: 236_00 }]);
check('a cashier gives only the discount that is allowed', (await sell(cut(50_00), rm)).body.code === 'DISCOUNT_LIMIT' && (await sell(cut(10_00), rm)).status === 201);
check('a cashier sees only the own sales and shift', (await get(`${P}/sales`, rm)).body.rows.every((r) => r.counter === 'Back desk') && (await get(`${P}/sales/${s1.id}`, rm)).status === 404 && (await get(`${P}/shifts/${shift.id}`, rm)).status === 404 && (await get(`${P}/shifts`, rm)).body.length === 1);
check('a cashier does not take goods back or change counters', (await call(`${P}/sales/${s1.id}/return`, { token: rm, workspace: VASTU, method: 'POST', body: {} })).status === 403 && (await patch(`${P}/counters/${second.id}`, { maxDiscountPct: 100 }, rm)).status === 403 && (await get(`${P}/summary?from=${day()}&to=${day()}`, rm)).status === 403);
check('another device cannot sell in this shift', (await sell({ ...sale([line(visit, 1, 236_00)], [{ mode: 'cash', amountPaise: 236_00 }]), device: OLD })).body.code === 'OTHER_DEVICE' && (await post(`${P}/shifts/${shift.id}/take`, { device: OLD }, rm)).status === 404);
check('the counter moves to a new device', (await post(`${P}/shifts/${shift.id}/take`, { device: OLD })).status === 200 && (await sell(sale([line(visit, 1, 236_00)], [{ mode: 'cash', amountPaise: 236_00 }]))).body.code === 'OTHER_DEVICE' && (await post(`${P}/shifts/${shift.id}/take`, { device: DEVICE })).status === 200);

// Counting the drawer
must(await post(`${P}/shifts/${shift.id}/cash`, { kind: 'out', amountPaise: 200_00, reason: 'Tea' }), 'out'); must(await post(`${P}/shifts/${shift.id}/cash`, { kind: 'in', amountPaise: 50_00, reason: 'Change' }), 'in');
const rep = (await get(`${P}/shifts/${shift.id}`)).body, sums = await db.posSale.findMany({ where: { shiftId: shift.id } }), paidBack = await db.posReturn.findMany({ where: { shiftId: shift.id, refundMode: 'cash' } });
const want = 1000_00 + sums.reduce((n, s) => n + s.cashPaise, 0) - paidBack.reduce((n, r) => n + r.refundPaise, 0) - 200_00 + 50_00;
check('the drawer adds up', rep.drawerPaise === want && rep.bills === sums.length && rep.taken.upi === 200_00 && rep.laterPaise === 400_00, [rep, want]);
const paidSum = await db.payment.aggregate({ where: { invoiceId: { in: sums.map((s) => s.invoiceId) } }, _sum: { amountPaise: true } });
check('the money of the shift is the money on the bills', paidSum._sum.amountPaise === Object.values(rep.taken).reduce((a, b) => a + b, 0), [paidSum, rep.taken]);
const closed = await post(`${P}/shifts/${shift.id}/close`, { countedPaise: want - 10_00, note: 'Ten missing' });
check('closed with what was counted', closed.status === 200 && closed.body.countedPaise === want - 10_00 && closed.body.expectedPaise === want && (await post(`${P}/shifts/${shift.id}/close`, { countedPaise: 0 })).status === 409 && (await sell(sale([line(visit, 1, 236_00)], [{ mode: 'cash', amountPaise: 236_00 }]))).body.code === 'SHIFT_CLOSED');
const late = await sell(offline([line(visit, 1, 236_00)], [{ mode: 'cash', amountPaise: 236_00 }], 7));
check('a bill that arrives after closing is still counted', late.body.flags.join() === 'late' && (await get(`${P}/shifts/${shift.id}`)).body.drawerPaise === want + 236_00, late.body);
const sumDay = (await get(`${P}/summary?from=${day()}&to=${day()}`)).body;
check('the day in numbers', sumDay.bills === (await db.posSale.count({ where: { workspaceId: VASTU } })) && sumDay.days.length === 1 && sumDay.people.length === 2 && sumDay.products.some((p) => p.name === `Visit ${S}`), sumDay);

// Barcodes
const made = await post(`${P}/products/barcodes`, { ids: [soap.id, syrup.id, phone.id] }), rows = (await get(`${P}/products`)).body.rows, codeOf = (p) => rows.find((r) => r.id === p.id);
check('products without a barcode get one of the shop’s own', made.body.made === 2 && isEan13(codeOf(syrup).barcode) && codeOf(syrup).barcode !== codeOf(phone).barcode && codeOf(soap).barcode === `SOAP-${S}` && codeOf(soap).pricePaise === 118_00, made.body);
check('a barcode is corrected, not doubled', (await patch(`${P}/products/${visit.id}`, { barcode: codeOf(syrup).barcode })).body.code === 'BARCODE_TAKEN' && (await patch(`${P}/products/${visit.id}`, { barcode: '8901030865278' })).status === 200 && (await patch(`${P}/products/${visit.id}`, { barcode: 'two words' })).status === 400);

// Access
const ALL = [[`${P}/counters`, 'GET'], [`${P}/counters/${counter.id}/start`, 'POST'], [`${P}/shifts`, 'GET'], [`${P}/sales`, 'GET'], [`${P}/sales/${s1.id}`, 'GET'], [`${P}/sales`, 'POST'], [`${P}/products`, 'GET'], [`${P}/customer?mobile=${buyer.mobile}`, 'GET']];
const codes = (token, x = {}) => Promise.all(ALL.map(async ([p, method]) => (await call(p, { token, workspace: VASTU, method, body: method === 'GET' ? undefined : {}, ...x })).status));
check('nothing without signing in', (await codes(undefined)).every((c) => c === 401));
check('nothing without the right', (await codes(auditor)).every((c) => c === 403), await codes(auditor));
check('another business line sees nothing of it', (await get(`${P}/sales/${s1.id}`, admin, OTHER)).status === 404 && (await get(`${P}/sales`, admin, OTHER)).body.rows.length === 0 && (await post(`${P}/counters/${counter.id}/start`, { device: DEVICE }, admin, OTHER)).status === 404 && (await post(`${P}/sales/${s1.id}/checked`, {}, admin, OTHER)).status === 404);
const abcWs = (await call('/api/v1/auth/me', { tenant: 'abc', token: abc })).body.workspaces[0].id;
check('another organization sees nothing of it', (await call(`${P}/sales/${s1.id}`, { tenant: 'abc', token: abc, workspace: abcWs })).status === 404 && (await call(`${P}/customer?mobile=${buyer.mobile}`, { tenant: 'abc', token: abc, workspace: abcWs })).body.name === null && (await call(`${P}/counters`, { tenant: 'abc', token: abc, workspace: abcWs })).body.counters.length === 0, [abcWs, (await call(`${P}/counters`, { tenant: 'abc', token: abc, workspace: abcWs })).body, (await call(`${P}/sales/${s1.id}`, { tenant: 'abc', token: abc, workspace: abcWs })).body]);
const tenant = await db.tenant.findFirst({ where: { slug: 'mycompany' } });
await db.tenantEntitlement.upsert({ where: { tenantId_featureKey: { tenantId: tenant.id, featureKey: 'svc.pos' } }, create: { tenantId: tenant.id, featureKey: 'svc.pos', enabled: false }, update: { enabled: false } });
check('the owner can switch it off', (await get(`${P}/counters`)).status === 403);
await db.tenantEntitlement.deleteMany({ where: { tenantId: tenant.id, featureKey: 'svc.pos' } });
check('and on again', (await get(`${P}/counters`)).status === 200);

await db.$disconnect();
console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
