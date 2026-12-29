// End-to-end checks for slice 8.34: the books. Ledger, trial balance, profit and loss and balance sheet from the papers in UBOS,
// entries by hand, opening balances, bank statements, closing a year, access and the owner's switch.
// Some papers are back-dated straight in the database (DATABASE_URL, owner role), because the API only makes them today.
// Usage: yarn verify:books   (API running, freshly seeded, DATABASE_URL set).

import { PrismaClient } from '@prisma/client';

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 700)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body, raw } = {}) {
  const h = { 'Content-Type': raw === undefined ? 'application/json' : 'application/octet-stream', 'X-Tenant': tenant };
  if (token) h.Authorization = `Bearer ${token}`;
  if (workspace) h['X-Workspace'] = workspace;
  const res = await fetch(API + path, { method, headers: h, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}
const login = async (identifier, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier, password: PASSWORD } })).body.accessToken;

const db = new PrismaClient();
const admin = await login('admin@mycompany.local'), manager = await login('manager@mycompany.local'), rm = await login('arjun'), auditor = await login('auditor@mycompany.local'), abc = await login('admin@abc.local', 'abc');
const VASTU = (await call('/api/v1/auth/me', { token: admin })).body.workspaces.find((w) => w.name === 'Vastu Consultation / Audit').id;
const req = (method) => (p, body, token = admin) => call(p, { token, workspace: VASTU, method, body: method === 'GET' ? undefined : body ?? {} });
const get = (p, token) => req('GET')(p, undefined, token), post = req('POST'), put = req('PUT'), patch = req('PATCH'), del = req('DELETE');
const B = '/api/v1/books', R = (n) => Math.round(n * 100);
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const day = (n, from = today) => new Date(Date.parse(from) + n * 86_400_000).toISOString().slice(0, 10), noon = (d) => new Date(`${d}T12:00:00+05:30`);
const fy = `${Number(today.slice(0, 4)) - (Number(today.slice(5, 7)) >= 4 ? 0 : 1)}-04-01`, lastEnd = day(-1, fy), lastFy = `${Number(fy.slice(0, 4)) - 1}-04-01`;

// ── Who may open them ──
check('nothing without signing in', (await call(B)).status === 401);
check('sales staff see none of it', (await get(B, rm)).status === 403 && (await get(`${B}/bank?account=bank`, rm)).status === 403);
check('the manager of one business line does not see the books of all', (await get(B, manager)).status === 403);
const s0 = await get(B);
check('the books wait to be started', s0.status === 200 && s0.body.started === false && s0.body.startsOn === fy, s0.body);
check('and show nothing before', (await get(`${B}/report?from=${fy}&to=${today}`)).body.code === 'NOT_STARTED');
check('they cannot start in the future', (await post(`${B}/start`, { startsOn: day(1) })).body.code === 'FUTURE_DATE');
check('the auditor may look, not start them', (await get(B, auditor)).status === 200 && (await post(`${B}/start`, { startsOn: lastFy }, auditor)).status === 403);
check('the administrator starts them', (await post(`${B}/start`, { startsOn: lastFy })).status === 201 && (await post(`${B}/start`, { startsOn: lastFy })).status === 409);

// ── Papers become postings ──
const report = async (from = lastFy, to = today) => (await get(`${B}/report?from=${from}&to=${to}`)).body;
const balances = async (to = today) => { const m = new Map((await report(lastFy, to)).trial.map((x) => [x.code, x.closingPaise])); return (c) => m.get(c) ?? 0; };
const moved = async (what) => { const a = await balances(); await what(); const b = await balances(); return (c) => b(c) - a(c); };
await put('/api/v1/billing-profile', { legalName: 'Batraa Vastu Pvt Ltd', gstin: '27AAPFU0939F1ZV', stateCode: '27', address: '12 MG Road, Pune', invoicePrefix: 'BK', creditPrefix: 'CBK', debitPrefix: 'DBK' });
const bill = async (name, rupees, issue = true) => (await post('/api/v1/direct-bills', { issue, buyer: { name }, items: [{ description: 'Consultation', hsnSac: '9983', qty: 1, unitPaise: R(rupees), gstBp: 1800 }] })).body;
const pay = async (inv, body) => { const r = await post(`/api/v1/invoices/${inv.id}/payments`, body); if (r.status !== 201) throw new Error(JSON.stringify(r.body)); return db.payment.findFirst({ where: { invoiceId: inv.id }, orderBy: { createdAt: 'desc' } }); };

