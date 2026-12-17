// End-to-end checks: business lines (workspaces) named, added, renamed, archived and restored by the organization's
// admin and by the platform owner, within the plan's limit and never across organizations.
// Usage: yarn verify:lines   (API running, freshly seeded; run `yarn db:seed` afterwards to reset)

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;

function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 220)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant, token, workspace, method = 'GET', body } = {}) {
  const headers = { 'Content-Type': 'application/json', 'X-UBOS-CSRF': '1' };
  if (tenant) headers['X-Tenant'] = tenant;
  if (token) headers.Authorization = `Bearer ${token}`;
  if (workspace) headers['X-Workspace'] = workspace;
  const res = await fetch(API + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}
const login = async (identifier, tenant) => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier, password: PASSWORD } })).body.accessToken;

// ── The organization's admin (ABC Group, Growth plan: up to 3 business lines, has Education + Real Estate) ──
const admin = await login('admin@abc.local', 'abc');
const abc = (path, opts = {}) => call(path, { tenant: 'abc', token: admin, ...opts });
const room = await abc('/api/v1/workspaces/room');
check('the admin sees how many business lines the plan allows', room.status === 200 && room.body.used === 2 && room.body.max === 3 && room.body.full === false, room.body);

const added = await abc('/api/v1/workspaces', { method: 'POST', body: { name: '  Course  ' } });
check('the admin adds a business line with their own name (spaces trimmed)', added.status === 201 && added.body.name === 'Course', added.body);
const dup = await abc('/api/v1/workspaces', { method: 'POST', body: { name: 'course' } });
check('a second business line with the same name is refused', dup.status === 409 && dup.body.code === 'WORKSPACE_NAME_TAKEN', dup.body);
const over = await abc('/api/v1/workspaces', { method: 'POST', body: { name: 'Software' } });
check('a fourth business line is refused on a 3-line plan', over.status === 403 && over.body.code === 'PLAN_LIMIT_REACHED', over.body);

const list = (await abc('/api/v1/workspaces')).body;
const edu = list.find((w) => w.name === 'Education');
const ren = await abc(`/api/v1/workspaces/${edu.id}`, { method: 'PATCH', body: { name: 'Course and Software' } });
const me = (await abc('/api/v1/auth/me')).body;
check('the admin renames a business line and the switcher shows the new name', ren.status === 200 && me.workspaces.some((w) => w.id === edu.id && w.name === 'Course and Software'), [ren.body, me.workspaces]);
const renDup = await abc(`/api/v1/workspaces/${edu.id}`, { method: 'PATCH', body: { name: 'COURSE' } });
check('renaming to a name already used is refused', renDup.status === 409, renDup.body);
const short = await abc(`/api/v1/workspaces/${edu.id}`, { method: 'PATCH', body: { name: ' x ' } });
check('a one-letter name is refused', short.status === 400, short.body);
const hindi = await abc(`/api/v1/workspaces/${added.body.id}`, { method: 'PATCH', body: { name: 'कोर्स' } });
check('a name in Hindi is accepted', hindi.status === 200, hindi.body);

const arch = await abc(`/api/v1/workspaces/${added.body.id}`, { method: 'PATCH', body: { isArchived: true } });
const addAfter = await abc('/api/v1/workspaces', { method: 'POST', body: { name: 'सॉफ्टवेयर' } });
check('after archiving one, there is room for a new one (Hindi name gets a working slug)', arch.status === 200 && addAfter.status === 201, [arch.body, addAfter.body]);
const restore = await abc(`/api/v1/workspaces/${added.body.id}`, { method: 'PATCH', body: { isArchived: false } });
check('restoring an archived business line is refused when the plan limit is used', restore.status === 403 && restore.body.code === 'PLAN_LIMIT_REACHED', restore.body);

