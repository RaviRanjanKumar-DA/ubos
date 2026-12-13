// End-to-end checks for slice 6.14: sales incentives. Plans with slabs on won value, collections or deal count,
// monthly targets, live "my progress", monthly runs with maker-checker approval, approved incentives added to payroll
// as one-off pay, cancel taking them back, who sees whose incentive, and plan validation.
// Past-month wins and payments are back-dated straight in the database (DATABASE_URL, owner role) because the API
// only records them "now"; everything else goes through the API.
// Usage: npm run verify:incentives   (API running, fresh seed, DATABASE_URL set)

import { PrismaClient } from '@prisma/client';

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 500)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body, raw = false } = {}) {
  const h = { 'Content-Type': 'application/json' };
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  if (workspace) h['X-Workspace'] = workspace;
  const res = await fetch(API + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  if (raw) return { status: res.status, body: text };
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}
const login = async (identifier, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier, password: PASSWORD } })).body.accessToken;
const go = (token, path, method = 'GET', body, workspace) => call(path, { token, method, body, workspace });

const R = (n) => Math.round(n * 100);
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const monthBack = (n) => { const [y, m] = today.split('-').map(Number); return new Date(Date.UTC(y, m - 1 - n, 1)).toISOString().slice(0, 7); };
const M = monthBack(1), CUR = today.slice(0, 7);
const S = String(Date.now()).slice(-6);
const db = new PrismaClient();

const admin = await login('admin@mycompany.local');
const manager = await login('manager@mycompany.local');
const rm = await login('arjun');
const rm2 = await login('rm2@mycompany.local');
let kabir = await login('auditor@mycompany.local');
const abc = await login('admin@abc.local', 'abc');
const me = (await go(admin, '/api/v1/auth/me')).body;
const ws = Object.fromEntries(me.workspaces.map((w) => [w.name, w.id]));
const LOGO = ws['Logo Designing'];
const ADMIN = me.user.id;
const NEHA = (await go(manager, '/api/v1/auth/me')).body.user.id;
const ARJUN = (await go(rm, '/api/v1/auth/me')).body.user.id;
const SIMRAN = (await go(rm2, '/api/v1/auth/me')).body.user.id;
const KABIR = (await go(kabir, '/api/v1/auth/me')).body.user.id;
const TENANT = (await db.tenant.findUnique({ where: { slug: 'mycompany' } })).id;