let inv, p1, p2, p3;
let d = await moved(async () => { inv = await bill('Meera Traders', 10_000); });
check('a bill: the customer owes, sales and GST are earned', d('debtors') === R(11_800) && d('sales') === -R(10_000) && d('gst_out') === -R(1_800), [d('debtors'), d('sales'), d('gst_out')]);
check('a draft bill is not in the books', (await moved(() => bill('Draft', 500, false)))('debtors') === 0);
d = await moved(async () => { p1 = await pay(inv, { amountPaise: R(5_000), mode: 'cash' }); p2 = await pay(inv, { amountPaise: R(4_000), mode: 'upi', reference: '512345678901' }); p3 = await pay(inv, { amountPaise: R(1_000), mode: 'card' }); });
check('payments go where their mode says', d('cash') === R(5_000) && d('bank') === R(4_000) && d('gateway') === R(1_000) && d('debtors') === -R(10_000));
const full = (await get(`/api/v1/invoices/${inv.id}`)).body;
d = await moved(async () => { const r = await post(`/api/v1/invoices/${inv.id}/credit-notes`, { kind: 'credit', reason: 'return', withGst: true, lines: [{ itemId: full.items[0].id, taxablePaise: R(1_000) }] }); if (r.status !== 201) throw new Error(JSON.stringify(r.body)); });
check('a credit note takes sales and GST back', d('sales') === R(1_000) && d('gst_out') === R(180) && d('debtors') === -R(1_180));
const cats = (await get('/api/v1/expense-categories')).body, rent = cats.find((c) => /rent/i.test(c.name)), salary = cats.find((c) => /salar/i.test(c.name));
let exp;
d = await moved(async () => { exp = (await post('/api/v1/expenses', { categoryId: rent.id, spentOn: today, amountPaise: R(1_180), gstPaise: R(180), description: 'Office rent', vendor: 'Sharma Estates', mode: 'bank', reference: 'NEFT778899' })).body; });
check('an expense: cost, GST to get back, less in the bank', d(`cat:${rent.id}`) === R(1_000) && d('gst_in') === R(180) && d('bank') === -R(1_180), exp);
const U = '/api/v1/purchases', sup = (await post(`${U}/suppliers`, { name: 'Pune Metals', gstin: '27AAPFU0939F1ZV' })).body;
const tenantId = (await db.supplier.findUnique({ where: { id: sup.id } })).tenantId, me = (await db.user.findFirst({ where: { tenantId, email: 'admin@mycompany.local' } })).id;
const buy = (data) => db.purchaseBill.create({ data: { tenantId, workspaceId: VASTU, supplierId: sup.id, billedOn: today, taxablePaise: 0, cgstPaise: 0, sgstPaise: 0, igstPaise: 0, totalPaise: 0, fy: "2026-27", createdById: me, ...data } });
d = await moved(() => buy({ number: 'PM-1', taxablePaise: R(2_000), cgstPaise: R(180), sgstPaise: R(180), totalPaise: R(2_360), gstClaimable: true }));
check('a purchase bill: cost, GST and what is owed', d('purchases') === R(2_000) && d('gst_in') === R(360) && d('suppliers') === -R(2_360));
d = await moved(() => buy({ number: 'PM-2', taxablePaise: R(1_000), cgstPaise: R(25), sgstPaise: R(25), totalPaise: R(1_000), gstClaimable: true, reverseCharge: true }));
check('under reverse charge the GST is owed to the government', d('suppliers') === -R(1_000) && d('gst_reverse') === -R(50) && d('gst_in') === R(50));
d = await moved(() => buy({ number: 'PM-0', kind: 'opening', billedOn: day(3, lastFy), totalPaise: R(700) }));
check('what was owed from before is no cost', d('suppliers') === -R(700) && d('capital') === R(700) && d('purchases') === 0);
d = await moved(async () => { const r = await db.supplierPayment.create({ data: { tenantId, workspaceId: VASTU, supplierId: sup.id, amountPaise: R(2_000), tdsPaise: R(100), mode: 'bank', paidOn: today, reference: 'UTR99887766', createdById: me } }); return r; });
check('paying a supplier with TDS kept back', d('suppliers') === R(2_100) && d('tds_suppliers') === -R(100) && d('bank') === -R(2_000));

