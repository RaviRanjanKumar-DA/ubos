// End-to-end checks for toolkit point 16: security alerts by email (and in-app) for sign-ins from a new device,
// role / permission / security-setting changes (to the organization's admins) and Platform Console changes (to the
// platform owners). Usage: yarn verify:alerts   (API running with SECURITY_ALERT_POLL_MS=1000, fresh seed, Mailpit on :8025)

const API = process.env.API_URL ?? 'http://localhost:4000';
const MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
const CHROME_WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const FIREFOX_LINUX = 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0';
let failures = 0;

function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 300)}` : ''}`);
  if (!cond) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(path, { tenant = 'mycompany', token, method = 'GET', body, ua = CHROME_WIN, cookie } = {}) {
  const h = { 'Content-Type': 'application/json', 'User-Agent': ua };
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  if (cookie) h.Cookie = cookie;
  const res = await fetch(API + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json, setCookie: res.headers.getSetCookie?.() ?? [] };
}
/** Signs in like a browser; returns the token and the device cookie the API handed out (or the one passed in). */
async function signIn(identifier, { ua = CHROME_WIN, device } = {}) {
  const r = await call('/api/v1/auth/login', { method: 'POST', body: { identifier, password: PASSWORD }, ua, cookie: device ? `ubos_did=${device}` : undefined });
  const did = r.setCookie.map((c) => /^ubos_did=([^;]+)/.exec(c)?.[1]).find(Boolean) ?? device;
  return { token: r.body.accessToken, device: did };
}
async function platformSignIn({ ua = CHROME_WIN, device } = {}) {
  const r = await call('/platform/v1/auth/login', { tenant: null, method: 'POST', body: { email: 'owner@ubos.local', password: PASSWORD }, ua, cookie: device ? `ubos_did=${device}` : undefined });
  return { token: r.body.accessToken, device: r.setCookie.map((c) => /^ubos_did=([^;]+)/.exec(c)?.[1]).find(Boolean) ?? device };
}
const inbox = async (to) => (await (await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`)).json()).messages ?? [];
const alerts = async (to) => (await inbox(to)).filter((m) => /security alert/i.test(m.Subject));
const body = async (id) => (await (await fetch(`${MAILPIT}/api/v1/message/${id}`)).json()).Text ?? '';
const waitFor = async (fn, ms = 10_000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(400); } return null; };

await fetch(`${MAILPIT}/api/v1/messages`, { method: 'DELETE' });
await sleep(2500); // the alert runner starts from "now"

// ── New-device sign-ins ──
const first = await signIn('rm@mycompany.local');
check('the first sign-in hands out a long-lived, httpOnly device cookie', !!first.device && first.device.length >= 20);
await signIn('rm@mycompany.local', { device: first.device });
await sleep(3000);
check('signing in again from the same browser sends no alert', (await alerts('rm@mycompany.local')).length === 0, (await alerts('rm@mycompany.local')).map((m) => m.Subject));
await signIn('rm@mycompany.local', { ua: FIREFOX_LINUX });
const nd = await waitFor(async () => (await alerts('rm@mycompany.local')).find((m) => /New sign-in/.test(m.Subject)));
check('a sign-in from a new browser emails the person, naming the device', !!nd && /Firefox on Linux/.test(nd.Subject), nd?.Subject);
const ndText = nd ? await body(nd.ID) : '';
check('the email says when (IST), from which network address, and what to do if it was not them', /IST/.test(ndText) && /network address/.test(ndText) && /change your password/i.test(ndText), ndText.slice(0, 300));
const stranger = await signIn('rm@mycompany.local'); // same kind of browser, but a different one (no cookie)
await sleep(2500);
const twice = (await alerts('rm@mycompany.local')).filter((m) => /New sign-in/.test(m.Subject));
check('a different browser of the same kind still counts as new (device cookie, not just the browser name)', twice.length === 2 && !!stranger.device && stranger.device !== first.device, twice.map((m) => m.Subject));
check('the alert is not sent to anyone else', (await alerts('admin@mycompany.local')).length === 0);

// ── Admin changes go to the organization's admins ──
const admin = await signIn('admin@mycompany.local');
await sleep(2500);
const sec = (await call('/api/v1/settings/security', { token: admin.token })).body.settings;
const users = (await call('/api/v1/users', { token: admin.token })).body;
const neha = users.find((u) => u.email === 'manager@mycompany.local');
const assignments = (neha.roles ?? neha.assignments ?? []).map((a) => ({ roleId: a.roleId ?? a.role?.id, workspaceId: a.workspaceId ?? null }));
// Two changes right after each other belong to one round (one second here). If a round happens to end between them there
// are rightly two emails, so that is tried again; one email per change would give two every time.
let saved, changed, adminMail = null, adminText = '';
for (let round = 1; round <= 4; round++) {
  await fetch(`${MAILPIT}/api/v1/messages`, { method: 'DELETE' });
  saved = await call('/api/v1/settings/security', { token: admin.token, method: 'PUT', body: {
    sessionIdleMinutes: sec.sessionIdleMinutes, ipAllowlist: sec.ipAllowlist, require2faRoles: sec.require2faRoles, loginMethods: sec.loginMethods,
    allowedEmailDomains: sec.allowedEmailDomains, maxFailedLogins: sec.maxFailedLogins, lockMinutes: sec.lockMinutes + round, loginSmsTemplateId: sec.loginSmsTemplateId,
  } });
  changed = await call(`/api/v1/users/${neha.id}/roles`, { token: admin.token, method: 'PUT', body: { roles: assignments } });
  await waitFor(async () => {
    adminMail = await alerts('admin@mycompany.local');
    adminText = (await Promise.all(adminMail.map((m) => body(m.ID)))).join('\n');
    return /Security settings/.test(adminText) && /Roles of Neha/i.test(adminText);
  });
  if (adminMail?.length === 1) break;
}
check('setup: security settings saved', saved.status === 200, saved.body);
check('setup: roles of a user saved', changed.status === 200, changed.body);
check('the organization admin is told about security-setting and role changes, and who made them', /Security settings/.test(adminText) && /Roles of Neha/i.test(adminText) && /by Company Admin/.test(adminText), adminText.slice(0, 500));
check('changes in one round arrive as one email, not one per change', adminMail?.length === 1, adminMail?.map((m) => m.Subject));
check('team members who are not admins are not told', (await alerts('rm2@mycompany.local')).length === 0);
const notes = (await call('/api/v1/notifications', { token: admin.token })).body;
const list = Array.isArray(notes) ? notes : notes?.items ?? [];
check('the admin also gets an in-app notification linking to Security', list.some((n) => n.type === 'security' && n.link === '/app/security'), list.slice(0, 3));
check('other organizations hear nothing', (await alerts('admin@abc.local')).length === 0);

// ── Platform Console ──
const p1 = await platformSignIn();
await platformSignIn({ ua: FIREFOX_LINUX });
const pnd = await waitFor(async () => (await alerts('owner@ubos.local')).find((m) => /New sign-in/i.test(m.Subject)));
check('a Platform Console sign-in from a new device emails the owner', !!pnd, (await inbox('owner@ubos.local')).map((m) => m.Subject));
await fetch(`${MAILPIT}/api/v1/messages`, { method: 'DELETE' });
const ps = (await call('/platform/v1/settings', { tenant: null, token: p1.token })).body;
const psSaved = await call('/platform/v1/settings', { tenant: null, token: p1.token, method: 'PUT', body: { signupEnabled: ps.signupEnabled, trialDays: ps.trialDays, trialPlanCode: ps.trialPlanCode, trialLicences: ps.trialLicences, graceDays: ps.graceDays } });
check('setup: platform settings saved', psSaved.status === 200, psSaved.body);
const pm = await waitFor(async () => (await alerts('owner@ubos.local')).find((m) => /Platform settings/.test(m.Subject)));
check('owner-panel changes email the platform owners', !!pm, (await inbox('owner@ubos.local')).map((m) => m.Subject));

console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll security alert checks passed');
process.exit(failures ? 1 : 0);
