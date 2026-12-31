// End-to-end checks for Website features (Platform Console): the website can read what to show without signing in,
// only the Platform Owner can change it, a change is kept and audited, and nothing else can be stored.
// Usage: yarn verify:sitefeatures   (API running, freshly seeded; DATABASE_URL set).
import { execFileSync } from 'node:child_process';

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 400)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { token, tenant, method = 'GET', body } = {}) {
  const headers = { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(tenant ? { 'X-Tenant': tenant } : {}) };
  const res = await fetch(API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}
const sql = (q) => execFileSync('psql', [process.env.DATABASE_URL, '-tAc', q], { encoding: 'utf8' }).trim();
const site = async () => (await call('/public/v1/site/features')).body.choices;

const saved = sql(`SELECT "siteFeatures" FROM "PlatformSetting" WHERE "id" = 'default'`);
sql(`UPDATE "PlatformSetting" SET "siteFeatures" = NULL WHERE "id" = 'default'`);
const token = (await call('/platform/v1/auth/login', { method: 'POST', body: { email: 'owner@ubos.local', password: PASSWORD } })).body.accessToken;
const put = (id, body, t = token) => call(`/platform/v1/site-features/${id}`, { method: 'PUT', token: t, body });

check('without a choice the website gets an empty list of changes', JSON.stringify(await site()) === '{}');
check('nobody changes it without signing in', (await put('courses', { show: false }, null)).status === 401);
const admin = (await call('/api/v1/auth/login', { method: 'POST', tenant: 'abc', body: { identifier: 'admin@abc.local', password: PASSWORD } })).body.accessToken;
const asAdmin = await put('courses', { show: false }, admin);
check('an organization admin cannot change it', !!admin && [401, 403].includes(asAdmin.status), { admin: !!admin, status: asAdmin.status });

const off = await put('courses', { show: false });
check('the owner hides a feature', off.status === 200 && off.body.choices.courses === false, off);
check('the website reads it at once', (await site()).courses === false);
await Promise.all([put('iphone-app', { show: true }), put('loyalty', { show: false })]);
const three = await site();
check('changes at the same moment are all kept', three.courses === false && three['iphone-app'] === true && three.loyalty === false, three);
await put('courses', { show: true });
check('a feature can be shown again', (await site()).courses === true);

check('a feature that does not exist is refused', (await put('nope', { show: true })).status === 404 && (await put('__proto__', { show: true })).status === 404);
check('only yes or no is taken', (await put('courses', { show: '<b>x</b>' })).status === 400);
sql(`UPDATE "PlatformSetting" SET "siteFeatures" = '{"nope": true, "courses": "x", "hr": false}' WHERE "id" = 'default'`);
check('stored leftovers never reach the website', JSON.stringify(await site()) === '{"hr":false}', await site());
const audits = Number(sql(`SELECT COUNT(*) FROM "AuditLog" WHERE "action" = 'platform.site_feature_saved'`));
check('every change is in the audit log', audits >= 4, audits);

// ── Company details on the legal pages ──
const legalBefore = sql(`SELECT "siteLegal" FROM "PlatformSetting" WHERE "id" = 'default'`);
sql(`UPDATE "PlatformSetting" SET "siteLegal" = NULL WHERE "id" = 'default'`);
const legal = async () => (await call('/public/v1/site/legal')).body.legal;
const putLegal = (body, t = token) => call('/platform/v1/site-legal', { method: 'PUT', token: t, body });
const full = { name: 'Test Traders', address: '1 Main Road, Patna 800001', email: 'legal@example.com', phone: '', city: 'Patna', grievance: 'A. Person', show: false };
check('nothing about the company is public until the owner says so', (await legal()) === null);
check('only the owner’s console reads and writes the details', (await putLegal(full, null)).status === 401 && [401, 403].includes((await putLegal(full, admin)).status) && (await call('/platform/v1/site-legal')).status === 401);
await putLegal(full);
check('saved without showing stays private', (await legal()) === null && (await call('/platform/v1/site-legal', { token })).body.saved === true);
const half = await putLegal({ ...full, grievance: ' ', show: true });
check('half-filled details cannot be shown', half.status === 400 && half.body.code === 'LEGAL_INCOMPLETE' && (await legal()) === null, half);
await putLegal({ ...full, show: true });
const shown = await legal();
check('the website reads them once they are shown', shown?.name === 'Test Traders' && !('show' in shown), shown);
check('wrong emails, phone numbers and extra fields are refused', (await putLegal({ ...full, email: 'x' })).status === 400 && (await putLegal({ ...full, phone: 'call me' })).status === 400 && (await putLegal({ ...full, siteFeatures: {} })).status === 400);
check('the change is in the audit log', Number(sql(`SELECT COUNT(*) FROM "AuditLog" WHERE "action" = 'platform.site_legal_saved'`)) >= 2);
sql(`UPDATE "PlatformSetting" SET "siteLegal" = ${legalBefore ? `'${legalBefore.replaceAll("'", "''")}'` : 'NULL'} WHERE "id" = 'default'`);

// ── Connections ──
const conn = await call('/platform/v1/connections', { token });
check('the owner sees what the server is connected to', conn.status === 200 && conn.body.items.some((c) => c.key === 'email' && ['on', 'missing'].includes(c.state)) && conn.body.items.every((c) => c.title && c.opens), conn);
check('nobody else sees it', (await call('/platform/v1/connections')).status === 401 && [401, 403].includes((await call('/platform/v1/connections', { token: admin })).status));

sql(`UPDATE "PlatformSetting" SET "siteFeatures" = ${saved ? `'${saved.replaceAll("'", "''")}'` : 'NULL'} WHERE "id" = 'default'`);
console.log(failures ? `\n${failures} check(s) failed` : '\nAll website feature checks passed');
process.exit(failures ? 1 : 0);