// Payroll and partner commission
const emp = await db.employee.create({ data: { tenantId, employeeCode: 'BK1', name: 'Kiran', joiningDate: noon(lastFy) } }), month = today.slice(0, 7), monthEnd = day(-1, `${month}-01`), pm = monthEnd.slice(0, 7);
let run;
d = await moved(async () => {
  run = await db.payrollRun.create({ data: { tenantId, month: pm, status: 'approved', createdById: me, preparedById: me } });
  await db.payslip.create({ data: { tenantId, runId: run.id, employeeId: emp.id, month: pm, employeeCode: 'E1', name: emp.name ?? 'Staff', structureId: 'x', daysInMonth: 30, payableDays: 30, lopDays: 0, earnings: [], deductions: [{ code: 'PF', name: 'PF', amountPaise: R(1_800) }, { code: 'PT', name: 'PT', amountPaise: R(200) }, { code: 'LESS0', name: 'Advance', amountPaise: R(500) }], employer: [{ code: 'EPF_ER', name: 'EPF', amountPaise: R(1_800) }], grossPaise: R(30_000), deductionsPaise: R(2_500), netPaise: R(27_500), employerCostPaise: R(31_800) } });
});
check('payroll: salaries, what is owed to staff and for PF', d('salaries') === R(29_500) && d('employer_dues') === R(1_800) && d('salary_due') === -R(27_500) && d('staff_dues') === -R(3_800), [d('salaries'), d('salary_due'), d('staff_dues')]);
d = await moved(() => db.payrollRun.update({ where: { id: run.id }, data: { status: 'paid', paidAt: new Date(), paymentRef: 'SAL-1' } }));
check('paying the salaries empties that account', d('salary_due') === R(27_500) && d('bank') === -R(27_500));
let r = await report();
check('debit and credit are the same everywhere', r.trial.reduce((n, x) => n + x.closingPaise, 0) === 0 && r.trial.reduce((n, x) => n + x.debitPaise - x.creditPaise, 0) === 0);
check('the balance sheet balances', r.sheet.assetsPaise === r.sheet.liabilitiesPaise && r.sheet.profitPaise === r.pl.profitPaise, [r.sheet.assetsPaise, r.sheet.liabilitiesPaise, r.sheet.profitPaise, r.pl.profitPaise]);
const led = (await get(`${B}/ledger?account=debtors&from=${today}&to=${today}`)).body;
check('the ledger runs from paper to paper', led.rows.some((x) => x.party === 'Meera Traders' && x.kind === 'invoice' && x.link === `/app/invoices/${inv.id}` && x.other.includes('Sales')) && led.openingPaise + led.rows.reduce((n, x) => n + x.paise, 0) === led.closingPaise);
check('the day book lists every paper with both sides', (await get(`${B}/daybook?from=${today}&to=${today}`)).body.rows.every((x) => x.lines.reduce((n, l) => n + l.paise, 0) === 0));
for (const f of ['ledger', 'daybook', 'trial', 'pl', 'sheet']) check(`${f} as a file`, await (async () => { const x = await get(`${B}/${f}.csv?from=${lastFy}&to=${today}&account=debtors`); return x.status === 200 && typeof x.body === 'string' && x.body.length > 60; })());
check('odd questions are refused', (await get(`${B}/report?from=${today}&to=${lastFy}`)).status === 400 && (await get(`${B}/report?from=2026-02-31&to=${today}`)).status === 400 && (await get(`${B}/ledger?account=nope&from=${lastFy}&to=${today}`)).status === 404);

