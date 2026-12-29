// End-to-end checks for slice 8.20: suppliers, purchase orders and bills, stock, returns, payments, what is owed, access and the owner's switch.
// Usage: yarn verify:purchases   (API running, freshly seeded, Mailpit on 8025).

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
const ws = (await call('/api/v1/auth/me', { token: admin })).body.workspaces, VASTU = ws.find((w) => w.name === 'Vastu Consultation / Audit').id, OTHER = ws.find((w) => w.id !== VASTU).id;
const req = (method) => (p, body, token = manager) => call(p, { token, workspace: VASTU, method, body: method === 'GET' ? undefined : body ?? {} });
const get = (p, token) => req('GET')(p, undefined, token), post = req('POST'), put = req('PUT'), patch = req('PATCH');
const B = '/api/v1/purchases', stamp = Date.now();
const day = (n = 0) => new Date(Date.now() + n * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const profile = { legalName: 'Batraa Vastu Pvt Ltd', gstin: '27AAPFU0939F1ZV', stateCode: '27', address: '12 MG Road, Pune', invoicePrefix: 'VA' };
await put('/api/v1/billing-profile', profile);
const product = async (name) => (await call('/api/v1/products', { token: admin, workspace: VASTU, method: 'POST', body: { name: `${name} ${stamp}`, mrpPaise: 90_000, gstRate: 18 } })).body.id;
const compass = await product('Compass'), pyramid = await product('Pyramid');
const loc = (await post('/api/v1/inventory/locations', { name: `Store ${stamp}` }, admin)).body.id;
for (const p of [compass, pyramid]) await put(`/api/v1/inventory/products/${p}`, { trackStock: true, reorderLevel: 5 }, admin);
const stock = async (id) => (await get('/api/v1/inventory/stock', admin)).body.rows.find((r) => r.id === id).onHand;

// Suppliers
const supplier = async (body, token) => (await post(`${B}/suppliers`, body, token));
const s1 = await supplier({ name: `Pune Metals ${stamp}`, gstin: '27AAPFU0939F1ZV', email: `metals${stamp}@example.com`, mobile: '9876500011', payDays: 30, msme: 'small', upiId: 'metals@okbank', account: '123456789012', ifsc: 'HDFC0001234' });
const S = s1.body.id;
check('a supplier is added', s1.status === 201, s1.body);
const seen = (await get(`${B}/suppliers/${S}`)).body;
check('the state comes from the GSTIN and the account is masked', seen.stateCode === '27' && seen.accountLast4 === '9012' && !JSON.stringify(seen).includes('123456789012'), seen);
check('who may pay can open the full account number', (await get(`${B}/suppliers/${S}/account`)).body.account === '123456789012');
check('the same GSTIN is not taken twice', (await supplier({ name: 'Twin', gstin: '27AAPFU0939F1ZV' })).status === 409);
check('wrong details are refused', (await supplier({ name: 'X1', gstin: '27AAPFU0939F1ZX' })).status === 400 && (await supplier({ name: 'X2', ifsc: 'HDFC1' })).status === 400 && (await supplier({ name: 'X3', upiId: 'nobank' })).status === 400 && (await supplier({ name: 'X4', tenantId: 'x' })).status === 400);
await patch(`${B}/suppliers/${S}`, { note: 'Good quality' });
const kept = (await get(`${B}/suppliers/${S}`)).body;
check('a small edit leaves the rest alone', kept.note === 'Good quality' && kept.payDays === 30 && kept.msme === 'small' && kept.accountLast4 === '9012', kept);
const U = (await supplier({ name: `Local Mandi ${stamp}` })).body.id, D = (await supplier({ name: `Bengaluru Stores ${stamp}`, gstin: '29AAGCB7383J1Z4', payDays: 7 })).body.id;

// Orders
const oLine = (packageId, qty, unitPaise = 50_000) => ({ packageId, description: packageId === compass ? 'Compass' : 'Pyramid', hsnSac: '9014', qty, unitPaise, gstBp: 1800 });
const order = (body) => post(`${B}/orders`, { supplierId: S, items: [oLine(compass, 10), oLine(pyramid, 4, 25_000)], expectedOn: day(5), ...body });
const opts = (await get(`${B}/options`)).body;
check('the form knows what is running low', opts.products.find((p) => p.id === compass)?.lowQty === 10 && opts.locations.some((l) => l.id === loc), opts.products);
const o1 = (await order()).body, one = async (id = o1.id) => (await get(`${B}/orders/${id}`)).body;
let o = await one();
check('an order gets a number and its GST', /^PO\/\d\d-\d\d\/\d{4}$/.test(o.number) && o.taxablePaise === 600_000 && o.cgstPaise === 54_000 && o.igstPaise === 0 && o.totalPaise === 708_000 && o.status === 'draft', o);
check('another state gives IGST', (await one((await order({ supplierId: D })).body.id)).igstPaise === 108_000);
check('no GST from a supplier without a GSTIN', (await order({ supplierId: U })).body.code === 'NO_GSTIN');
check('a draft can be changed', (await put(`${B}/orders/${o1.id}`, { supplierId: S, items: [oLine(compass, 12), oLine(pyramid, 4, 25_000)] })).status === 200 && (await one()).items[0].qty === 12);
const mail = await post(`${B}/orders/${o1.id}/email`);
await new Promise((r) => setTimeout(r, 500));
const inbox = await (await fetch(`${process.env.MAILPIT_URL ?? 'http://localhost:8025'}/api/v1/search?query=${encodeURIComponent(`to:metals${stamp}@example.com`)}`)).json();
check('it is emailed to the supplier', mail.status === 200 && inbox.messages?.[0]?.Subject.includes(o.number), [mail.body, inbox.messages?.length]);
o = await one();
check('and then cannot be changed any more', o.status === 'sent' && (await put(`${B}/orders/${o1.id}`, { supplierId: S, items: [oLine(compass, 1)] })).body.code === 'NOT_DRAFT');
const inc = (await get(`${B}/incoming`)).body.find((x) => x.id === o1.id);
check('the store sees what is coming, without prices', inc?.items.length === 2 && !JSON.stringify(inc).includes('Paise'), inc);
const arr = (qty, itemId = o.items[0].id) => post(`${B}/orders/${o1.id}/received`, { locationId: loc, lines: [{ itemId, qty }] });
check('goods that arrive go into stock', (await arr(5)).status === 200 && (await stock(compass)) === 5 && (await one()).status === 'part');
check('more than was ordered cannot arrive', (await arr(8)).body.code === 'TOO_MANY' && (await stock(compass)) === 5);
const both = await Promise.all([arr(7), arr(7)]);
check('two people at once cannot take in the same goods', both.filter((r) => r.status === 200).length === 1 && (await stock(compass)) === 12, both.map((r) => r.status));

// Bills
const bLine = (x) => ({ ...oLine(compass, 10), ...x });
const bill = (body, token) => post(`${B}/bills`, { supplierId: S, number: `M-${Math.random().toString(36).slice(2, 9)}`, billedOn: day(-3), items: [bLine()], ...body }, token);
const bOne = async (id, token) => (await get(`${B}/bills/${id}`, token)).body;
const fromOrder = await bill({ orderId: o1.id, number: 'PM/101', locationId: loc, items: [{ ...bLine({ qty: 12 }), orderItemId: o.items[0].id }, { ...oLine(pyramid, 4, 25_000), orderItemId: o.items[1].id }] });
const b1 = await bOne(fromOrder.body.id);
check('the bill of an order takes in only what had not arrived', fromOrder.status === 201 && (await stock(compass)) === 12 && (await stock(pyramid)) === 4 && (await one()).status === 'received', [fromOrder.body, await stock(compass), await stock(pyramid)]);
check('the order knows it is billed', (await one()).items.every((i) => i.billedQty === i.qty) && (await one()).bills.length === 1);
check('it is due after the agreed days, and by law within 45', b1.dueOn === day(27) && b1.payBy === day(27) && b1.totalPaise === 826_000 && b1.duePaise === 826_000 && b1.gstClaimable === true, b1);
check('the same bill is not entered twice', (await bill({ number: 'pm/101' })).body.code === 'DUPLICATE_BILL');
const twice = await Promise.all([bill({ number: 'RACE' }), bill({ number: 'RACE' })]);
check('not even at the same moment', twice.map((t) => t.status).sort().join() === '201,409', twice.map((t) => t.body));
await post(`${B}/bills/${twice.find((t) => t.status === 201).body.id}/cancel`, { reason: 'only a test' });
check('the supplier’s own rounding is kept, a wrong total is not', (await bOne((await bill({ number: 'R1', totalPaise: 589_950 })).body.id)).roundOffPaise === -50 && (await bill({ totalPaise: 650_000 })).body.code === 'TOTAL_MISMATCH');
const rcm = await bOne((await bill({ supplierId: U, reverseCharge: true, number: 'RC1' })).body.id);
check('on reverse charge the GST is not owed to the supplier', rcm.totalPaise === 500_000 && rcm.cgstPaise === 45_000, rcm);
check('dates must make sense', (await bill({ billedOn: day(2) })).body.code === 'FUTURE_DATE' && (await bill({ dueOn: day(-9) })).body.code === 'INVALID_RANGE' && (await bill({ billedOn: '2026-02-31' })).status === 400);
check('a product of another business line is refused', (await call(`${B}/bills`, { token: admin, workspace: OTHER, method: 'POST', body: { supplierId: S, number: 'O1', billedOn: day(), items: [bLine()] } })).body.code === 'PRODUCT_NOT_FOUND');
check('the last price is remembered', (await get(`${B}/options`)).body.products.find((p) => p.id === compass).unitPaise === 50_000);

// File
const pdf = Buffer.from('%PDF-1.4\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF');
const up = (body, name, token = manager) => fetch(`${API}${B}/bills/${b1.id}/file?name=${name}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'X-Tenant': 'mycompany', 'X-Workspace': VASTU, 'Content-Type': 'application/octet-stream' }, body });
check('a photo or PDF of the bill can be kept', (await up(pdf, 'bill.pdf')).status === 200 && (await up(Buffer.from('<script>alert(1)</script>'), 'bill.pdf')).status === 400);
const f = await fetch(`${API}${B}/bills/${b1.id}/file`, { headers: { Authorization: `Bearer ${manager}`, 'X-Tenant': 'mycompany', 'X-Workspace': VASTU } });
check('and downloaded again, never shown in the page', f.status === 200 && f.headers.get('content-disposition').startsWith('attachment') && Buffer.from(await f.arrayBuffer()).equals(pdf));

// Money
const pay = (body, id = S, token) => post(`${B}/suppliers/${id}/payments`, { mode: 'upi', ...body }, token);
const T = (await supplier({ name: `Tools ${stamp}`, payDays: 0 })).body.id, plain = { gstBp: 0, packageId: null, description: 'Hammer', qty: 1 };
const t = async (number, rupees, billedOn, x = {}) => (await bill({ supplierId: T, number, billedOn, items: [{ ...bLine(plain), unitPaise: rupees * 100 }], ...x })).body.id;
const old = await t('T1', 1000, day(-20)), young = await t('T2', 500, day(-2));
const dues = async () => [(await bOne(old)).duePaise, (await bOne(young)).duePaise, (await get(`${B}/suppliers/${T}`)).body.advancePaise];
await pay({ amountPaise: 20_000, billId: young }, T);
check('money for one bill goes to that bill', (await dues()).join() === '100000,30000,0', await dues());
const big = await pay({ amountPaise: 120_000, tdsPaise: 20_000 }, T);
check('other money pays the oldest first, TDS counts, the rest is an advance', (await dues()).join() === '0,0,10000' && big.body.advancePaise === 10_000, await dues());
const third = await t('T3', 300, day(-1));
check('an advance is used by the next bill', (await bOne(third)).duePaise === 20_000 && (await dues())[2] === 0, await bOne(third));
await post(`${B}/payments/${big.body.id}/void`, { reason: 'typed twice' });
check('removing a payment opens the bills again', (await dues()).join() === '100000,30000,0' && (await bOne(third)).duePaise === 30_000, await dues());
check('it cannot be removed twice', (await post(`${B}/payments/${big.body.id}/void`, { reason: 'typed twice' })).body.code === 'ALREADY_VOIDED');
check('no more than is due on a bill', (await pay({ amountPaise: 30_001, billId: young }, T)).body.code === 'TOO_MUCH');
check('no money back that they do not hold', (await pay({ amountPaise: 100, kind: 'refund' }, T)).body.code === 'TOO_MUCH');
await pay({ amountPaise: 100_000, billId: old }, T);
const item = (await bOne(old)).items[0].id;
await post(`${B}/bills/${young}/cancel`, { reason: 'wrong supplier' });
check('money of a cancelled bill moves on to the next', (await bOne(third)).duePaise === 10_000, await bOne(third));
const back = await post(`${B}/bills/${old}/returns`, { reason: 'broken', lines: [{ itemId: item, qty: 1 }] });
check('goods sent back after paying leave an advance', back.status === 201 && back.body.advancePaise === 90_000 && (await bOne(third)).duePaise === 0, [back.body, await bOne(third)]);
const ref = await pay({ amountPaise: 90_000, kind: 'refund' }, T);
check('the supplier can pay it back', ref.status === 201 && (await dues())[2] === 0, ref.body);
const paidT = (await get(`${B}/suppliers/${T}`)).body.payments.find((p) => p.billId === old);
check('then that payment cannot be removed any more', (await post(`${B}/payments/${paidT.id}/void`, { reason: 'try it' })).body.code === 'ADVANCE_USED');
const now = await bill({ supplierId: U, number: 'CASH1', items: [bLine({ gstBp: 0, qty: 1 })], pay: { amountPaise: 50_000, mode: 'cash' } });
check('a bill can be paid at once', (await bOne(now.body.id)).duePaise === 0, now.body);
check('and is not kept when the payment is too much', (await bill({ supplierId: U, number: 'CASH2', items: [bLine({ gstBp: 0, qty: 1 })], pay: { amountPaise: 50_001, mode: 'cash' } })).body.code === 'TOO_MUCH' && !JSON.stringify((await get(`${B}/bills?q=CASH2`)).body).includes('CASH2'));

// Sent back, cancelled: stock follows
const sb = await post(`${B}/bills/${b1.id}/returns`, { reason: 'wrong size', lines: [{ itemId: b1.items[1].id, qty: 1 }] });
check('goods sent back leave the stock and lower what is owed', sb.status === 201 && (await stock(pyramid)) === 3 && (await bOne(b1.id)).duePaise === 826_000 - 29_500, [sb.body, await stock(pyramid)]);
check('not more than was bought', (await post(`${B}/bills/${b1.id}/returns`, { reason: 'wrong size', lines: [{ itemId: b1.items[1].id, qty: 4 }] })).body.code === 'TOO_MANY');
check('a bill with returns stays', (await post(`${B}/bills/${b1.id}/cancel`, { reason: 'try it' })).body.code === 'HAS_RETURN');
const st = (await bill({ number: 'ST1', locationId: loc, items: [bLine({ qty: 3 })] })).body.id, had = await stock(compass);
check('a bill without an order can fill the stock, and cancelling empties it again', had === 15 && (await post(`${B}/bills/${st}/cancel`, { reason: 'typed wrong' })).status === 200 && (await stock(compass)) === 12, had);
check('after that the number is free again', (await bill({ number: 'ST1' })).status === 201);
const o2 = (await order({ expectedOn: null })).body;
check('an order nobody delivered is cancelled', (await post(`${B}/orders/${o2.id}/stop`, { reason: 'too slow' })).body.status === 'cancelled' && (await post(`${B}/orders/${o2.id}/received`, { lines: [{ itemId: (await one(o2.id)).items[0].id, qty: 1 }] })).body.code === 'ORDER_CLOSED');

// What is owed
check('the old balance is entered once', (await post(`${B}/suppliers/${U}/opening`, { amountPaise: 700_000, asOf: day(-40), dueOn: day(-35) })).status === 201 && (await post(`${B}/suppliers/${U}/opening`, { amountPaise: 1, asOf: day() })).body.code === 'HAS_OPENING');
const owed = (await get(`${B}/payables`)).body, mandi = owed.suppliers.find((x) => x.supplierId === U);
check('the page says who is owed how much', mandi?.duePaise === 1_200_000 && mandi.latePaise === 700_000 && owed.ageing.d31to60 === 700_000 && owed.totalPaise === owed.suppliers.reduce((n, x) => n + x.duePaise, 0), mandi);
const lateSmall = await bill({ number: 'OLD1', billedOn: day(-50) });
check('a small supplier waiting past the law is flagged', (await get(`${B}/payables`)).body.rows.find((r) => r.id === lateSmall.body.id)?.warning?.kind === 'msme');
const csv = (await get(`${B}/payables.csv`)).body, reg = (await get(`${B}/register.csv?from=${day(-60)}&to=${day()}`)).body;
check('both lists download', csv.includes('Old balance') && reg.includes('PM/101') && reg.includes('Sent back') && !reg.includes('Old balance'), reg.slice(0, 300));
const pnl = (await get(`/api/v1/pnl?from=${day(-60)}&to=${day()}`)).body;
check('purchases are a cost before GST, without the old balance', pnl.categories.find((c) => c.name === 'Purchases')?.paise > 0 && pnl.categories.find((c) => c.name === 'Purchases').paise === reg.split('\n').slice(1).filter(Boolean).reduce((n, r) => { const c = r.split(','); return n + Math.round(Number(c[5]) * 100) + (c[12].trim() === 'yes' ? 0 : Math.round((Number(c[6]) + Number(c[7]) + Number(c[8])) * 100)); }, 0), pnl.categories);
await bill({ supplierId: D, number: 'SOON', billedOn: day(-6) }); // due tomorrow
await call('/api/v1/automation/run-now', { token: admin, method: 'POST', body: {} });
const bell = JSON.stringify((await get('/api/v1/notifications')).body);
check('whoever pays is reminded', bell.includes('to pay to Bengaluru Stores'), bell.slice(0, 200));

// Access
const no = async (token, ...calls) => (await Promise.all(calls.map(([m, p, b]) => req(m)(p, b, token)))).map((r) => r.status);
check('sales staff see nothing of this', (await no(rm, ['GET', `${B}/payables`], ['GET', `${B}/suppliers`], ['GET', `${B}/bills/${b1.id}`], ['POST', `${B}/suppliers`, { name: 'Me' }], ['GET', `${B}/incoming`])).every((x) => x === 403));
const aud = (await get(`${B}/suppliers/${S}`, auditor)).body;
check('the auditor reads but changes nothing and sees no bank details', aud.name === seen.name && aud.accountLast4 === null && aud.upiId === null && (await no(auditor, ['POST', `${B}/bills`, {}], ['POST', `${B}/suppliers/${S}/payments`, {}], ['PATCH', `${B}/suppliers/${S}`, { note: 'x' }], ['GET', `${B}/suppliers/${S}/account`], ['GET', `${B}/options`])).every((x) => x === 403), aud);
check('another business line does not see the bill', (await call(`${B}/bills/${b1.id}`, { token: admin, workspace: OTHER })).status === 404 && (await call(`${B}/orders/${o1.id}`, { token: admin, workspace: OTHER })).status === 404);
check('nothing without signing in', (await call(`${B}/payables`)).status === 401);

// The owner's side
const owner = (await call('/platform/v1/auth/login', { method: 'POST', body: { email: 'owner@ubos.local', password: PASSWORD } })).body.accessToken;
const plat = (path, method = 'GET', body) => call(`/platform/v1${path}`, { token: owner, method, body });
const tenants = (await plat('/tenants')).body, list = tenants.items ?? tenants, abcId = list.find((x) => x.slug === 'abc').id, myId = list.find((x) => x.slug === 'mycompany').id;
check('the owner sees how much it is used', (await plat('/usage')).body.rows.find((r) => r.tenantId === myId).uses.purchase >= 8);
const abcWs = (await call('/api/v1/auth/me', { token: abc, tenant: 'abc' })).body.workspaces[0].id;
const other = (p, x = {}) => call(p, { token: abc, tenant: 'abc', workspace: abcWs, ...x });
await plat(`/tenants/${abcId}/modules`, 'PUT', { modules: ['sales', 'finance'] });
check('another organization finds none of it', (await other(`${B}/suppliers/${S}`)).status === 404 && (await other(`${B}/bills/${b1.id}`)).status === 404 && (await other(`${B}/bills/${b1.id}/file`)).status === 404 && (await other(`${B}/suppliers/${S}/payments`, { method: 'POST', body: { amountPaise: 1, mode: 'upi' } })).status === 404 && (await other(`${B}/payables`)).body.rows.length === 0);
await plat(`/tenants/${abcId}/modules`, 'PUT', { modules: ['sales', 'finance'], servicesOff: ['svc.purchases'] });
check('the owner can leave it out of a licence', (await other(`${B}/payables`)).status === 403 && (await other('/api/v1/expense-categories')).status === 200);
await plat(`/tenants/${abcId}/modules`, 'PUT', { modules: null });

console.log(failures ? `\n${failures} check(s) failed` : '\nAll purchase checks passed');
process.exit(failures ? 1 : 0);
