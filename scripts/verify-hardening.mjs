// End-to-end checks that nobody gets around the rules: codes cannot be guessed by trying many at once, a phone loses
// access with its owner's password, the phone app follows the same sign-in rules as the website, API keys stop with the
// licence, and the owner's Security page (figures, signing out an organization) works and is closed to everyone else.
// Usage: yarn verify:hardening   (API running, freshly seeded; run `yarn db:seed` afterwards).
// The server allows 10 phone pairings a minute and this script makes 7: keep it away from other scripts that pair.

import { PrismaClient } from '@prisma/client';
import { totp } from './lib/totp.mjs';

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
const db = new PrismaClient();
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 400)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', auth, method = 'GET', body } = {}) {
  const h = { 'Content-Type': 'application/json' };
  if (tenant) h['X-Tenant'] = tenant;
  if (auth) h.Authorization = auth;
  const res = await fetch(API + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}
const signIn = (identifier, password = PASSWORD, tenant = 'mycompany') => call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier, password } });
const token = async (identifier, password) => `Bearer ${(await signIn(identifier, password)).body.accessToken}`;
const post = (path, auth, body = {}) => call(path, { auth, method: 'POST', body });

async function tryPair(code) {
  return call('/mobile/v1/pair', { tenant: null, method: 'POST', body: { org: 'mycompany', code, deviceName: 'Test phone', platform: 'android' } });
}
const pairCode = async (auth) => (await post('/api/v1/devices/pair-code', auth)).body.code;
const phone = async (auth) => `Device ${(await tryPair(await pairCode(auth))).body.token}`;
const mobile = (path, device, method = 'GET', body) => call(`/mobile/v1/${path}`, { tenant: null, auth: device, method, body });
const other = (code) => (code === '000000' ? '111111' : '000000');

const admin = await token('admin@mycompany.local');
const owner = `Bearer ${(await call('/platform/v1/auth/login', { tenant: null, method: 'POST', body: { email: 'owner@ubos.local', password: PASSWORD } })).body.accessToken}`;
const plat = (path, method = 'GET', body, auth = owner) => call(`/platform/v1${path}`, { tenant: null, auth, method, body });
const users = (await call('/api/v1/users', { auth: admin })).body;
const idOf = (email) => users.find((u) => u.email === email).id;
const tenants = (await plat('/tenants')).body;
const orgId = (tenants.items ?? tenants).find((t) => t.slug === 'mycompany').id;

// ── Guessing passwords, all at once ──
{
  const tries = await Promise.all(Array.from({ length: 25 }, () => signIn('auditor@mycompany.local', 'wrong-password')));
  const right = await signIn('auditor@mycompany.local');
  check('25 wrong passwords at the same moment lock the account, and the right one waits too', tries.every((t) => t.status !== 200) && right.status !== 200 && right.body.code === 'ACCOUNT_LOCKED', [right.status, right.body]);
  const known = await signIn('admin@mycompany.local', 'wrong-password'), unknown = await signIn('nobody@mycompany.local', 'wrong-password');
  check('a wrong password and an unknown person get the same answer', known.status === unknown.status && known.body.code === unknown.body.code, [known.body, unknown.body]);
}

// ── Guessing the 2FA code with a stolen password ──
{
  const rm2 = await token('rm2@mycompany.local');
  const { secret } = (await post('/api/v1/auth/2fa/setup', rm2)).body;
  const on = await post('/api/v1/auth/2fa/enable', rm2, { code: totp(secret, Date.now() - 30_000) });
  let locked = false, tries = 0;
  // Signing in again with the stolen password between guesses must not start the count again.
  for (; tries < 12 && !locked; tries++) {
    const s = await signIn('rm2@mycompany.local');
    if (s.body.code === 'ACCOUNT_LOCKED') { locked = true; break; }
    const r = await call('/api/v1/auth/2fa/verify', { method: 'POST', body: { mfaToken: s.body.mfaToken, code: other(totp(secret)) } });
    locked = r.body.code === 'ACCOUNT_LOCKED';
  }
  check('wrong 2FA codes lock the account, even with the right password in between', on.status === 200 && locked, [on.body, tries]);
}

// ── The phone app and the password ──
{
  const rm = await token('rm@mycompany.local');
  const d1 = await phone(rm);
  const before = await mobile('sync', d1);
  const NEW = 'Another@Pass2026';
  const changed = await post('/api/v1/auth/password', rm, { currentPassword: PASSWORD, newPassword: NEW });
  check('changing the password signs the phone app out', before.status === 200 && changed.status === 200 && (await mobile('sync', d1)).status === 401, [before.status, changed.body]);

  const d2 = await phone(rm);
  const sessions = (await call('/api/v1/auth/sessions', { auth: rm })).body;
  check('the phone works again after pairing', (await mobile('sync', d2)).status === 200 && Array.isArray(sessions), sessions);
  const reset = await post(`/api/v1/users/${idOf('rm@mycompany.local')}/reset-password`, admin);
  check('an admin resetting the password signs the phone out too', reset.status === 200 && (await mobile('sync', d2)).status === 401, reset.body);
}

