// End-to-end checks for slice 8.19: the platform owner's side of the new features. Each one can be switched off for one
// licence, the console shows who uses what, and the room for class videos has a limit.
// Usage: yarn verify:ownerfeatures   (freshly seeded API)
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

const [admin, abc] = [await login('admin@mycompany.local'), await login('admin@abc.local', 'abc')];
const owner = (await call('/platform/v1/auth/login', { method: 'POST', body: { email: 'owner@ubos.local', password: PASSWORD } })).body.accessToken;
const plat = (path, method = 'GET', body) => call(`/platform/v1${path}`, { token: owner, method, body });
const tenants = (await plat('/tenants')).body, list = tenants.items ?? tenants;
const [ourId, abcId] = ['mycompany', 'abc'].map((s) => list.find((t) => t.slug === s).id);
const ws = async (token, tenant) => (await call('/api/v1/auth/me', { token, tenant })).body.workspaces[0].id;
const [ourWs, abcWs] = [await ws(admin, 'mycompany'), await ws(abc, 'abc')];
const as = (path, method = 'GET', body) => call(path, { token: abc, tenant: 'abc', workspace: abcWs, method, body });
const us = (path, method = 'GET', body) => call(path, { token: admin, workspace: ourWs, method, body });

// ── Switches ──
const DOORS = {
  'svc.website': '/api/v1/website', 'svc.surveys': '/api/v1/surveys', 'svc.memberships': '/api/v1/memberships', 'svc.checkout': '/api/v1/checkout', 'svc.loyalty': '/api/v1/loyalty', 'svc.courses': '/api/v1/courses',
  'svc.class_videos': '/api/v1/videos', 'svc.tests': '/api/v1/assessments', 'svc.batches': '/api/v1/batches', 'svc.certificates': '/api/v1/certificates/options', 'svc.affiliates': '/api/v1/affiliates/settings',
};
const keys = Object.keys(DOORS), MODULES = ['sales', 'marketing', 'support', 'finance', 'events', 'partners'];
const set = (servicesOff) => plat(`/tenants/${abcId}/modules`, 'PUT', { modules: MODULES, servicesOff });
const doors = async () => Object.fromEntries(await Promise.all(keys.map(async (k) => { const r = await as(DOORS[k]); return [k, r.body?.code === 'PLAN_UPGRADE_REQUIRED' ? 'shut' : r.status]; })));
const plans = (await plat('/plans')).body;
check('plans that had the module have the new services', plans.some((p) => { const f = p.features.map((x) => x.featureKey ?? x); return keys.every((k) => f.includes(k)); }), plans.map((p) => p.features.length));
await set([]);
const open = await doors();
check('with everything on, every feature opens', keys.every((k) => open[k] !== 'shut'), open);
await set(keys);
const shut = await doors();
check('each new feature can be switched off for one licence', keys.every((k) => shut[k] === 'shut'), shut);
const kept = await Promise.all(['/api/v1/events', '/api/v1/tickets', '/api/v1/invoices', '/api/v1/partners', '/api/v1/site-domains?kind=landing&targetId=00000000-0000-4000-8000-000000000000'].map((p) => as(p)));
check('the rest of those modules stays', kept.every((r) => r.body?.code !== 'PLAN_UPGRADE_REQUIRED'), kept.map((r) => [r.status, r.body?.code]));
const me = (await as('/api/v1/auth/me')).body;
check('the menu is told', keys.every((k) => !me.features.includes(k)) && me.features.includes('module.events'));
await set(keys.filter((k) => k !== 'svc.tests'));
const one = await doors();
check('one switch opens one feature only', one['svc.tests'] !== 'shut' && keys.filter((k) => k !== 'svc.tests').every((k) => one[k] === 'shut'), one);
const noBills = await set(['svc.invoices']);
const nb = await doors();
check('without invoices, memberships, checkout and points are off too', ['svc.memberships', 'svc.checkout', 'svc.loyalty'].every((k) => nb[k] === 'shut' && noBills.body.servicesOff.includes(k)) && nb['svc.courses'] !== 'shut', [nb, noBills.body]);
const oursToo = await Promise.all(keys.map((k) => us(DOORS[k])));
check('no other organization is touched', oursToo.every((r) => r.body?.code !== 'PLAN_UPGRADE_REQUIRED'), oursToo.map((r) => r.status));
await set([]);

