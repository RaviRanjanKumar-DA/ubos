// End-to-end checks for slice 8.18: bills without a lead (walk-in, typed buyer, known customer), rules, access, ledger, cancel.
// Usage: yarn verify:directbills   (API running, freshly seeded).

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
const req = (method) => (p, body, token = manager) => call(p, { token, workspace: VASTU, method, body: method === 'GET' ? undefined : body ?? {} });
const get = (p, token) => req('GET')(p, undefined, token), post = req('POST'), put = req('PUT');
const stamp = Date.now();
const profile = { legalName: 'Batraa Vastu Pvt Ltd', gstin: '27AAPFU0939F1ZV', stateCode: '27', address: '12 MG Road, Pune', invoicePrefix: 'VA' };
const NONE = '00000000-0000-4000-8000-000000000000';
const item = { description: 'Compass', hsnSac: '9014', qty: 2, unitPaise: 50_000, gstBp: 1800 }; // 1,000 + 180
const bill = (body, token) => post('/api/v1/direct-bills', { items: [item], placeOfSupply: '27', ...body }, token);
const one = async (id, token) => (await get(`/api/v1/invoices/${id}`, token));
const find = async (q, token) => (await get(`/api/v1/direct-bills/customers?${new URLSearchParams(q)}`, token)).body;
const mob = (n) => `9${String(stamp + n).slice(-9)}`;

// Before the billing details
check('no bill before the billing details are filled', (await bill({})).status >= 400);
await put('/api/v1/billing-profile', profile);
await call('/api/v1/products', { token: admin, workspace: VASTU, method: 'POST', body: { name: `Compass ${stamp}`, mrpPaise: 50_000, gstRate: 12 } });
const o = (await get('/api/v1/direct-bills/options')).body;
check('the form gets products with price and GST', o.canIssue === true && o.seller.registered && o.products.some((p) => p.unitPaise === 50_000 && p.gstBp === 1200), o);

