// End-to-end checks for slice 5.8 (Instagram and Messenger inbox): connecting a page with its Instagram account,
// switching messages on/off (webhook subscription), signed webhook, Messenger and Instagram messages into the inbox
// (names, duplicates, echoes), lead made when a mobile number is shared or by staff, replies inside Meta's windows
// (24 h, 7 days with the human-agent tag, closed after), quick replies, channel filter, permissions, isolation, audit.
// Usage: npm run verify:social   (API with CONNECT_STANDIN_URL=http://localhost:4597, META_APP_ID/SECRET, freshly seeded)

import { createServer } from 'node:http';
import { createHmac } from 'node:crypto';

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
const SECRET = process.env.META_APP_SECRET ?? 'test-meta-secret';
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 400)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body, raw, headers = {} } = {}) {
  const h = { 'Content-Type': 'application/json', ...headers };
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  if (workspace) h['X-Workspace'] = workspace;
  const res = await fetch(path.startsWith('http') ? path : API + path, { method, headers: h, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)), redirect: 'manual' });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json, headers: res.headers };
}
const login = async (id, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier: id, password: PASSWORD } })).body.accessToken;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── Meta stand-in ──
const fb = { subscribed: [], sent: [] };
const json = (res, code, v) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(v)); };
const server = createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  let raw = ''; for await (const c of req) raw += c;
  const p = u.pathname;
  if (p === '/dialog') { res.writeHead(302, { Location: `${u.searchParams.get('redirect_uri')}?code=code-fb&state=${encodeURIComponent(u.searchParams.get('state'))}` }); return res.end(); }
  if (p === '/graph/oauth/access_token') return json(res, 200, { access_token: `fb-${u.searchParams.get('grant_type') ?? 'short'}` });
  if (p === '/graph/me/accounts') return json(res, 200, { data: [{ id: '2001', name: 'Batraa Vastu', access_token: 'page-token-2001', instagram_business_account: { id: 'ig3001', username: 'batraa_vastu' } }, { id: '2002', name: 'Plain Page', access_token: 'page-token-2002' }] });
  let m;
  if ((m = p.match(/^\/graph\/(\d+)\/subscribed_apps$/))) { fb.subscribed.push({ page: m[1], method: req.method, fields: new URLSearchParams(raw).get('subscribed_fields') }); return json(res, 200, { success: true }); }
  if ((m = p.match(/^\/graph\/(\d+)\/messages$/))) { if (req.headers.authorization !== `Bearer page-token-${m[1]}`) return json(res, 401, { error: { message: 'bad token' } }); const b = JSON.parse(raw); fb.sent.push({ page: m[1], ...b }); return json(res, 200, { recipient_id: b.recipient.id, message_id: `m_out_${fb.sent.length}` }); }
  if (p === '/graph/u1') return json(res, 200, { first_name: 'Riya', last_name: 'Sen' });
  if (p === '/graph/ig_u9') return json(res, 200, { username: 'meera.designs' });
  if ((m = p.match(/^\/graph\/(\w+)$/))) return json(res, 200, { first_name: m[1] });
  json(res, 404, {});
});
await new Promise((r) => server.listen(4597, r));
const sign = (raw) => `sha256=${createHmac('sha256', SECRET).update(raw).digest('hex')}`;
const hook = (obj, sig) => { const raw = JSON.stringify(obj); return call('/connect/meta/webhook', { tenant: null, method: 'POST', raw, headers: { 'X-Hub-Signature-256': sig ?? sign(raw) } }); };
const msgr = (psid, mid, text, ts = Date.now(), extra = {}) => ({ object: 'page', entry: [{ id: '2001', time: ts, messaging: [{ sender: { id: psid }, recipient: { id: '2001' }, timestamp: ts, message: { mid, text, ...extra } }] }] });
const insta = (igsid, mid, text, ts = Date.now()) => ({ object: 'instagram', entry: [{ id: 'ig3001', time: ts, messaging: [{ sender: { id: igsid }, recipient: { id: 'ig3001' }, timestamp: ts, message: { mid, text } }] }] });

const admin = await login('admin@mycompany.local');
const manager = await login('manager@mycompany.local');
const rm = await login('arjun');
const abc = await login('admin@abc.local', 'abc');
const me = (await call('/api/v1/auth/me', { token: admin })).body;
const VASTU = Object.fromEntries(me.workspaces.map((w) => [w.name, w.id]))['Vastu Consultation / Audit'];
const A = { token: admin };
const M = { token: manager, workspace: VASTU };
const conv = async (channel, who = A) => (await call(`/api/v1/conversations?channel=${channel}`, who)).body;

