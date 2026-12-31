// Plays Meta's Graph API, an SMS gateway and signed WhatsApp webhooks for the bulk message and WhatsApp CRM checks.
import { createServer } from 'node:http';
import { createHmac } from 'node:crypto';

export const API = process.env.API_URL ?? 'http://localhost:4000';
export const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
export const SECRET = 'meta-app-secret-for-tests', TOKEN = 'meta-token-123';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const until = async (fn, ms = 15_000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await sleep(250); } };

const result = { failures: 0 };
export function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 700)}` : ''}`);
  if (!cond) result.failures++;
}
export function finish(what) { console.log(result.failures ? `\n${result.failures} check(s) FAILED` : `\nAll ${what} checks passed`); process.exit(result.failures ? 1 : 0); }

export async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body, headers = {}, raw, bytes } = {}) {
  const h = { 'Content-Type': raw !== undefined && typeof raw !== 'string' ? 'application/octet-stream' : 'application/json', ...headers };
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  if (workspace) h['X-Workspace'] = workspace;
  const res = await fetch(path.startsWith('http') ? path : API + path, { method, headers: h, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  if (bytes) return { status: res.status, type: res.headers.get('content-type'), disposition: res.headers.get('content-disposition'), nosniff: res.headers.get('x-content-type-options'), body: Buffer.from(await res.arrayBuffer()) };
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}
export const login = async (identifier, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier, password: PASSWORD } })).body.accessToken;

export async function standIn(port) {
  const m = { sent: [], sms: [], calls: [], uploads: 0, templates: [], files: {}, refuse: {}, tier: 'TIER_1K', delay: 0, url: `http://localhost:${port}` };
  let seq = Date.now() % 1e7;
  const server = createServer(async (req, res) => {
    const parts = []; for await (const c of req) parts.push(c);
    const raw = Buffer.concat(parts), url = new URL(req.url, m.url), path = url.pathname.replace(/^\/v\d+\.\d/, '');
    const out = (b, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(b)); };
    if (path === '/send') { m.sms.push(Object.fromEntries(url.searchParams)); return out({ id: `sms${++seq}` }); }
    if (path.startsWith('/file/')) { if (req.headers.authorization !== `Bearer ${TOKEN}`) return out({}, 401); const f = m.files[path.slice(6)]; res.writeHead(200, { 'Content-Type': f.type }); return res.end(f.data); }
    let body = {}; try { body = JSON.parse(raw.toString() || '{}'); } catch { body = { raw: raw.length }; }
    m.calls.push({ method: req.method, path, query: Object.fromEntries(url.searchParams), body, auth: req.headers.authorization });
    if (path === '/PN1/messages') {
      if (m.delay) await sleep(m.delay);
      const to = body.to ?? body.recipient, no = m.refuse[to] ?? m.refuse['*'];
      if (no) { if (no.times !== undefined && --no.times < 0) delete m.refuse[to]; else return out({ error: { message: no.message ?? 'Refused', code: no.code } }, 400); }
      const id = `wamid.out${++seq}`; m.sent.push({ id, ...body });
      return out({ messages: [{ id }] });
    }
    if (path === '/PN1/media') { m.uploads++; return out({ id: `media${++seq}` }); }
    if (path === '/app') return out({ id: '123456789' });
    if (path === '/123456789/uploads') return out({ id: `upload:${++seq}` });
    if (path.startsWith('/upload:')) return out({ h: `handle${seq}` });
    if (path === '/WABA/message_templates') {
      if (req.method === 'POST') { const t = { id: String(++seq), status: 'PENDING', ...body }; m.templates.push(t); return out({ id: t.id, status: 'PENDING', category: t.category }); }
      if (req.method === 'DELETE') { m.templates = m.templates.filter((t) => t.id !== url.searchParams.get('hsm_id')); return out({ success: true }); }
      return out({ data: m.templates });
    }
    if (path === '/PN1/whatsapp_business_profile') return out(req.method === 'POST' ? { success: true } : { data: [{ about: 'We help', websites: ['https://example.com'] }] });
    if (path === '/PN1') return url.searchParams.get('fields').includes('messaging_limit') ? (url.searchParams.get('fields') === 'messaging_limit_tier' ? out({ messaging_limit_tier: m.tier }) : out({ error: { message: 'no such field', code: 100 } }, 400)) : out({ display_phone_number: '+91 98000 11111', verified_name: 'My Company', quality_rating: 'GREEN', status: 'CONNECTED' });
    const t = m.templates.find((x) => `/${x.id}` === path);
    if (t) { Object.assign(t, body, { status: 'PENDING' }); return out({ success: true }); }
    const f = m.files[path.slice(1)];
    if (f) return out({ url: f.link ?? `${m.url}/file/${path.slice(1)}`, mime_type: f.type, file_size: f.size ?? f.data.length });
    out({ error: { message: `unknown ${path}`, code: 100 } }, 400);
  });
  await new Promise((r) => server.listen(port, r));
  m.close = () => server.close();
  return m;
}

/** Connects WhatsApp and returns a sender of signed webhooks. */
export async function connect(token, businessLine, m) {
  await call('/api/v1/integrations/whatsapp/setup', { token, method: 'PUT', body: { values: { phoneNumberId: 'PN1', wabaId: 'WABA', accessToken: TOKEN, appSecret: SECRET, apiBase: `${m.url}/v25.0`, businessLine }, activate: true } });
  const url = (await call('/api/v1/integrations/whatsapp/setup', { token })).body.webhookUrl;
  return (value, field = 'messages') => {
    const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: 'WABA', changes: [{ field, value }] }] });
    return call(url, { tenant: null, method: 'POST', raw, headers: { 'X-Hub-Signature-256': `sha256=${createHmac('sha256', SECRET).update(raw).digest('hex')}` } });
  };
}
let n = 0;
export const nowSec = () => String(Math.floor(Date.now() / 1000));
export const incoming = (from, body, name = 'Test Person', extra = {}) => ({ contacts: [{ wa_id: from, profile: { name } }], messages: [{ from, id: `wamid.in${Date.now()}${++n}`, timestamp: nowSec(), type: 'text', text: { body }, ...extra }] });
export const status = (id, s, extra = {}) => ({ statuses: [{ id, status: s, timestamp: nowSec(), ...extra }] });
