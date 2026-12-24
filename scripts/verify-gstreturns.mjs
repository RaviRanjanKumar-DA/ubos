// End-to-end checks for slice 8.21: GSTR-1 and GSTR-3B from bills, notes and purchases, the portal's file, filing marks, access and the owner's switch.
// Bills are back-dated straight in the database (DATABASE_URL, owner role), because the API only issues them today.
// Usage: yarn verify:gstreturns   (API running, freshly seeded, DATABASE_URL set).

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
const get = (p, token, workspace) => req('GET')(p, undefined, token, workspace), post = req('POST'), put = req('PUT'), del = req('DELETE');
const G = '/api/v1/gst-returns', OURS = '27AAPFU0939F1ZV', BUYER = '29AAGCB7383J1Z4';
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const back = (months) => { const [y, m] = today.split('-').map(Number), n = y * 12 + m - 1 - months; return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`; };
const P = back(1), at = (day, period = P) => new Date(`${period}-${day}T12:00:00+05:30`);
const profile = (prefix) => ({ legalName: 'Batraa Vastu Pvt Ltd', gstin: OURS, stateCode: '27', address: '12 MG Road, Pune', invoicePrefix: prefix, creditPrefix: `C${prefix}`, debitPrefix: `D${prefix}` });
await put('/api/v1/billing-profile', profile('GA'));

// Bills of last month
const line = (rupees, gstBp = 1800, hsnSac = '9983', qty = 1) => ({ description: 'Consultation', hsnSac, qty, unitPaise: rupees * 100, gstBp });
async function bill(body, day = '10', workspace = VASTU, period = P) {
  const r = await post('/api/v1/direct-bills', { issue: true, ...body }, admin, workspace);
  if (r.status !== 201) throw new Error(`bill: ${JSON.stringify(r.body)}`);
  await db.invoice.update({ where: { id: r.body.id }, data: { issuedAt: at(day, period) } });
  return (await get(`/api/v1/invoices/${r.body.id}`, admin, workspace)).body;
}
const note = async (inv, kind, rupees, withGst = true, day = '20') => {
  const r = await post(`/api/v1/invoices/${inv.id}/credit-notes`, { kind, reason: kind === 'debit' ? 'short' : 'return', withGst, lines: [{ itemId: inv.items[0].id, taxablePaise: rupees * 100 }] });
  if (r.status !== 201) throw new Error(`note: ${JSON.stringify(r.body)}`);
  await db.creditNote.update({ where: { id: r.body.id }, data: { issuedAt: at(day) } });
  return r.body;
};
const company = { customerGstin: BUYER, customerAddress: 'MG Road, Bengaluru' };
const b2b = await bill({ buyer: { name: 'Bengaluru Traders', mobile: '9876511101' }, items: [line(10_000), line(2_000, 500, '9403', 2), line(500, 0)], ...company });
const big = await bill({ buyer: { name: 'Delhi Buyer', mobile: '9876511102' }, items: [line(1_00_000)], placeOfSupply: '07', customerAddress: 'Karol Bagh, Delhi' });
const small = await bill({ buyer: { name: 'Walk in' }, items: [line(5_000), line(300, 0, null)] });
await bill({ buyer: { name: 'Goa Buyer', mobile: '9876511103' }, items: [line(1_000)], placeOfSupply: '30' });
const off = await bill({ buyer: { name: 'Mistake' }, items: [line(700)] });
await post(`/api/v1/invoices/${off.id}/cancel`, { reason: 'Entered twice' });
await db.invoice.update({ where: { id: off.id }, data: { cancelledAt: at('11') } });
await note(b2b, 'credit', 1_000); await note(small, 'credit', 1_000); await note(big, 'credit', 10_000); await note(b2b, 'debit', 500); await note(small, 'credit', 200, false);
const query = (gstin = OURS, period = P) => `?gstin=${gstin}&period=${period}`;
const report = async (period, token, workspace) => (await get(`${G}/report${query(OURS, period)}`, token, workspace)).body;

let r = await report();
const g = r.gstr1, inr = (n) => n * 100;
check('a bill to a GSTIN stands alone, rate by rate, without its nil line', g.b2b.length === 1 && g.b2b[0].rates.map((x) => [x.gstBp, x.taxablePaise, x.igstPaise]).join('|') === `500,${inr(4_000)},${inr(200)}|1800,${inr(10_000)},${inr(1_800)}`, g.b2b);
check('a large bill to another state stands alone', g.b2cl.length === 1 && g.b2cl[0].number === big.number && g.b2cl[0].rates[0].igstPaise === inr(18_000), g.b2cl);
check('small sales are added up per state and rate, less what came back', g.b2cs.length === 2 && g.b2cs.find((x) => x.pos === '27').taxablePaise === inr(4_000) && g.b2cs.find((x) => x.pos === '30').igstPaise === inr(180), g.b2cs);
check('credit and debit notes go to their tables', g.cdnr.map((n) => n.kind).sort().join() === 'credit,debit' && g.cdnur.length === 1 && g.cdnur[0].against.number === big.number, [g.cdnr, g.cdnur]);
check('nil rated sales are kept apart', g.nil.INTRB2B === inr(500) && g.nil.INTRAB2C === inr(300), g.nil);
check('a note without GST is left out', g.total.taxablePaise === inr(10_000 + 4_000 + 500 + 1_00_000 + 5_300 + 1_000 - 1_000 - 1_000 - 10_000 + 500), g.total);
check('HSN is split into companies and people', g.hsnB2b.find((h) => h.hsn === '9983' && h.gstBp === 1800).taxablePaise === inr(9_500) && g.hsnB2c.find((h) => h.hsn === '9983').taxablePaise === inr(94_000 + 1_000), [g.hsnB2b, g.hsnB2c]);
check('a missing HSN code is pointed out', r.issues.NO_HSN?.length === 1 && r.issues.NO_HSN[0].id === small.id, r.issues);
const inv = r.series.filter((s) => s.doc === 1);
check('the cancelled bill counts only in the number series', inv.length === 1 && inv[0].total === 5 && inv[0].cancelled === 1, r.series);

// The file for the portal
const f = (await get(`${G}/gstr1.json${query()}`)).body;
check('the file has the right period and tables', f.fp === `${P.slice(5)}${P.slice(0, 4)}` && f.gstin === OURS && f.b2b[0].ctin === BUYER && f.b2b[0].inv[0].itms.length === 2 && f.b2cl[0].pos === '07' && f.cdnur[0].typ === 'B2CL' && f.nil.inv.length === 2, Object.keys(f));
check('amounts are in rupees', f.b2b[0].inv[0].val === b2b.totalPaise / 100 && f.b2cl[0].inv[0].itms[0].itm_det.iamt === 18_000, f.b2b[0].inv[0]);
const sheet = (await get(`${G}/gstr1.csv${query()}`)).body;
check('the list for the accountant downloads', sheet.includes(b2b.number) && sheet.includes('B2C small') && sheet.includes('missing'), sheet.slice(0, 200));

// An export: a bill from a quote in dollars
const lead = (await get('/api/v1/leads')).body, leadId = (lead.items ?? lead.rows ?? lead)[0].id;
const abroad = (await post('/api/v1/invoices', { leadId, items: [line(9_000, 0, '9983')] })).body;
await post(`/api/v1/invoices/${abroad.id}/issue`);
const pack = (await post('/api/v1/products', { name: `Report ${Date.now()}`, mrpPaise: 900_000, gstRate: 18 })).body;
const quote = (await post(`/api/v1/leads/${leadId}/quotes`, { items: [{ packageId: pack.id, qty: 1 }] })).body;
await db.quote.update({ where: { id: quote.id }, data: { currency: 'USD', fxRate: 83.5 } });
await db.invoice.update({ where: { id: abroad.id }, data: { quoteId: quote.id, issuedAt: at('12') } });
r = await report();
check('a bill in another currency is an export without tax', r.gstr1.exp.length === 1 && r.gstr1.exp[0].type === 'EXPWOP' && r.gstr3b.zeroRated.taxablePaise === inr(9_000) && r.issues.EXPORT.length === 1, r.gstr1.exp);

// Purchases
const B = '/api/v1/purchases';
const S = (await post(`${B}/suppliers`, { name: 'Pune Metals', gstin: OURS, payDays: 30 })).body.id, L = (await post(`${B}/suppliers`, { name: 'Local transport', stateCode: '27' })).body.id;
const buy = async (number, body) => { const x = await post(`${B}/bills`, { supplierId: S, number, billedOn: `${P}-08`, items: [{ ...line(20_000, 1800, '7403') }], ...body }); if (x.status !== 201) throw new Error(JSON.stringify(x.body)); return x.body.id; };
const b1 = await buy('PM-1', {});
await buy('PM-2', { gstClaimable: false, items: [line(1_000)] });
await buy('LT-1', { supplierId: L, reverseCharge: true, items: [line(2_000, 500)] });
await buy('PM-3', { items: [line(700, 0)] });
const one = (await get(`${B}/bills/${b1}`)).body;
await buy('PM-0', { billedOn: `${back(9)}-05`, items: [line(1_000)] });
await post(`${B}/bills/${b1}/returns`, { reason: 'Damaged', returnedOn: `${P}-15`, lines: [{ itemId: one.items[0].id, qty: 1 }] });
r = await report();
const t = r.gstr3b;
check('sales tax in GSTR-3B is the same as in GSTR-1', t.outward.igstPaise === inr(1_800 + 200 + 18_000 + 180 - 180 - 1_800 + 90) && t.outward.cgstPaise === inr(360) && t.nilPaise === inr(800), t.outward);
check('sales to people in other states are named by state', t.interState.map((x) => `${x.pos}:${x.taxablePaise}`).join() === `07:${inr(90_000)},30:${inr(1_000)}`, t.interState);
check('goods sent back take their credit back, blocked credit is reversed', t.itcOther.cgstPaise === inr(90) && t.itcNotClaimed.cgstPaise === inr(90) && t.itcNet.cgstPaise === inr(50), t);
check('reverse charge is owed and claimed', t.reverseCharge.cgstPaise === inr(50) && t.itcReverseCharge.sgstPaise === inr(50), t.reverseCharge);
check('exempt purchases are shown', t.exemptInward.intraPaise === inr(700), t.exemptInward);
check('the cash to pay is worked out, reverse charge always in cash', r.setOff.cash.cgstPaise === inr(360 - 50 + 50) && r.setOff.cash.igstPaise === t.outward.igstPaise, r.setOff);
check('a supplier unpaid for 180 days is pointed out', r.watch.unpaid180?.count === 1 && r.watch.unpaid180.taxPaise === inr(180), r.watch);
check('the GSTR-3B list downloads', (await get(`${G}/gstr3b.csv${query()}`)).body.includes('4(A)(5)'));

// One GSTIN, two business lines
await put('/api/v1/billing-profile', profile('GB'), admin, OTHER);
await bill({ buyer: { name: 'Other line' }, items: [line(100)] }, '10', OTHER);
const start = (await get(G)).body.gstins.find((x) => x.gstin === OURS);
check('one return covers every business line with that GSTIN', start.lines.length === 2 && start.complete && (await report()).gstr1.b2cs.find((x) => x.pos === '27').taxablePaise === inr(4_100), start);
const seen = await report(P, manager);
check('who sees only some of the lines is told so and cannot make the file', seen.complete === false && (seen.gstr1.b2cs.find((x) => x.pos === '27').taxablePaise === inr(4_000) && (await get(`${G}/gstr1.json${query()}`, manager)).body.code === 'NOT_ALL_LINES' && (await post(`${G}/filed`, { gstin: OURS, kind: 'gstr1', period: P, filedOn: today }, manager)).status === 403), [seen.complete, seen.code]);

// Filing
const mark = (body) => post(`${G}/filed`, { gstin: OURS, kind: 'gstr1', period: P, filedOn: today, ...body });
check('a month that is still running cannot be filed', (await mark({ period: back(0) })).body.code === 'NOT_OVER');
check('wrong dates and numbers are refused', (await mark({ filedOn: `${P}-10` })).status === 400 && (await mark({ arn: 'ABC' })).status === 400 && (await mark({ kind: 'iff' })).body.code === 'WRONG_PERIOD' && (await mark({ tenantId: 'x' })).status === 400);
const twice = await Promise.all([mark({ arn: 'AA270126123456A' }), mark()]);
check('a return is marked as filed once', twice.map((x) => x.status).sort().join() === '201,409', twice);
await mark({ kind: 'gstr3b' });
r = await report();
check('the figures of that day are kept', r.filed.length === 2 && r.filed.find((x) => x.kind === 'gstr1').figures.taxPaise === r.figures.gstr1.taxPaise, r.filed);
const undone = await bill({ buyer: { name: 'Second thoughts' }, items: [line(50)] });
await post(`/api/v1/invoices/${undone.id}/cancel`, { reason: 'Customer said no' });
await buy('PM-LATE', { items: [line(3_000)] });
r = await report(back(0));
check('a bill cancelled after filing has to be amended', r.watch.amend.map((x) => x.number).join() === undone.number, r.watch);
check('a purchase entered after filing is not forgotten', r.watch.lateBills?.count === 1 && r.watch.lateBills.taxPaise === inr(540), r.watch);
const listed = async () => (await db.businessFiling.count({ where: { key: `gstr3b:${P}` } }));
check('the reminder of that return stops too', (await listed()) === 1);
check('a mark can be taken back', (await del(`${G}/filed/${r.filed[0]?.id ?? (await report()).filed.find((x) => x.kind === 'gstr3b').id}`)).status === 200 && (await report()).filed.length === 1 && (await listed()) === 0);

// Quarterly
const set = (body, token) => put(`${G}/settings`, { gstin: OURS, quarterly: false, aboveFiveCrore: false, ...body }, token);
await set({ aboveFiveCrore: true });
check('larger businesses need six digits of HSN', (await report()).issues.SHORT_HSN.length > 3);
await set({ quarterly: true });
check('a filed month stays a month', (await report()).quarterly === false);
let q = back(2); while (Number(q.slice(5)) % 3) { const [y, m] = q.split('-').map(Number); q = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`; }
const mid = `${q.slice(0, 5)}${String(Number(q.slice(5)) - 1).padStart(2, '0')}`;
await bill({ buyer: { name: 'Bengaluru Traders', mobile: '9876511101' }, items: [line(4_000)], ...company }, '10', VASTU, mid);
const month = await report(mid), before = await report(q);
check('in between only bills to companies can go in', month.iff && month.gstr3b === null && Object.keys((await get(`${G}/gstr1.json${query(OURS, mid)}`)).body).join() === 'gstin,fp,version,hash,b2b' && before.gstr1.b2b.length === 1 && before.from.slice(0, 7) < mid, month);
const iff = await mark({ kind: 'iff', period: mid });
const after = await report(q);
check('and the quarter then leaves them out, but keeps their HSN', iff.status === 201 && after.gstr1.b2b.length === 0 && after.gstr1.hsnB2b.length === 1 && after.gstr3b.outward.igstPaise === inr(720), [iff.body, after.gstr1?.b2b]);

