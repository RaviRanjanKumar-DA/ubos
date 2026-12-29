// End-to-end checks for slice 8.35: the customer portal as the business's own app. Name and icon, what a phone gets, news, messages
// from the team, notifications (a stand-in on :4597 plays the browser's push service), access and the owner's switch.
// Usage: yarn verify:ownapp   (API running with CONNECT_STANDIN_URL=http://localhost:4597, freshly seeded, DATABASE_URL set).

import { createHash, createPublicKey, verify as verifySign } from 'node:crypto';
import { createServer } from 'node:http';
import { deflateSync } from 'node:zlib';
import { PrismaClient } from '@prisma/client';

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 500)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', auth, workspace, method = 'GET', body, raw } = {}) {
  const h = { 'X-Tenant': tenant };
  if (auth) h.Authorization = auth;
  if (workspace) h['X-Workspace'] = workspace;
  if (body !== undefined || raw) h['Content-Type'] = raw ? 'application/octet-stream' : 'application/json';
  const res = await fetch(API + path, { method, headers: h, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) }), buf = Buffer.from(await res.arrayBuffer());
  let json; try { json = JSON.parse(buf.toString()); } catch { json = buf; }
  return { status: res.status, body: json, type: res.headers.get('content-type') };
}
const login = async (identifier, tenant = 'mycompany') => `Bearer ${(await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier, password: PASSWORD } })).body.accessToken}`;
const db = new PrismaClient(), sha = (s) => createHash('sha256').update(s).digest('hex');
const admin = await login('admin@mycompany.local'), manager = await login('manager@mycompany.local'), abc = await login('admin@abc.local', 'abc');
const lines = (await call('/api/v1/auth/me', { auth: admin })).body.workspaces, VASTU = lines.find((w) => w.name === 'Vastu Consultation / Audit').id, OTHER = lines.find((w) => w.id !== VASTU).id;
const A = (path, method = 'GET', body, x = {}) => call(`/api/v1${path}`, { auth: admin, workspace: VASTU, method, body, ...x });

// A square PNG of any size, all in one colour
function png(px) {
  const crcT = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; }), crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4), e = Buffer.alloc(4), b = Buffer.concat([Buffer.from(t), d]); l.writeUInt32BE(d.length); e.writeUInt32BE(crc(b)); return Buffer.concat([l, b, e]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(px, 0); head.writeUInt32BE(px, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.alloc((px * 3 + 1) * px, 90))), chunk('IEND', Buffer.alloc(0))]);
}

// ── Switching it on ──
const O = '/own-app', P = '/portal/v1/mycompany';
check('only who may change the portal', (await call('/api/v1/own-app')).status === 401 && (await A(O, 'GET', undefined, { auth: manager })).status === 403);
check('the portal has to be set up first', (await A(O, 'PUT', { enabled: false, name: 'Batraa' })).body.code === 'SAVE_SETTINGS_FIRST');
const portal = (isEnabled, x = {}) => A('/portal/settings', 'PUT', { isEnabled, title: 'Batraa portal', welcome: null, brandColor: '#0f5c4c', showInvoices: true, showTickets: true, showAccess: true, showDocuments: true, ...x });
await portal(false);
check('and switched on', (await A(O, 'PUT', { enabled: true, name: 'Batraa' })).body.code === 'PORTAL_OFF'); await portal(true);
check('no app without an icon', (await A(O, 'PUT', { enabled: true, name: 'Batraa' })).body.code === 'NO_ICON' && (await call(`${P}/app`)).status === 404);
const icon = (size, raw, x = {}) => A(`${O}/icon/${size}`, 'POST', undefined, { raw, ...x });
check('only a square PNG of the right size is an icon', (await icon(512, png(192))).body.code === 'BAD_ICON' && (await icon(192, Buffer.from('<svg onload=alert(1)>'.repeat(9)))).body.code === 'BAD_ICON' && (await icon(300, png(300))).status === 404 && (await icon(512, png(512), { auth: manager })).status === 403);
check('both sizes are taken', (await icon(512, png(512))).status === 200 && (await icon(192, png(192))).status === 200);
check('a name of a sensible length', (await A(O, 'PUT', { enabled: true, name: 'B'.repeat(31) })).status === 400);
check('the app is on', (await A(O, 'PUT', { enabled: true, name: 'Batraa Vastu' })).status === 200);
const look = (await call(`${P}/app`)).body, ic = await call(`${P}/app/icon/512`);
check('a phone gets name, colour and icon', look.name === 'Batraa Vastu' && look.color === '#0f5c4c' && ic.type === 'image/png' && ic.body.equals(png(512)), look);
check('the portal says that there is an app', (await call(P)).body.app === true);
check('and nothing else about the business', Object.keys(look).sort().join() === 'color,icon,name,pushKey,title');
check('the key for notifications is a P-256 point', Buffer.from(look.pushKey, 'base64url').length === 65 && Buffer.from(look.pushKey, 'base64url')[0] === 4);

