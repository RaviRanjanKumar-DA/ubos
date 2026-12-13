// End-to-end checks for slice 6.13: payroll. Salary structures with effective months, one-off pay, runs computed from
// unpaid leave or from the attendance register, PF / ESI / professional tax, maker-checker approval, frozen months,
// hold, the bank transfer file (approvers only, audited, formula-safe), registers, employee self-service payslips,
// and who can see salaries (nobody without a payroll permission, no other organization).
// Usage: npm run verify:payroll   (API running, fresh seed)

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 500)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, method = 'GET', body, raw = false } = {}) {
  const h = { 'Content-Type': 'application/json' };
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  const res = await fetch(API + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  if (raw) return { status: res.status, body: text, headers: res.headers };
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}
const login = async (identifier, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier, password: PASSWORD } })).body.accessToken;
const go = (token, path, method = 'GET', body) => call(path, { token, method, body });

const R = (n) => Math.round(n * 100);
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const monthBack = (n) => { const [y, m] = today.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 - n, 1)); return d.toISOString().slice(0, 7); };
const daysIn = (m) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).getUTCDate();
const M = monthBack(1), M2 = monthBack(2), M3 = monthBack(3), CUR = today.slice(0, 7);
const S = String(Date.now()).slice(-6);

let admin = await login('admin@mycompany.local');
const manager = await login('manager@mycompany.local');
const rm = await login('arjun');
let kabir = await login('auditor@mycompany.local');
const abc = await login('admin@abc.local', 'abc');
const ARJUN = (await go(rm, '/api/v1/auth/me')).body.user.id;
const KABIR = (await go(kabir, '/api/v1/auth/me')).body.user.id;

