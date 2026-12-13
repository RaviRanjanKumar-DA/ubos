// End-to-end checks for slice 6.12: projects and time tracking. Projects from leads with members, milestones and
// tasks; who sees what (members, scope, other business lines and organizations); time logging rules; weekly submit;
// approval that never lets people approve their own hours; rates fixed at approval; billing approved hours onto one
// draft invoice, and again after that invoice is cancelled.
// Usage: npm run verify:projects   (API running, fresh seed)

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 500)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body } = {}) {
  const h = { 'Content-Type': 'application/json' };
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  if (workspace) h['X-Workspace'] = workspace;
  const res = await fetch(API + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}
const login = async (identifier, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier, password: PASSWORD } })).body.accessToken;

const admin = await login('admin@mycompany.local');
const manager = await login('manager@mycompany.local');
const rm = await login('arjun');
const rm2 = await login('rm2@mycompany.local');
const auditor = await login('auditor@mycompany.local');
const abc = await login('admin@abc.local', 'abc');
const me = (await call('/api/v1/auth/me', { token: admin })).body;
const WS = Object.fromEntries(me.workspaces.map((w) => [w.name, w.id]));
const VASTU = WS['Vastu Consultation / Audit'], COURSE = WS['Course / Software'];
const NEHA = (await call('/api/v1/auth/me', { token: manager })).body.user.id;
const ARJUN = (await call('/api/v1/auth/me', { token: rm })).body.user.id;
const SIMRAN = (await call('/api/v1/auth/me', { token: rm2 })).body.user.id;
const go = (token, path, method = 'GET', body, workspace = VASTU) => call(path, { token, workspace, method, body });
const S = String(Date.now()).slice(-6);
const year = new Date().getFullYear();
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const dayOff = (n) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