// ── Accounts, settings, entries ──
const acc = async (name, group, x = {}) => post(`${B}/accounts`, { name, group, ...x });
const hdfc = (await acc('HDFC current', 'bank', { last4: '4321' })).body.code, loan = (await acc('Car loan', 'loan')).body.code, car = (await acc('Car', 'fixed')).body.code;
check('own accounts are added, each name once', !!hdfc && !!loan && (await acc('hdfc CURRENT', 'bank')).status === 409 && (await acc('Sales', 'sales')).status === 409 && (await acc('X', 'nogroup')).status === 400);
const E = (body) => post(`${B}/entries`, { day: today, note: 'Test entry', ...body });
d = await moved(async () => { const x = await E({ kind: 'in', money: hdfc, account: loan, paise: R(50_000) }); check('an entry gets a number', /^JV\/\d{2}-\d{2}\/\d{4}$/.test(x.body.number), x.body); });
check('money in', d(hdfc) === R(50_000) && d(loan) === -R(50_000));
d = await moved(() => E({ kind: 'out', money: hdfc, account: 'bank_charges', paise: R(118), gstPaise: R(18) }));
check('money out with GST to get back', d(hdfc) === -R(118) && d('bank_charges') === R(100) && d('gst_in') === R(18));
d = await moved(() => E({ kind: 'move', from: 'cash', to: hdfc, paise: R(2_000) }));
check('cash paid into the bank', d('cash') === -R(2_000) && d(hdfc) === R(2_000));
let jv;
d = await moved(async () => { jv = (await E({ kind: 'journal', lines: [{ a: 'depreciation', p: R(500) }, { a: car, p: -R(500) }] })).body; });
check('a journal entry', d('depreciation') === R(500) && d(car) === -R(500));
check('both sides must be equal', (await E({ kind: 'journal', lines: [{ a: 'depreciation', p: 500 }, { a: car, p: -400 }] })).body.code === 'NOT_EQUAL');
check('some things are refused', (await E({ kind: 'journal', lines: [{ a: 'earlier', p: 500 }, { a: car, p: -500 }] })).body.code === 'ACCOUNT_AUTO' && (await E({ kind: 'journal', lines: [{ a: 'stock', p: 500 }, { a: car, p: -500 }] })).body.code === 'ACCOUNT_AUTO' && (await E({ kind: 'in', money: 'sales', account: loan, paise: 5 })).body.code === 'NOT_MONEY' && (await E({ kind: 'move', from: hdfc, to: hdfc, paise: 5 })).body.code === 'SAME_ACCOUNT' && (await E({ kind: 'in', money: hdfc, account: loan, paise: 5, day: day(1) })).body.code === 'FUTURE_DATE' && (await E({ kind: 'in', money: hdfc, account: loan, paise: 5, day: day(-1, lastFy) })).body.code === 'BEFORE_START' && (await E({ kind: 'in', money: hdfc, account: 'a:nope', paise: 5 })).body.code === 'ACCOUNT_NOT_FOUND' && (await E({ kind: 'in', money: hdfc, account: loan, paise: -5 })).status === 400);
d = await moved(async () => { check('an entry is cancelled only with a reason', (await post(`${B}/entries/${jv.id}/void`, {})).status === 400 && (await post(`${B}/entries/${jv.id}/void`, { reason: 'Wrong amount' })).status === 201 && (await post(`${B}/entries/${jv.id}/void`, { reason: 'Again now' })).status === 409); });
const listed = (await get(`${B}/entries`)).body.rows.find((x) => x.id === jv.id);
check('it leaves the books and stays in the list', d(car) === R(500) && listed.isVoided && listed.voidReason === 'Wrong amount' && !!listed.voidedBy);
check('the audit log has both', (await db.auditLog.count({ where: { entity: 'books_entry', entityId: jv.id } })) === 2);
d = await moved(async () => { await E({ kind: 'stock', paise: R(9_000), day: day(-40) }); await E({ kind: 'stock', paise: R(7_500) }); });
check('the value of the stock: only the difference is a cost', d('stock') === R(7_500) && d('stock_change') === -R(7_500) && (await E({ kind: 'stock', paise: 1 })).body.code === 'STOCK_ALREADY');
check('a suggestion for its value', (await get(`${B}/stock-value`)).status === 200);
d = await moved(() => put(`${B}/settings`, { modes: { upi: hdfc }, categories: { [rent.id]: 'purchases' } }));
check('payment modes and categories can be put elsewhere', d(hdfc) >= R(4_000) && d('bank') === -d(hdfc) && d(`cat:${rent.id}`) === -R(1_000) && d('purchases') === R(1_000));
await put(`${B}/settings`, { modes: { upi: 'bank' }, categories: { [rent.id]: `cat:${rent.id}` } });
check('a mode needs an account with money', (await put(`${B}/settings`, { modes: { upi: 'sales' } })).body.code === 'NOT_MONEY' && (await put(`${B}/settings`, { modes: { gold: 'bank' } })).status === 400);
check('the first day stays once there are entries', (await put(`${B}/settings`, { startsOn: fy })).body.code === 'BOOKS_IN_USE');
d = await moved(() => put(`${B}/settings`, { payroll: false }));
check('payroll can be left out', d('salaries') === -R(29_500)); await put(`${B}/settings`, { payroll: true });
check('an account with money in it stays', (await patch(`${B}/accounts/${hdfc.slice(2)}`, { isArchived: true })).body.code === 'ACCOUNT_NOT_EMPTY' && (await patch(`${B}/accounts/${hdfc.slice(2)}`, { name: 'HDFC Pune' })).status === 200);
if (salary) { await db.expense.create({ data: { tenantId, workspaceId: VASTU, categoryId: salary.id, spentAt: new Date(), amountPaise: R(100), description: 'Salary', createdById: me } }); check('salaries written twice are pointed out', (await get(`${B}/checks`)).body.some((x) => x.key === 'salaries')); }

