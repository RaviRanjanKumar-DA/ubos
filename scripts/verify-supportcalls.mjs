// End-to-end checks for Support calls (Help desk): which calls come here by themselves, putting them on tickets, sending and removing by hand,
// who sees them, the licence, and organization isolation.
// Usage: yarn verify:supportcalls   (API running, freshly seeded; run `yarn db:seed` afterwards)
const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;

function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 400)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body } = {}) {
  const h = { 'Content-Type': 'application/json' };
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  if (workspace) h['X-Workspace'] = workspace;
  const res = await fetch(API + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}
const login = async (identifier, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier, password: PASSWORD } })).body.accessToken;

const admin = await login('admin@mycompany.local');
const rm = await login('arjun');
const manager = await login('manager@mycompany.local');
const auditor = await login('auditor@mycompany.local');
const simran = await login('rm2@mycompany.local');
const abc = await login('admin@abc.local', 'abc');
const me = (await call('/api/v1/auth/me', { token: admin })).body;
const VASTU = me.workspaces.find((w) => w.name.startsWith('Vastu')).id;
const ARJUN = (await call('/api/v1/users', { token: admin })).body.find((u) => u.email === 'rm@mycompany.local').id;
const get = (p, token = manager) => call(p, { token, workspace: VASTU });
const post = (p, token, body) => call(p, { token, workspace: VASTU, method: 'POST', body: body ?? {} });

// ── Three customers: one who bought, one with nothing yet, one whose lead is still open ──
const stamp = String(Date.now()).slice(-5);
const mk = async (name, n) => {
  const mobile = `9831${stamp}${n}`;
  const id = (await post('/api/v1/leads', admin, { name, mobile, customFields: { property_type: 'Home' }, ownerId: ARJUN })).body.id;
  return { id, mobile, customerId: (await get(`/api/v1/leads/${id}`, admin)).body.customerId };
};
const buyer = await mk('Support Buyer', 1), fresh = await mk('Support Fresh', 2), other = await mk('Support Other', 3);
const stages = (await get(`/api/v1/leads/${buyer.id}`, admin)).body.pipeline.stages;
const won = await call(`/api/v1/leads/${buyer.id}/stage`, { token: admin, workspace: VASTU, method: 'PATCH', body: { stageId: stages.find((s) => s.isWon).id } });
check('setup: the buyer’s lead is won', won.status < 300, won.body);