// ── Two customers with a session each ──
const tenantId = (await db.tenant.findUnique({ where: { slug: 'mycompany' } })).id;
const lead = async (name, mobile, ws) => { const r = await A('/leads', 'POST', { name, mobile, customFields: ws === VASTU ? { property_type: 'Home' } : { course: 'Numerology Basic' } }, { workspace: ws }); const row = await db.lead.findFirst({ where: { tenantId, customer: { mobile: { contains: mobile } } } }); if (!row) throw new Error(JSON.stringify(r.body)); return row.customerId; };
const session = async (customerId, token) => { await db.portalSession.create({ data: { tenantId, customerId, tokenHash: sha(token), expiresAt: new Date(Date.now() + 86_400_000) } }); return `Bearer ${token}`; };
const asha = await lead('Asha Rao', '9876522201', VASTU), ravi = await lead('Ravi Nair', '9876522202', OTHER);
const aT = await session(asha, 'asha-token-asha-token-asha-token'), rT = await session(ravi, 'ravi-token-ravi-token-ravi-token');
const C = (path, auth, method = 'GET', body) => call(`${P}/app${path}`, { auth, method, body });
check('news only when signed in', (await C('/news')).status === 401 && Array.isArray((await C('/news', aT)).body));
await C('/opened', aT, 'POST');
check('the team sees how many use the app', (await A(O)).body.apps === 1);