// ── Opening balances ──
const old = await bill('Old customer', 1_000);
await db.invoice.update({ where: { id: old.id }, data: { issuedAt: noon(day(-20, lastFy)) } });
const hint = (await get(`${B}/opening`)).body;
check('UBOS knows what customers owed before', hint.known.find((x) => x.a === 'debtors')?.p >= R(1_180) && hint.lines === null, hint);
check('and says that they are missing', (await get(`${B}/checks`)).body.some((x) => x.key === 'opening'));
d = await moved(() => put(`${B}/opening`, { lines: [{ a: 'bank', p: R(1_00_000) }, { a: 'cash', p: R(5_000) }, { a: 'debtors', p: R(1_180) }, { a: loan, p: -R(20_000) }] }));
check('opening balances: the rest is the owner’s capital', d('bank') === R(1_00_000) && d('capital') === -R(86_180), d('capital'));
d = await moved(() => put(`${B}/opening`, { lines: [{ a: 'bank', p: R(90_000) }, { a: 'debtors', p: R(1_180) }] }));
check('entering them again replaces them', d('bank') === -R(10_000) && d('cash') === -R(5_000) && (await db.booksEntry.count({ where: { tenantId, kind: 'opening', isVoided: false } })) === 1);

// ── Bank statement ──
const at = (x) => x.split('-').reverse().join('/');
const mk = (rows) => { let bal = 90_000; const all = rows.map(([dd, text, ref, out, inn]) => { bal += (inn || 0) - (out || 0); return [at(dd), text, ref, at(dd), out ? out.toFixed(2) : '', inn ? inn.toFixed(2) : '', bal.toFixed(2)].map((c) => (/,/.test(c) ? `"${c}"` : c)).join(','); }); return { csv: ['HDFC BANK Ltd.,,,,,,', 'Statement of account,,,,,,', 'Date,Narration,Chq./Ref.No.,Value Dt,Withdrawal Amt.,Deposit Amt.,Closing Balance', ...all].join('\n'), bal }; };
const lines = [[day(-3), 'RENT GODOWN MR SHARMA', '', 3_000, 0], [today, 'UPI-MEERA TRADERS-512345678901-PAYMENT', '512345678901', 0, 4_000], [today, 'NEFT DR-SHARMA ESTATES', 'NEFT778899', 1_180, 0], [today, 'RAZORPAY SOFTWARE PVT LTD SETTLEMENT', 'RZ1', 0, 976.4], [today, 'IMPS ONE TRANSFER', 'IM77', 2_000, 0], [today, 'CHQ BOOK CHARGES', '', 118, 0], [today, 'SELF TRANSFER', '', 250, 0]];
const st = mk(lines), imp = (text, account = 'bank', token = admin) => call(`${B}/bank/import?account=${encodeURIComponent(account)}`, { token, workspace: VASTU, method: 'POST', raw: text });
check('a file that is no statement is refused', (await imp('a,b,c\n1,2,3')).body.code === 'NO_HEADER' && (await imp('hello')).status === 400 && (await imp(st.csv, 'cash')).body.code === 'NOT_A_BANK' && (await imp(st.csv, 'bank', auditor)).status === 403);
const sp = await db.supplierPayment.findFirst({ where: { tenantId } }); await db.supplierPayment.update({ where: { id: sp.id }, data: { amountPaise: R(1_500), reference: null } });
const i1 = await imp(st.csv);
check('a statement is read, and sure payments are ticked off', i1.status === 201 && i1.body.added === 7 && i1.body.matched >= 2, i1.body);
check('the same file again adds nothing', (await imp(st.csv)).body.added === 0);
const bank = async (status = 'open', account = 'bank') => (await get(`${B}/bank?account=${encodeURIComponent(account)}&status=${status}`)).body;
let open = await bank();
const ln = (text) => open.rows.find((x) => x.text.includes(text)), L = (id, what, body) => post(`${B}/bank/lines/${id}/${what}`, body);
const done0 = await bank('done');
check('by their reference', done0.rows.some((x) => x.text.includes('MEERA') && x.matches[0].key === `pay:${p2.id}`) && done0.rows.some((x) => x.text.includes('SHARMA ESTATES') && x.matches[0].key === `exp:${exp.id}`), done0.rows);
check('money from the payment gateway is recognised', ln('RAZORPAY').habit === 'gateway');
d = await moved(async () => { const x = await L(ln('RAZORPAY').id, 'file', { account: 'gateway', chargesPaise: R(20), gstPaise: R(3.6) }); check('filing a line writes the entry', x.status === 201, x.body); });
check('the settlement with its fee empties the gateway', d('gateway') === -R(1_000) && d('bank') === R(976.4) && d('bank_charges') === R(20) && d('gst_in') === R(3.6));
await L(ln('CHQ BOOK').id, 'file', { account: 'bank_charges', gstPaise: R(18) });
check('bank charges with GST', (await balances())('bank_charges') === R(100) + R(20) + R(100));
check('a line is done only once', (await L(ln('RAZORPAY').id, 'file', { account: 'gateway' })).body.code === 'LINE_DONE' && (await L(ln('RAZORPAY').id, 'match', { keys: ['x'] })).body.code === 'LINE_DONE');
// One transfer for two suppliers' payments, one of them thought to come from the other bank account
const e2 = (await post('/api/v1/expenses', { categoryId: rent.id, spentOn: today, amountPaise: R(500), description: 'Water', mode: 'upi' })).body;
await put(`${B}/settings`, { modes: { upi: hdfc } });
open = await bank();
const found = (await get(`${B}/bank/lines/${ln('IMPS').id}/payments`)).body;
check('payments to choose from', found.some((x) => x.key === `sp:${sp.id}`) && found.some((x) => x.key === `exp:${e2.id}`) && !found.some((x) => x.key === `exp:${exp.id}`), found);
check('they must add up', (await L(ln('IMPS').id, 'match', { keys: [`sp:${sp.id}`] })).body.code === 'SUM_DIFFERENT' && (await L(ln('IMPS').id, 'match', { keys: [`exp:${exp.id}`] })).body.code === 'PAYMENT_TAKEN');
d = await moved(async () => { check('several payments for one line', (await L(ln('IMPS').id, 'match', { keys: [`sp:${sp.id}`, `exp:${e2.id}`] })).status === 201); });
check('a payment found on this statement lies in this account', d('bank') === -R(500) && d(hdfc) === R(500), [d('bank'), d(hdfc)]);
await put(`${B}/settings`, { modes: { upi: 'bank' } });
d = await moved(() => post('/api/v1/expenses', { categoryId: rent.id, spentOn: today, amountPaise: R(300), description: 'Paid with our card', mode: 'card' }));
check('what the business pays by card leaves the bank, not the gateway', d('bank') === -R(300) && d('gateway') === 0);
d = await moved(() => L(ln('SELF').id, 'file', { account: hdfc }));
check('money moved to another own account', d(hdfc) === R(250) && d('bank') === -R(250));
const other = mk([[today, 'FROM CURRENT ACCOUNT', '', 0, 250]]); const i2 = (await imp(other.csv, hdfc)).body;
check('and is found on the statement of the other', i2.matched === 1, i2);
const rentLine = (await bank()).rows.find((x) => x.text.includes('GODOWN')); await L(rentLine.id, 'file', { account: `cat:${rent.id}`, note: 'Godown rent' });
let sum = (await bank()).summary;
check('bank and books agree in the end, apart from what is not at the bank yet', sum.bankPaise === R(st.bal) && sum.notInBooksCount === 0 && sum.differencePaise === 0, sum);
await imp(mk([[day(-3), 'x', '', 0, 0], [today, 'RENT GODOWN MR SHARMA', '', 3_000, 0]]).csv);
check('the next line of the same kind is remembered', (await bank()).rows.find((x) => x.text.includes('GODOWN')).habit === `cat:${rent.id}`);
const again = (await bank()).rows[0]; check('a line can be left out and taken back', (await L(again.id, 'ignore')).status === 201 && (await bank()).count.open === undefined && (await L(again.id, 'reopen')).status === 201 && (await bank()).count.open === 1);
const iid = (await db.bankLine.findUnique({ where: { id: again.id } })).importId;
check('a wrong file can be taken out again', (await del(`${B}/bank/import?importId=${iid}`)).status === 200 && (await bank()).count.open === undefined && (await del(`${B}/bank/import?importId=${i1.body.importId}`)).body.code === 'IMPORT_IN_USE');
const self = (await bank('done')).rows.find((x) => x.text.includes('SELF'));
d = await moved(() => L(self.id, 'reopen'));
check('opening a line again cancels its entry on both statements', d(hdfc) === -R(250) && (await bank('open', hdfc)).count.open === 1 && (await bank()).count.open === 1);
await L(self.id, 'file', { account: hdfc });
await db.payment.update({ where: { id: p2.id }, data: { isVoided: true } });
check('a payment cancelled later is pointed out', (await bank('done')).rows.find((x) => x.text.includes('MEERA')).matches[0].gone === true); await db.payment.update({ where: { id: p2.id }, data: { isVoided: false } });

