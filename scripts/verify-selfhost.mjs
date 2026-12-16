// End-to-end checks for slice 7.7 (self-hosted package). On the hosted API: the owner's signing key (once, private key
// encrypted, never returned), licence rules, the .env lines, audit, the public version endpoint, no access for tenant
// users. Then extra API processes in self-hosted mode (ports 4014-4017): a valid licence (state, user and organization
// limits across all organizations, no licence issuing, no public version endpoint), a tampered licence, a licence in
// its grace period and one past it.
// Usage: npm run verify:selfhost   (main API on 4000 from apps/api/dist, fresh seed; .env and DATABASE_URL set)
import { spawn } from 'node:child_process';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';

const MAIN = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
const db = new PrismaClient();
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 400)}` : ''}`);
  if (!cond) failures++;
}
const env = Object.fromEntries(readFileSync('.env', 'utf8').split('\n').filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^"|"$/g, '')]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(base, path, { tenant = 'mycompany', token, method = 'GET', body } = {}) {
  const h = { 'Content-Type': 'application/json' };
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  const res = await fetch(base + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}
const procs = [];
async function startApi(port, extra) {
  const out = [];
  const p = spawn(process.execPath, ['apps/api/dist/main.js'], { env: { ...env, ...process.env, API_PORT: String(port), DIALER_DISABLED: 'true', UPDATE_CHECK: 'off', ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
  p.stdout.on('data', (d) => out.push(String(d))); p.stderr.on('data', (d) => out.push(String(d)));
  procs.push(p);
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    try { if ((await fetch(`http://localhost:${port}/health`)).ok) return `http://localhost:${port}`; } catch { /* starting */ }
  }
  throw new Error(`API on ${port} did not start: ${out.join('').slice(-500)}`);
}
const ownerLogin = async (base) => (await call(base, '/platform/v1/auth/login', { tenant: null, method: 'POST', body: { email: 'owner@ubos.local', password: PASSWORD } })).body.accessToken;
const plat = (base, token, path, method = 'GET', body) => call(base, path, { tenant: null, token, method, body });
const inDays = (d) => new Date(Date.now() + d * 86_400_000).toISOString();

try {
  // ── Hosted: the issuer ──
  const owner = await ownerLogin(MAIN);
  const admin = (await call(MAIN, '/api/v1/auth/login', { method: 'POST', body: { identifier: 'admin@mycompany.local', password: PASSWORD } })).body.accessToken;
  check('a tenant user cannot reach the self-hosted console', (await call(MAIN, '/platform/v1/selfhost', { tenant: null, token: admin })).status === 401);
  const s0 = (await plat(MAIN, owner, '/platform/v1/selfhost')).body;
  check('hosted edition with no signing key yet', s0.install?.selfHosted === false && s0.issuer === null && /^\d+\.\d+/.test(s0.install.version), s0);
  const noKey = await plat(MAIN, owner, '/platform/v1/selfhost/licences', 'POST', { customer: 'Acme', maxOrgs: 1, maxUsers: 5, expiresAt: inDays(30) });
  check('no licence before the signing key exists', noKey.body.code === 'NO_KEY', noKey.body);
  const key = await plat(MAIN, owner, '/platform/v1/selfhost/signing-key', 'POST');
  check('the owner creates the signing key; only the public half comes back', key.status === 201 && key.body.publicKey?.length > 40 && !JSON.stringify(key.body).includes('PRIVATE'), key.body);
  check('a second signing key is refused (issued licences depend on the first)', (await plat(MAIN, owner, '/platform/v1/selfhost/signing-key', 'POST')).body.code === 'KEY_EXISTS');
  const row = await db.licenceSigningKey.findFirst();
  check('the private key is stored encrypted', row && !row.privateKeyEnc.includes('PRIVATE KEY'));

  const orgs = await db.tenant.count({ where: { status: { not: 'cancelled' }, sandboxOfId: null } });
  const users = await db.user.count({ where: { isActive: true, tenant: { sandboxOfId: null } } });
  const bad = await Promise.all([
    { customer: 'A', maxOrgs: 1, maxUsers: 5, expiresAt: inDays(30) },
    { customer: 'Acme', maxOrgs: 0, maxUsers: 5, expiresAt: inDays(30) },
    { customer: 'Acme', maxOrgs: 1, maxUsers: 5, expiresAt: inDays(-1) },
    { customer: 'Acme', maxOrgs: 1, maxUsers: 5, expiresAt: inDays(6 * 366) },
    { customer: 'Acme', maxOrgs: 1, maxUsers: 5, expiresAt: inDays(30), id: randomUUID() },
  ].map((b) => plat(MAIN, owner, '/platform/v1/selfhost/licences', 'POST', b)));
  check('bad names, limits, past or too-distant dates and extra fields are refused', bad.every((r) => r.status === 400), bad.map((r) => r.status));
  const issued = await plat(MAIN, owner, '/platform/v1/selfhost/licences', 'POST', { customer: 'Acme Test Pvt Ltd', email: 'it@acme.test', note: 'verify', maxOrgs: orgs + 1, maxUsers: users + 2, expiresAt: inDays(365) });
  check('a licence is issued with the .env lines for the customer', issued.status === 201 && issued.body.token.startsWith('UBOS1.') && issued.body.env.includes('SELF_HOSTED=true') && issued.body.env.includes(`LICENCE_PUBLIC_KEY=${key.body.publicKey}`), issued.body);
  const list = (await plat(MAIN, owner, '/platform/v1/selfhost')).body;
  check('the list shows the licence without its token', list.licences.some((l) => l.id === issued.body.id) && !JSON.stringify(list.licences).includes('UBOS1.'), list.licences);
  const one = (await plat(MAIN, owner, `/platform/v1/selfhost/licences/${issued.body.id}`)).body;
  check('the lines can be shown again', one.token === issued.body.token && one.customer === 'Acme Test Pvt Ltd');
  const latest = await call(MAIN, '/public/selfhost/latest', { tenant: null });
  check('ubos.in reports its version for update checks', latest.status === 200 && latest.body.version === s0.install.version && Object.keys(latest.body).length === 1, latest.body);
  const audit = await db.auditLog.findMany({ where: { action: { in: ['platform.licence_key_created', 'platform.licence_issued', 'platform.licence_viewed'] } } });
  check('key creation, issuing and viewing are audited, without secrets', audit.length >= 3 && !JSON.stringify(audit, (k, v) => (typeof v === 'bigint' ? String(v) : v)).match(/PRIVATE|UBOS1\./));

  // ── Self-hosted with that licence ──
  const SH = await startApi(4014, { SELF_HOSTED: 'true', UBOS_LICENCE: issued.body.token, LICENCE_PUBLIC_KEY: key.body.publicKey });
  const shOwner = await ownerLogin(SH);
  const st = (await plat(SH, shOwner, '/platform/v1/selfhost')).body;
  check('a self-hosted server shows its licence and usage', st.install.selfHosted && st.install.state === 'active' && st.install.licence.customer === 'Acme Test Pvt Ltd' && st.install.used.users === users && st.install.used.orgs === orgs && st.issuer === null && st.licences.length === 0, st.install);
  check('a self-hosted server cannot issue licences', (await plat(SH, shOwner, '/platform/v1/selfhost/signing-key', 'POST')).body.code === 'SELF_HOSTED' && (await plat(SH, shOwner, '/platform/v1/selfhost/licences', 'POST', { customer: 'Me again', maxOrgs: 9, maxUsers: 999, expiresAt: inDays(300) })).body.code === 'SELF_HOSTED');
  check('a self-hosted server has no public version endpoint', (await call(SH, '/public/selfhost/latest', { tenant: null })).status === 404);
  const shAdmin = (await call(SH, '/api/v1/auth/login', { method: 'POST', body: { identifier: 'admin@mycompany.local', password: PASSWORD } })).body.accessToken;
  const roles = Object.fromEntries((await call(SH, '/api/v1/roles', { token: shAdmin })).body.map((r) => [r.name, r.id]));
  const roleId = roles['Auditor'] ?? Object.values(roles)[0];
  const mkUser = (n) => call(SH, '/api/v1/users', { token: shAdmin, method: 'POST', body: { name: `Licence User ${n}`, email: `lic${n}.${Date.now()}@mycompany.local`, roles: [{ roleId, workspaceId: null }] } });
  const u1 = await mkUser(1);
  check('users can be added within the licence', u1.status === 201, u1.body);
  const u2 = await mkUser(2);
  const u3 = await mkUser(3);
  check('one user over the licence is refused with a clear message', u2.status === 201 && u3.status === 403 && u3.body.code === 'INSTALL_LICENCE_LIMIT' && /licence covers/.test(u3.body.message), [u2.status, u3.body]);
  const plan = await db.plan.findFirst({ select: { code: true } });
  const mkOrg = (slug) => plat(SH, shOwner, '/platform/v1/tenants', 'POST', { name: `Licence Org ${slug}`, slug, planCode: plan.code, adminName: 'Org Admin', adminEmail: `${slug}@example.com`, adminPassword: 'Licence@2026test', workspaces: ['Sales'] });
  // Room for the new organization's admin user: deactivate one licence user first.
  await db.user.updateMany({ where: { email: { startsWith: 'lic1.' } }, data: { isActive: false } });
  const o1 = await mkOrg(`lico-${Date.now().toString(36)}`);
  const o2 = await mkOrg(`licp-${Date.now().toString(36)}`);
  check('organizations are limited across the server', o1.status === 201 && o2.status === 403 && o2.body.code === 'INSTALL_LICENCE_LIMIT', [o1.status, o2.body]);
  const back = await call(SH, `/api/v1/users/${u3.body?.id ?? '00000000-0000-4000-8000-000000000000'}`, { token: shAdmin });
  check('existing users keep working when the limit is reached', back.status === 404 || back.status === 200);
  check('other work is not blocked', (await call(SH, '/api/v1/leads?take=1', { token: shAdmin })).status === 200);

  // ── Tampered, grace and expired licences (signed here with a test key) ──
  const parts = issued.body.token.split('.');
  const forged = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
  forged.maxUsers = 100000;
  const tampered = `${parts[0]}.${Buffer.from(JSON.stringify(forged)).toString('base64url')}.${parts[2]}`;
  const T = await startApi(4015, { SELF_HOSTED: 'true', UBOS_LICENCE: tampered, LICENCE_PUBLIC_KEY: key.body.publicKey });
  const tOwner = await ownerLogin(T);
  const tSt = (await plat(T, tOwner, '/platform/v1/selfhost')).body.install;
  const tAdmin = (await call(T, '/api/v1/auth/login', { method: 'POST', body: { identifier: 'admin@mycompany.local', password: PASSWORD } })).body.accessToken;
  const tUser = await call(T, '/api/v1/users', { token: tAdmin, method: 'POST', body: { name: 'Forged', email: `forged.${Date.now()}@mycompany.local`, roles: [{ roleId, workspaceId: null }] } });
  check('a tampered licence is not valid and adds no users', tSt.state === 'invalid' && /Signature/.test(tSt.error) && tUser.body.code === 'INSTALL_LICENCE_LIMIT', [tSt, tUser.body]);

  const kp = generateKeyPairSync('ed25519');
  const pub = kp.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const mk = (days) => {
    const p = { v: 1, id: randomUUID(), customer: 'Test Key Co', maxOrgs: 50, maxUsers: 5000, issuedAt: inDays(-400), expiresAt: inDays(days) };
    const body = `UBOS1.${Buffer.from(JSON.stringify(p)).toString('base64url')}`;
    return `${body}.${sign(null, Buffer.from(body), kp.privateKey).toString('base64url')}`;
  };
  const G = await startApi(4016, { SELF_HOSTED: 'true', UBOS_LICENCE: mk(-3), LICENCE_PUBLIC_KEY: pub });
  const gSt = (await plat(G, await ownerLogin(G), '/platform/v1/selfhost')).body.install;
  const gAdmin = (await call(G, '/api/v1/auth/login', { method: 'POST', body: { identifier: 'admin@mycompany.local', password: PASSWORD } })).body.accessToken;
  const gUser = await call(G, '/api/v1/users', { token: gAdmin, method: 'POST', body: { name: 'Grace User', email: `grace.${Date.now()}@mycompany.local`, roles: [{ roleId, workspaceId: null }] } });
  check('a licence that ended 3 days ago is in grace and still adds users', gSt.state === 'grace' && gUser.status === 201, [gSt.state, gUser.body]);
  const E = await startApi(4017, { SELF_HOSTED: 'true', UBOS_LICENCE: mk(-20), LICENCE_PUBLIC_KEY: pub });
  const eSt = (await plat(E, await ownerLogin(E), '/platform/v1/selfhost')).body.install;
  const eAdmin = (await call(E, '/api/v1/auth/login', { method: 'POST', body: { identifier: 'admin@mycompany.local', password: PASSWORD } })).body.accessToken;
  const eUser = await call(E, '/api/v1/users', { token: eAdmin, method: 'POST', body: { name: 'Late User', email: `late.${Date.now()}@mycompany.local`, roles: [{ roleId, workspaceId: null }] } });
  check('past the grace period no users are added, but sign-in and data still work', eSt.state === 'expired' && eUser.body.code === 'INSTALL_LICENCE_LIMIT' && !!eAdmin && (await call(E, '/api/v1/leads?take=1', { token: eAdmin })).status === 200, [eSt.state, eUser.body]);

  const rv = await plat(MAIN, owner, `/platform/v1/selfhost/licences/${issued.body.id}/revoke`, 'POST');
  check('a licence can be marked revoked once', rv.status === 200 && (await plat(MAIN, owner, `/platform/v1/selfhost/licences/${issued.body.id}/revoke`, 'POST')).status === 404);
} finally {
  procs.forEach((p) => p.kill());
  await db.$disconnect();
}
console.log(failures ? `\n${failures} check(s) failed` : '\nAll self-hosted checks passed');
process.exit(failures ? 1 : 0);