try {
  check('without sign-in nothing is shown', (await call('/api/v1/projects')).status === 401);
  const lead = (await go(rm, '/api/v1/leads', 'POST', { name: `Project Lead ${S}`, mobile: `98441${S.slice(-5)}`, customFields: { property_type: 'Home' } })).body;

  // ── Projects ──
  check('a salesperson cannot create a project', (await go(rm, '/api/v1/projects', 'POST', { name: `P ${S}` })).status === 403);
  check('members must be able to open the business line', (await go(manager, '/api/v1/projects', 'POST', { name: `Bad ${S}`, memberIds: [SIMRAN] })).body.code === 'INVALID_PERSON');
  check('a due date before the start is refused', (await go(manager, '/api/v1/projects', 'POST', { name: `Bad ${S}`, startOn: '2026-12-10', dueOn: '2026-12-01' })).status === 400);
  check('an impossible date is refused', (await go(manager, '/api/v1/projects', 'POST', { name: `Bad ${S}`, dueOn: '2026-02-30' })).status === 400);
  const P = (await go(manager, '/api/v1/projects', 'POST', { name: `Site audit ${S}`, leadId: lead.id, memberIds: [ARJUN], budgetHours: 10, hourlyRatePaise: 100_000 })).body;
  check('a manager makes a project from the lead (PRJ number, owner and members)', new RegExp(`^PRJ-${year}-\\d{4}$`).test(P.code) && P.ownerId === NEHA && P.leadId === lead.id, P);
  const P2 = (await go(manager, '/api/v1/projects', 'POST', { name: `Internal ${S}` })).body;
  check('the lead shows the project in its history', JSON.stringify((await go(rm, `/api/v1/leads/${lead.id}`)).body).includes(P.code));
  check('Arjun sees the project he is on', (await go(rm, '/api/v1/projects')).body.some((p) => p.id === P.id));
  check('…but not a project he is not on', !(await go(rm, '/api/v1/projects')).body.some((p) => p.id === P2.id) && (await go(rm, `/api/v1/projects/${P2.id}`)).status === 404);
  check('someone from another business line cannot open it', (await go(rm2, `/api/v1/projects/${P.id}`, 'GET', undefined, COURSE)).status === 404);
  check('another organization cannot open it', (await call(`/api/v1/projects/${P.id}`, { tenant: 'abc', token: abc })).status === 404);
  const asArjun = (await go(rm, `/api/v1/projects/${P.id}`)).body;
  check('a member does not see billing rates', asArjun.hourlyRatePaise === undefined && asArjun.members.every((m) => m.hourlyRatePaise === undefined) && asArjun.can.manage === false && asArjun.can.log === true, asArjun.can);
  check('an auditor can look but not create', (await go(auditor, `/api/v1/projects/${P.id}`)).status === 200 && (await go(auditor, '/api/v1/projects', 'POST', { name: `A ${S}` })).status === 403);
  check('a member’s own rate is set', (await go(manager, `/api/v1/projects/${P.id}/members`, 'POST', { userId: ARJUN, hourlyRatePaise: 150_000 })).status === 201);
  check('the owner cannot be removed', (await go(manager, `/api/v1/projects/${P.id}/members/${NEHA}`, 'DELETE')).body.code === 'IS_OWNER');

  // ── Milestones and tasks ──
  const M = (await go(manager, `/api/v1/projects/${P.id}/milestones`, 'POST', { name: 'Site visit', dueOn: dayOff(7) })).body;
  check('a milestone is added', !!M.id);
  check('a task cannot go to someone off the project', (await go(manager, `/api/v1/projects/${P.id}/tasks`, 'POST', { title: 'Measure', assigneeId: SIMRAN })).body.code === 'NOT_A_MEMBER');
  const T = (await go(manager, `/api/v1/projects/${P.id}/tasks`, 'POST', { title: 'Measure the plot', assigneeId: ARJUN, milestoneId: M.id, estimateHours: 4 })).body;
  check('a task is assigned to Arjun', T.assigneeId === ARJUN);
  check('Arjun cannot add tasks', (await go(rm, `/api/v1/projects/${P.id}/tasks`, 'POST', { title: 'x x' })).status === 403);
  check('Arjun moves his task to doing', (await go(rm, `/api/v1/project-tasks/${T.id}`, 'PUT', { status: 'doing' })).body.status === 'doing');
  check('…but cannot rename it or reassign it', (await go(rm, `/api/v1/project-tasks/${T.id}`, 'PUT', { title: 'Renamed' })).status === 403);
  const T2 = (await go(manager, `/api/v1/projects/${P.id}/tasks`, 'POST', { title: 'Report' })).body;
  check('nobody else’s task can be moved by Arjun', (await go(rm, `/api/v1/project-tasks/${T2.id}`, 'PUT', { status: 'done' })).status === 403);
  check('a milestone is marked done', !!(await go(manager, `/api/v1/milestones/${M.id}`, 'PUT', { done: true })).body.doneAt);

  // ── Time ──
  const log = (token, body) => go(token, '/api/v1/time', 'POST', body);
  check('time on a project he is not on is refused', (await log(rm, { projectId: P2.id, workDate: today, minutes: 60 })).body.code === 'NOT_A_MEMBER');
  check('time in the future is refused', (await log(rm, { projectId: P.id, workDate: dayOff(1), minutes: 60 })).status === 400);
  check('time older than 45 days is refused', (await log(rm, { projectId: P.id, workDate: dayOff(-50), minutes: 60 })).status === 400);
  check('more than 24 hours in an entry is refused', (await log(rm, { projectId: P.id, workDate: today, minutes: 1500 })).status === 400);
  check('a task of another project is refused', (await log(rm, { projectId: P.id, taskId: '00000000-0000-4000-8000-000000000000', workDate: today, minutes: 60 })).status === 400);
  const e1 = (await log(rm, { projectId: P.id, taskId: T.id, workDate: today, minutes: 120, note: 'Measured' })).body;
  check('Arjun logs 2 hours on his task', e1.status === 'draft' && e1.minutes === 120, e1);
  await log(rm, { projectId: P.id, workDate: today, minutes: 1200 });
  check('more than 24 hours in a day is refused', (await log(rm, { projectId: P.id, workDate: today, minutes: 180 })).body.code === 'TOO_MANY_HOURS');
  const wk = (await go(rm, `/api/v1/time/week?start=${today}`)).body;
  check('the week shows his entries and his projects', wk.entries.length === 2 && wk.projects.some((p) => p.id === P.id) && !wk.projects.some((p) => p.id === P2.id), wk.entries.length);
  const big = wk.entries.find((e) => e.minutes === 1200);
  check('he can delete a draft', (await go(rm, `/api/v1/time/${big.id}`, 'DELETE')).status === 200);
  const n1 = (await log(manager, { projectId: P.id, workDate: today, minutes: 60, note: 'Planning' })).body;
  check('nobody can change someone else’s hours', (await go(rm, `/api/v1/time/${n1.id}`, 'PUT', { minutes: 5 })).status === 404);
  check('he edits his draft', (await go(rm, `/api/v1/time/${e1.id}`, 'PUT', { minutes: 120, note: 'Measured plot' })).body.note === 'Measured plot');
  check('he submits his week', (await go(rm, '/api/v1/time/submit', 'POST', { weekStart: today })).body.submitted === 1);
  check('submitted hours are locked', (await go(rm, `/api/v1/time/${e1.id}`, 'PUT', { minutes: 600 })).body.code === 'LOCKED');
  await go(manager, '/api/v1/time/submit', 'POST', { weekStart: today });

  // ── Approval ──
  check('a salesperson cannot approve', (await go(rm, '/api/v1/time/approve', 'POST', { ids: [e1.id] })).status === 403);
  const queue = (await go(manager, '/api/v1/time/approvals')).body;
  check('the manager’s queue has Arjun’s hours, never her own', queue.some((q) => q.id === e1.id) && !queue.some((q) => q.userId === NEHA), queue.map((q) => q.user));
  check('nobody approves their own hours', (await go(manager, '/api/v1/time/approve', 'POST', { ids: [n1.id] })).body.code === 'NOT_DECIDABLE');
  check('the manager approves Arjun’s hours', (await go(manager, '/api/v1/time/approve', 'POST', { ids: [e1.id] })).body.approved === 1);
  check('approving twice is refused', (await go(manager, '/api/v1/time/approve', 'POST', { ids: [e1.id] })).body.code === 'NOT_DECIDABLE');
  check('the admin approves the manager’s hours', (await go(admin, '/api/v1/time/approve', 'POST', { ids: [n1.id] })).body.approved === 1);
  const e2 = (await log(rm, { projectId: P.id, workDate: dayOff(-1), minutes: 90 })).body;
  await go(rm, '/api/v1/time/submit', 'POST', { weekStart: dayOff(-1) });
  check('a send-back needs a reason', (await go(manager, '/api/v1/time/reject', 'POST', { ids: [e2.id] })).status === 400);
  check('hours are sent back with a reason', (await go(manager, '/api/v1/time/reject', 'POST', { ids: [e2.id], reason: 'Wrong project' })).body.rejected === 1);
  const back = (await go(rm, `/api/v1/time/week?start=${dayOff(-1)}`)).body.entries.find((e) => e.id === e2.id);
  check('Arjun sees why, and can fix it', back.status === 'rejected' && back.rejectReason === 'Wrong project' && (await go(rm, `/api/v1/time/${e2.id}`, 'PUT', { minutes: 60 })).body.status === 'draft');
  const detail = (await go(manager, `/api/v1/projects/${P.id}`)).body;
  check('the project shows hours, budget used and rates to its manager', detail.time.minutes === 180 && detail.time.budgetPct === 30 && detail.members.find((m) => m.userId === ARJUN).hourlyRatePaise === 150_000, detail.time);

  // ── Billing ──
  check('a salesperson cannot see billing', (await go(rm, `/api/v1/projects/${P.id}/billing`)).status === 403);
  const bill = (await go(manager, `/api/v1/projects/${P.id}/billing`)).body;
  const arjunLine = bill.lines.find((l) => l.description.startsWith('Arjun'));
  check('billing: one line per person at the rate fixed on approval', bill.lines.length === 2 && arjunLine.amountPaise === 300_000 && bill.lines.find((l) => !l.description.startsWith('Arjun')).amountPaise === 100_000, bill.lines);
  check('a project without a lead cannot be billed', (await go(manager, `/api/v1/projects/${P2.id}/invoice`, 'POST', {})).body.code === 'NO_LEAD');
  check('an invoice needs billing details first', (await go(manager, `/api/v1/projects/${P.id}/invoice`, 'POST', {})).body.code === 'NO_BILLING_PROFILE');
  await go(admin, '/api/v1/billing-profile', 'PUT', { legalName: 'Batraa Vastu Pvt Ltd', gstin: '27AAPFU0939F1ZV', stateCode: '27', address: '12 MG Road, Pune', invoicePrefix: 'VA' });
  check('an odd GST rate is refused', (await go(manager, `/api/v1/projects/${P.id}/invoice`, 'POST', { gstBp: 1234 })).status === 400);
  const inv = await go(manager, `/api/v1/projects/${P.id}/invoice`, 'POST', {});
  check('approved hours become one draft invoice', inv.status === 201 && inv.body.items.length === 2 && inv.body.subtotalPaise === 400_000 && inv.body.notes.includes(P.code), inv.body);
  check('the same hours are never billed twice', (await go(manager, `/api/v1/projects/${P.id}/invoice`, 'POST', {})).body.code === 'NOTHING_TO_BILL');
  await go(admin, `/api/v1/invoices/${inv.body.id}/cancel`, 'POST', { reason: 'Wrong customer GSTIN' });
  check('after the invoice is cancelled the hours can be billed again', (await go(manager, `/api/v1/projects/${P.id}/billing`)).body.lines.length === 2);

  // ── Closing ──
  check('hours on a task cannot be deleted away', (await go(manager, `/api/v1/project-tasks/${T.id}`, 'DELETE')).body.code === 'HAS_TIME');
  check('the project is marked done', (await go(manager, `/api/v1/projects/${P.id}`, 'PUT', { status: 'done' })).body.status === 'done');
  check('no time on a closed project', (await log(rm, { projectId: P.id, workDate: today, minutes: 30 })).body.code === 'PROJECT_CLOSED');
  const audit = (await go(admin, '/api/v1/audit-logs?limit=200')).body;
  const acts = new Set((audit.items ?? audit.rows ?? audit).map((x) => x.action));
  check('projects, approvals and billing are audited', ['project.created', 'project.member_added', 'project.milestone_done', 'time.approved', 'time.rejected', 'project.invoiced', 'project.updated'].every((k) => acts.has(k)), [...acts].filter((k) => /project|time/.test(k)));
} catch (e) {
  console.error(e);
  failures++;
}
console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll projects and time checks passed');
process.exit(failures ? 1 : 0);