// ── Closing the year ──
const lateBill = await bill('Last year', 2_000); await db.invoice.update({ where: { id: lateBill.id }, data: { issuedAt: noon(day(-10, fy)) } });
let y = (await get(`${B}/years`)).body;
check('last year waits to be closed', y.next.closesOn === lastEnd && y.next.ready && y.next.profitPaise === R(2_000), y);
check('only the next year, and only a finished one', (await post(`${B}/close`, { closesOn: day(-1) })).status === 409 && (await post(`${B}/close`, { closesOn: lastEnd }, auditor)).status === 403);
const before = await report(fy, today);
check('it is closed', (await post(`${B}/close`, { closesOn: lastEnd })).status === 201);
const later = await report(fy, today);
check('this year stays the same', JSON.stringify(before) === JSON.stringify(later));
check('the profit is now one of earlier years', later.trial.find((x) => x.code === 'earlier').openingPaise === -R(2_000) && later.sheet.assetsPaise === later.sheet.liabilitiesPaise);
check('no entries in a closed year', (await E({ kind: 'in', money: hdfc, account: loan, paise: 5, day: lastEnd })).body.code === 'YEAR_CLOSED' && (await put(`${B}/opening`, { lines: [] })).body.code === 'YEAR_CLOSED');
check('a report of the closed year still opens', (await report(lastFy, lastEnd)).pl.profitPaise === R(2_000));
await db.invoice.update({ where: { id: lateBill.id }, data: { issuedAt: noon(today) } });
y = (await get(`${B}/years`)).body;
check('changes in a closed year are pointed out', y.closes[0].changed.length > 0 && (await get(`${B}/checks`)).body.some((x) => x.key === 'changed'), y.closes);
check('but do not change this year’s opening', (await report(fy, today)).trial.find((x) => x.code === 'earlier').openingPaise === -R(2_000));
check('it is opened again only with a reason', (await post(`${B}/reopen`, {})).status === 400 && (await post(`${B}/reopen`, { reason: 'Correct one bill' })).status === 201 && (await get(B)).body.closedOn === null);