// ── Usage ──
const usage = async (id) => { const r = await plat('/usage'); return { ...r.body, row: r.body.rows.find((x) => x.tenantId === id) }; };
const before = (await usage(abcId)).row;
const product = (await as('/api/v1/products', 'POST', { name: `Space Course ${Date.now()}`, mrpPaise: 100_000, gstRate: 18, accessKind: 'course', validityDays: 365 })).body;
const video = async (title, bytes, total = bytes) => {
  const v = (await as('/api/v1/videos', 'POST', { packageId: product.id, title, source: 'upload' })).body;
  const res = await fetch(`${API}/api/v1/videos/${v.id}/file`, { method: 'PUT', headers: { Authorization: `Bearer ${abc}`, 'X-Tenant': 'abc', 'X-Workspace': abcWs, 'Content-Type': 'video/mp4', 'Content-Range': `bytes 0-${bytes - 1}/${total}` }, body: Buffer.alloc(bytes, 7) });
  return { id: v.id, status: res.status, body: await res.json() };
};
const v1 = await video('Class 1', 100_000);
const u1 = await usage(abcId);
check('the console counts videos and their size', v1.status === 200 && u1.row.uses.video === before.uses.video + 1 && u1.row.videoBytes === before.videoBytes + 100_000, [v1, u1.row]);
check('and shows numbers only', Object.values(u1.row.uses).every(Number.isInteger) && !JSON.stringify(u1.rows).includes('Class 1'));
check('without a limit nothing is measured against it', u1.standardGb === null && u1.row.limitGb === null && u1.row.usedPct === null, u1.row);

// ── The limit ──
const GB = 1024 ** 3;
const everyday = (await usage(ourId)).row.uses;
check('everyday work is counted too, always as a number', ['lead', 'customer', 'call', 'invoice', 'ticket', 'employee', 'automation', 'students'].every((k) => Number.isInteger(everyday[k])) && everyday.employee + everyday.customer + everyday.lead > 0, everyday);
const std = await plat('/usage/video-limit', 'PUT', { videoLimitGb: 1 });
const over = await video('Too big', 1000, GB), fine = await video('Fits', 1000);
check('a video that does not fit is refused at its first piece', std.status === 200 && over.status === 400 && over.body.code === 'VIDEO_SPACE_FULL', over.body);
check('one that fits goes in, and the customer sees the room left', fine.status === 200 && (await as('/api/v1/videos/options')).body.space.limitGb === 1, fine.body);
await plat(`/tenants/${abcId}/video-limit`, 'PUT', { videoLimitGb: 2 });
const own = await usage(abcId), ours = (await usage(ourId)).row;
check('an organization can have its own limit', own.row.limitGb === 2 && own.row.ownGb === 2 && ours.limitGb === 1, [own.row, ours]);
check('and then the bigger video goes in', (await video('Bigger', 1000, GB)).status === 200);
await plat(`/tenants/${abcId}/video-limit`, 'PUT', { videoLimitGb: 0 });
check('0 means no limit for them', (await usage(abcId)).row.limitGb === null);
await plat(`/tenants/${abcId}/video-limit`, 'PUT', { videoLimitGb: null });
await as(`/api/v1/videos/${v1.id}/archive`, 'POST');
const arch = (await usage(abcId)).row;
check('archived videos are shown apart and do not count', arch.archivedBytes === before.archivedBytes + 100_000 && arch.videoBytes < u1.row.videoBytes + 100_000, arch);
const bad = await Promise.all([-1, 1.5, '5', 1e9].map((videoLimitGb) => plat('/usage/video-limit', 'PUT', { videoLimitGb })));
check('a senseless limit is refused', bad.every((r) => r.status === 400), bad.map((r) => r.status));
check('the dashboard counts who is nearly full', Number.isInteger((await plat('/dashboard')).body.videoFull));

// ── Who may ──
const strangers = await Promise.all([[undefined, 'mycompany'], [admin, 'mycompany'], [abc, 'abc']].flatMap(([token, tenant]) => [call('/platform/v1/usage', { token, tenant }), call('/platform/v1/usage/video-limit', { token, tenant, method: 'PUT', body: { videoLimitGb: null } }), call(`/platform/v1/tenants/${abcId}/video-limit`, { token, tenant, method: 'PUT', body: { videoLimitGb: 0 } })]));
check('only the platform owner sees or changes any of this', strangers.every((r) => r.status === 401), strangers.map((r) => r.status));
check('an unknown organization is not found', (await plat('/tenants/00000000-0000-4000-8000-000000000000/video-limit', 'PUT', { videoLimitGb: 1 })).status === 404);

await plat('/usage/video-limit', 'PUT', { videoLimitGb: null });
await plat(`/tenants/${abcId}/modules`, 'PUT', { modules: null });
console.log(failures ? `\n${failures} check(s) failed` : '\nAll owner feature checks passed');
process.exit(failures ? 1 : 0);