try {
  // ── Who can open payroll ──
  check('without sign-in nothing is shown', (await call('/api/v1/payroll/runs')).status === 401);
  check('a plan without HR cannot open payroll', (await call('/api/v1/payroll/runs', { tenant: 'abc', token: abc })).status === 403);
  check('a salesperson cannot see payroll', (await go(rm, '/api/v1/payroll/runs')).status === 403);
  check('a business-line manager cannot see payroll', (await go(manager, '/api/v1/payroll/runs')).status === 403);
  check('the auditor cannot see salaries without a payroll role', (await go(kabir, '/api/v1/payroll/runs')).status === 403);
  check('a salesperson cannot set salaries', (await go(rm, '/api/v1/payroll/employees/00000000-0000-0000-0000-000000000000/structure', 'PUT', { effectiveFrom: M, basicPaise: R(1) })).status === 403);

  // Kabir becomes the payroll maker (prepares runs), the admin is the checker.
  const roles = (await go(admin, '/api/v1/roles')).body;
  const maker = await go(admin, '/api/v1/roles', 'POST', { name: `Payroll maker ${S}`, grants: [{ key: 'payroll.view', scope: 'ORGANIZATION' }, { key: 'payroll.manage', scope: 'ORGANIZATION' }] });
  check('admin makes a payroll maker role', maker.status === 201, maker.body);
  const auditorRole = roles.find((r) => r.name === 'Auditor');
  const assign = await go(admin, `/api/v1/users/${KABIR}/roles`, 'PUT', { roles: [{ roleId: auditorRole.id, workspaceId: null }, { roleId: maker.body.id, workspaceId: null }] });
  check('Kabir gets the maker role', assign.status === 200, assign.body);
  kabir = await login('auditor@mycompany.local');

  // ── Employees ──
  const emp = async (body) => (await go(admin, '/api/v1/hr/employees', 'POST', body)).body;
  const e1 = await emp({ name: `Ramesh Payroll ${S}`, joiningOn: `${M3}-01`, pan: 'abcde1234f', bank: { account: '001234567890', ifsc: 'hdfc0001234' }, designation: 'Accountant' });
  const e2 = await emp({ name: `Arjun Payroll ${S}`, joiningOn: `${M3}-01`, userId: ARJUN, designation: 'Sales executive' });
  const e3 = await emp({ name: `Sita Newjoin ${S}`, joiningOn: `${M}-16`, designation: 'Helper' });
  const e4 = await emp({ name: `Nostructure ${S}`, joiningOn: `${M3}-01` });
  const eK = await emp({ name: `Kabir Self ${S}`, joiningOn: `${M3}-01`, userId: KABIR });
  check('four employees added', [e1, e2, e3, e4].every((e) => e?.id), [e1, e2, e3, e4]);

  // ── Structures ──
  const base = { basicPaise: R(20000), hraPaise: R(8000), specialPaise: R(7000), others: [], pf: 'capped', esi: true, ptState: 'MH', tds: 'auto', tdsFixedPaise: 0 };
  const put = (token, e, body) => go(token, `/api/v1/payroll/employees/${e.id}/structure`, 'PUT', body);
  check('basic must be more than zero', (await put(kabir, e1, { ...base, effectiveFrom: M3, basicPaise: 0 })).body.code === 'BAD_STRUCTURE');
  check('unknown professional tax state is refused', (await put(kabir, e1, { ...base, effectiveFrom: M3, ptState: 'XX' })).body.code === 'BAD_STRUCTURE');
  check('allowance names cannot carry formulas', (await put(kabir, e1, { ...base, effectiveFrom: M3, others: [{ name: '=HYPERLINK("x")', amountPaise: R(10) }] })).status === 400);
  check('unknown fields are refused', (await put(kabir, e1, { ...base, effectiveFrom: M3, tenantId: 'x' })).status === 400);
  check('negative amounts are refused', (await put(kabir, e1, { ...base, effectiveFrom: M3, hraPaise: -5 })).status === 400);

  const pv = (await go(kabir, '/api/v1/payroll/preview', 'POST', { ...base, effectiveFrom: M })).body;
  check('preview: gross, PF capped at ₹15,000 wages, MH professional tax', pv.grossPaise === R(35000) && pv.deductions.find((d) => d.code === 'PF')?.amountPaise === R(1800) && pv.deductions.some((d) => d.code === 'PT'), pv);

  check('nobody sets their own salary', (await put(kabir, eK, { ...base, effectiveFrom: M3 })).body.code === 'OWN_SALARY');
  check('nobody gives themselves one-off pay', (await go(kabir, '/api/v1/payroll/adjustments', 'POST', { employeeId: eK.id, month: M, kind: 'earning', name: 'Self bonus', amountPaise: R(100) })).body.code === 'OWN_SALARY');
  check('structure saved', (await put(kabir, e1, { ...base, effectiveFrom: M3 })).status === 200);
  check('a later raise does not touch the earlier month', (await put(kabir, e1, { ...base, effectiveFrom: CUR, basicPaise: R(30000) })).status === 200);
  await put(kabir, e2, { ...base, effectiveFrom: M3, basicPaise: R(15000), hraPaise: R(5000), specialPaise: R(5000), ptState: 'KA' });
  await put(kabir, e3, { ...base, effectiveFrom: M, basicPaise: R(10000), hraPaise: R(4000), specialPaise: R(4000), ptState: 'none' });
  const hist = (await go(kabir, `/api/v1/payroll/employees/${e1.id}/structures`)).body;
  check('structure history keeps both months', hist.structures?.length === 2, hist);
  const list = (await go(kabir, `/api/v1/payroll/employees?month=${M}`)).body;
  check('employee list shows the structure for the month', list.find((x) => x.id === e1.id)?.structure?.monthlyGrossPaise === R(35000) && list.find((x) => x.id === e4.id)?.structure === null);
  check('employee list never shows bank or PAN numbers', !JSON.stringify(list).includes('001234567890') && !JSON.stringify(list).includes('ABCDE1234F'));

  // ── Settings ──
  check('the payroll maker saves settings', (await go(kabir, '/api/v1/payroll/settings', 'PUT', { daysFrom: 'leave_only' })).status === 200);
  check('settings refuse an unknown state', (await go(kabir, '/api/v1/payroll/settings', 'PUT', { ptState: 'ZZ' })).body.code === 'BAD_STATE');
  check('settings refuse a bad TAN', (await go(kabir, '/api/v1/payroll/settings', 'PUT', { tan: 'nope' })).status === 400);
  check('settings refuse unknown fields', (await go(kabir, '/api/v1/payroll/settings', 'PUT', { tenantId: 'x' })).status === 400);
  await go(admin, '/api/v1/payroll/settings', 'PUT', { tan: 'PNEA12345B', pfCode: 'MHBAN0012345000' });

  // ── One-off pay ──
  const adj = (token, body) => go(token, '/api/v1/payroll/adjustments', 'POST', body);
  check('a salesperson cannot add pay', (await adj(rm, { employeeId: e1.id, month: M, kind: 'earning', name: 'Bonus', amountPaise: R(1000) })).status === 403);
  check('bonus added', (await adj(kabir, { employeeId: e1.id, month: M, kind: 'earning', name: 'Diwali bonus', amountPaise: R(5000) })).status === 201);
  const adv = await adj(kabir, { employeeId: e2.id, month: M, kind: 'deduction', name: 'Advance recovery', amountPaise: R(2000) });
  check('advance recovery added', adv.status === 201);
  check('zero amount refused', (await adj(kabir, { employeeId: e2.id, month: M, kind: 'earning', name: 'Zero', amountPaise: 0 })).status === 400);

  // ── Run ──
  check('the current month cannot be run yet', (await go(kabir, '/api/v1/payroll/runs', 'POST', { month: CUR })).body.code === 'BAD_MONTH');
  check('a month years back is refused', (await go(kabir, '/api/v1/payroll/runs', 'POST', { month: `${Number(CUR.slice(0, 4)) - 3}-01` })).body.code === 'BAD_MONTH');
  const run = await go(kabir, '/api/v1/payroll/runs', 'POST', { month: M });
  check('maker starts the run', run.status === 201, run.body);
  check('people without a structure are listed as missing', run.body.missing?.some((x) => x.id === e4.id));
  check('one live run per month', (await go(kabir, '/api/v1/payroll/runs', 'POST', { month: M })).body.code === 'RUN_EXISTS');
  let d = (await go(kabir, `/api/v1/payroll/runs/${run.body.id}`)).body;
  const slip = (e) => d.payslips.find((p) => p.employeeId === e.id);
  const days = daysIn(M);
  check('full month for Ramesh with the bonus, old salary (not the later raise)', slip(e1)?.payableDays === days && slip(e1).grossPaise === R(40000), slip(e1));
  check('Ramesh: PF 1,800 and PT, net = gross − deductions', slip(e1).netPaise === slip(e1).grossPaise - slip(e1).deductionsPaise && slip(e1).deductions.some((x) => x.code === 'PF' && x.amountPaise === R(1800)));
  check('Arjun: Karnataka PT ₹200 and advance recovery', slip(e2).deductions.some((x) => x.code === 'PT' && x.amountPaise === R(200)) && slip(e2).deductions.some((x) => x.name === 'Advance recovery' && x.amountPaise === R(2000)));
  const e3Days = days - 15;
  check('Sita joined on the 16th: paid only for days employed', slip(e3)?.payableDays === e3Days && slip(e3).grossPaise === Math.round((R(18000) * e3Days) / days), slip(e3));
  check('Sita earns under ₹21,000: ESI 0.75% and employer 3.25%', slip(e3).deductions.some((x) => x.code === 'ESI') && slip(e3).employer.some((x) => x.code === 'ESI_ER'));
  check('no payslip for someone without a structure', !slip(e4));
  check('the maker cannot approve without the approve permission', (await go(kabir, `/api/v1/payroll/runs/${run.body.id}/approve`, 'POST')).status === 403);

  // Hold
  const holdUrl = `/api/v1/payroll/runs/${run.body.id}/payslips/${slip(e2).id}/hold`;
  check('holding needs a reason', (await go(kabir, holdUrl, 'PUT', { hold: true })).status === 400);
  check('Arjun’s salary held', (await go(kabir, holdUrl, 'PUT', { hold: true, reason: 'Pending handover' })).body.hold === true);
  check('a payslip of another run cannot be held through this run', (await go(kabir, `/api/v1/payroll/runs/${run.body.id}/payslips/00000000-0000-0000-0000-000000000000/hold`, 'PUT', { hold: false })).status === 404);

  // Maker-checker
  check('admin recalculates (now the preparer)', (await go(admin, `/api/v1/payroll/runs/${run.body.id}/recalculate`, 'POST')).status === 200);
  d = (await go(kabir, `/api/v1/payroll/runs/${run.body.id}`)).body;
  check('hold survives a recalculation', slip(e2)?.hold === true);
  check('the preparer cannot approve their own run', (await go(admin, `/api/v1/payroll/runs/${run.body.id}/approve`, 'POST')).body.code === 'SECOND_APPROVER');
  check('bank file only after approval', (await go(admin, `/api/v1/payroll/runs/${run.body.id}/bank-file.csv`)).body.code === 'NOT_APPROVED');
  await go(kabir, `/api/v1/payroll/runs/${run.body.id}/recalculate`, 'POST');
  const ok = await go(admin, `/api/v1/payroll/runs/${run.body.id}/approve`, 'POST');
  check('a second person approves', ok.status === 200 && ok.body.status === 'approved', ok.body);
  check('approving twice is refused', (await go(admin, `/api/v1/payroll/runs/${run.body.id}/approve`, 'POST')).body.code === 'NOT_DRAFT');

  // Frozen month
  check('approved month: no new one-off pay', (await adj(kabir, { employeeId: e1.id, month: M, kind: 'earning', name: 'Late bonus', amountPaise: R(10) })).body.code === 'MONTH_CLOSED');
  check('approved month: one-off pay cannot be removed', (await go(kabir, `/api/v1/payroll/adjustments/${adv.body.id}`, 'DELETE')).body.code === 'MONTH_CLOSED');
  check('approved run cannot be recalculated', (await go(kabir, `/api/v1/payroll/runs/${run.body.id}/recalculate`, 'POST')).body.code === 'NOT_DRAFT');
  check('approved run: holds cannot change', (await go(kabir, holdUrl, 'PUT', { hold: false })).body.code === 'NOT_DRAFT');
  check('a salary change later does not change the approved payslip', (await put(kabir, e1, { ...base, effectiveFrom: M3, basicPaise: R(99999) })).status === 200 && (await go(admin, `/api/v1/payroll/runs/${run.body.id}`)).body.payslips.find((p) => p.employeeId === e1.id).grossPaise === R(40000));
  await put(kabir, e1, { ...base, effectiveFrom: M3 });

  // Files
  check('the maker cannot download bank details', (await go(kabir, `/api/v1/payroll/runs/${run.body.id}/bank-file.csv`)).status === 403);
  const bank = await call(`/api/v1/payroll/runs/${run.body.id}/bank-file.csv`, { token: admin, raw: true });
  check('bank file has Ramesh’s account and IFSC', bank.status === 200 && bank.body.includes('001234567890') && bank.body.includes('HDFC0001234'), bank.body.slice(0, 300));
  check('bank file leaves out held salaries', !bank.body.includes(`Arjun Payroll ${S}`));
  check('bank file flags people with no bank details', bank.body.includes(`Sita Newjoin ${S}`) && bank.body.includes('No valid bank details'));
  check('bank file is not cached', (bank.headers.get('cache-control') ?? '').includes('no-store'));
  const reg = await call(`/api/v1/payroll/runs/${run.body.id}/register.csv`, { token: kabir, raw: true });
  check('salary register lists everyone with net pay', reg.status === 200 && reg.body.includes(`Ramesh Payroll ${S}`) && reg.body.includes((slip(e1).netPaise / 100).toFixed(2)));
  check('salary register has no bank numbers', !reg.body.includes('001234567890'));
  const stat = await call(`/api/v1/payroll/runs/${run.body.id}/statutory.csv`, { token: kabir, raw: true });
  check('PF/ESI/PT/TDS sheet has PF wages, codes and TAN', stat.status === 200 && stat.body.includes('15000.00') && stat.body.includes('PNEA12345B'), stat.body.slice(0, 400));
  check('the maker can open a payslip', (await go(kabir, `/api/v1/payroll/payslips/${slip(e1).id}`)).body.netPaise === slip(e1).netPaise);
  check('a salesperson cannot open payslips through payroll', (await go(rm, `/api/v1/payroll/payslips/${slip(e1).id}`)).status === 403);

  // Employee self-service
  const mine = (await go(rm, '/api/v1/me/payslips')).body;
  check('Arjun sees his own payslip for the month', Array.isArray(mine) && mine.some((p) => p.month === M && p.hold === true), mine);
  check('Arjun opens his payslip', (await go(rm, `/api/v1/me/payslips/${slip(e2).id}`)).body.employeeId === e2.id);
  check('Arjun cannot open someone else’s payslip', (await go(rm, `/api/v1/me/payslips/${slip(e1).id}`)).status === 404);
  check('someone without an employee record gets a clear message', (await go(manager, '/api/v1/me/payslips')).body.code === 'NO_EMPLOYEE_RECORD');
  check('another organization cannot open the run', [403, 404].includes((await call(`/api/v1/payroll/runs/${run.body.id}`, { tenant: 'abc', token: abc })).status));
  check('a token from one organization does not work in another', (await call(`/api/v1/payroll/runs/${run.body.id}`, { tenant: 'abc', token: admin })).status === 401);

  // Paid, cancel
  check('the maker cannot mark it paid', (await go(kabir, `/api/v1/payroll/runs/${run.body.id}/paid`, 'POST', { paymentRef: 'UTR1' })).status === 403);
  check('payment reference is plain text only', (await go(admin, `/api/v1/payroll/runs/${run.body.id}/paid`, 'POST', { paymentRef: '<script>' })).status === 400);
  check('approver marks it paid', (await go(admin, `/api/v1/payroll/runs/${run.body.id}/paid`, 'POST', { paymentRef: 'UTR 99887766' })).body.status === 'paid');
  check('a paid run cannot be cancelled', (await go(admin, `/api/v1/payroll/runs/${run.body.id}/cancel`, 'POST', { reason: 'mistake' })).body.code === 'CANNOT_CANCEL');

  const r2 = await go(kabir, '/api/v1/payroll/runs', 'POST', { month: M2 });
  check('cancel needs a reason', (await go(kabir, `/api/v1/payroll/runs/${r2.body.id}/cancel`, 'POST', {})).status === 400);
  check('a draft run is cancelled', (await go(kabir, `/api/v1/payroll/runs/${r2.body.id}/cancel`, 'POST', { reason: 'Wrong leave data' })).body.status === 'cancelled');
  check('after a cancel the month can be run again', (await go(kabir, '/api/v1/payroll/runs', 'POST', { month: M2 })).status === 201);

  // Attendance-based payable days
  await go(admin, '/api/v1/payroll/settings', 'PUT', { daysFrom: 'attendance' });
  const r3 = await go(kabir, '/api/v1/payroll/runs', 'POST', { month: M3 });
  const s3 = (await go(kabir, `/api/v1/payroll/runs/${r3.body.id}`)).body.payslips.find((p) => p.employeeId === e1.id);
  check('with attendance, days without check-in are loss of pay', s3 && s3.lopDays > 0 && s3.payableDays < daysIn(M3), s3);
  let work = `${M3}-01`;
  const reg3 = (await go(admin, `/api/v1/hr/attendance/employees/${e1.id}?month=${M3}`)).body;
  work = reg3.days?.find((x) => x.kind === 'absent')?.day ?? work;
  const fix = await go(admin, `/api/v1/hr/attendance/employees/${e1.id}/days/${work}`, 'PUT', { override: 'present', note: 'Was on site' });
  check('HR marks one absent day present', fix.status === 200, fix.body);
  await go(kabir, `/api/v1/payroll/runs/${r3.body.id}/recalculate`, 'POST');
  const s3b = (await go(kabir, `/api/v1/payroll/runs/${r3.body.id}`)).body.payslips.find((p) => p.employeeId === e1.id);
  check('recalculation pays that day', s3b.payableDays === s3.payableDays + 1 && s3b.grossPaise > s3.grossPaise, { before: s3.payableDays, after: s3b.payableDays });

  // Runs list and audit
  const runs = (await go(kabir, '/api/v1/payroll/runs')).body;
  check('runs list shows totals', runs.find((r) => r.id === run.body.id)?.totals?.netPaise > 0 && runs.find((r) => r.id === run.body.id).totals.held === 1);
  const audit = (await go(admin, '/api/v1/audit-logs?limit=200')).body;
  const items = audit.items ?? audit.rows ?? audit;
  const actions = new Set((Array.isArray(items) ? items : []).map((a) => a.action));
  check('payroll steps are audited', ['payroll.run_created', 'payroll.run_approved', 'payroll.bank_file_downloaded', 'payroll.run_paid', 'payroll.structure_set'].every((a) => actions.has(a)), [...actions].filter((a) => a.startsWith('payroll')));
  const structAudit = (Array.isArray(items) ? items : []).filter((a) => a.action?.startsWith('payroll.structure'));
  check('salary amounts are not copied into the audit trail', structAudit.length > 0 && !JSON.stringify(structAudit).includes('basicPaise'));
} catch (e) {
  console.error(e);
  failures++;
} finally {
  // Put Kabir back to plain Auditor so other scripts see the seed state.
  const roles = (await go(admin, '/api/v1/roles')).body;
  const auditorRole = Array.isArray(roles) ? roles.find((r) => r.name === 'Auditor') : null;
  if (auditorRole) await go(admin, `/api/v1/users/${KABIR}/roles`, 'PUT', { roles: [{ roleId: auditorRole.id, workspaceId: null }] });
  await go(admin, '/api/v1/payroll/settings', 'PUT', { daysFrom: 'attendance' });
}

console.log(failures ? `\n${failures} payroll check(s) failed` : '\nAll payroll checks passed');
process.exit(failures ? 1 : 0);