// ── Others, and the owner's side ──
const no = async (p, method, body) => (await call(`${B}${p}`, { token: auditor, workspace: VASTU, method, body })).status === 403;
check('the auditor changes nothing', (await no('/entries', 'POST', {})) && (await no('/opening', 'PUT', {})) && (await no('/settings', 'PUT', {})) && (await no('/accounts', 'POST', {})) && (await no('/reopen', 'POST', {})) && (await no(`/bank/lines/${self.id}/ignore`, 'POST', {})));
const owner = (await call('/platform/v1/auth/login', { method: 'POST', body: { email: 'owner@ubos.local', password: PASSWORD } })).body.accessToken;
const plat = (path, method = 'GET', body) => call(`/platform/v1${path}`, { token: owner, method, body });
const tenants = (await plat('/tenants')).body, abcId = (tenants.items ?? tenants).find((x) => x.slug === 'abc').id;
check('the owner sees how much it is used', (await plat('/usage')).body.rows.find((x) => x.tenantId === tenantId).uses.bankLine === 8, (await plat('/usage')).body.rows.find((x) => x.tenantId === tenantId).uses);
await plat(`/tenants/${abcId}/modules`, 'PUT', { modules: ['sales', 'finance'] });
const abcWs = (await call('/api/v1/auth/me', { token: abc, tenant: 'abc' })).body.workspaces[0].id, theirs = (p, x = {}) => call(p, { token: abc, tenant: 'abc', workspace: abcWs, ...x });
check('another organization starts its own books', (await theirs(B)).body.started === false && (await theirs(`${B}/start`, { method: 'POST', body: { startsOn: lastFy } })).status === 201);
const t = (await theirs(`${B}/report?from=${lastFy}&to=${today}`)).body, tb = (await theirs(`${B}/bank?account=bank`)).body;
check('and sees nothing of these', !JSON.stringify(t).includes('HDFC') && tb.rows.length === 0 && (await theirs(`${B}/ledger?account=${hdfc}&from=${lastFy}&to=${today}`)).status === 404 && (await theirs(`${B}/bank/lines/${self.id}/reopen`, { method: 'POST', body: {} })).status === 404 && (await theirs(`${B}/entries/${jv.id}/void`, { method: 'POST', body: { reason: 'Not mine' } })).status === 404 && (await theirs(`${B}/accounts/${hdfc.slice(2)}`, { method: 'PATCH', body: { name: 'Mine now' } })).status === 404);
await plat(`/tenants/${abcId}/modules`, 'PUT', { modules: ['sales', 'finance'], servicesOff: ['svc.books'] });
check('the owner can leave the books out of a licence', (await theirs(B)).status === 403 && (await theirs('/api/v1/invoices')).status === 200);
await plat(`/tenants/${abcId}/modules`, 'PUT', { modules: null });

await db.$disconnect();
console.log(failures ? `\n${failures} check(s) failed` : '\nAll books checks passed');
process.exit(failures ? 1 : 0);