// ── Only organization admins can change business lines ──
const mgr = await login('manager@mycompany.local', 'mycompany');
const mgrMe = (await call('/api/v1/auth/me', { tenant: 'mycompany', token: mgr })).body;
const mgrWs = mgrMe.workspaces[0].id;
const mgrRen = await call(`/api/v1/workspaces/${mgrWs}`, { tenant: 'mycompany', token: mgr, workspace: mgrWs, method: 'PATCH', body: { name: 'Hijack' } });
const mgrAdd = await call('/api/v1/workspaces', { tenant: 'mycompany', token: mgr, workspace: mgrWs, method: 'POST', body: { name: 'Hijack' } });
check('a manager cannot rename or add business lines', mgrRen.status === 403 && mgrAdd.status === 403, [mgrRen.status, mgrAdd.status]);
const crossRen = await abc(`/api/v1/workspaces/${mgrWs}`, { method: 'PATCH', body: { name: 'Hijack' } });
check("ABC's admin cannot rename another organization's business line", crossRen.status === 404, crossRen.body);

// ── The platform owner, from the Platform Console ──
const owner = (await call('/platform/v1/auth/login', { method: 'POST', body: { email: 'owner@ubos.local', password: PASSWORD } })).body.accessToken;
const plat = (path, method = 'GET', body) => call(`/platform/v1${path}`, { token: owner, method, body });
const tenants = (await plat('/tenants')).body;
const abcId = (tenants.items ?? tenants).find((t) => t.slug === 'abc').id;
const myId = (tenants.items ?? tenants).find((t) => t.slug === 'mycompany').id;
const pl = await plat(`/tenants/${abcId}/workspaces`);
check("the owner sees an organization's business lines and its plan limit", pl.status === 200 && pl.body.max === 3 && pl.body.used === 3 && pl.body.lines.length === 4, pl.body);
const pFull = await plat(`/tenants/${abcId}/workspaces`, 'POST', { name: 'Coaching' });
check('the owner is held to the plan limit too', pFull.status === 403 && pFull.body.code === 'PLAN_LIMIT_REACHED', pFull.body);
const re = pl.body.lines.find((l) => l.name === 'Real Estate');
const pRen = await plat(`/tenants/${abcId}/workspaces/${re.id}`, 'PATCH', { name: 'Software' });
check("the owner renames an organization's business line", pRen.status === 200 && (await abc('/api/v1/workspaces')).body.some((w) => w.id === re.id && w.name === 'Software'), pRen.body);
const pArch = await plat(`/tenants/${abcId}/workspaces/${re.id}`, 'PATCH', { isArchived: true });
const pAdd = await plat(`/tenants/${abcId}/workspaces`, 'POST', { name: 'Vastu Consultation / Audit' });
check('the owner archives one and adds a ready business line (gets its template)', pArch.status === 200 && pAdd.status === 201 && (await abc('/api/v1/workspaces')).body.find((w) => w.id === pAdd.body.id)?.template === 'consulting', [pArch.body, pAdd.body]);
const pDup = await plat(`/tenants/${abcId}/workspaces`, 'POST', { name: 'software' });
check('the owner cannot add a duplicate name', pDup.status === 409, pDup.body);
const myWs = (await plat(`/tenants/${myId}/workspaces`)).body.lines[0];
const pCross = await plat(`/tenants/${abcId}/workspaces/${myWs.id}`, 'PATCH', { name: 'Mixed up' });
check("a business line id from another organization is not found under this one", pCross.status === 404, pCross.body);
const pBad = await plat('/tenants/not-a-uuid/workspaces');
check('a malformed organization id is refused', pBad.status === 400, pBad.body);
const noAuth = await call(`/platform/v1/tenants/${abcId}/workspaces`);
const tenantTok = await call(`/platform/v1/tenants/${abcId}/workspaces`, { token: admin });
check('the console routes need a platform session (a customer token is refused)', noAuth.status === 401 && tenantTok.status === 401, [noAuth.status, tenantTok.status]);
const audit = (await abc('/api/v1/audit-logs')).body;
const rows = audit.items ?? audit;
check("the owner's changes are in the organization's audit log", Array.isArray(rows) && rows.some((r) => r.actor === 'platform_user' && r.action === 'workspace.updated' && r.newValue?.by === 'platform'), Array.isArray(rows) ? rows.slice(0, 2) : audit);
const chain = await abc('/api/v1/audit-logs/verify');
check('the audit chain is still intact', chain.status === 200 && chain.body.ok !== false && chain.body.valid !== false, chain.body);

console.log(failures ? `\n${failures} check(s) failed` : '\nAll business line checks passed');
process.exit(failures ? 1 : 0);