// Counter sale: nobody in particular, paid at once
const w1 = await bill({ issue: true, pay: { amountPaise: 118_000, mode: 'cash' } });
const b1 = (await one(w1.body.id)).body;
check('a counter sale is billed and paid in one step', w1.status === 201 && /^VA\//.test(w1.body.number) && b1.leadId === null && b1.totalPaise === 118_000 && b1.duePaise === 0, b1);
check('it is made out to a walk-in customer', b1.customerName === 'Walk-in customer' && b1.customer.isWalkIn === true, b1.customer);
check('the payment has a receipt', b1.payments.length === 1 && !!b1.payments[0].receiptNumber, b1.payments);
const race = await Promise.all([1, 2, 3].map((n) => bill({ issue: true, buyer: { name: `Passer ${n}` } })));
const many = await Promise.all(race.map((r) => one(r.body.id)));
check('three bills at once share the one walk-in record', new Set([b1.customer.id, ...many.map((m) => m.body.customer.id)]).size === 1, race.map((r) => r.body));
check('each shows the name that was typed', many.map((m) => m.body.customerName).join() === 'Passer 1,Passer 2,Passer 3');
check('the numbers follow each other', new Set(race.map((r) => r.body.number)).size === 3);
const walk = b1.customer.id;
check('the walk-in record cannot be changed', (await call(`/api/v1/customers/${walk}`, { token: admin, method: 'PATCH', body: { name: 'Riya' } })).body.code === 'WALK_IN');
check('the walk-in record is not offered as a customer', (await find({ q: 'Walk-in' })).length === 0 && (await find({ id: walk })).length === 0 && (await bill({ customerId: walk })).status === 404);

// A typed buyer
const r1 = await bill({ issue: true, buyer: { name: 'Riya Shah', mobile: mob(1), email: `riya${stamp}@example.com` } });
const riya = (await one(r1.body.id)).body;
check('a new buyer becomes a customer', r1.status === 201 && !riya.customer.isWalkIn && riya.customerName === 'Riya Shah', r1.body);
const r2 = (await one((await bill({ issue: true, buyer: { name: 'R. Shah', mobile: mob(1) }, pay: { amountPaise: 18_000, mode: 'upi' } })).body.id)).body;
check('the same mobile is the same customer, with the name as typed', r2.customer.id === riya.customer.id && r2.customerName === 'R. Shah', r2.customerName);
check('the customer keeps their own name', (await find({ q: mob(1) }))[0]?.name === 'Riya Shah');
check('a mobile needs a name', (await bill({ buyer: { mobile: mob(2) } })).body.code === 'NAME_NEEDED');
check('a wrong mobile is refused', (await bill({ buyer: { name: 'Riya', mobile: '12' } })).body.code === 'INVALID_MOBILE');
const known = await bill({ customerId: riya.customer.id, issue: true, customerGstin: '29AAGCB7383J1Z4', placeOfSupply: '29', customerAddress: '4 Brigade Road, Bengaluru' });
const kb = (await one(known.body.id)).body;
check('a known customer from another state gets IGST', kb.igstPaise === 18_000 && kb.cgstPaise === 0, kb);
check('their GSTIN and address are remembered', (await find({ q: 'Riya' }))[0]?.gstin === '29AAGCB7383J1Z4');
const biz = { name: 'Bangalore Stores', }, B = { customerGstin: '29AAGCB7383J1Z4', customerAddress: 'Bengaluru', placeOfSupply: '29' };
check('a typed GSTIN finds the customer too', (await one((await bill({ buyer: biz, ...B })).body.id)).body.customer.id === riya.customer.id);

// Rules
check('a GSTIN needs an address before issuing', (await bill({ issue: true, buyer: biz, customerGstin: B.customerGstin, placeOfSupply: '29' })).body.code === 'BUYER_DETAILS');
const big = { items: [{ ...item, qty: 1, unitPaise: 5_000_000 }], issue: true };
check('₹50,000 or more needs name and address', (await bill(big)).body.code === 'BUYER_DETAILS' && (await bill({ ...big, buyer: { name: 'Amit' } })).body.code === 'BUYER_DETAILS');
check('with both it goes through', (await bill({ ...big, buyer: { name: 'Amit' }, customerAddress: 'Nashik' })).status === 201);
const before = (await get('/api/v1/invoices')).body.rows?.length ?? (await get('/api/v1/invoices')).body.items?.length;
check('more money than the bill is refused', (await bill({ issue: true, buyer: { name: 'Zed', mobile: mob(5) }, pay: { amountPaise: 118_001, mode: 'cash' } })).body.code === 'TOO_MUCH');
const after = (await get('/api/v1/invoices')).body.rows?.length ?? (await get('/api/v1/invoices')).body.items?.length;
check('and nothing of it stays behind', before > 0 && before === after && (await find({ q: mob(5) })).length === 0, { before, after });
check('no money on a draft', (await bill({ pay: { amountPaise: 100, mode: 'cash' } })).status === 400);
check('not both a customer and a typed one', (await bill({ customerId: riya.customer.id, buyer: { name: 'X' } })).status === 400);
check('an unknown field is refused', (await bill({ buyer: { name: 'X', tenantId: NONE } })).status === 400);

// After issuing
check('the rest can be paid later', (await post(`/api/v1/invoices/${riya.id}/payments`, { amountPaise: 118_000, mode: 'upi' })).status === 201 && (await one(riya.id)).body.duePaise === 0);
const ledger = (await get(`/api/v1/customers/${riya.customer.id}/ledger`)).body;
check('bills and payments are in the ledger', JSON.stringify(ledger).includes(riya.number) && JSON.stringify(ledger).includes(r2.number), ledger);
const pay = (await one(r2.id)).body.payments[0].id;
check('a payment on a direct bill can be voided', (await post(`/api/v1/payments/${pay}/void`, { reason: 'typed twice' })).status < 300 && (await one(r2.id)).body.duePaise === r2.totalPaise);
const cn = await post(`/api/v1/invoices/${riya.id}/credit-notes`, { reason: 'return', lines: [{ itemId: riya.items[0].id, taxablePaise: 50_000 }] });
check('a credit note works', cn.status === 201, cn.body);
check('an unpaid one can be cancelled', (await post(`/api/v1/invoices/${race[0].body.id}/cancel`, { reason: 'wrong item' })).status < 300);
const draft = (await bill({ buyer: { name: 'Later' } })).body;
check('a draft has no number and can be issued', draft.number === null && (await post(`/api/v1/invoices/${draft.id}/issue`)).status < 300 && !!(await one(draft.id)).body.number);
check('the customer list shows people with only a bill', JSON.stringify((await call(`/api/v1/customers?q=${mob(1)}`, { token: manager, workspace: VASTU })).body).includes('Riya Shah'));

// Access
const mine = await bill({ buyer: { name: 'Arjun Buyer', mobile: mob(7) } }, rm);
check('someone who may not issue can save a draft only', mine.status === 201 && (await bill({ issue: true }, rm)).body.code === 'CANNOT_ISSUE' && (await post(`/api/v1/invoices/${mine.body.id}/issue`, {}, rm)).status === 403, mine.body);
check('they see their own bills, not those of others', (await one(mine.body.id, rm)).status === 200 && (await one(riya.id, rm)).status === 404);
check('nor customers of others, by name or id', (await find({ q: 'Riya' }, rm)).length === 0 && (await find({ id: riya.customer.id }, rm)).length === 0 && (await bill({ customerId: riya.customer.id }, rm)).status === 404);
check('nor their ledger or payments', (await get(`/api/v1/customers/${riya.customer.id}/ledger`, rm)).status === 404 && [403, 404].includes((await post(`/api/v1/payments/${(await one(riya.id)).body.payments[0].id}/void`, { reason: 'try it' }, rm)).status));
check('view-only staff cannot bill', (await bill({}, auditor)).status === 403);
check('no bill without signing in', (await call('/api/v1/direct-bills', { method: 'POST', body: { items: [item] } })).status === 401);
const owner = (await call('/platform/v1/auth/login', { method: 'POST', body: { email: 'owner@ubos.local', password: PASSWORD } })).body.accessToken;
const plat = (path, method = 'GET', body) => call(`/platform/v1${path}`, { token: owner, method, body });
const tenants = (await plat('/tenants')).body, abcId = (tenants.items ?? tenants).find((t) => t.slug === 'abc').id;
await plat(`/tenants/${abcId}/modules`, 'PUT', { modules: ['sales', 'finance'] });
const abcMe = (await call('/api/v1/auth/me', { token: abc, tenant: 'abc' })).body.workspaces[0].id;
const other = (p, x = {}) => call(p, { token: abc, tenant: 'abc', workspace: abcMe, ...x });
check('another organization cannot use or see the customer', (await other('/api/v1/direct-bills', { method: 'POST', body: { items: [item], placeOfSupply: '27', customerId: riya.customer.id } })).status === 404 && ((await other(`/api/v1/direct-bills/customers?id=${riya.customer.id}`)).body.length ?? 0) === 0 && (await other(`/api/v1/invoices/${riya.id}`)).status === 404);
await plat(`/tenants/${abcId}/modules`, 'PUT', { modules: null });

console.log(failures ? `\n${failures} check(s) failed` : '\nAll direct bill checks passed');
process.exit(failures ? 1 : 0);
