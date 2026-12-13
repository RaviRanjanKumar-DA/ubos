// End-to-end checks for sign-in with a WhatsApp code (6.9). Codes go out with the organization's own WhatsApp
// Business number (authentication template), expire, work once, are limited per number, never reveal whether an
// account exists, and wait a day after an admin changes someone's mobile.
// Usage: npm run verify:walogin   (API running, seeded)
import { createServer } from 'node:http';

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
const PORT = 4594;
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 400)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, method = 'GET', body } = {}) {
  const h = { 'Content-Type': 'application/json' };
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  const res = await fetch(API + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  let json; const text = await res.text(); try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sent = [];
const server = createServer((req, res) => {
  let d = ''; req.on('data', (c) => (d += c)); req.on('end', () => {
    sent.push(JSON.parse(d || '{}'));
    res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ messages: [{ id: `wamid.code${sent.length}` }] }));
  });
});
await new Promise((r) => server.listen(PORT, r));

const admin = (await call('/api/v1/auth/login', { method: 'POST', body: { identifier: 'admin@mycompany.local', password: PASSWORD } })).body.accessToken;
const A = { token: admin };
const ARJUN = '+919876511111';
const original = (await call('/api/v1/settings/security', A)).body.settings;
const base = { sessionIdleMinutes: original.sessionIdleMinutes, ipAllowlist: original.ipAllowlist, require2faRoles: original.require2faRoles, allowedEmailDomains: original.allowedEmailDomains, maxFailedLogins: original.maxFailedLogins, lockMinutes: original.lockMinutes, loginMethods: original.loginMethods };
const lastCode = () => sent.at(-1)?.template?.components?.[0]?.parameters?.[0]?.text;
const request = (mobile, tenant = 'mycompany') => call('/api/v1/auth/whatsapp-code/request', { tenant, method: 'POST', body: { mobile } });
const verify = (mobile, code, tenant = 'mycompany') => call('/api/v1/auth/whatsapp-code/verify', { tenant, method: 'POST', body: { mobile, code } });

try {
  check('off by default: not offered on the sign-in page', !(await call('/api/v1/auth/methods')).body.methods.includes('whatsapp_code'));
  check('…and a request is refused', (await request(ARJUN)).body.code === 'LOGIN_METHOD_DISABLED');
  await call('/api/v1/integrations/whatsapp/setup', { ...A, method: 'PUT', body: { values: { phoneNumberId: 'PN1', wabaId: 'WABA', accessToken: 'meta-token-123', apiBase: `http://localhost:${PORT}/v21.0` }, activate: true } }).catch(() => null);
  const wa = await call('/api/v1/integrations/whatsapp/setup', A);
  check('WhatsApp is connected for the test', wa.status === 200, wa.body);
  check('a bad template name is refused', (await call('/api/v1/settings/security', { ...A, method: 'PUT', body: { ...base, loginMethods: [...base.loginMethods, 'whatsapp_code'], whatsappOtpTemplate: 'Bad Name!' } })).status === 400);
  const on = await call('/api/v1/settings/security', { ...A, method: 'PUT', body: { ...base, loginMethods: [...base.loginMethods, 'whatsapp_code'], whatsappOtpTemplate: 'ubos_login_code', whatsappOtpLanguage: 'en' } });
  check('the admin switches on WhatsApp codes', on.status === 200, on.body);
  check('the sign-in page offers it', (await call('/api/v1/auth/methods')).body.methods.includes('whatsapp_code'));

  const r1 = await request('+91 98765 11111');
  await sleep(300);
  check('a code is sent with the authentication template', r1.status === 200 && sent.length === 1 && sent[0].to === '919876511111' && sent[0].template?.name === 'ubos_login_code' && /^\d{6}$/.test(lastCode() ?? '') && sent[0].template.components[1]?.sub_type === 'url', sent[0]);
  const code = lastCode();
  const unknown = await request('+919000000001');
  await sleep(300);
  check('an unknown number gets the same reply, and nothing is sent', unknown.status === 200 && unknown.body.message === r1.body.message && sent.length === 1);
  check('another organization cannot use the code', (await verify(ARJUN, code, 'abc')).status >= 400);
  check('a wrong code is refused', (await verify(ARJUN, code === '000000' ? '111111' : '000000')).body.code === 'INVALID_CODE');
  const ok = await verify(ARJUN, code);
  check('the right code signs Arjun in', ok.status === 200 && !!ok.body.accessToken, ok.body);
  check('the same code cannot be used again', (await verify(ARJUN, code)).body.code === 'INVALID_CODE');

  await request(ARJUN);
  await sleep(300);
  const c2 = lastCode();
  for (let i = 0; i < 5; i++) await verify(ARJUN, String((Number(c2) + 1 + i) % 1_000_000).padStart(6, '0'));
  check('after 5 wrong tries the code stops working', (await verify(ARJUN, c2)).body.code === 'INVALID_CODE' || (await verify(ARJUN, c2)).body.code === 'ACCOUNT_LOCKED');
  await call('/api/v1/users', A).then(async (u) => { const id = (u.body.items ?? u.body).find((x) => x.mobile === ARJUN)?.id; if (id) await call(`/api/v1/users/${id}/unlock`, { ...A, method: 'POST' }); });
  await request(ARJUN);
  check('more than 3 requests a minute for one number are refused', (await request(ARJUN)).status === 429);

  // An admin changes someone's mobile: codes for the new number wait a day.
  const users = (await call('/api/v1/users', A)).body;
  const neha = (users.items ?? users).find((x) => x.email === 'manager@mycompany.local');
  const NEW = `+9190000${String(Date.now()).slice(-5)}`;
  await call(`/api/v1/users/${neha.id}`, { ...A, method: 'PATCH', body: { mobile: NEW } });
  const before = sent.length;
  check('a just-changed mobile gets the same reply…', (await request(NEW)).status === 200);
  await sleep(300);
  check('…but no code for a day', sent.length === before);

  // A person with 2FA still needs their authenticator after the WhatsApp code: checked by the shared sign-in path.
  const off = await call('/api/v1/settings/security', { ...A, method: 'PUT', body: base });
  check('switching it off removes it from the sign-in page', off.status === 200 && !(await call('/api/v1/auth/methods')).body.methods.includes('whatsapp_code'));
  check('…and codes are refused', (await verify(ARJUN, '123456')).body.code === 'LOGIN_METHOD_DISABLED');
  const audit = (await call('/api/v1/audit-logs?limit=100', A)).body;
  check('the sign-in is in the audit log as a WhatsApp code', JSON.stringify(audit).includes('whatsapp_code'));
} catch (e) {
  console.error(e);
  failures++;
} finally {
  server.close();
}
console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll WhatsApp sign-in checks passed');
process.exit(failures ? 1 : 0);
