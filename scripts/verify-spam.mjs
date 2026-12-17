// End-to-end checks for toolkit points 14 and 17: spam protection on public forms and sign-up (hidden box, minimum
// fill time, Cloudflare Turnstile through a local stand-in) and flood protection inside the app (per-person request
// and write limits, the refused-request guard).
// It starts its own API on API_SPAM_PORT (default 4010) with small limits and THROTTLE_LOCAL=true, so the normal API
// on :4000 is only used for setup. Usage: yarn verify:spam   (API built, running, freshly seeded; Mailpit on :8025)

import { spawn } from 'node:child_process';
import { createServer } from 'node:http';

const API = process.env.API_URL ?? 'http://localhost:4000';
const PORT = Number(process.env.API_SPAM_PORT ?? 4010);
const SPAM_API = `http://localhost:${PORT}`;
const CF_PORT = Number(process.env.VERIFY_TURNSTILE_PORT ?? 4596);
const MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;

function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 300)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { base = API, tenant = 'mycompany', token, workspace, method = 'GET', body } = {}) {
  const h = { 'Content-Type': 'application/json' };
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  if (workspace) h['X-Workspace'] = workspace;
  const res = await fetch(base + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const login = async (identifier, base = API) => (await call('/api/v1/auth/login', { base, method: 'POST', body: { identifier, password: PASSWORD } })).body.accessToken;
const mails = async (to) => (await (await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`)).json()).messages ?? [];

// ── Cloudflare Turnstile stand-in: token "good" passes, anything else fails ──
const seen = [];
const cf = createServer((req, res) => {
  let data = '';
  req.on('data', (c) => (data += c));
  req.on('end', () => {
    const p = new URLSearchParams(data);
    seen.push({ secret: p.get('secret'), response: p.get('response') });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: p.get('secret') === 'test-turnstile-secret' && p.get('response') === 'good' }));
  });
});
await new Promise((r) => cf.listen(CF_PORT, r));

// ── Setup on the normal API: a lead form ──
const admin = await login('admin@mycompany.local');
const me = (await call('/api/v1/auth/me', { token: admin })).body;
const VASTU = me.workspaces.find((w) => w.name === 'Vastu Consultation / Audit').id;
const form = await call('/api/v1/forms', { token: admin, workspace: VASTU, method: 'POST', body: {
  name: 'Spam check form', title: 'Spam check', fields: [{ target: 'name', label: 'Name', required: true }, { target: 'mobile', label: 'Mobile', required: true }, { target: 'remark', label: 'Message' }],
} });
check('setup: a lead form exists', form.status === 201, form.body);
const FORM = `/public/forms/mycompany/${form.body.slug}`;
const leadsNamed = async (name) => (await call(`/api/v1/leads?q=${encodeURIComponent(name)}`, { token: admin, workspace: VASTU })).body.filter((l) => l.name === name);

// ── 14: hidden box and fill time (always on, no keys needed) ──
const fast = await call(FORM, { tenant: null, method: 'POST', body: { name: 'Speedy Bot', mobile: '9810033001', _hp: '', _t: 300 } });
const filled = await call(FORM, { tenant: null, method: 'POST', body: { name: 'Box Bot', mobile: '9810033002', _hp: 'http://spam.example', _t: 9000 } });
check('a form sent too fast or with the hidden box filled looks accepted (bots learn nothing)', fast.status === 200 && filled.status === 200 && fast.body.ok && filled.body.ok, [fast.body, filled.body]);
check('…but no lead is created for either', (await leadsNamed('Speedy Bot')).length === 0 && (await leadsNamed('Box Bot')).length === 0);
const human = await call(FORM, { tenant: null, method: 'POST', body: { name: 'Real Person', mobile: '9810033003', remark: 'Please call me', _hp: '', _t: 6000 } });
const real = await leadsNamed('Real Person');
check('a person who took a few seconds gets a lead', human.status === 200 && real.length === 1, [human.body, real]);
const detail = real[0] ? (await call(`/api/v1/leads/${real[0].id}`, { token: admin, workspace: VASTU })).body : null;
check('the spam-check fields are not saved on the lead', detail && !/_hp|_t\b|_ts/.test(JSON.stringify(detail.customFields ?? {})) && !/_t=|_hp=/.test(JSON.stringify(detail)), detail?.customFields);
const plain = await call(FORM, { tenant: null, method: 'POST', body: { name: 'Old Embed', mobile: '9810033004' } });
check('an older embed that sends no spam-check fields still works', plain.status === 200 && (await leadsNamed('Old Embed')).length === 1, plain.body);

const stamp = Date.now();
const botMail = `bot-${stamp}@example.com`;
const fastCode = await call('/public/v1/signup/code', { tenant: null, method: 'POST', body: { email: botMail, _t: 200 } });
await sleep(1500);
check('sign-up: a code request sent too fast answers normally but sends no email', fastCode.status === 200 && fastCode.body.sent === true && (await mails(botMail)).length === 0, fastCode.body);

// ── A second API with small limits, local throttles on, and Turnstile through the stand-in ──
const env = {
  ...process.env, API_PORT: String(PORT), THROTTLE_LOCAL: 'true', APP_ENV: 'development',
  USER_REQ_PER_MIN: '40', USER_WRITES_PER_MIN: '5', API_REFUSED_PER_MIN: '15', API_FLOOD_PER_MIN: '1000',
  TURNSTILE_SECRET_KEY: 'test-turnstile-secret', TURNSTILE_VERIFY_URL: `http://localhost:${CF_PORT}/siteverify`,
  // This copy only answers requests: background jobs stay with the main API.
  CAMPAIGN_TICK_MS: '3600000', AUTOMATION_IDLE_MS: '3600000', DIALER_TICK_MS: '3600000', AGENT_TICK_MS: '3600000', VOICE_TICK_MS: '3600000', AGENT_SWEEP_MS: '3600000', SANDBOX_SWEEP_MS: '3600000',
};
const child = spawn(process.execPath, ['apps/api/dist/main.js'], { env, stdio: ['ignore', 'ignore', 'inherit'] });
let up = false;
for (let i = 0; i < 40 && !up; i++) { await sleep(500); up = await fetch(`${SPAM_API}/health`).then((r) => r.ok).catch(() => false); }
check('setup: the test API started', up);

try {
  // Turnstile on: lead forms check a token when one is sent; sign-up needs one.
  const noToken = await call('/public/v1/signup/code', { base: SPAM_API, tenant: null, method: 'POST', body: { email: `nt-${stamp}@example.com`, _t: 4000 } });
  const badToken = await call('/public/v1/signup/code', { base: SPAM_API, tenant: null, method: 'POST', body: { email: `bt-${stamp}@example.com`, _t: 4000, _ts: 'forged' } });
  const goodMail = `ok-${stamp}@example.com`;
  const goodToken = await call('/public/v1/signup/code', { base: SPAM_API, tenant: null, method: 'POST', body: { email: goodMail, _t: 4000, _ts: 'good' } });
  await sleep(1500);
  check('Turnstile on: sign-up without a token or with a forged one is refused with a clear message', noToken.status === 400 && noToken.body.code === 'HUMAN_CHECK_FAILED' && badToken.status === 400, [noToken.body, badToken.body]);
  check('Turnstile on: a good token sends the code, and the server key is what reaches Cloudflare', goodToken.status === 200 && (await mails(goodMail)).length === 1 && seen.some((s) => s.secret === 'test-turnstile-secret' && s.response === 'good'), [goodToken.body, seen.slice(-2)]);
  const formForged = await call(FORM, { base: SPAM_API, tenant: null, method: 'POST', body: { name: 'Forged Token', mobile: '9810033005', _t: 5000, _ts: 'forged' } });
  const formNoToken = await call(FORM, { base: SPAM_API, tenant: null, method: 'POST', body: { name: 'Website Script', mobile: '9810033006', _t: 5000 } });
  check('Turnstile on: a lead form refuses a forged token, but customers\' own website forms (no token) still work', formForged.status === 400 && formNoToken.status === 200 && (await leadsNamed('Website Script')).length === 1, [formForged.body, formNoToken.body]);

  // 17: per-person limits
  const t = await login('manager@mycompany.local', SPAM_API);
  let writeLimited = null;
  for (let i = 0; i < 8 && !writeLimited; i++) {
    const r = await call('/api/v1/languages/me', { base: SPAM_API, token: t, method: 'PATCH', body: { language: null } });
    if (r.status === 429) writeLimited = i;
  }
  check('a person is limited to USER_WRITES_PER_MIN changes a minute (429 after 5)', writeLimited === 5, writeLimited);
  const readsOk = await call('/api/v1/auth/me', { base: SPAM_API, token: t });
  check('…reading still works while writes are limited', readsOk.status === 200, readsOk.status);
  let readLimited = null;
  for (let i = 0; i < 60 && !readLimited; i++) if ((await call('/api/v1/auth/me', { base: SPAM_API, token: t })).status === 429) readLimited = i;
  check('a person is limited to USER_REQ_PER_MIN requests a minute', readLimited !== null && readLimited < 45, readLimited);
  const other = await login('admin@mycompany.local', SPAM_API);
  check('one person hitting the limit does not block a colleague', (await call('/api/v1/auth/me', { base: SPAM_API, token: other })).status === 200);

  // 17: refused-request guard (guessing tokens / paths)
  let blocked = null;
  for (let i = 0; i < 25 && blocked === null; i++) {
    const r = await call(`/api/v1/leads/${crypto.randomUUID()}`, { base: SPAM_API, token: 'not-a-token' });
    if (r.status === 429) blocked = i;
  }
  check('an address collecting refused answers (401/404) is turned away for the rest of the minute', blocked === 15, blocked);
  const health = await call('/api/v1/auth/me', { base: SPAM_API, token: other });
  check('…even for good requests from that address until the minute is over', health.status === 429, health.status);
} finally {
  child.kill();
  cf.close();
}

console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll spam and flood checks passed');
process.exit(failures ? 1 : 0);
