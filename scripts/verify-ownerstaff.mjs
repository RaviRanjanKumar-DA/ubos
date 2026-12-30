// End-to-end checks for slice 8.36: people and roles of the Platform Console. Each person sees and does only what their
// role allows, checked by the server on every route; nobody gives more than they have; owners are only for owners.
// Usage: yarn verify:ownerstaff   (freshly seeded API; Mailpit on :8025)
import { totp } from './lib/totp.mjs';

const API = process.env.API_URL ?? 'http://localhost:4000';
const MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
const OWN = 'Console@2026own';
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 400)}` : ''}`);
  if (!cond) failures++;
}
async function call(token, path, method = 'GET', body, headers = {}) {
  const res = await fetch(`${API}/platform/v1${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, code: json?.code, body: json };
}
const login = (email, password, code) => call(null, '/auth/login', 'POST', { email, password, ...(code ? { code } : {}) });
const stamp = Date.now().toString(36);
const mail = (n) => `${n}-${stamp}@team.local`;

const owner = (await login('owner@ubos.local', PASSWORD)).body.accessToken;
const as = (token) => (path, method, body) => call(token, path, method, body);
const O = as(owner);
const add = (by, name, role, more = {}) => by('/staff', 'POST', { name, email: mail(name.toLowerCase().replace(/\W/g, '')), role, twoFactorRequired: false, currentPassword: PASSWORD, ...more });
/** Adds a person, signs in with the first password and chooses an own one. */
async function hire(by, name, role, currentPassword = PASSWORD) {
  const made = await add(by, name, role, { currentPassword }), email = mail(name.toLowerCase().replace(/\W/g, ''));
  const first = (await login(email, made.body.password)).body.accessToken;
  await call(first, '/me/password', 'POST', { currentPassword: made.body.password, newPassword: OWN });
  return { id: made.body.id, email, token: first, do: as(first) };
}

// ── Every console route names what it needs (a new one that forgets would open for owners and administrators only) ──
const { expressRoutes } = await import('../apps/api/dist/routes.js');
const bare = [], named = [];
for (const g of expressRoutes.filter((x) => x.prefix.startsWith('platform/v1'))) {
  const note = (method) => (path, opts) => { const rules = { ...g.rules, ...opts }; (rules.console ? named : bare).push(`${method} ${g.prefix}/${path}`); };
  g.define(Object.fromEntries(['get', 'post', 'put', 'patch', 'delete', 'all'].map((m) => [m, note(m)])), {});
}
check(`all ${named.length} console routes name a permission, only sign-in and refresh do not`, named.length > 80 && bare.sort().join() === 'post platform/v1/auth/login,post platform/v1/auth/refresh', bare);

// ── The owner before anything changes ──
const me = (await O('/auth/me')).body;
check('an existing owner keeps everything and has nothing to set up', me.permissions.includes('staff.manage') && me.permissions.includes('keys.manage') && me.setup === null && me.roleName === 'Owner', me);
const team = (await O('/staff')).body;
check('the team page lists the owner and the ready-made roles', team.people.length >= 1 && team.people.some((p) => p.isMe && !p.canChange) && team.roles.filter((r) => r.ready).length === 6, team.roles);
check('no password or secret is in the list', !/passwordHash|totpSecret|\$2[aby]\$/.test(JSON.stringify(team)));

// ── Adding a person ──
check('adding needs your own password', (await add(O, 'Nopass', 'sales', { currentPassword: undefined })).code === 'WRONG_PASSWORD');
check('a role that does not exist is refused', (await add(O, 'Norole', 'boss')).code === 'ROLE_NOT_FOUND');
const made = await add(O, 'Asha Sales', 'sales', { twoFactorRequired: true });
const asha = { id: made.body.id, email: mail('ashasales') };
check('a new person gets a first password, shown once', made.status === 201 && /^[a-z2-9]{4}(-[a-z2-9]{4}){3}$/.test(made.body.password), made);
check('the same email cannot be added twice', (await add(O, 'Asha Sales', 'support')).code === 'EMAIL_TAKEN');
let letter = null;
for (let i = 0; i < 20 && !letter; i++) { letter = ((await (await fetch(`${MAILPIT}/api/v1/messages?limit=100`)).json()).messages ?? []).find((m) => m.To?.some((t) => t.Address === asha.email)); if (!letter) await new Promise((r) => setTimeout(r, 200)); }
const text = letter ? (await (await fetch(`${MAILPIT}/api/v1/message/${letter.ID}`)).json()).Text : '';
check('they get a mail with the address, never with the password', /console/.test(text) && !text.includes(made.body.password), text);

// ── First sign-in: own password, then two-factor, then the console ──
const in1 = (await login(asha.email, made.body.password)).body.accessToken;
const A = as(in1);
check('before choosing a password nothing opens', (await A('/sales-leads')).code === 'PASSWORD_CHANGE_REQUIRED' && (await A('/auth/me')).body.setup === 'password');
check('the own password is set', (await A('/me/password', 'POST', { currentPassword: made.body.password, newPassword: OWN })).status === 200);
check('then two-factor is still a must', (await A('/sales-leads')).code === 'MFA_SETUP_REQUIRED' && (await A('/auth/me')).body.setup === '2fa');
const secret = (await A('/me/2fa/setup', 'POST', { currentPassword: OWN })).body.secret;
check('with two-factor on, the console opens', (await A('/me/2fa/enable', 'POST', { code: totp(secret) })).status === 200 && (await A('/sales-leads')).status === 200);
check('two-factor cannot be turned off while it is a must', (await A('/me/2fa/disable', 'POST', { currentPassword: OWN, code: totp(secret) })).code === 'MFA_REQUIRED');
check('the first password no longer works', (await login(asha.email, made.body.password)).status === 401);

// ── What each role opens: every page's list, for every ready-made role ──
const DOORS = {
  '/dashboard': 'dashboard.view', '/metrics': 'dashboard.view', '/site-stats': 'visitors.view', '/tenants': 'customers.view', '/licences': 'licences.view', '/usage': 'usage.view', '/sales-leads': 'leads.view', '/sales-inbox': 'leads.view',
  '/orders': 'billing.view', '/invoices': 'billing.view', '/offers': 'offers.view', '/setup-partners': 'partners.view', '/setup-partners/orders': 'partners.view', '/module-prices': 'pricing.view', '/site-features': 'website.view',
  '/apps': 'apps.view', '/site-domains': 'domains.view', '/selfhost': 'selfhost.view', '/security': 'security.view', '/settings': 'settings.view', '/push': 'settings.view', '/calling': 'settings.view', '/payments/gateways': 'gateway.view',
  '/keys': 'keys.view', '/staff': 'staff.view', '/staff/activity': 'staff.view',
};
const ALSO = { '/tenants': 'offers.view', '/module-prices': 'licences.view' };
const people = { sales: { ...asha, token: in1, do: A } };
for (const [role, name] of [['support', 'Sam Support'], ['finance', 'Farah Finance'], ['tech', 'Tariq Tech'], ['admin', 'Anil Admin']]) people[role] = await hire(O, name, role);
for (const [role, p] of Object.entries(people)) {
  const perms = (await p.do('/auth/me')).body.permissions;
  const wrong = [];
  await Promise.all(Object.entries(DOORS).map(async ([path, need]) => {
    const r = await p.do(path), open = perms.includes(need) || perms.includes(ALSO[path]);
    if (open ? r.status !== 200 : r.code !== 'PERMISSION_DENIED') wrong.push([path, open, r.status, r.code]);
  }));
  check(`${role}: opens exactly the pages of the role`, perms.length > 0 && !wrong.length, wrong);
}

// ── Seeing is not changing: every changing route is closed without its permission, whatever the body ──
const tenants = (await O('/tenants')).body, { id: abc, status: before } = tenants.find((t) => t.slug === 'abc');
const id = '00000000-0000-4000-8000-000000000000';
const WRITES = [
  ['POST', '/tenants'], ['PATCH', `/tenants/${abc}/status`, { status: 'suspended' }], ['PATCH', `/tenants/${abc}/subscription`, { licences: 999, reason: 'test' }], ['PATCH', `/tenants/${abc}/profile`], ['PUT', `/tenants/${abc}/modules`], ['PUT', `/tenants/${abc}/calling`],
  ['POST', `/tenants/${abc}/remind`], ['POST', `/tenants/${abc}/workspaces`], ['PATCH', `/tenants/${abc}/workspaces/${id}`], ['PUT', `/tenants/${abc}/video-limit`], ['PUT', `/tenants/${abc}/files-limit`], ['PUT', '/usage/video-limit'], ['PUT', '/usage/files-limit'],
  ['POST', `/orders/${id}/mark-paid`], ['POST', '/plans'], ['PATCH', '/plans/growth'], ['POST', '/products'], ['PATCH', `/products/${id}`], ['PUT', '/module-prices'], ['POST', '/offers'], ['PUT', `/offers/${id}`], ['POST', '/billing/run'],
  ['PUT', '/settings'], ['PUT', '/settings/billing'], ['PUT', '/settings/company'], ['PUT', '/settings/reminders'], ['POST', '/reminders/digest'], ['PUT', '/push'], ['PUT', '/calling'], ['POST', '/calling/new-webhook'],
  ['PUT', '/payments/active'], ['PUT', '/payments/gateways/razorpay'], ['POST', '/payments/gateways/razorpay/test'], ['DELETE', '/payments/gateways/razorpay'], ['POST', '/keys/reencrypt'], ['POST', '/selfhost/signing-key'], ['POST', '/selfhost/licences'], ['GET', `/selfhost/licences/${id}`], ['POST', `/selfhost/licences/${id}/revoke`],
  ['PUT', '/site-features/pos'], ['POST', `/apps/${id}/approve`], ['POST', `/apps/${id}/reject`], ['POST', `/apps/${id}/suspend`], ['POST', `/apps/${id}/restore`], ['POST', `/site-domains/${id}/check`], ['POST', `/site-domains/${id}/taken-off`],
  ['POST', '/setup-partners/partners'], ['PUT', `/setup-partners/partners/${id}`], ['POST', '/setup-partners/offers'], ['PUT', `/setup-partners/offers/${id}`], ['POST', `/setup-partners/orders/${id}/commission`], ['POST', `/setup-partners/orders/${id}/refund`], ['POST', `/setup-partners/orders/${id}/cancel`],
  ['PATCH', `/sales-leads/${id}`], ['PUT', '/sales-inbox'], ['POST', '/sales-inbox/sync'], ['POST', `/security/organizations/${abc}/sign-out`, { reason: 'test' }],
  ['POST', '/staff'], ['PATCH', `/staff/${id}`], ['POST', `/staff/${id}/active`], ['POST', `/staff/${id}/reset`], ['POST', `/staff/${id}/sign-out`], ['POST', '/staff/roles'], ['PUT', `/staff/roles/${id}`], ['DELETE', `/staff/roles/${id}`],
];
const views = (await O('/staff')).body.roles.find((r) => r.id === 'admin').permissions.filter((p) => p.endsWith('.view'));
const viewer = await O('/staff/roles', 'POST', { name: `Looks only ${stamp}`, note: 'Sees all', permissions: views, currentPassword: PASSWORD });
check('the owner makes an own role', viewer.status === 201 && !!viewer.body.id, viewer);
const look = await hire(O, 'Leela Looks', viewer.body.id);
check('an own role opens what it names', (await look.do('/auth/me')).body.roleName === `Looks only ${stamp}` && (await look.do('/orders')).status === 200);
const slipped = [];
await Promise.all(WRITES.map(async ([m, path, body = {}]) => { const r = await look.do(path, m, m === 'GET' ? undefined : body); if (r.code !== 'PERMISSION_DENIED') slipped.push([m, path, r.status, r.code]); }));
check(`someone who may see everything can change nothing (${WRITES.length} routes)`, !slipped.length, slipped);
check('and nothing did change', (await O('/tenants')).body.find((t) => t.id === abc).status === before);
check('adding a company needs the licence permission too', (await people.support.do('/tenants', 'POST', {})).code === 'PERMISSION_DENIED');

// ── Money stays with those who may see it ──
const seen = (await people.support.do(`/tenants/${abc}`)).body;
check('support opens a customer without its bills', seen.id === abc && seen.billingHidden === true && !seen.orders.length && !seen.invoices.length && seen.revenuePaise === 0, seen);
check('accounts sees the bills part', (await people.finance.do(`/tenants/${abc}`)).body.billingHidden === false);
const [rich, plain] = [(await people.finance.do('/tenants')).body, (await people.support.do('/tenants')).body];
check('revenue per customer is hidden from support', plain.every((t) => t.mrrPaise === 0) && rich.length === plain.length);
const cfg = await O('/settings');
const saved = await O('/settings', 'PUT', Object.fromEntries(['signupEnabled', 'trialDays', 'trialPlanCode', 'trialLicences', 'graceDays'].map((k) => [k, cfg.body[k]])));
check('settings never carry a stored secret', saved.status === 200 && ![cfg.body, saved.body].some((b) => Object.keys(b).some((k) => /Enc$/.test(k))), saved.body);

// ── Nobody raises themselves ──
const leadRole = await O('/staff/roles', 'POST', { name: `Team lead ${stamp}`, permissions: ['staff.manage', 'leads.manage'], currentPassword: PASSWORD });
const lead = await hire(O, 'Lata Lead', leadRole.body.id);
const L = (path, method, body) => lead.do(path, method, { currentPassword: OWN, ...body });
const add2 = (name, role) => L('/staff', 'POST', { name, email: mail(name.toLowerCase()), role, twoFactorRequired: false });
check('a team lead cannot add an owner, an administrator or accounts', (await Promise.all(['owner', 'admin', 'finance'].map((r) => add2('Trick', r)))).every((r) => r.code === 'MORE_THAN_YOURS'));
check('nor make a role with more than their own', (await L('/staff/roles', 'POST', { name: `Trick ${stamp}`, permissions: ['keys.manage'] })).code === 'MORE_THAN_YOURS');
check('nor widen the role they have', (await L(`/staff/roles/${leadRole.body.id}`, 'PUT', { name: `Team lead ${stamp}`, permissions: ['staff.manage', 'leads.manage', 'billing.manage'] })).code === 'OWN_ROLE');
check('nor change their own access', (await L(`/staff/${lead.id}`, 'PATCH', { name: 'Lata', role: 'admin', twoFactorRequired: false })).code === 'OWN_ACCOUNT');
const ownerId = team.people.find((p) => p.isMe).id;
check('nor touch the owner', (await Promise.all([L(`/staff/${ownerId}/reset`, 'POST', {}), L(`/staff/${ownerId}/active`, 'POST', { isActive: false }), L(`/staff/${ownerId}/sign-out`, 'POST', {})])).every((r) => r.code === 'MORE_THAN_YOURS'));
check('an administrator cannot touch the owner either', (await people.admin.do(`/staff/${ownerId}/active`, 'POST', { isActive: false })).code === 'MORE_THAN_YOURS' && (await people.admin.do(`/staff/${asha.id}`, 'PATCH', { name: 'Asha Sales', role: 'owner', twoFactorRequired: true, currentPassword: OWN })).code === 'MORE_THAN_YOURS');
const caller = await L('/staff/roles', 'POST', { name: `Caller ${stamp}`, permissions: ['leads.view'] });
check('a team lead can add a caller with less', caller.status === 201 && (await add2('Kiran', caller.body.id)).status === 201);
check('a made-up permission is refused', (await O('/staff/roles', 'POST', { name: 'Odd', permissions: ['everything'], currentPassword: PASSWORD })).status === 400);
check('two roles cannot share a name', (await O('/staff/roles', 'POST', { name: 'accounts', permissions: ['leads.view'], currentPassword: PASSWORD })).code === 'NAME_TAKEN');

// ── Changes count at once ──
check('a changed role counts from the next click', (await O(`/staff/roles/${viewer.body.id}`, 'PUT', { name: `Looks only ${stamp}`, permissions: ['visitors.view'], currentPassword: PASSWORD })).status === 200 && (await look.do('/orders')).code === 'PERMISSION_DENIED' && (await look.do('/site-stats')).status === 200);
check('a role people have cannot be deleted', (await O(`/staff/roles/${viewer.body.id}`, 'DELETE')).code === 'ROLE_IN_USE');
check('moving a person to another role works', (await O(`/staff/${look.id}`, 'PATCH', { name: 'Leela Looks', role: 'finance', twoFactorRequired: false, currentPassword: PASSWORD })).status === 200 && (await look.do('/orders')).status === 200);
check('then the empty role can go', (await O(`/staff/roles/${viewer.body.id}`, 'DELETE')).status === 200);
const reset = await O(`/staff/${look.id}/reset`, 'POST', { currentPassword: PASSWORD });
check('a new first password signs them out and replaces the old one', reset.status === 200 && (await look.do('/auth/me')).status === 401 && (await login(look.email, OWN)).status === 401 && (await login(look.email, reset.body.password)).status === 200);
check('switching a person off ends everything at once', (await O(`/staff/${people.tech.id}/active`, 'POST', { isActive: false })).status === 200 && (await people.tech.do('/usage')).status === 401 && (await login(people.tech.email, OWN)).status === 401);
check('and on again lets them back in', (await O(`/staff/${people.tech.id}/active`, 'POST', { isActive: true })).status === 200 && (await login(people.tech.email, OWN)).status === 200);

// ── Two owners cannot switch each other off at the same moment ──
const second = await hire(O, 'Omar Owner', 'owner');
await Promise.all([O(`/staff/${second.id}/active`, 'POST', { isActive: false }), second.do(`/staff/${ownerId}/active`, 'POST', { isActive: false })]);
const left = await Promise.all([O('/auth/me'), second.do('/auth/me')]);
check('one owner always stays', left.filter((r) => r.status === 200).length === 1, left.map((r) => r.status));
if (left[0].status !== 200) await second.do(`/staff/${ownerId}/active`, 'POST', { isActive: true });
const last = as((await login('owner@ubos.local', PASSWORD)).body.accessToken);

// ── Who did what ──
const log = (await last('/staff/activity')).body, mineOnly = (await last(`/staff/activity?person=${lead.id}`)).body;
check('the list says who did what', log.some((a) => a.action === 'platform.staff_added' && a.who.length > 2) && !JSON.stringify(log).includes(made.body.password), log[0]);
check('it can be kept to one person', mineOnly.length > 0 && mineOnly.every((a) => a.who === 'Lata Lead'));
check('sales cannot read it', (await A('/staff/activity')).code === 'PERMISSION_DENIED');

console.log(failures ? `\n${failures} check(s) failed` : '\nAll owner staff checks passed');
process.exit(failures ? 1 : 0);
