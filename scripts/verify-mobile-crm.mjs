// End-to-end checks for the phone app's CRM screens: sync lists (stages, statuses, templates, permissions), lead
// search beyond my own leads, lead detail with calls, adding a lead, stage / status / remark / follow-up, messages sent
// from the phone, number matching (only customers' calls leave the phone), call history and my performance.
// Usage: yarn verify:mobilecrm   (API running, freshly seeded; run `yarn db:seed` afterwards)

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;

function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 400)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, device, workspace, method = 'GET', body } = {}) {
  const h = { 'Content-Type': 'application/json' };
  if (tenant && !device) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  if (device) h.Authorization = `Device ${device}`;
  if (workspace) h['X-Workspace'] = workspace;
  const res = await fetch(API + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}
const login = async (identifier) => (await call('/api/v1/auth/login', { method: 'POST', body: { identifier, password: PASSWORD } })).body.accessToken;
async function pairPhone(token, name) {
  const code = await call('/api/v1/devices/pair-code', { token, method: 'POST' });
  const pair = await call('/mobile/v1/pair', { tenant: null, method: 'POST', body: { org: 'mycompany', code: code.body.code, deviceName: name, platform: 'android', appVersion: '0.2.0' } });
  return pair.body.token;
}

const admin = await login('admin@mycompany.local');
const rm = await login('arjun');
const me = (await call('/api/v1/auth/me', { token: admin })).body;
const ws = Object.fromEntries(me.workspaces.map((w) => [w.name, w.id]));
const VASTU = ws['Vastu Consultation / Audit'];
const users = (await call('/api/v1/users', { token: admin })).body;
const ARJUN = users.find((u) => u.email === 'rm@mycompany.local').id;
const vastu = (await call('/api/v1/leads', { token: admin, workspace: VASTU })).body;
const arjunLead = vastu.find((l) => l.ownerId === ARJUN);
const otherLead = vastu.find((l) => l.ownerId && l.ownerId !== ARJUN);

const T = await pairPhone(rm, 'Arjun phone');
const A = await pairPhone(admin, 'Admin phone');

// ── Sync carries the CRM lists ──
const sync = await call('/mobile/v1/sync', { device: T });
const s = sync.body;
check('sync sends business lines, pipelines with stages, statuses and templates', sync.status === 200 && s.workspaces?.some((w) => w.id === VASTU) && s.pipelines?.some((p) => p.workspaceId === VASTU && p.stages.length > 1) && Array.isArray(s.options) && Array.isArray(s.templates), Object.keys(s));
check('sync says what this person may do', s.me?.id === ARJUN && typeof s.me.canUpdate === 'boolean' && Array.isArray(s.me.canCreateIn), s.me);
check('synced leads carry stage, pipeline and city', s.leads.every((l) => l.stageId && l.pipelineId && 'city' in l), s.leads[0]);

// ── Search ──
const all = await call('/mobile/v1/leads?limit=300', { device: T });
check('lead search answers within the person’s scope', all.status === 200 && Array.isArray(all.body) && all.body.some((l) => l.id === arjunLead.id), all.status);
const adminAll = await call('/mobile/v1/leads?limit=300&closed=1', { device: A });
check('an admin’s phone sees leads of other people too', adminAll.status === 200 && adminAll.body.some((l) => l.ownerId !== null && l.ownerId !== ARJUN), adminAll.body.length);
const byName = await call(`/mobile/v1/leads?q=${encodeURIComponent(arjunLead.name.slice(0, 4))}`, { device: T });
check('search by name finds the lead', byName.status === 200 && byName.body.some((l) => l.id === arjunLead.id), byName.body);
const noAuth = await call('/mobile/v1/leads', { tenant: null });
check('the CRM endpoints need the device token', noAuth.status === 401, noAuth.status);

// ── Detail ──
const det = await call(`/mobile/v1/leads/${arjunLead.id}`, { device: T });
check('lead detail has the journey, stages, follow-ups and calls', det.status === 200 && Array.isArray(det.body.activities) && det.body.pipeline.stages.length > 1 && Array.isArray(det.body.calls) && Array.isArray(det.body.followUps) && 'dialNumber' in det.body, Object.keys(det.body));
if (otherLead) {
  const outside = await call(`/mobile/v1/leads/${otherLead.id}`, { device: T });
  check('a rep cannot open a lead outside their scope', outside.status === 404 || outside.status === 403, outside.status);
}

// ── Stage, status, remark, follow-up ──
const target = det.body.pipeline.stages.find((x) => !x.isWon && !x.isLost && x.id !== det.body.stageId);
const mv = await call(`/mobile/v1/leads/${arjunLead.id}/stage`, { device: T, method: 'POST', body: { stageId: target.id } });
check('moving the stage from the phone follows the stage rules', mv.status === 200 && mv.body.stage === target.name || mv.status === 400, mv.body);
const status = s.options.find((o) => o.workspaceId === VASTU && o.kind === 'lead_status');
if (status) {
  const st = await call(`/mobile/v1/leads/${arjunLead.id}/status`, { device: T, method: 'POST', body: { status: status.value } });
  check('lead status can be set from the phone', st.status === 200, st.body);
}
const note = await call(`/mobile/v1/leads/${arjunLead.id}/notes`, { device: T, method: 'POST', body: { remark: 'Spoke on WhatsApp, sending brochure' } });
const empty = await call(`/mobile/v1/leads/${arjunLead.id}/notes`, { device: T, method: 'POST', body: { remark: '' } });
check('a remark is saved (an empty one is refused)', note.status === 200 && empty.status === 400, [note.body, empty.status]);
const due = new Date(Date.now() + 2 * 3_600_000).toISOString();
const fu = await call(`/mobile/v1/leads/${arjunLead.id}/follow-ups`, { device: T, method: 'POST', body: { dueAt: due, note: 'Call back about site visit' } });
check('a follow-up can be planned', fu.status === 200 && fu.body.id, fu.body);
const done = await call(`/mobile/v1/follow-ups/${fu.body.id}/done`, { device: T, method: 'POST', body: { outcome: 'Called' } });
check('a follow-up can be marked done', done.status === 200, done.body);
const msg = await call(`/mobile/v1/leads/${arjunLead.id}/messages`, { device: T, method: 'POST', body: { channel: 'whatsapp', text: 'Hello from UBOS', template: 'welcome' } });
check('a WhatsApp sent from the phone is logged', msg.status === 200, msg.body);
const after = await call(`/mobile/v1/leads/${arjunLead.id}`, { device: T });
check('the journey shows the remark, the follow-up and the message', after.body.activities.some((x) => x.type === 'remark' && /brochure/.test(x.remark ?? '')) && after.body.activities.some((x) => x.type === 'message' && /WhatsApp/.test(x.remark ?? '')) && after.body.followUps.some((f) => f.id === fu.body.id && f.doneAt), after.body.activities.slice(0, 5));

// ── Add a lead ──
const mobile = '98' + String(Date.now()).slice(-8);
const required = s.fields.filter((f) => f.workspaceId === VASTU && f.required);
check('sync lists the custom fields the Add lead form must ask for', Array.isArray(s.fields), s.fields);
const missing = await call('/mobile/v1/leads', { device: T, method: 'POST', body: { workspaceId: VASTU, name: 'Phone Added Lead', mobile, city: 'Patna' } });
if (required.length) check('a required custom field left empty is refused', missing.status === 400 && missing.body.code === 'INVALID_FIELDS', missing.body);
const customFields = Object.fromEntries(required.map((f) => [f.key, ['dropdown', 'multiselect'].includes(f.type) ? (f.type === 'multiselect' ? [f.options[0]] : f.options[0]) : f.type === 'number' || f.type === 'currency' ? 1 : f.type === 'checkbox' ? true : f.type === 'date' ? '2027-01-15' : 'x']));
const create = await call('/mobile/v1/leads', { device: T, method: 'POST', body: { workspaceId: VASTU, name: 'Phone Added Lead', mobile, city: 'Patna', remark: 'Walk-in enquiry', customFields } });
const canCreate = s.me.canCreateIn.includes(VASTU);
check('adding a lead follows the person’s permission in that business line', canCreate ? create.status === 200 && create.body.id : create.status === 403, [canCreate, create.status, create.body]);
const bad = await call('/mobile/v1/leads', { device: T, method: 'POST', body: { workspaceId: '00000000-0000-4000-8000-000000000000', name: 'X Y', mobile } });
check('a business line the person does not work in is refused', bad.status === 403, bad.status);

// ── Number matching: only customers' calls leave the phone ──
const known = det.body.dialNumber;
const match = await call('/mobile/v1/numbers/match', { device: T, method: 'POST', body: { numbers: [known.replace('+91', '0'), '9000000001', 'abc'] } });
check('number matching finds customers in UBOS and ignores personal numbers', match.status === 200 && match.body.matches.length === 1 && match.body.matches[0].number === known.replace('+91', '0') && match.body.matches[0].leadId, match.body);
if (otherLead) {
  const otherDet = await call(`/mobile/v1/leads/${otherLead.id}`, { device: A });
  const m2 = await call('/mobile/v1/numbers/match', { device: T, method: 'POST', body: { numbers: [otherDet.body.dialNumber] } });
  check('a customer owned by a colleague is matched too (the call lands on their lead)', m2.status === 200 && m2.body.matches[0]?.leadId === otherLead.id, m2.body);
}

// ── Call history and stats ──
const ext = `verify-crm:${Date.now()}`;
await call('/mobile/v1/calls', { device: T, method: 'POST', body: { calls: [{ externalId: ext, leadId: arjunLead.id, number: known, direction: 'outbound', startedAt: new Date(Date.now() - 60_000).toISOString(), talkSec: 95, answered: true }] } });
const hist = await call('/mobile/v1/calls?days=7', { device: T });
check('call history lists my calls with the lead name', hist.status === 200 && hist.body.some((c) => c.externalId === ext && c.name === arjunLead.name && c.talkSec === 95), hist.body.slice(0, 2));
const stats = await call('/mobile/v1/stats?range=today', { device: T });
check('my performance counts calls, connected calls and talk time', stats.status === 200 && stats.body.calls >= 1 && stats.body.connected >= 1 && stats.body.talkSec >= 95 && stats.body.byDay.length >= 1 && Array.isArray(stats.body.pipeline), stats.body);
const week = await call('/mobile/v1/stats?range=week', { device: T });
check('weekly stats work', week.status === 200 && week.body.calls >= stats.body.calls, week.body);

// ── The website's features in the app: the same menu, and one website session per phone ──
const menuA = await call('/mobile/v1/menu', { device: A });
const pagesOf = (m) => (m.body.groups ?? []).flatMap((g) => g.items.map((i) => i.href));
check('an admin’s phone gets the whole menu of the website', menuA.status === 200 && ['/app/dashboard', '/app/leads', '/app/users', '/app/reports'].every((h) => pagesOf(menuA).includes(h)) && menuA.body.organizationView === true, menuA.body);
const menuT = await call('/mobile/v1/menu', { device: T, workspace: VASTU });
check('a rep’s menu has only the pages of the role', menuT.status === 200 && menuT.body.workspaceId === VASTU && pagesOf(menuT).includes('/app/leads') && !pagesOf(menuT).includes('/app/users') && !pagesOf(menuT).includes('/app/billing'), menuT.body);
const menuX = await call('/mobile/v1/menu', { device: T, workspace: '00000000-0000-4000-8000-000000000000' });
check('a business line the person does not have is ignored', menuX.status === 200 && menuX.body.workspaceId !== '00000000-0000-4000-8000-000000000000', menuX.body.workspaceId);

const openWeb = (device) => fetch(`${API}/mobile/v1/web-session`, { method: 'POST', headers: { Authorization: `Device ${device}`, 'User-Agent': 'Mozilla/5.0 (Linux; Android 14) UBOS-Android/0.6.0' } });
const w1 = await openWeb(T);
const cookies = w1.headers.getSetCookie();
const web1 = await w1.json();
check('the phone is signed in to the website without a second login', w1.status === 200 && web1.org === 'mycompany' && cookies.some((c) => c.startsWith('ubos_at=')) && cookies.some((c) => c.startsWith('ubos_rt=')) && cookies.every((c) => /HttpOnly/i.test(c)), [w1.status, web1]);
const asMe = await call('/api/v1/auth/me', { token: web1.accessToken });
check('that session is the phone’s owner, with their own role', asMe.status === 200 && asMe.body.user.id === ARJUN, asMe.body);
const denied = await call('/api/v1/audit-logs', { token: web1.accessToken });
check('it opens nothing the role does not', denied.status === 403, denied.status);
const web2 = await (await openWeb(T)).json();
const mine = (await call('/api/v1/auth/sessions', { token: web2.accessToken })).body;
const phones = mine.filter((x) => /UBOS-Android/.test(x.userAgent));
check('opening pages again renews the one session of the phone', phones.length === 1 && phones[0].current, phones);
const noDevice = await fetch(`${API}/mobile/v1/web-session`, { method: 'POST' });
check('without a paired phone there is no session', noDevice.status === 401, noDevice.status);

await call(`/api/v1/auth/sessions/${phones[0].id}`, { token: rm, method: 'DELETE' });
const gone = await call('/api/v1/auth/me', { token: web2.accessToken });
const again = await openWeb(T);
check('signing the phone out in My Security holds: it must log in again', gone.status === 401 && again.status === 401 && (await again.json()).code === 'PHONE_SIGN_IN_AGAIN', [gone.status, again.status]);
const T2 = await pairPhone(rm, 'Arjun phone 2');
const web3 = await (await openWeb(T2)).json();
check('after logging in again the pages open', !!web3.accessToken, web3);
await call('/mobile/v1/unpair', { device: T2, method: 'POST' });
const ended = await call('/api/v1/auth/me', { token: web3.accessToken });
check('logging out of the app ends its website session at once', ended.status === 401, ended.status);

// ── Every department sees only its own work: accounts, operations and sales with the ready-made roles ──
const { ROLE_PRESETS } = await import('../packages/shared/dist/index.js').then((m) => m.default ?? m);
const stamp = Date.now().toString(36);
const roleIds = {};
for (const p of ROLE_PRESETS) roleIds[p.name] = (await call('/api/v1/roles', { token: admin, method: 'POST', body: { name: `${p.name} ${stamp}`, grants: p.grants } })).body.id;
check('every ready-made role can be saved', Object.values(roleIds).every(Boolean), roleIds);
const setRole = (id, preset) => call(`/api/v1/users/${id}/roles`, { token: admin, method: 'PUT', body: { roles: [{ roleId: roleIds[preset], workspaceId: VASTU }] } });
async function hire(preset) {
  const email = `${preset.toLowerCase().replace(/\W/g, '')}.${stamp}@mycompany.local`;
  const user = (await call('/api/v1/users', { token: admin, method: 'POST', body: { name: `${preset} person`, email, sendInvite: false, roles: [{ roleId: roleIds[preset], workspaceId: VASTU }] } })).body;
  const enter = async (password) => (await call('/api/v1/auth/login', { method: 'POST', body: { identifier: email, password } })).body.accessToken;
  await call('/api/v1/auth/password', { token: await enter(user.temporaryPassword), method: 'POST', body: { currentPassword: user.temporaryPassword, newPassword: `${PASSWORD}X1` } });
  const token = await enter(`${PASSWORD}X1`);
  return { id: user.id, token, phone: await pairPhone(token, `${preset} phone`) };
}
const look = async (p) => ({ sync: (await call('/mobile/v1/sync', { device: p.phone })).body, menu: await call('/mobile/v1/menu', { device: p.phone }), home: await call('/mobile/v1/home', { device: p.phone }) });
const cards = (x) => (x.home.body.cards ?? []).map((c) => c.id);

// Somebody moves from sales to accounts: the leads they still own must leave their phone.
const acc = await hire('Sales Executive');
const owned = await call('/mobile/v1/leads', { device: acc.phone, method: 'POST', body: { workspaceId: VASTU, name: 'Handed Over', mobile: '9876512399', customFields: { property_type: 'Home' } } });
await call(`/mobile/v1/leads/${owned.body.id}/follow-ups`, { device: acc.phone, method: 'POST', body: { dueAt: new Date(Date.now() + 3_600_000).toISOString(), note: 'Call' } });
await call('/api/v1/tasks', { token: admin, workspace: VASTU, method: 'POST', body: { title: 'Call back', leadId: owned.body.id, assigneeId: acc.id, dueAt: new Date(Date.now() + 3_600_000).toISOString() } });
await call(`/api/v1/leads/${owned.body.id}/activities`, { token: admin, workspace: VASTU, method: 'POST', body: { type: 'remark', remark: 'Please see', mentionIds: [acc.id] } });
const a0 = await look(acc);
check('while in sales the lead and its follow-up are on the phone', a0.sync.leads.some((l) => l.id === owned.body.id) && a0.sync.followUps.length === 1, [owned.status, a0.sync.leads?.length]);
await setRole(acc.id, 'Accounts');
const a1 = await look(acc);
check('accounts gets no leads, follow-ups, stages or templates', a1.sync.me?.leads === false && a1.sync.leads.length === 0 && a1.sync.followUps.length === 0 && a1.sync.pipelines.length === 0 && a1.sync.templates.length === 0, [a1.sync.me, a1.sync.leads?.length]);
check('accounts’ menu has accounts and no sales, calls or operations', ['/app/invoices', '/app/collections', '/app/expenses', '/app/pnl'].every((h) => pagesOf(a1.menu).includes(h)) && !['/app/leads', '/app/customers', '/app/calls', '/app/orders', '/app/projects', '/app/dashboard', '/app/tickets'].some((h) => pagesOf(a1.menu).includes(h)), pagesOf(a1.menu));
check('accounts’ Home shows only accounts', a1.home.status === 200 && cards(a1).join() === 'finance' && a1.home.body.cards[0].tiles.length === 4, a1.home.body);
check('the menu says which role the person has', a1.menu.body.role === `Accounts ${stamp}`, a1.menu.body.role);
check('accounts cannot open sales numbers or a lead', (await call('/mobile/v1/stats?range=today', { device: acc.phone })).status === 403 && (await call(`/mobile/v1/leads/${owned.body.id}`, { device: acc.phone })).status === 403 && (await call('/mobile/v1/leads', { device: acc.phone })).body.length === 0);
const m1 = await call('/mobile/v1/numbers/match', { device: acc.phone, method: 'POST', body: { numbers: ['9876512399'] } });
check('a customer’s number is not matched for accounts, so the call stays on the phone', m1.status === 200 && m1.body.matches.length === 0, m1.body);
// Security notices (the password was just changed) and the morning summary come whenever their jobs run, so they are left out here.
const noticesOf = (x) => x.sync.notices.filter((n) => n.type !== 'security' && n.type !== 'digest');
const typesOf = (x) => noticesOf(x).map((n) => n.type).sort().join();
check('a notice about a lead leaves the phone of accounts; a task given to them stays, without the lead', typesOf(a0) === 'mention,task' && typesOf(a1) === 'task' && !noticesOf(a1).some((n) => n.leadId || n.url) && a1.sync.tasks.length === 1 && !a1.sync.tasks[0].leadId && a1.menu.body.closed.includes('/app/leads'), [typesOf(a0), a1.sync.notices, a1.sync.tasks]);

const ops = await hire('Operations');
const o1 = await look(ops);
check('operations sees orders, stock and projects, and no sales or accounts', ['/app/orders', '/app/inventory', '/app/projects'].every((h) => pagesOf(o1.menu).includes(h)) && !['/app/leads', '/app/calls', '/app/invoices', '/app/expenses', '/app/pnl', '/app/dashboard'].some((h) => pagesOf(o1.menu).includes(h)), pagesOf(o1.menu));
check('operations has no Sales or Accounts title in the menu', o1.menu.body.groups.some((g) => g.title === 'Orders & Stock' && g.items.length === 2) && !o1.menu.body.groups.some((g) => ['sales', 'finance'].includes(g.id)), o1.menu.body.groups.map((g) => g.title));
check('operations’ Home shows orders and projects only', cards(o1).join() === 'orders,projects' && o1.sync.me.leads === false, cards(o1));

const s1 = a0;
check('a sales executive sees sales and no accounts, stock, projects or tickets', s1.sync.me.leads === true && ['/app/leads', '/app/customers', '/app/calls', '/app/orders'].every((h) => pagesOf(s1.menu).includes(h)) && !['/app/invoices', '/app/collections', '/app/inventory', '/app/projects', '/app/tickets', '/app/hr'].some((h) => pagesOf(s1.menu).includes(h)), pagesOf(s1.menu));
check('a sales executive’s Home has no other department', cards(s1).length === 0, cards(s1));
const boss = await look({ phone: A });
check('an admin’s Home shows every department', ['sales', 'finance', 'orders', 'support', 'projects', 'people'].every((c) => cards(boss).includes(c)), cards(boss));

// The admin changes the role: the app notices at the next sync.
await call(`/api/v1/roles/${roleIds.Operations}`, { token: admin, method: 'PUT', body: { name: `Operations ${stamp}`, grants: [{ key: 'project.view', scope: 'WORKSPACE' }] } });
const o2 = await look(ops);
check('taking access away changes the app at the next sync', o2.sync.me.access !== o1.sync.me.access && !pagesOf(o2.menu).includes('/app/orders') && cards(o2).join() === 'projects', [cards(o2), o1.sync.me.access, o2.sync.me.access]);

console.log(failures ? `\n${failures} check(s) failed` : '\nAll phone CRM checks passed');
process.exit(failures ? 1 : 0);