try {
  // ── Connect and switch on ──
  const s = await call('/api/v1/connected/facebook/start', { ...A, method: 'POST', body: {} });
  const cookie = (s.headers.get('set-cookie') ?? '').split(';')[0];
  const back = (await fetch(s.body.url, { redirect: 'manual' })).headers.get('location');
  const done = (await fetch(back, { redirect: 'manual', headers: { Cookie: cookie } })).headers.get('location') ?? '';
  const pages = (await call('/api/v1/connected/facebook', A)).body.pages;
  const P = pages.find((p) => p.pageId === '2001'), Q = pages.find((p) => p.pageId === '2002');
  check('connect: pages come with their linked Instagram account (when there is one)', done.includes('FACEBOOK_OK') && P?.igUsername === 'batraa_vastu' && Q && !Q.igUsername && P.messaging === false, [done, P, Q]);
  const rmOn = await call(`/api/v1/connected/facebook/pages/${P.id}/messaging`, { token: rm, workspace: VASTU, method: 'PATCH', body: { on: true, workspaceId: VASTU } });
  const noWs = await call(`/api/v1/connected/facebook/pages/${P.id}/messaging`, { ...A, method: 'PATCH', body: { on: true } });
  const on = await call(`/api/v1/connected/facebook/pages/${P.id}/messaging`, { ...A, method: 'PATCH', body: { on: true, workspaceId: VASTU } });
  const sub = fb.subscribed.find((x) => x.page === '2001' && x.method === 'POST');
  check('switch on: organization admins only; needs a business line; subscribes the page to messages', rmOn.status === 403 && noWs.body.code === 'WORKSPACE_REQUIRED' && on.status === 200 && on.body.messaging === true && /messages/.test(sub?.fields ?? '') && !JSON.stringify(on.body).includes('token'), [rmOn.status, noWs.body, on.body?.messaging, sub]);

  // ── Messenger in ──
  const bad = await hook(msgr('u1', 'm_bad', 'x'), 'sha256=nope');
  check('webhook: a wrong signature is refused', bad.status === 401, bad.status);
  const h1 = await hook(msgr('u1', 'm_1', 'Hi, what is the price for a Vastu audit?'));
  await hook(msgr('u1', 'm_1', 'Hi, what is the price for a Vastu audit?')); // Meta retry
  const c1 = (await conv('messenger')).find((x) => x.name === 'Riya Sen');
  check('Messenger: the message lands in the inbox with the person’s name; a retry is not stored twice', h1.status === 200 && !!c1 && c1.unread === 1 && c1.channel === 'messenger' && !c1.leadId && c1.windowOpen && c1.replyMode === 'response', c1);
  const thread = (await call(`/api/v1/conversations/${c1.id}`, A)).body;
  check('Messenger: the thread shows the message once', thread.messages.length === 1 && thread.messages[0].body.startsWith('Hi, what is the price'), thread.messages);
  const mobile = `98${String(Date.now()).slice(-8)}`;
  await hook(msgr('u1', 'm_2', `My number is ${mobile.slice(0, 5)} ${mobile.slice(5)}, please call`));
  const c1b = (await call(`/api/v1/conversations/${c1.id}`, A)).body;
  const lead = c1b.leadId && (await call(`/api/v1/leads/${c1b.leadId}`, M)).body;
  const touch = c1b.leadId && (await call(`/api/v1/leads/${c1b.leadId}/touches`, M)).body;
  check('lead: sharing a mobile number makes the chat a lead (Messenger source, Facebook channel), linked to the chat', !!lead && lead.source === 'facebook_messenger' && lead.name === 'Riya Sen' && touch?.first?.channel === 'facebook' && c1b.assigneeId === lead.owner?.id, [lead?.source, lead?.name, touch?.first?.channel]);

  // ── Reply ──
  const r1 = await call(`/api/v1/conversations/${c1.id}/messages`, { ...M, method: 'POST', body: { text: 'Hello Riya, it starts at ₹15,000. Calling you now.' } });
  const out = fb.sent.at(-1);
  check('reply: sent through the page as a normal response within 24 hours', r1.status === 201 && r1.body.status === 'sent' && out.page === '2001' && out.recipient.id === 'u1' && out.messaging_type === 'RESPONSE' && out.message.text.startsWith('Hello Riya'), [r1.status, r1.body?.status, out]);

  // ── Instagram in, echo, staff-made lead ──
  await hook(insta('ig_u9', 'ig_m1', 'Do you do logo design too?'));
  await hook({ object: 'instagram', entry: [{ id: 'ig3001', time: Date.now(), messaging: [{ sender: { id: 'ig3001' }, recipient: { id: 'ig_u9' }, timestamp: Date.now(), message: { mid: 'ig_echo1', text: 'Replied from the Instagram app', is_echo: true } }] }] });
  const ic = (await conv('instagram')).find((x) => x.name === '@meera.designs');
  const it = ic && (await call(`/api/v1/conversations/${ic.id}`, A)).body;
  check('Instagram: messages come in under the account’s username; a reply sent from the Instagram app shows as ours', !!ic && it.messages.length === 2 && it.messages[1].direction === 'out' && it.messages[1].body === 'Replied from the Instagram app' && ic.unread === 1, it?.messages);
  const mk = await call(`/api/v1/conversations/${ic.id}/lead`, { ...M, method: 'POST', body: { name: 'Meera Designs', mobile: `97${String(Date.now()).slice(-8)}` } });
  const mk2 = await call(`/api/v1/conversations/${ic.id}/lead`, { ...M, method: 'POST', body: { name: 'Meera Designs', mobile: '9800000000' } });
  const il = (await call(`/api/v1/leads/${mk.body.leadId}`, M)).body;
  check('staff can make the lead from a chat (Instagram source); only once', mk.status === 201 && il.source === 'instagram' && mk2.body.code === 'HAS_LEAD', [mk.body, il.source, mk2.body]);

  // ── Reply windows ──
  await hook(msgr('u5', 'm_old', 'Are you open on Sunday?', Date.now() - 3 * 86_400_000));
  await hook(msgr('u6', 'm_older', 'Hello?', Date.now() - 8 * 86_400_000));
  const all = await conv('messenger');
  const c5 = all.find((x) => x.replyMode === 'human_agent'), c6 = all.find((x) => x.replyMode === 'closed');
  const r5 = await call(`/api/v1/conversations/${c5.id}/messages`, { ...M, method: 'POST', body: { text: 'Yes, 10 to 6.' } });
  const r6 = await call(`/api/v1/conversations/${c6.id}/messages`, { ...M, method: 'POST', body: { text: 'Sorry for the delay' } });
  check('windows: after 24 hours a reply goes with the human-agent tag; after 7 days no reply is allowed', r5.status === 201 && fb.sent.at(-1).messaging_type === 'MESSAGE_TAG' && fb.sent.at(-1).tag === 'HUMAN_AGENT' && r6.body.code === 'WINDOW_CLOSED' && !c6.windowOpen, [r5.status, fb.sent.at(-1), r6.body]);

  // ── Quick replies, filters ──
  const rmQr = await call('/api/v1/quick-replies', { token: rm, workspace: VASTU, method: 'POST', body: { title: 'Price', body: 'x' } });
  const qr = await call('/api/v1/quick-replies', { ...M, method: 'POST', body: { title: 'Price list', body: 'Hi {name}, our Vastu audit starts at ₹15,000.' } });
  const qrs = (await call('/api/v1/quick-replies', M)).body;
  check('quick replies: managers add them; everyone in the inbox can use them', rmQr.status === 403 && qr.status === 201 && qrs.some((x) => x.title === 'Price list'), [rmQr.status, qr.status]);
  await call(`/api/v1/quick-replies/${qr.body.id}/archive`, { ...M, method: 'POST' });
  check('quick replies: archived ones disappear', !(await call('/api/v1/quick-replies', M)).body.some((x) => x.id === qr.body.id));
  const allCh = (await call('/api/v1/conversations?channel=all', A)).body;
  check('inbox: one list across channels, filterable', allCh.some((x) => x.channel === 'messenger') && allCh.some((x) => x.channel === 'instagram') && (await conv('instagram')).every((x) => x.channel === 'instagram'), allCh.map((x) => x.channel));

  // ── Switch off, isolation, audit ──
  const off = await call(`/api/v1/connected/facebook/pages/${P.id}/messaging`, { ...A, method: 'PATCH', body: { on: false } });
  await hook(msgr('u_after', 'm_after', 'anyone?'));
  const after = (await conv('messenger')).some((x) => x.name === 'u_after');
  const lastSub = fb.subscribed.at(-1);
  check('switch off: the page stops sending messages and new ones are ignored', off.body.messaging === false && !after && lastSub.page === '2001' && (lastSub.method === 'DELETE' || !/messages/.test(lastSub.fields ?? '')), [off.body?.messaging, after, lastSub]);
  const abcList = await call('/api/v1/conversations?channel=messenger', { token: abc, tenant: 'abc' });
  const abcOne = await call(`/api/v1/conversations/${c1.id}`, { token: abc, tenant: 'abc' });
  check('isolation: another organization sees none of these chats', (abcList.status !== 200 || !abcList.body.some((x) => x.id === c1.id)) && abcOne.status !== 200, [abcList.status, abcOne.status]);
  const audit = JSON.stringify((await call('/api/v1/audit-logs', A)).body);
  check('audit: messages switched on and off, and a lead made from a chat, are logged', ['facebook_page.messaging_on', 'facebook_page.messaging_off', 'conversation.lead_made'].every((x) => audit.includes(x)));
} catch (err) {
  console.error(err);
  failures++;
}
server.close();
console.log(failures ? `\n${failures} check(s) failed` : '\nAll Instagram and Messenger checks passed');
process.exit(failures ? 1 : 0);