// ── Calls from Arjun's phone ──
const code = (await post('/api/v1/devices/pair-code', rm)).body.code;
const T = (await call('/mobile/v1/pair', { tenant: null, method: 'POST', body: { org: 'mycompany', code, deviceName: 'Arjun phone', platform: 'android', appVersion: '0.7.0' } })).body.token;
let n = 0;
const ring = async (lead, x = {}) => {
  const externalId = `sup:${stamp}:${++n}`;
  const r = await fetch(`${API}/mobile/v1/calls`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Device ${T}` }, body: JSON.stringify({ calls: [{ externalId, number: lead.mobile, direction: 'inbound', startedAt: new Date(Date.now() - 600_000 + n * 1000).toISOString(), talkSec: 95, answered: true, ...x }] }) });
  if (r.status >= 300) console.log('ring', r.status, await r.text());
  return (await get(`/api/v1/calls?leadId=${lead.id}`, admin)).body.find((c) => c.direction === (x.direction ?? 'inbound') && c.talkSec === (x.talkSec ?? 95))?.id;
};
const list = async (view = 'all', token = manager) => (await get(`/api/v1/support-calls?view=${view}`, token)).body;
const has = (l, id) => l.rows.some((r) => r.id === id);

const c1 = await ring(buyer, { talkSec: 185 });
const missed = await ring(buyer, { talkSec: 0, answered: false });
const c2 = await ring(fresh);
const out = await ring(buyer, { direction: 'outbound', talkSec: 41 });
let l = await list('waiting');
check('calls in from a customer who bought come here by themselves', has(l, c1) && has(l, missed) && l.rows.find((r) => r.id === c1).customerName === 'Support Buyer', l);
check('a sales caller and a call out without a ticket do not', !has(l, c2) && !has(l, out));
check('missed calls have their own list', has(await list('missed'), missed) && !has(await list('missed'), c1));
check('the counts follow the lists', l.counts.waiting === l.rows.length && l.counts.missed >= 1 && l.counts.tickets === 0, l.counts);

// ── A new ticket from a call ──
const wrong = await post('/api/v1/tickets', manager, { customerId: other.customerId, callId: c1, subject: 'Wrong customer' });
check('a call cannot go on another customer’s ticket', wrong.status === 404, wrong.body);
const tk = await post('/api/v1/tickets', manager, { customerId: buyer.customerId, callId: c1, subject: 'Report not clear', assigneeId: ARJUN });
const d = (await get(`/api/v1/tickets/${tk.body.id}`)).body;
check('a ticket made from a call holds the call and came in by phone', tk.status === 201 && d.source === 'call' && d.calls.length === 1 && d.calls[0].id === c1 && d.calls[0].talkSec === 185, d);
check('the answered call meets the first response target, and the ticket says so', !!d.firstRespondedAt && d.messages.some((m) => m.kind === 'event' && m.body.includes('3 min 5 s')), d.messages);
check('the owner can call the customer from the ticket', (await get(`/api/v1/tickets/${tk.body.id}`, rm)).body.callLeadId === buyer.id);
check('the same call cannot make a second ticket', (await post('/api/v1/tickets', manager, { customerId: buyer.customerId, callId: c1, subject: 'Twice' })).body.code === 'ALREADY_ON_TICKET');
l = await list('all');
check('the call shows its ticket; the ticket owner’s call out now counts too', l.rows.find((r) => r.id === c1)?.ticket?.id === tk.body.id && has(l, out), l.rows.map((r) => [r.id, r.ticket?.number]));

// ── An existing ticket ──
check('the customer’s open ticket is offered', l.rows.find((r) => r.id === missed).openTickets[0]?.id === tk.body.id);
const t2 = (await post('/api/v1/tickets', admin, { customerId: other.customerId, subject: 'Other query' })).body;
check('not another customer’s ticket', (await post(`/api/v1/support-calls/${missed}/ticket`, manager, { ticketId: t2.id })).status === 404);
const [a, b] = await Promise.all([1, 2].map(() => post(`/api/v1/support-calls/${missed}/ticket`, manager, { ticketId: tk.body.id })));
check('a call goes on a ticket once, also when two people press at the same time', [a.status, b.status].sort().join() === '201,400' && (await get(`/api/v1/tickets/${tk.body.id}`)).body.calls.length === 2, [a.body, b.body]);

// ── By hand ──
check('a rep sends a caller’s query to support', (await post(`/api/v1/calls/${c2}/support`, rm)).status === 201 && has(await list('waiting'), c2));
check('“not a support call” removes it; it stays in Calls', (await post(`/api/v1/support-calls/${c2}/dismiss`, manager)).status === 201 && !has(await list('all'), c2) && (await get(`/api/v1/calls?leadId=${fresh.id}`, admin)).body.some((c) => c.id === c2));
check('a call that is not a support call cannot be worked on here', (await post('/api/v1/tickets', manager, { customerId: fresh.customerId, callId: c2, subject: 'Hidden call' })).status === 404);

// ── Who sees what ──
check('an auditor reads but changes nothing', (await get('/api/v1/support-calls?view=all', auditor)).body.canWork === false && (await post(`/api/v1/support-calls/${out}/dismiss`, auditor)).status === 403);
const s = await call('/api/v1/support-calls?view=all', { token: simran });
check('a rep of another business line sees none of these', s.status !== 200 || !s.body.rows.some((r) => [c1, missed, out].includes(r.id)), s.body);
check('nor can send them', (await call(`/api/v1/calls/${c1}/support`, { token: simran, method: 'POST', body: {} })).status >= 400);
const x = await call('/api/v1/support-calls?view=all&days=90', { tenant: 'abc', token: abc });
check('another organization sees and changes nothing', !(x.body.rows ?? []).some((r) => [c1, missed, out].includes(r.id)) && (await call(`/api/v1/support-calls/${out}/dismiss`, { tenant: 'abc', token: abc, method: 'POST', body: {} })).status >= 400 && (await call(`/api/v1/calls/${out}/support`, { tenant: 'abc', token: abc, method: 'POST', body: {} })).status === 404);

// A person with help desk rights only (the ready-made Support role): sees support calls, not the sales pages.
const role = (await call('/api/v1/roles', { token: admin, method: 'POST', body: { name: `Support ${stamp}`, grants: ['support.ticket.view', 'support.ticket.work', 'support.ticket.assign'].map((key) => ({ key, scope: 'WORKSPACE' })) } })).body.id;
const email = `support.${stamp}@example.com`;
const made = await call('/api/v1/users', { token: admin, method: 'POST', body: { name: 'Support person', email, sendInvite: false, roles: [{ roleId: role, workspaceId: VASTU }] } });
const first = made.body.temporaryPassword;
const enter = async (password) => (await call('/api/v1/auth/login', { method: 'POST', body: { identifier: email, password } })).body.accessToken;
await call('/api/v1/auth/password', { token: await enter(first), method: 'POST', body: { currentPassword: first, newPassword: `${PASSWORD}X1` } });
const sup = await enter(`${PASSWORD}X1`);
const again = await ring(buyer, { talkSec: 62 });
check('a support-only person sees support calls and raises the ticket', has(await list('waiting', sup), again) && (await post('/api/v1/tickets', sup, { customerId: buyer.customerId, callId: again, subject: 'Needs help again' })).status === 201);
check('but not the sales call log', (await get('/api/v1/calls', sup)).status === 403);
check('bad input is refused', (await get('/api/v1/support-calls?days=9999')).status === 400 && (await get('/api/v1/support-calls?view=x')).status === 400);

// ── The licence: the help desk without Follow-ups & Calling has no calls ──
const owner = (await call('/platform/v1/auth/login', { tenant: null, method: 'POST', body: { email: 'owner@ubos.local', password: PASSWORD } })).body.accessToken;
const orgs = (await call('/platform/v1/tenants', { tenant: null, token: owner })).body;
const abcId = (orgs.items ?? orgs).find((t) => t.slug === 'abc').id;
const modules = (body) => call(`/platform/v1/tenants/${abcId}/modules`, { tenant: null, token: owner, method: 'PUT', body });
const only = await modules({ modules: ['sales', 'support'], servicesOff: [], servicesOn: [] });
const ABC = { tenant: 'abc', token: abc };
check('without the calling module the page is closed, tickets stay open', only.status === 200 && (await call('/api/v1/support-calls', ABC)).body.code === 'FEATURE_DISABLED' && (await call('/api/v1/tickets', ABC)).status === 200, only.body);
await modules({ modules: null, servicesOff: [], servicesOn: [] });
check('with it, the page opens again', (await call('/api/v1/support-calls', ABC)).status === 200);

const acts = new Set(((r) => r.items ?? r)((await call('/api/v1/audit-logs', { token: admin })).body).map((r) => r.action));
check('changes are audited', ['ticket.call_added', 'call.support_removed', 'call.sent_to_support'].every((k) => acts.has(k)), [...acts]);

console.log(failures ? `\n${failures} check(s) failed` : '\nAll support call checks passed');
process.exit(failures ? 1 : 0);