// ── Notifications ──
const hits = []; let answer = 201;
const server = createServer((q, r) => { let n = 0; q.on('data', (c) => { n += c.length; }); q.on('end', () => { hits.push({ url: q.url, auth: q.headers.authorization, bytes: n }); r.statusCode = answer; r.end(); }); });
await new Promise((ok) => server.listen(4597, ok));
const on = (auth, endpoint) => C('/push', auth, 'PUT', { endpoint }), S = 'http://localhost:4597';
const bad = await Promise.all(['https://evil.example.com/x', 'http://169.254.169.254/latest', 'https://fcm.googleapis.com.evil.com/x', 'https://user@fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'javascript:alert(1)', 'http://fcm.googleapis.com/x'].map((e) => on(aT, e)));
check('only the push services of the browsers are ever called', bad.every((x) => x.body.code === 'BAD_ADDRESS'), bad.map((x) => x.body));
const a1 = (await on(aT, `${S}/push/asha`)).body, r1 = (await on(rT, `${S}/push/ravi`)).body;
check('a phone gets a secret of its own', a1.secret?.length > 30 && a1.secret !== r1.secret);
const row = await db.portalDevice.findFirst({ where: { tenantId } });
check('address and secret are not readable in the database', !JSON.stringify(row).includes('localhost') && !JSON.stringify(row).includes(a1.secret));
const tick = () => A('/automation/run-now', 'POST', {}), waiting = (secret) => call(`${P}/app/waiting`, { auth: `Device ${secret}` });
await tick(); check('nothing new, nobody is woken', hits.length === 0, hits);
const msg = (b, x) => A(`${O}/messages`, 'POST', { title: 'Shop closed on Friday', body: 'We are back on Saturday at 10.', ...b }, x);
check('a message needs words and the right to write', (await msg({ title: '' })).status === 400 && (await msg({}, { auth: manager })).status === 403 && (await msg({ workspaceId: abc.slice(0, 36) })).status === 400);
const m1 = await msg({ workspaceId: VASTU }); await tick();
check('a message to one business line wakes only its customers', m1.status === 201 && hits.length === 1 && hits[0].url === '/push/asha', hits);
check('nothing is sent along with the push', hits[0].bytes === 0);
const [, t, k] = /^vapid t=([^,]+), k=(.+)$/.exec(hits[0].auth), [h, p, s] = t.split('.'), pub = Buffer.from(k, 'base64url'), claims = JSON.parse(Buffer.from(p, 'base64url'));
const key = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') } });
check('it is signed for this push service (VAPID)', k === look.pushKey && claims.aud === S && claims.exp - Date.now() / 1000 < 86_400 && verifySign('sha256', Buffer.from(`${h}.${p}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url')), claims);
const w1 = await waiting(a1.secret);
check('the phone then reads the news itself, once', w1.body.name === 'Batraa Vastu' && w1.body.news.length === 1 && w1.body.news[0].title === 'Shop closed on Friday' && (await waiting(a1.secret)).body.news.length === 0, w1.body);
check('the other customer gets nothing', (await waiting(r1.secret)).body.news.length === 0 && (await C('/news', rT)).body.length === 0 && (await C('/news', aT)).body.length === 1);
check('a wrong secret gets nothing', (await waiting('x'.repeat(43))).status === 404 && (await call(`${P}/app/waiting`)).status === 404 && (await call('/portal/v1/abc/app/waiting', { auth: `Device ${a1.secret}` })).status === 404);
await tick(); check('nobody is woken twice for the same thing', hits.length === 1);
await A('/billing-profile', 'PUT', { legalName: 'Batraa Vastu Pvt Ltd', gstin: '27AAPFU0939F1ZV', stateCode: '27', address: '12 MG Road, Pune', invoicePrefix: 'OA' }, { workspace: OTHER });
const bill = await A('/direct-bills', 'POST', { issue: true, customerId: ravi, items: [{ description: 'Visit', hsnSac: '9983', qty: 1, unitPaise: 50_000, gstBp: 1800 }] }, { workspace: OTHER });
await tick();
const w2 = (await waiting(r1.secret)).body.news;
check('a new bill reaches its customer', bill.status === 201 && hits.length === 2 && hits[1].url === '/push/ravi' && w2[0]?.title === 'New bill' && w2[0].tab === 'invoices', [bill.body, hits.length, w2]);
await portal(true, { showInvoices: false });
check('what the portal does not show is not in the news', (await C('/news', rT)).body.length === 0); await portal(true);
answer = 503; await msg({ title: 'Second' }); await tick(); const n = hits.length; answer = 201; await tick();
check('a push that failed is tried again', n === 4 && hits.length === 6, [n, hits.length]);
answer = 410; await msg({ title: 'Third' }); await tick();
check('a phone that is gone is forgotten', (await db.portalDevice.count({ where: { tenantId } })) === 0); answer = 201;
const a2 = (await on(aT, `${S}/push/phone`)).body, r2 = (await on(rT, `${S}/push/phone`)).body;
check('one phone belongs to whoever signed in last', (await waiting(a2.secret)).status === 404 && (await waiting(r2.secret)).status === 200);
const wd = await A(`${O}/messages/${m1.body.id}/withdraw`, 'POST', {});
check('a message can be taken back', wd.status === 200 && !(await C('/news', aT)).body.some((x) => x.title === 'Shop closed on Friday') && (await A(`${O}/messages/${m1.body.id}/withdraw`, 'POST', {})).status === 404);
check('it is in the audit log', (await db.auditLog.count({ where: { entity: 'portal_message', entityId: m1.body.id } })) === 2);
await call(`${P}/logout`, { auth: rT, method: 'POST', body: {} });
check('signed out: no more news', (await waiting(r2.secret)).status === 404); await tick();
check('and the phone is forgotten', (await db.portalDevice.count({ where: { tenantId } })) === 0);
await on(aT, `${S}/push/asha`); check('notifications can be switched off', (await C('/push', aT, 'DELETE')).status === 200 && (await db.portalDevice.count({ where: { tenantId } })) === 0);
await A(O, 'PUT', { enabled: false, name: 'Batraa Vastu' });
check('switched off, the app is gone and the portal stays', (await call(`${P}/app`)).status === 404 && (await call(`${P}/app/icon/512`)).status === 404 && (await C('/news', aT)).status === 404 && (await call(P)).body.app === false);
await A(O, 'PUT', { enabled: true, name: 'Batraa Vastu' });

// ── Others, and the owner's side ──
const theirs = (path, method = 'GET', body) => call(`/api/v1${path}`, { tenant: 'abc', auth: abc, method, body });
check('another organization sees none of it', (await theirs(O)).body.messages?.length === 0 && (await call('/portal/v1/abc/app')).status === 404 && (await theirs(`${O}/messages/${m1.body.id}/withdraw`, 'POST', {})).status === 404);
const owner = `Bearer ${(await call('/platform/v1/auth/login', { method: 'POST', body: { email: 'owner@ubos.local', password: PASSWORD } })).body.accessToken}`, plat = (path, method = 'GET', body) => call(`/platform/v1${path}`, { auth: owner, method, body });
check('the owner sees how much it is used', (await plat('/usage')).body.rows.find((x) => x.tenantId === tenantId).uses.ownApp === 1);
const mods = await plat(`/tenants/${tenantId}/modules`, 'PUT', { modules: ['sales', 'finance'], servicesOff: ['svc.ownapp'] });
check('the owner can leave it out of a licence', (await A(O)).status === 403 && (await call(`${P}/app`)).status === 404 && (await C('/news', aT)).status === 404 && (await call(P)).body.app === false, mods.body);
await plat(`/tenants/${tenantId}/modules`, 'PUT', { modules: null });

server.close(); await db.$disconnect();
console.log(failures ? `\n${failures} check(s) failed` : '\nAll own app checks passed');
process.exit(failures ? 1 : 0);