// Access
check('sales staff see none of it', (await get(G, rm)).status === 403 && (await get(`${G}/report${query()}`, rm)).status === 403);
check('the auditor reads but changes nothing', (await get(`${G}/report${query()}`, auditor)).status === 200 && (await set({}, auditor)).status === 403 && (await post(`${G}/filed`, {}, auditor)).status === 403 && (await del(`${G}/filed/${iff.body.id}`, undefined, auditor)).status === 403);
check('nothing without signing in', (await call(G)).status === 401);
check('only a GSTIN of one’s own', (await get(`${G}/report${query(BUYER)}`)).status === 404 && (await get(`${G}/report${query(OURS, '2026-13')}`)).status === 400 && (await get(`${G}/report${query(OURS, back(-1))}`)).status === 400);

// The owner's side
const owner = (await call('/platform/v1/auth/login', { method: 'POST', body: { email: 'owner@ubos.local', password: PASSWORD } })).body.accessToken;
const plat = (path, method = 'GET', body) => call(`/platform/v1${path}`, { token: owner, method, body });
const tenants = (await plat('/tenants')).body, list = tenants.items ?? tenants, abcId = list.find((x) => x.slug === 'abc').id, myId = list.find((x) => x.slug === 'mycompany').id;
check('the owner sees how much it is used', (await plat('/usage')).body.rows.find((x) => x.tenantId === myId).uses.gstReturn === 2);
const abcWs = (await call('/api/v1/auth/me', { token: abc, tenant: 'abc' })).body.workspaces[0].id;
const other = (p, x = {}) => call(p, { token: abc, tenant: 'abc', workspace: abcWs, ...x });
await plat(`/tenants/${abcId}/modules`, 'PUT', { modules: ['sales', 'finance'] });
await other('/api/v1/billing-profile', { method: 'PUT', body: profile('AB') });
const theirs = await other(`${G}/report${query()}`);
check('another organization with the same GSTIN sees none of these bills', theirs.status === 200 && theirs.body.gstr1.total.taxablePaise === 0 && theirs.body.filed.length === 0 && (await other(`${G}/filed/${iff.body.id}`, { method: 'DELETE' })).status === 404, theirs.body);
await plat(`/tenants/${abcId}/modules`, 'PUT', { modules: ['sales', 'finance'], servicesOff: ['svc.gst'] });
check('the owner can leave it out of a licence', (await other(G)).status === 403 && (await other('/api/v1/invoices')).status === 200);
await plat(`/tenants/${abcId}/modules`, 'PUT', { modules: null });

await db.$disconnect();
console.log(failures ? `\n${failures} check(s) failed` : '\nAll GST return checks passed');
process.exit(failures ? 1 : 0);