// ── The phone app follows the organization's sign-in rules ──
{
  const boss = await token('manager@mycompany.local');
  const d = await phone(boss);
  const { updatedAt: _u, tenantId: _t, ...cur } = (await call('/api/v1/settings/security', { auth: admin })).body.settings;
  const roleName = users.find((u) => u.email === 'manager@mycompany.local').roles[0].role;
  const save = (change) => call('/api/v1/settings/security', { auth: admin, method: 'PUT', body: { ...cur, ...change } });
  const on = await save({ require2faRoles: [roleName] });
  const closed = await mobile('sync', d);
  check('a role that must use 2FA cannot read the CRM from the phone without it', on.status === 200 && closed.status === 403 && closed.body.code === 'MFA_SETUP_REQUIRED', [on.body, closed.body]);
  const made = { externalId: `hard-${Date.now()}`, number: '9811002200', direction: 'outbound', startedAt: new Date().toISOString(), talkSec: 5, answered: true };
  const sent = await mobile('calls', d, 'POST', { calls: [made] });
  check('calls already made are still taken in, so none is lost', sent.status === 200 && sent.body.results?.length === 1, sent.body);
  await save({ require2faRoles: [] });
  check('the CRM opens again when the rule is met', (await mobile('sync', d)).status === 200);

  // ── Guessing pairing codes: any try counts against every open code ──
  const code = await pairCode(boss);
  await db.pairingCode.updateMany({ where: { tenantId: orgId, usedAt: null }, data: { attempts: 18 } }); // the first 18, without waiting for the 10-a-minute limit
  await tryPair(other(code));
  await tryPair(other(code));
  const late = await tryPair(code);
  check('after 20 wrong pairing codes the open code is dead', late.status === 401, [late.status, late.body]);
}

// ── API keys ──
{
  const ws = (await call('/api/v1/auth/me', { auth: admin })).body.workspaces;
  const key = `Bearer ${(await post('/api/v1/api-keys', admin, { name: 'Checks', scopes: ['leads:read', 'leads:write', 'customers:read'] })).body.key}`;
  const small = `Bearer ${(await post('/api/v1/api-keys', admin, { name: 'One line', scopes: ['customers:read'], workspaceId: ws[1].id })).body.key}`;
  const pub = (path, auth, method, body) => call(`/public/v1/${path}`, { tenant: null, auth, method, body });
  const made = await pub('leads', key, 'POST', { name: 'Hidden Later', mobile: '9811003300', workspaceId: ws[0].id });
  const listed = async () => { const b = (await pub('leads', key)).body; return (b.items ?? b.leads ?? b).some((l) => l.id === made.body.leadId); };
  const was = await listed();
  const gone = await post('/api/v1/leads/delete', admin, { leadIds: [made.body.leadId], reason: 'Test' });
  check('a deleted lead is no longer given out to API keys', was && gone.status < 300 && !(await listed()), [made.body, was, gone.body]);
  const wide = await pub('customers?mobile=9811003300', key), narrow = await pub('customers?mobile=9811003300', small);
  const count = (r) => (r.body.items ?? r.body.customers ?? r.body).length;
  check('a key for one business line does not find customers of another', count(wide) === 1 && count(narrow) === 0, [wide.body, narrow.body]);

  const { modules } = (await plat(`/tenants/${orgId}/modules`)).body;
  const cut = await plat(`/tenants/${orgId}/modules`, 'PUT', { modules: modules.filter((m) => m !== 'automation') });
  const stopped = await pub('leads', key);
  check('without the Automation & Integrations module in the licence, old API keys stop', cut.status === 200 && stopped.status === 403 && stopped.body.code === 'PLAN_UPGRADE_REQUIRED', [cut.body, stopped.status, stopped.body]);
  await plat(`/tenants/${orgId}/modules`, 'PUT', { modules: null });
  check('and work again when the owner gives the module back', (await pub('leads', key)).status === 200);
}

// ── The owner's Security page ──
{
  const page = await plat('/security');
  check('the owner sees the server checks, organizations and events', page.status === 200 && page.body.checks.length > 3 && page.body.organizations.some((o) => o.slug === 'mycompany') && page.body.events.length > 0 && page.body.week.wrongSignIns > 0 && page.body.week.locked > 0, page.body);
  check('it never holds a password, token or key', !/passwordHash|tokenHash|refreshHash|keyHash|totpSecret|ci-access-secret|0000000000000000/.test(JSON.stringify(page.body)));
  check('a customer admin or a stranger cannot open it', (await plat('/security', 'GET', undefined, admin)).status === 401 && (await plat('/security', 'GET', undefined, null)).status === 401);
  const path = `/security/organizations/${orgId}/sign-out`;
  check('a customer admin cannot sign an organization out', (await plat(path, 'POST', { reason: 'Test' }, admin)).status === 401);
  check('a reason is needed', (await plat(path, 'POST', {})).status === 400);
  check('an unknown organization is not found', (await plat('/security/organizations/00000000-0000-0000-0000-000000000000/sign-out', 'POST', { reason: 'Test' })).status === 404 && (await plat('/security/organizations/x/sign-out', 'POST', { reason: 'Test' })).status === 404);
  const d = await phone(admin), abc = `Bearer ${(await signIn('admin@abc.local', PASSWORD, 'abc')).body.accessToken}`;
  const out = await plat(path, 'POST', { reason: 'Suspected break-in' });
  check('the owner can sign everyone of an organization out, phones too', out.status === 200 && out.body.sessions > 0 && out.body.phones > 0 && (await call('/api/v1/auth/me', { auth: admin })).status === 401 && (await mobile('sync', d)).status === 401, out.body);
  check('other organizations stay signed in', (await call('/api/v1/auth/me', { tenant: 'abc', auth: abc })).status === 200);
  check('they can sign in again, and it is in the audit log', (await signIn('admin@mycompany.local')).status === 200 && (await plat('/security')).body.events.some((e) => e.what === 'Everyone signed out by the owner'));
}

console.log(failures ? `\n${failures} check(s) failed` : '\nAll hardening checks passed');
await db.$disconnect();
process.exit(failures ? 1 : 0);
