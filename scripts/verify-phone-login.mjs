// End-to-end checks for signing in with a code on WhatsApp or SMS (phone app and web), the phone app's sign-in by
// code (any web sign-in, then a pairing code, then the device token), Google sign-in for the app (token + secret),
// and signing out from the phone. WhatsApp and the SMS gateway are simulated by a local server.
// Usage: npm run verify:phonelogin   (API running, freshly seeded; run `npm run db:seed` afterwards)

import { createServer } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
const PORT = Number(process.env.VERIFY_PHONE_PORT ?? 4597);
let failures = 0;

function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 400)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, device, method = 'GET', body } = {}) {
  const h = { 'Content-Type': 'application/json' };
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  if (device) h.Authorization = `Device ${device}`;
  const res = await fetch(API + path, { method, headers: h, redirect: 'manual', body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json, headers: res.headers };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── Stand-ins for the SMS gateway and WhatsApp ──
const sms = [];
const wa = [];
const server = createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    if (req.url.startsWith('/send')) { sms.push(Object.fromEntries(new URL(req.url, 'http://x').searchParams)); res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end('{"status":"ok","id":"m1"}'); }
    if (req.url.includes('/messages')) { wa.push(JSON.parse(raw || '{}')); res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(`{"messages":[{"id":"wamid.${wa.length}"}]}`); }
    res.writeHead(404); res.end();
  });
});
await new Promise((r) => server.listen(PORT, r));
const LOCAL = `http://localhost:${PORT}`;

const admin = (await call('/api/v1/auth/login', { method: 'POST', body: { identifier: 'admin@mycompany.local', password: PASSWORD } })).body.accessToken;
const ARJUN_MOBILE = '+919876511111';

