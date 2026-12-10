// End-to-end checks for slice 6.3 (partner and dealer portal): partners and their rules, invitation and code sign-in
// (Mailpit), registering leads (business lines, duplicates, channel manager), what a partner sees, commission on a
// won lead, approve / pay / cancel, linking a lead by hand, channel sales report, permissions, isolation.
// Usage: npm run verify:partners   (API + Mailpit running, seeded)

const API = process.env.API_URL ?? 'http://localhost:4000';
const MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 500)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body, bearer } = {}) {
  const h = { 'Content-Type': 'application/json' };
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  if (bearer) h.Authorization = `Bearer ${bearer}`;
  if (workspace) h['X-Workspace'] = workspace;
  const res = await fetch(API + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}
const login = async (id, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier: id, password: PASSWORD } })).body.accessToken;
const started = Date.now() - 3000;
const mailFor = async (to) => {
  const list = ((await (await fetch(`${MAILPIT}/api/v1/messages?limit=200`)).json()).messages ?? []).filter((m) => new Date(m.Created).getTime() >= started && m.To.some((t) => t.Address === to));
  return Promise.all(list.map(async (m) => ({ subject: m.Subject, text: (await (await fetch(`${MAILPIT}/api/v1/message/${m.ID}`)).json()).Text })));
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const admin = await login('admin@mycompany.local');
const manager = await login('manager@mycompany.local');
const rm = await login('arjun');
const auditor = await login('auditor@mycompany.local');
const abc = await login('admin@abc.local', 'abc');
const me = (await call('/api/v1/auth/me', { token: admin })).body;
const ws = Object.fromEntries(me.workspaces.map((w) => [w.name, w.id]));
const LOGO = ws['Logo Designing'], VASTU = ws['Vastu Consultation / Audit'];
const A = { token: admin }, AL = { token: admin, workspace: LOGO };
const users = (await call('/api/v1/users', { token: admin })).body;
const NEHA = users.find((u) => u.email === 'manager@mycompany.local').id;
const stamp = String(Date.now()).slice(-6);
const pemail = `dealer${stamp}@example.com`;
const P = (path, opts = {}) => call(`/partner/v1/mycompany${path}`, { tenant: null, ...opts });

try {
  // Deal value from the Logo "budget" field; no required fields on the won stage.
  await call(`/api/v1/workspaces/${LOGO}/value-field`, { ...AL, method: 'PUT', body: { key: 'budget' } });
  const pipe = (await call(`/api/v1/workspaces/${LOGO}/settings`, AL)).body.pipelines[0];
  await call(`/api/v1/pipelines/${pipe.id}/stages`, { ...AL, method: 'PUT', body: { stages: pipe.stages.map((s) => ({ id: s.id, name: s.name, isWon: s.isWon, isLost: s.isLost, color: s.color, slaDays: s.slaDays, requiredFieldKeys: [], setStatus: s.setStatus, followUpDays: s.followUpDays, winProbability: s.winProbability })) } });
  const WON = pipe.stages.find((s) => s.isWon).id;

  // ── Partners ──
  check('partners: an RM cannot see partners', (await call('/api/v1/partners', { token: rm })).status === 403);
  check('partners: a manager can see but not add', (await call('/api/v1/partners', { token: manager, workspace: VASTU })).status === 200 && (await call('/api/v1/partners', { token: manager, workspace: VASTU, method: 'POST', body: { name: 'X Co' } })).status === 403);
  const badPct = await call('/api/v1/partners', { ...A, method: 'POST', body: { name: 'Greedy', commissionPct: 80 } });
  check('partners: commission is at most 50%', badPct.status === 400, badPct.body);
  const p1 = await call('/api/v1/partners', { ...A, method: 'POST', body: { name: `Sharma Dealers ${stamp}`, kind: 'dealer', contactName: 'Ravi Sharma', email: pemail.toUpperCase(), mobile: '98100 12345', city: 'Indore', commissionPct: 10, commissionFlatPaise: 50000, workspaceIds: [LOGO], managerId: NEHA } });
  check('partners: admin adds a dealer with a code, rate, business line and channel manager', p1.status === 201 && /^P\d{4}$/.test(p1.body.code) && p1.body.email === pemail && p1.body.mobile === '+919810012345', p1.body);
  const PID = p1.body.id;
  const dupEmail = await call('/api/v1/partners', { ...A, method: 'POST', body: { name: 'Copy', email: pemail } });
  check('partners: one email per partner', dupEmail.body.code === 'EMAIL_TAKEN', dupEmail.body);
  const p2 = (await call('/api/v1/partners', { ...A, method: 'POST', body: { name: `Referral Amit ${stamp}`, kind: 'referral', commissionFlatPaise: 100000 } })).body;
  check('partners: codes go up', Number(p2.code.slice(1)) === Number(p1.body.code.slice(1)) + 1, [p1.body.code, p2.code]);

  // ── Sign in ──
  const silent = await P('/login', { method: 'POST', body: { email: `nobody${stamp}@example.com` } });
  check('sign-in: unknown emails get the same answer', silent.status === 200 && !!silent.body.challenge, silent.body);
  const inv = await call(`/api/v1/partners/${PID}/invite`, { ...A, method: 'POST' });
  await wait(700);
  let mail = await mailFor(pemail);
  const link = mail[0]?.text.match(/login=([A-Za-z0-9_-]+)/)?.[1];
  check('invite: the partner gets a portal link by email', inv.status === 200 && mail.length === 1 && /partner portal/.test(mail[0].subject) && !!link, [inv.body, mail]);
  const v1 = await P('/verify', { method: 'POST', body: { token: link } });
  check('invite: the link signs them in once', v1.status === 200 && !!v1.body.token && (await P('/verify', { method: 'POST', body: { token: link } })).status === 401, v1.body);
  const lg = await P('/login', { method: 'POST', body: { email: pemail } });
  await wait(700);
  mail = await mailFor(pemail);
  const code = mail.find((m) => /is your partner portal code/.test(m.subject))?.subject.slice(0, 6);
  const wrong = await P('/verify', { method: 'POST', body: { challenge: lg.body.challenge, code: code === '000000' ? '111111' : '000000' } });
  const v2 = await P('/verify', { method: 'POST', body: { challenge: lg.body.challenge, code } });
  check('sign-in: a code by email; wrong codes fail', lg.status === 200 && !!code && wrong.status === 401 && v2.status === 200, [lg.body, wrong.body, v2.body]);
  const T = v2.body.token;
  const pme = await P('/me', { bearer: T });
  check('portal: the partner sees their name, rate and only their business lines', pme.status === 200 && pme.body.name === `Sharma Dealers ${stamp}` && pme.body.commissionPct === 10 && pme.body.workspaces.length === 1 && pme.body.workspaces[0].id === LOGO, pme.body);
  check('portal: without a token nothing opens', (await P('/me')).status === 401 && (await P('/leads', { bearer: 'x'.repeat(40) })).status === 401);

  // ── Registering leads ──
  const reg = (body) => P('/leads', { bearer: T, method: 'POST', body });
  const wrongWs = await reg({ name: 'Wrong Line', mobile: `97${stamp}01`, workspaceId: VASTU });
  check('register: only into their business lines', wrongWs.status === 400 && wrongWs.body.code === 'INVALID_WORKSPACE', wrongWs.body);
  const badMob = await reg({ name: 'Bad Mobile', mobile: '12', workspaceId: LOGO });
  check('register: mobile is checked', badMob.status === 400, badMob.body);
  const r1 = await reg({ name: `Kirti Logo ${stamp}`, mobile: `97${stamp}01`, email: `kirti${stamp}@example.com`, city: 'Indore', note: 'Wants a new logo for her cafe', workspaceId: LOGO });
  check('register: a new lead is created', r1.status === 201 && r1.body.state === 'In progress', r1.body);
  const L1 = r1.body.id;
  const lead1 = (await call(`/api/v1/leads/${L1}`, AL)).body;
  check('register: the lead carries the partner source and goes to the channel manager', lead1.source === 'partner' && lead1.owner?.id === NEHA, [lead1.source, lead1.owner]);
  const dupLead = await reg({ name: 'Kirti Again', mobile: `97${stamp}01`, workspaceId: LOGO });
  check('register: a customer already being handled is refused', dupLead.status === 400 && dupLead.body.code === 'ALREADY_REGISTERED', dupLead.body);
  const seeded = await reg({ name: 'Sunrise', mobile: '9876500010', workspaceId: LOGO });
  check('register: also when the team already has them', seeded.body.code === 'ALREADY_REGISTERED', seeded.body);
  const r2 = await reg({ name: `Mohan Logo ${stamp}`, mobile: `97${stamp}02`, workspaceId: LOGO });
  const L2 = r2.body.id;
  const plist = (await P('/leads', { bearer: T })).body;
  check('portal: the partner sees only their leads, mobiles partly hidden', plist.length === 2 && plist.every((l) => l.mobile.startsWith('••••')) && plist.some((l) => l.id === L1), plist);

  // ── Commission ──
  await call(`/api/v1/leads/${L1}/fields`, { ...AL, method: 'PATCH', body: { customFields: { budget: 40000 } } });
  const won = await call(`/api/v1/leads/${L1}/stage`, { ...AL, method: 'PATCH', body: { stageId: WON } });
  const comm1 = (await call(`/api/v1/partners/commissions?partnerId=${PID}`, A)).body;
  check('commission: a won lead makes a pending commission (10% of ₹40,000 + ₹500)', won.status === 200 && comm1.length === 1 && comm1[0].basePaise === 4000000 && comm1[0].amountPaise === 450000 && comm1[0].status === 'pending' && comm1[0].leadName === `Kirti Logo ${stamp}`, [won.body?.code, comm1]);
  const C1 = comm1[0].id;
  const nNeha = (await call('/api/v1/notifications', { token: manager, workspace: LOGO })).body.items;
  check('commission: the channel manager is told', nNeha.some((n) => n.title === `Commission to approve for Sharma Dealers ${stamp}`), nNeha.slice(0, 3).map((n) => n.title));
  const pl2 = (await P('/leads', { bearer: T })).body.find((l) => l.id === L1);
  check('portal: the partner sees Won and the commission', pl2.state === 'Won' && pl2.commission.amountPaise === 450000 && pl2.commission.status === 'pending', pl2);
  const decide = (id, body, who = A) => call(`/api/v1/partners/commissions/${id}/status`, { ...who, method: 'POST', body });
  check('commission: a manager cannot approve', (await decide(C1, { status: 'approved' }, { token: manager, workspace: LOGO })).status === 403);
  check('commission: cannot be paid before approval', (await decide(C1, { status: 'paid', paidRef: 'UTR1' })).body.code === 'INVALID_MOVE');
  const ap = await decide(C1, { status: 'approved', note: 'Checked invoice' });
  const noRef = await decide(C1, { status: 'paid' });
  const paid = await decide(C1, { status: 'paid', paidRef: `UTR${stamp}` });
  check('commission: approve, then pay with a reference', ap.body.status === 'approved' && noRef.body.code === 'PAID_REF_REQUIRED' && paid.body.status === 'paid' && !!paid.body.paidAt, [ap.body, noRef.body, paid.body]);
  check('commission: paid is final', (await decide(C1, { status: 'cancelled' })).body.code === 'INVALID_MOVE');
  const pc = (await P('/commissions', { bearer: T })).body;
  const pm = (await P('/me', { bearer: T })).body;
  check('portal: the partner sees the payment and its reference', pc[0].status === 'paid' && pc[0].paidRef === `UTR${stamp}` && pm.commission.paidPaise === 450000, [pc, pm.commission]);

  // Second won lead, then cancelled
  await call(`/api/v1/leads/${L2}/stage`, { ...AL, method: 'PATCH', body: { stageId: WON } });
  const c2 = (await call(`/api/v1/partners/commissions?partnerId=${PID}&status=pending`, A)).body;
  check('commission: with no deal value only the fixed part is due', c2.length === 1 && c2[0].amountPaise === 50000, c2);
  const cancel = await decide(c2[0].id, { status: 'cancelled', note: 'Customer refunded' });
  check('commission: can be cancelled with a note', cancel.body.status === 'cancelled' && cancel.body.note === 'Customer refunded', cancel.body);

  // ── Linking a lead by hand ──
  const teamLead = (await call('/api/v1/leads', { ...AL, method: 'POST', body: { name: `Walk In ${stamp}`, mobile: `97${stamp}03`, customFields: { services: ['Logo'], budget: 10000 } } })).body;
  const TL = teamLead.id ?? teamLead.lead?.id;
  check('link: an RM cannot link partners', (await call(`/api/v1/partners/lead/${TL}`, { token: manager, workspace: LOGO, method: 'POST', body: { partnerId: p2.id } })).status === 403);
  const lk = await call(`/api/v1/partners/lead/${TL}`, { ...AL, method: 'POST', body: { partnerId: p2.id } });
  const fl = (await call(`/api/v1/partners/lead/${TL}`, AL)).body;
  check('link: admin links a referral partner; the lead page shows it', lk.status === 200 && fl.partner?.id === p2.id && fl.canLink === true && fl.options.length >= 2, fl);
  await call(`/api/v1/leads/${TL}/stage`, { ...AL, method: 'PATCH', body: { stageId: WON } });
  const c3 = (await call(`/api/v1/partners/commissions?partnerId=${p2.id}`, A)).body;
  check('link: their won lead earns the fixed referral fee', c3.length === 1 && c3[0].amountPaise === 100000, c3);
  await call(`/api/v1/partners/lead/${TL}`, { ...AL, method: 'POST', body: { partnerId: null } });
  const c3b = (await call(`/api/v1/partners/commissions?partnerId=${p2.id}`, A)).body;
  check('link: removing the partner cancels a pending commission', c3b[0].status === 'cancelled', c3b);
  check('link: a paid commission locks the partner on its lead', (await call(`/api/v1/partners/lead/${L1}`, { ...AL, method: 'POST', body: { partnerId: null } })).body.code === 'COMMISSION_DECIDED');

  // ── Report ──
  const rep = (await call('/api/v1/partners/report', A)).body;
  const row = rep.rows.find((r) => r.id === PID);
  check('report: per partner leads, won, conversion, deal value and commission', row?.leads === 2 && row.won === 2 && row.conversionPct === 100 && row.dealPaise === 4000000 && row.commissionPaise === 450000 && row.paidPaise === 450000, row);
  check('report: by kind and share of all leads', rep.byKind.some((k) => k.kind === 'dealer' && k.leads >= 2) && rep.totals.allLeads > rep.totals.leads && rep.totals.sharePct > 0, [rep.byKind, rep.totals]);
  const repV = (await call('/api/v1/partners/report', { token: manager, workspace: VASTU })).body;
  check('report: a Vastu manager sees no Logo partner leads', !repV.rows.some((r) => r.id === PID), repV.rows);
  const list = (await call('/api/v1/partners', A)).body;
  const lp = list.partners.find((p) => p.id === PID);
  check('list: counts and money per partner, portal address', lp.leads === 2 && lp.paidPaise === 450000 && list.portalUrl.endsWith('/partner/mycompany') && list.canManage, lp);
  const detail = (await call(`/api/v1/partners/${PID}`, AL)).body;
  check('detail: their leads with stages and commissions', detail.leads.length === 2 && detail.leads.every((l) => l.isWon) && detail.commissions.length === 2 && !!detail.lastSeenAt, detail.leads);

  // ── Pause, audit, isolation ──
  await call(`/api/v1/partners/${PID}`, { ...A, method: 'PATCH', body: { status: 'paused' } });
  check('pause: a paused partner is signed out and cannot sign in', (await P('/me', { bearer: T })).status === 401 && (await P('/login', { method: 'POST', body: { email: pemail } })).status === 200);
  check('isolation: another organization sees none of it', !(await call('/api/v1/partners', { tenant: 'abc', token: abc })).body.partners.some((p) => p.id === PID));
  check('isolation: the partner portal of another organization does not know them', (await call('/partner/v1/abc/me', { tenant: null, bearer: T })).status === 401);
  check('auditor: can read the report but not change', (await call('/api/v1/partners/report', { token: auditor })).status === 200 && (await call(`/api/v1/partners/${PID}`, { token: auditor, method: 'PATCH', body: { status: 'active' } })).status === 403);
  const logs = (await call('/api/v1/audit-logs?take=100', A)).body;
  const items = Array.isArray(logs) ? logs : logs.items ?? [];
  check('audit: partner work is logged', ['partner.created', 'partner.invited', 'partner.signed_in', 'partner.lead_registered', 'partner_commission.paid'].every((a) => items.some((l) => l.action === a)), items.slice(0, 10).map((l) => l.action));
  const chain = (await call('/api/v1/audit-logs/verify', A)).body;
  check('audit: the chain still verifies', chain.valid === true, chain);
} catch (e) {
  console.error(e);
  failures++;
}
console.log(failures ? `\n${failures} check(s) failed` : '\nAll partner checks passed');
process.exit(failures ? 1 : 0);