try {
  // ── Access ──
  check('without sign-in nothing is shown', (await call('/api/v1/incentives/plans')).status === 401);
  check('a salesperson cannot see plans', (await go(rm, '/api/v1/incentives/plans')).status === 403);
  check('a manager cannot make plans', (await go(manager, '/api/v1/incentives/plans', 'POST', { name: 'X', metric: 'won_value', slabs: [{ fromPct: 0 }] }, ws['Vastu Consultation / Audit'])).status === 403);
  check('another organization sees none of these plans', Array.isArray((await call('/api/v1/incentives/plans', { tenant: 'abc', token: abc })).body) && (await call('/api/v1/incentives/plans', { tenant: 'abc', token: abc })).body.length === 0);

  // ── Plan validation ──
  const slabs = [{ fromPct: 0, rateBp: 0 }, { fromPct: 80, rateBp: 100 }, { fromPct: 100, rateBp: 200, bonusPaise: R(1000) }];
  const plan = (body) => go(admin, '/api/v1/incentives/plans', 'POST', body);
  check('first slab must start at 0%', (await plan({ name: 'Bad', metric: 'won_value', slabs: [{ fromPct: 50, rateBp: 100 }] })).body.code === 'BAD_PLAN');
  check('slabs must go up', (await plan({ name: 'Bad', metric: 'won_value', slabs: [{ fromPct: 0 }, { fromPct: 50 }, { fromPct: 40 }] })).body.code === 'BAD_PLAN');
  check('rates above 50% are refused', (await plan({ name: 'Bad', metric: 'won_value', slabs: [{ fromPct: 0, rateBp: 9000 }] })).status === 400);
  check('plan names cannot carry formulas', (await plan({ name: '=cmd|x', metric: 'won_value', slabs: [{ fromPct: 0 }] })).status === 400);
  check('unknown fields are refused', (await plan({ name: 'Bad', metric: 'won_value', slabs: [{ fromPct: 0 }], tenantId: 'x' })).status === 400);
  check('unknown business line is refused', (await plan({ name: 'Bad', metric: 'won_value', workspaceId: '00000000-0000-0000-0000-000000000000', slabs: [{ fromPct: 0 }] })).body.code === 'BAD_WORKSPACE');

  const pWon = await plan({ name: `Logo won value ${S}`, metric: 'won_value', workspaceId: LOGO, mode: 'whole', slabs });
  const pCol = await plan({ name: `Collections ${S}`, metric: 'collections', mode: 'step', slabs, capPaise: R(1000) });
  const pCnt = await plan({ name: `Deals ${S}`, metric: 'won_count', slabs: [{ fromPct: 0, perUnitPaise: R(300) }] });
  check('three plans made', [pWon, pCol, pCnt].every((p) => p.status === 201), [pWon.body, pCol.body, pCnt.body]);

  const members = (p, list) => go(admin, `/api/v1/incentives/plans/${p.body.id}/members`, 'PUT', { members: list });
  check('nobody sets their own target', (await members(pWon, [{ userId: ADMIN, target: R(1000) }])).body.code === 'OWN_TARGET');
  check('targets for deal counts are whole numbers', (await members(pCnt, [{ userId: NEHA, target: 2.5 }])).body.code === 'BAD_TARGET');
  check('someone listed twice is refused', (await members(pWon, [{ userId: NEHA, target: 1 }, { userId: NEHA, target: 2 }])).body.code === 'DUPLICATE');
  check('members and targets set', (await members(pWon, [{ userId: NEHA, target: R(100000) }, { userId: SIMRAN, target: R(50000) }])).status === 200
    && (await members(pCol, [{ userId: ARJUN, target: R(100000) }])).status === 200 && (await members(pCnt, [{ userId: NEHA, target: 0 }])).status === 200);
  const plans = (await go(admin, '/api/v1/incentives/plans')).body;
  check('plans list shows members with names', plans.find((p) => p.id === pWon.body.id)?.members.some((m) => m.name.includes('Neha')));

  // ── Data: two Logo wins for Neha last month (₹70k + ₹50k = ₹1.2 lakh), one this month; Arjun's collections ──
  await go(admin, `/api/v1/workspaces/${LOGO}/value-field`, 'PUT', { key: 'budget' }, LOGO);
  const pipe = (await go(admin, `/api/v1/workspaces/${LOGO}/settings`, 'GET', undefined, LOGO)).body.pipelines[0];
  await go(admin, `/api/v1/pipelines/${pipe.id}/stages`, 'PUT', { stages: pipe.stages.map((s) => ({ id: s.id, name: s.name, isWon: s.isWon, isLost: s.isLost, color: s.color, slaDays: s.slaDays, requiredFieldKeys: [], setStatus: s.setStatus, followUpDays: s.followUpDays, winProbability: s.winProbability })) }, LOGO);
  const WON = pipe.stages.find((s) => s.isWon).id;
  const win = async (n, budget, backdate) => {
    const l = (await go(admin, '/api/v1/leads', 'POST', { name: `Incentive ${n} ${S}`, mobile: `9${S}${n}`.slice(0, 10).padEnd(10, '0'), ownerId: NEHA, customFields: { budget } }, LOGO)).body;
    await db.lead.update({ where: { id: l.id }, data: { ownerId: NEHA } });
    const w = await go(admin, `/api/v1/leads/${l.id}/stage`, 'PATCH', { stageId: WON }, LOGO);
    if (backdate) await db.lead.update({ where: { id: l.id }, data: { stageChangedAt: new Date(`${M}-10T12:00:00+05:30`) } });
    return { ...l, won: w.status };
  };
  const w1 = await win(1, 70000, true), w2 = await win(2, 50000, true), w3 = await win(3, 30000, false);
  check('test deals won', [w1, w2, w3].every((w) => w.won === 200), [w1.won, w2.won, w3.won]);
  const arjunLead = (await go(rm, '/api/v1/leads', 'POST', { name: `Collect ${S}`, mobile: `97${S}11`.slice(0, 10), customFields: { property_type: 'Home' } }, ws['Vastu Consultation / Audit'])).body;
  const aRow = await db.lead.update({ where: { id: arjunLead.id }, data: { ownerId: ARJUN } });
  for (const [amt, day, voided] of [[R(60000), '05', false], [R(50000), '20', false], [R(99999), '21', true]]) {
    await db.payment.create({ data: { tenantId: TENANT, workspaceId: aRow.workspaceId, customerId: aRow.customerId, leadId: aRow.id, amountPaise: amt, receivedAt: new Date(`${M}-${day}T12:00:00+05:30`), isVoided: voided } });
  }

  // ── My progress (this month) ──
  const mine = (await go(manager, '/api/v1/incentives/me', 'GET', undefined, LOGO)).body;
  const live = mine.plans?.find((p) => p.planId === pWon.body.id);
  check('Neha sees live progress for this month (one ₹30,000 win of ₹1 lakh)', live?.achieved === R(30000) && live.achievementPct === 30 && live.amountPaise === 0 && live.nextSlabPct === 80, live);
  const cnt = mine.plans?.find((p) => p.planId === pCnt.body.id);
  check('count plan pays per deal this month', cnt?.achieved === 1 && cnt.amountPaise === R(300), cnt);
  check('Simran sees only her own plan', (await go(rm2, '/api/v1/incentives/me', 'GET', undefined, ws['Course / Software'])).body.plans?.length === 1);

  // Kabir prepares, admin approves.
  const roles = (await go(admin, '/api/v1/roles')).body;
  const maker = await go(admin, '/api/v1/roles', 'POST', { name: `Incentive maker ${S}`, grants: [{ key: 'incentive.view', scope: 'ORGANIZATION' }, { key: 'incentive.manage', scope: 'ORGANIZATION' }] });
  await go(admin, `/api/v1/users/${KABIR}/roles`, 'PUT', { roles: [{ roleId: roles.find((r) => r.name === 'Auditor').id, workspaceId: null }, { roleId: maker.body.id, workspaceId: null }] });
  kabir = await login('auditor@mycompany.local');

  // Employee records for payroll linking: Neha has one, Arjun has one, Simran has none.
  const emp = async (name, userId) => (await go(admin, '/api/v1/hr/employees', 'POST', { name, joiningOn: `${monthBack(3)}-01`, userId })).body;
  const eNeha = await emp(`Neha Inc ${S}`, NEHA); const eArjun = await emp(`Arjun Inc ${S}`, ARJUN);
  for (const e of [eNeha, eArjun]) await go(admin, `/api/v1/payroll/employees/${e.id}/structure`, 'PUT', { effectiveFrom: monthBack(3), basicPaise: R(20000), ptState: 'none' });

  // ── Run ──
  check('the current month cannot be run', (await go(kabir, '/api/v1/incentives/runs', 'POST', { month: CUR })).body.code === 'BAD_MONTH');
  const run = await go(kabir, '/api/v1/incentives/runs', 'POST', { month: M });
  check('maker starts last month’s run', run.status === 201 && run.body.statements === 4, run.body);
  check('one live run per month', (await go(kabir, '/api/v1/incentives/runs', 'POST', { month: M })).body.code === 'RUN_EXISTS');
  let d = (await go(kabir, `/api/v1/incentives/runs/${run.body.id}`)).body;
  const st = (plan, user) => d.statements.find((s) => s.planId === plan.body.id && s.userId === user);
  check('Neha: ₹1.2 lakh won = 120%, whole mode 2% + ₹1,000 bonus = ₹3,400', st(pWon, NEHA)?.achieved === R(120000) && st(pWon, NEHA).achievementPct === 120 && st(pWon, NEHA).amountPaise === R(3400), st(pWon, NEHA));
  check('the statement lists the deals behind it', st(pWon, NEHA).items.length === 2 && st(pWon, NEHA).items.every((i) => i.name.startsWith('Incentive')));
  check('this month’s win is not in last month', !st(pWon, NEHA).items.some((i) => i.leadId === w3.id));
  check('Simran: nothing won, nothing paid', st(pWon, SIMRAN)?.achieved === 0 && st(pWon, SIMRAN).amountPaise === 0);
  check('Arjun: ₹1.1 lakh collected (voided payment left out), step mode (₹200 + ₹200 + ₹1,000 bonus) capped at ₹1,000', st(pCol, ARJUN)?.achieved === R(110000) && st(pCol, ARJUN).amountPaise === R(1000) && st(pCol, ARJUN).capped === true, st(pCol, ARJUN));
  check('Neha: two deals last month at ₹300 each', st(pCnt, NEHA)?.achieved === 2 && st(pCnt, NEHA).amountPaise === R(600));

  check('salespeople cannot open a draft run', (await go(manager, `/api/v1/incentives/runs/${run.body.id}`, 'GET', undefined, LOGO)).status === 404);
  check('the maker cannot approve without approve permission', (await go(kabir, `/api/v1/incentives/runs/${run.body.id}/approve`, 'POST')).status === 403);
  await go(admin, `/api/v1/incentives/runs/${run.body.id}/recalculate`, 'POST');
  check('the preparer cannot approve their own run', (await go(admin, `/api/v1/incentives/runs/${run.body.id}/approve`, 'POST')).body.code === 'SECOND_APPROVER');
  await go(kabir, `/api/v1/incentives/runs/${run.body.id}/recalculate`, 'POST');
  const ok = await go(admin, `/api/v1/incentives/runs/${run.body.id}/approve`, 'POST');
  check('a second person approves; incentives with an employee record go to payroll', ok.status === 200 && ok.body.addedToPayroll === 3, ok.body);
  d = (await go(kabir, `/api/v1/incentives/runs/${run.body.id}`)).body;
  const adj = (await go(admin, `/api/v1/payroll/adjustments?month=${M}`)).body.rows ?? [];
  check('Neha’s incentive is one-off pay in payroll', adj.some((a) => a.name === `Incentive: Logo won value ${S}` && a.amountPaise === R(3400)));
  check('Arjun’s capped incentive is in payroll too', adj.some((a) => a.employeeId === eArjun.id && a.amountPaise === R(1000)));
  check('zero incentives are not added', !adj.some((a) => a.amountPaise === 0));

  // Who sees what after approval
  const seenByNeha = (await go(manager, `/api/v1/incentives/runs/${run.body.id}`, 'GET', undefined, LOGO)).body;
  check('Neha (RM in Logo) sees only her own statements', Array.isArray(seenByNeha.statements) && seenByNeha.statements.length > 0 && seenByNeha.statements.every((s) => s.userId === NEHA), seenByNeha.statements?.map((s) => s.userId));
  check('Arjun cannot open Neha’s statement', (await go(rm, `/api/v1/incentives/statements/${st(pWon, NEHA).id}`, 'GET', undefined, ws['Vastu Consultation / Audit'])).status === 404);
  check('Neha opens her statement', (await go(manager, `/api/v1/incentives/statements/${st(pWon, NEHA).id}`, 'GET', undefined, LOGO)).body.amountPaise === R(3400));
  check('approved statements show in My incentives', (await go(manager, '/api/v1/incentives/me', 'GET', undefined, LOGO)).body.statements.some((s) => s.amountPaise === R(3400)));
  check('the auditor sees every statement (organization scope)', (await go(kabir, `/api/v1/incentives/runs/${run.body.id}`)).body.statements.length === 4);
  check('another organization cannot open the run', [403, 404].includes((await call(`/api/v1/incentives/runs/${run.body.id}`, { tenant: 'abc', token: abc })).status));
  const csv = await call(`/api/v1/incentives/runs/${run.body.id}/statement.csv`, { token: kabir, raw: true });
  check('CSV lists incentives and payroll status', csv.status === 200 && csv.body.includes('3400.00') && csv.body.includes('Added'), csv.body.slice(0, 300));

  // Cancel takes the payroll one-off pay back while payroll is open
  check('approving twice is refused', (await go(admin, `/api/v1/incentives/runs/${run.body.id}/approve`, 'POST')).body.code === 'NOT_DRAFT');
  check('the maker cannot cancel an approved run', (await go(kabir, `/api/v1/incentives/runs/${run.body.id}/cancel`, 'POST', { reason: 'Wrong data' })).status === 403);
  const cancel = await go(admin, `/api/v1/incentives/runs/${run.body.id}/cancel`, 'POST', { reason: 'Wrong targets' });
  check('approver cancels the approved run', cancel.body.status === 'cancelled', cancel.body);
  const adj2 = (await go(admin, `/api/v1/payroll/adjustments?month=${M}`)).body.rows ?? [];
  check('cancelling removes the incentives from payroll', !adj2.some((a) => a.name.startsWith('Incentive:')));

  // Run again, payroll approved first: incentives are not added and say why
  const run2 = await go(kabir, '/api/v1/incentives/runs', 'POST', { month: M });
  const pr = await go(admin, '/api/v1/payroll/runs', 'POST', { month: M });
  await go(admin, '/api/v1/payroll/settings', 'PUT', { requireSecondApprover: false });
  const prOk = await go(admin, `/api/v1/payroll/runs/${pr.body.id}/approve`, 'POST');
  await go(admin, '/api/v1/payroll/settings', 'PUT', { requireSecondApprover: true });
  check('payroll for the month approved first', prOk.status === 200, prOk.body);
  const ok2 = await go(admin, `/api/v1/incentives/runs/${run2.body.id}/approve`, 'POST');
  const d2 = (await go(admin, `/api/v1/incentives/runs/${run2.body.id}`)).body;
  check('with payroll closed nothing is added and the statement says why', ok2.body.addedToPayroll === 0 && d2.statements.some((s) => (s.payrollNote ?? '').includes('already approved')), d2.statements?.map((s) => s.payrollNote));
  check('a run whose payroll month is closed cannot be cancelled here', (await go(admin, `/api/v1/incentives/runs/${run2.body.id}/cancel`, 'POST', { reason: 'test' })).body.code === 'PAYROLL_CLOSED');
  check('approver marks it paid', (await go(admin, `/api/v1/incentives/runs/${run2.body.id}/paid`, 'POST')).body.status === 'paid');

  // Archive
  check('plans can be archived', (await go(admin, `/api/v1/incentives/plans/${pCnt.body.id}/archive`, 'POST')).body.isArchived === true);
  check('archived plans leave My incentives', !(await go(manager, '/api/v1/incentives/me', 'GET', undefined, LOGO)).body.plans.some((p) => p.planId === pCnt.body.id));

  const audit = (await go(admin, '/api/v1/audit-logs?limit=200')).body;
  const items = audit.items ?? audit.rows ?? audit;
  const actions = new Set((Array.isArray(items) ? items : []).map((a) => a.action));
  check('incentive steps are audited', ['incentive.plan_created', 'incentive.members_set', 'incentive.run_created', 'incentive.run_approved', 'incentive.run_cancelled'].every((a) => actions.has(a)), [...actions].filter((a) => a.startsWith('incentive')));
} catch (e) {
  console.error(e);
  failures++;
} finally {
  const roles = (await go(admin, '/api/v1/roles')).body;
  const auditorRole = Array.isArray(roles) ? roles.find((r) => r.name === 'Auditor') : null;
  if (auditorRole) await go(admin, `/api/v1/users/${KABIR}/roles`, 'PUT', { roles: [{ roleId: auditorRole.id, workspaceId: null }] });
  await db.$disconnect();
}

console.log(failures ? `\n${failures} incentive check(s) failed` : '\nAll incentive checks passed');
process.exit(failures ? 1 : 0);