try {
  // ── Not set up yet ──
  const m0 = await call('/api/v1/auth/methods');
  check('without templates, the login page offers no WhatsApp / SMS code', m0.status === 200 && !m0.body.methods.includes('whatsapp_code') && !m0.body.methods.includes('sms_code'), m0.body);
  const off = await call('/api/v1/auth/sms-code/request', { method: 'POST', body: { mobile: '9876511111' } });
  check('asking for an SMS code before it is switched on is refused', off.status === 403 && off.body.code === 'LOGIN_METHOD_DISABLED', off.body);

  // ── Admin sets it up ──
  await call('/api/v1/integrations/sms_dlt/setup', { token: admin, method: 'PUT', body: { values: { provider: 'Other', apiKey: 'k', senderId: 'UBOSIN', entityId: '1201159000000000001', gatewayUrl: `${LOCAL}/send?to={to}&message={text}&dlt={dlt}` }, activate: true } });
  await call('/api/v1/integrations/whatsapp/setup', { token: admin, method: 'PUT', body: { values: { phoneNumberId: 'PN1', wabaId: 'WABA', accessToken: 't', apiBase: `${LOCAL}/v21.0` }, activate: true } });
  const smsT = await call('/api/v1/outreach/templates', { token: admin, method: 'POST', body: { channel: 'sms', name: 'login_code', category: 'utility', body: '{#var#} is your UBOS sign-in code. Do not share it.', variables: ['text:code'], dltTemplateId: '1207161234567890999' } });
  const waT = await call('/api/v1/message-templates', { token: admin, method: 'POST', body: { name: 'login_code', language: 'en', category: 'authentication', body: '{{1}} is your verification code.', variables: ['text:code'] } });
  check('an Authentication WhatsApp template and a DLT SMS template can be registered', [200, 201].includes(smsT.status) && [200, 201].includes(waT.status), [smsT.body, waT.body]);
  const sec = (await call('/api/v1/settings/security', { token: admin })).body;
  check('the security page lists SMS templates that can carry a code', sec.smsTemplates?.some((t) => t.id === smsT.body.id) && !sec.smsTemplates.some((t) => t.id === waT.body.id) && sec.providers.sms === true, sec.smsTemplates);
  const { updatedAt: _u, tenantId: _t, ...cur } = sec.settings;
  const both = [...new Set([...cur.loginMethods, 'whatsapp_code', 'sms_code'])];
  const badTpl = await call('/api/v1/settings/security', { token: admin, method: 'PUT', body: { ...cur, loginMethods: both, loginSmsTemplateId: waT.body.id } });
  check('a WhatsApp template cannot be picked for SMS codes', badTpl.status === 400 && badTpl.body.code === 'INVALID_TEMPLATE', badTpl.body);
  const noTpl = await call('/api/v1/settings/security', { token: admin, method: 'PUT', body: { ...cur, loginMethods: both, loginSmsTemplateId: null } });
  check('SMS codes cannot be switched on without a template', noTpl.status === 400 && noTpl.body.code === 'SMS_NOT_CONNECTED', noTpl.body);
  const put = await call('/api/v1/settings/security', { token: admin, method: 'PUT', body: { ...cur, loginMethods: both, loginSmsTemplateId: smsT.body.id, whatsappOtpTemplate: 'login_code', whatsappOtpLanguage: 'en' } });
  check('the admin turns on codes by WhatsApp and SMS', put.status === 200 && put.body.loginSmsTemplateId === smsT.body.id, put.body);
  const m1 = await call('/api/v1/auth/methods');
  check('the login page now offers WhatsApp and SMS codes', m1.body.methods.includes('whatsapp_code') && m1.body.methods.includes('sms_code'), m1.body);

  // ── SMS code ──
  const unknown = await call('/api/v1/auth/sms-code/request', { method: 'POST', body: { mobile: '9000000009' } });
  const req1 = await call('/api/v1/auth/sms-code/request', { method: 'POST', body: { mobile: '98765 11111' } });
  await sleep(300);
  check('an unknown number gets the same answer and no SMS', unknown.status === 200 && req1.status === 200 && unknown.body.message === req1.body.message && sms.length === 1, [unknown.body, sms]);
  const code = (sms[0]?.message ?? '').match(/\d{6}/)?.[0];
  check('the SMS goes to the user’s saved mobile with the DLT template and the code', sms[0]?.to === '919876511111' && !!code && sms[0].dlt === '1207161234567890999', sms[0]);
  const cross = await call('/api/v1/auth/whatsapp-code/verify', { method: 'POST', body: { mobile: '9876511111', code } });
  check('an SMS code does not work on the WhatsApp step', cross.status === 401, cross.body);
  const wrong = await call('/api/v1/auth/sms-code/verify', { method: 'POST', body: { mobile: '9876511111', code: code === '000000' ? '111111' : '000000' } });
  const ok = await call('/api/v1/auth/sms-code/verify', { method: 'POST', body: { mobile: '+91 98765 11111', code } });
  const reuse = await call('/api/v1/auth/sms-code/verify', { method: 'POST', body: { mobile: '9876511111', code } });
  check('the right code signs in once (wrong or reused codes fail)', wrong.status === 401 && ok.status === 200 && ok.body.accessToken && ok.body.user.email === 'rm@mycompany.local' && reuse.status === 401, [wrong.status, ok.body, reuse.status]);

  // ── The phone app: sign-in, then pairing code, then device token; web session closed ──
  const pc = await call('/api/v1/devices/pair-code', { token: ok.body.accessToken, method: 'POST' });
  const pair = await call('/mobile/v1/pair', { tenant: null, method: 'POST', body: { org: 'mycompany', code: pc.body.code, deviceName: 'Arjun phone', platform: 'android', appVersion: '0.3.0' } });
  const out = await call('/api/v1/auth/logout', { token: ok.body.accessToken, method: 'POST' });
  const after = await call('/api/v1/auth/me', { token: ok.body.accessToken });
  check('the app turns the sign-in into a device token and closes the web session', pair.status === 200 && /^dev_/.test(pair.body.token) && out.status === 200 && after.status === 401, [pc.body, pair.body, out.status, after.status]);
  const sync = await call('/mobile/v1/sync', { tenant: null, device: pair.body.token });
  check('the phone works with that device token', sync.status === 200 && Array.isArray(sync.body.leads), sync.status);

  // ── WhatsApp code ──
  const reqWa = await call('/api/v1/auth/whatsapp-code/request', { method: 'POST', body: { mobile: '9876511111' } });
  await sleep(300);
  const w = wa.at(-1);
  const waCode = w?.template?.components?.[0]?.parameters?.[0]?.text;
  check('the WhatsApp code goes as the authentication template, with the copy-code button', reqWa.status === 200 && w?.to === '919876511111' && w.template.name === 'login_code' && /^\d{6}$/.test(waCode ?? '') && w.template.components[1]?.type === 'button' && w.template.components[1].parameters[0].text === waCode, w);
  const okWa = await call('/api/v1/auth/whatsapp-code/verify', { method: 'POST', body: { mobile: '9876511111', code: waCode } });
  check('the WhatsApp code signs in', okWa.status === 200 && okWa.body.accessToken, okWa.body);
  await call('/api/v1/auth/logout', { token: okWa.body.accessToken, method: 'POST' });

  // ── Sign out from the phone ──
  const un = await call('/mobile/v1/unpair', { tenant: null, device: pair.body.token, method: 'POST' });
  const dead = await call('/mobile/v1/sync', { tenant: null, device: pair.body.token });
  check('signing out on the phone revokes its token at once', un.status === 200 && dead.status === 401, [un.body, dead.status]);

  // ── Google for the app (start → app return; token redemption needs the app's secret) ──
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const start = await call(`/oauth/google/start?tenant=mycompany&app=${challenge}`, { tenant: null });
  const loc = start.headers.get('location') ?? '';
  check('Google sign-in for the app goes to Google, or back to the app with a reason when Google is not set up', start.status === 302 && (loc.startsWith('https://accounts.google.com/') || loc.startsWith('ubos://login#error=')), loc);
  const fake = await call('/mobile/v1/pair/app', { tenant: null, method: 'POST', body: { token: 'x'.repeat(40), verifier, deviceName: 'X' } });
  check('a made-up app token is refused', fake.status === 401 && fake.body.code === 'SIGN_IN_EXPIRED', fake.body);

  // ── Turning the method off ──
  await call('/api/v1/settings/security', { token: admin, method: 'PUT', body: { ...cur, loginMethods: cur.loginMethods.filter((m) => m !== 'whatsapp_code' && m !== 'sms_code') } });
  const offAgain = await call('/api/v1/auth/sms-code/request', { method: 'POST', body: { mobile: '9876511112' } });
  check('with the method switched off, codes are refused', offAgain.status === 403 && offAgain.body.code === 'LOGIN_METHOD_DISABLED', offAgain.body);
} finally {
  server.close();
}

console.log(failures ? `\n${failures} check(s) failed` : '\nAll phone sign-in checks passed');
process.exit(failures ? 1 : 0);
