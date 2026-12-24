// End-to-end checks for slice 8.9 (website and own domain): starting pages, AI words, blocks, pictures, publishing, own
// domains (DNS proof, https check, take-over, removal), the console list, CORS, permissions and isolation.
// Stand-ins: Claude on :4593, a DNS server on :5354 (UDP) and the customer's https answer on :4592.
// Usage: yarn verify:website   (freshly seeded API with AI_BASE_URL=http://localhost:4593/anthropic, SITES_IP=203.0.113.9,
// SITES_DNS=127.0.0.1:5354, SITES_CHECK_URL=http://localhost:4592)
import { createSocket } from 'node:dgram';
import { createServer } from 'node:http';

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
const IP = '203.0.113.9';
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 400)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body, raw, origin } = {}) {
  const h = { 'Content-Type': raw ? 'application/octet-stream' : 'application/json' };
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  if (workspace) h['X-Workspace'] = workspace;
  if (origin) h.Origin = origin;
  const res = await fetch(API + path, { method, headers: h, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  const buf = Buffer.from(await res.arrayBuffer());
  let json; try { json = JSON.parse(buf.toString()); } catch { json = null; }
  return { status: res.status, body: json, buf, headers: res.headers };
}
const login = async (id, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier: id, password: PASSWORD } })).body.accessToken;

// ── Stand-ins ──
const zone = new Map(); // "A name" / "TXT name" → value
const dns = createSocket('udp4');
dns.on('message', (q, from) => {
  const labels = []; let i = 12;
  while (q[i]) { labels.push(q.subarray(i + 1, i + 1 + q[i]).toString()); i += q[i] + 1; }
  const type = q.readUInt16BE(i + 1), end = i + 5;
  const value = zone.get(`${type === 1 ? 'A' : type === 16 ? 'TXT' : '?'} ${labels.join('.').toLowerCase()}`);
  const data = value && (type === 1 ? Buffer.from(value.split('.').map(Number)) : Buffer.concat([Buffer.from([value.length]), Buffer.from(value)]));
  const head = Buffer.from([q[0], q[1], 0x81, data ? 0x80 : 0x83, 0, 1, 0, data ? 1 : 0, 0, 0, 0, 0]);
  const answer = data ? Buffer.concat([Buffer.from([0xc0, 12, 0, type, 0, 1, 0, 0, 0, 1, 0, data.length]), data]) : Buffer.alloc(0);
  dns.send(Buffer.concat([head, q.subarray(12, end), answer]), from.port, from.address);
});
await new Promise((r) => dns.bind(5354, '127.0.0.1', r));
const ready = new Set(); // domains the platform owner has added to the server
const https = createServer((req, res) => {
  const host = req.url.split('/')[1];
  if (!ready.has(host) || !req.url.endsWith('/.well-known/ubos-site')) { res.writeHead(404); return res.end('other server'); }
  res.end(JSON.stringify({ kind: 'ubos-site', host }));
});
await new Promise((r) => https.listen(4592, r));
const asked = [];
const claude = createServer(async (req, res) => {
  let text = ''; for await (const c of req) text += c;
  const body = JSON.parse(text); asked.push(body);
  const words = { headline: 'Fresh <b>sweets</b> every day', sub: 'Made at home in Pune.', about: 'We make sweets.', services: [{ title: 'Laddu box', text: 'Fresh laddus.' }, { title: 'Namkeen', text: 'Crisp snacks.' }], points: ['Fresh'], faq: [{ q: 'Do you deliver?', a: 'Please ask us.' }] };
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text: JSON.stringify(words) }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 } }));
});
await new Promise((r) => claude.listen(4593, r));

const [admin, manager, rm, abc] = [await login('admin@mycompany.local'), await login('manager@mycompany.local'), await login('arjun'), await login('admin@abc.local', 'abc')];
const owner = (await call('/platform/v1/auth/login', { tenant: null, method: 'POST', body: { email: 'owner@ubos.local', password: PASSWORD } })).body.accessToken;
const lines = (await call('/api/v1/auth/me', { token: admin })).body.workspaces;
const VASTU = lines.find((w) => w.name.startsWith('Vastu')).id, OTHER = lines.find((w) => w.id !== VASTU).id;
const ABC_LINE = (await call('/api/v1/auth/me', { token: abc, tenant: 'abc' })).body.workspaces[0].id;
const M = { token: manager, workspace: VASTU }, B = { token: abc, tenant: 'abc', workspace: ABC_LINE };
const site = (path = '', opts = {}) => call(`/api/v1/website${path}`, { ...M, ...opts });
const pub = (path) => call(`/public/sites/${path}`, { tenant: null });
const addDomain = (body, who = M) => call('/api/v1/site-domains', { ...who, method: 'POST', body });
const checkDomain = (id, who = M) => call(`/api/v1/site-domains/${id}/check`, { ...who, method: 'POST' });
const domains = async (targetId, kind = 'website', who = M) => (await call(`/api/v1/site-domains?kind=${kind}&targetId=${targetId}`, who)).body.domains;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const tag = Date.now().toString(36), HOST = `sweets-${tag}.co.in`;

const form = (await call('/api/v1/forms', { ...M, method: 'POST', body: { name: 'Website enquiry', title: 'Enquire', source: 'landing_page', fields: [{ target: 'name', label: 'Name', required: true }, { target: 'mobile', label: 'Mobile', required: true }] } })).body.slug;

try {
  // ── A new site ──
  const none = await site();
  check('before the first site the page offers the known name and forms', none.status === 200 && none.body.site === null && !!none.body.business.name && none.body.forms[0].value === form, none.body);
  check('AI needs a key', (await site('', { method: 'POST', body: { name: 'Mithas', about: 'Home-made sweets in Pune', ai: true } })).body.code === 'AI_OFF' && (await site()).body.site === null);
  await call('/api/v1/ai/settings', { token: admin, method: 'PUT', body: { model: 'claude-opus-5-5', isEnabled: true, monthlyLimit: 500, apiKey: 'sk-ant-test-0000000000000000001234' } });
  const made = await site('', { method: 'POST', body: { name: 'Mithas Sweets', about: 'Home-made sweets in Pune', language: 'en', ai: true } });
  let d = (await site()).body;
  check('AI words make a site with four pages, as a draft', made.status === 201 && d.pages.map((p) => p.slug).join() === ',about,services,contact' && !d.site.isPublished && d.site.slug === 'mithas-sweets', d.pages?.map((p) => p.slug));
  check('AI is told not to invent facts, and tags in its words are removed', /Never make up prices/.test(JSON.stringify(asked[0].system)) && !/[<>]/.test(d.pages[0].blocks[0].headline) && d.pages[2].blocks[0].items.length === 2 && d.pages[3].blocks.at(-1).formSlug === form, d.pages[0].blocks[0]);
  check('one website per business line', (await site('', { method: 'POST', body: { name: 'Second' } })).body.code === 'SITE_EXISTS');
  check('a draft is not public', (await pub('mycompany/mithas-sweets')).body.found === false);

  // ── Look, pictures and pages ──
  const up = await site('/images', { method: 'POST', raw: PNG });
  const pic = await call(`/public/site-images/${up.body.ref.slice(5)}`, { tenant: null, origin: `https://${HOST}` });
  check('a picture is stored and shown to everyone', up.status === 201 && pic.buf.equals(PNG) && pic.headers.get('content-type')?.startsWith('image/png') && pic.headers.get('x-content-type-options') === 'nosniff', up.body);
  const svg = await site('/images', { method: 'POST', raw: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>') });
  check('SVG and other files are refused', svg.status === 400 && (await site('/images', { method: 'POST', raw: Buffer.from('%PDF-1.4') })).status === 400);
  const info = { ...d.site.info, logo: up.body.ref, phone: '98220 12345', whatsapp: '98220 12345', socials: { instagram: 'https://instagram.com/mithas' } };
  check('look and contact are saved', (await site('', { method: 'PATCH', body: { info, color: '#7A1F2B' } })).status === 200 && (await site()).body.site.info.logo === up.body.ref);
  check('a script address as a social link is refused', (await site('', { method: 'PATCH', body: { info: { ...info, socials: { instagram: 'javascript:alert(1)' } } } })).status === 400);
  const home = d.pages[0], about = d.pages[1];
  const save = (id, body, who = {}) => site(`/pages/${id}`, { method: 'PATCH', body, ...who });
  const bads = [[{ type: 'script', text: 'x' }], [{ type: 'button', label: 'x', link: 'javascript:alert(1)' }], [{ type: 'text', text: '' }], [{ type: 'video', url: 'https://evil.example/v' }], [{ type: 'gallery', items: [{ image: `file:${VASTU}` }] }], [{ type: 'form', formSlug: 'no-such-form' }]];
  const tried = await Promise.all(bads.map((blocks) => save(about.id, { blocks })));
  check('unknown blocks, script links, foreign videos, pictures and forms are refused', tried.every((t) => t.status === 400), tried.map((t) => t.body?.code));
  await save(about.id, { blocks: [{ type: 'text', title: 'Our story', text: 'Since 1990', image: up.body.ref, onclick: 'x' }] });
  d = (await site()).body;
  check('a page is saved without anything unknown, and nothing else changes', JSON.stringify(Object.entries(d.pages[1].blocks[0]).sort()) === JSON.stringify([['image', up.body.ref], ['text', 'Since 1990'], ['title', 'Our story'], ['type', 'text']]) && d.pages[1].title === 'About us' && d.pages[1].inMenu === true, d.pages[1]);
  check('the home page cannot be hidden, moved or removed', (await save(home.id, { isHidden: true })).status === 400 && (await save(home.id, { slug: 'x' })).status === 400 && (await site(`/pages/${home.id}`, { method: 'DELETE' })).status === 400);
  const extra = (await site('/pages', { method: 'POST', body: { title: 'Festival offers' } })).body.id;
  check('two pages cannot share an address', (await save(extra, { slug: 'about' })).body.code === 'SLUG_TAKEN');
  await site('/pages/order', { method: 'POST', body: { ids: [home.id, extra, about.id, d.pages[2].id, d.pages[3].id] } });

  // ── Published ──
  await site('', { method: 'PATCH', body: { isPublished: true } });
  let live = (await pub('mycompany/mithas-sweets')).body;
  check('the published site has its pages in order, without the hidden one', live.found && live.kind === 'website' && live.site.pages.map((p) => p.slug).join() === ',about,services,contact' && live.domain === null, live.site?.pages?.map((p) => p.slug));
  check('nothing internal is sent out', !/tenantId|workspaceId|createdById|token/.test(JSON.stringify(live)));
  await save(extra, { isHidden: false, blocks: [{ type: 'text', text: 'Diwali' }] });
  check('a page made visible takes its place', (await pub('mycompany/mithas-sweets')).body.site.pages[1].slug === 'festival-offers');
  check('an unknown site is a normal “not found” answer', (await pub('mycompany/nope')).status === 200 && (await pub('nobody/nope')).body.found === false && (await pub('host/unknown.example')).body.found === false);

  // ── Own domain ──
  const siteId = d.site.id;
  const wrong = await Promise.all(['shop', '1.2.3.4', 'a@b.in', 'x.localhost'].map((host) => addDomain({ kind: 'website', targetId: siteId, host })));
  check('things that are not a domain are refused', wrong.every((r) => r.status === 400), wrong.map((r) => r.status));
  const add = await addDomain({ kind: 'website', targetId: siteId, host: `https://www.${HOST.toUpperCase()}/` });
  let row = (await domains(siteId))[0];
  check('a domain gives the DNS records to type', add.status === 201 && row.host === HOST && row.status === 'dns' && row.records.map((r) => `${r.type} ${r.name}`).join() === 'A @,CNAME www,TXT _ubos' && row.records[0].value === IP, row);
  check('it cannot be added twice', (await addDomain({ kind: 'website', targetId: siteId, host: HOST })).body.code === 'DOMAIN_USED');
  const txt = row.records[2].value;
  zone.set(`A ${HOST}`, IP);
  const noTxt = await checkDomain(row.id);
  check('pointing the name here is not enough without the TXT proof', noTxt.body.status === 'dns' && /TXT/.test(noTxt.body.problem) && (await pub(`host/${HOST}`)).body.found === false, noTxt.body);
  zone.set(`TXT _ubos.${HOST}`, txt); zone.set(`A ${HOST}`, '198.51.100.7');
  const elsewhere = await checkDomain(row.id);
  check('a name that points elsewhere is told where', elsewhere.body.status === 'dns' && elsewhere.body.problem.includes('198.51.100.7'), elsewhere.body);
  zone.set(`A ${HOST}`, IP);
  const waiting = await checkDomain(row.id);
  check('with both records it waits for the server', waiting.body.status === 'waiting', waiting.body);
  const con = await call('/platform/v1/site-domains', { tenant: null, token: owner });
  check('the platform owner sees it in the console', con.status === 200 && con.body.ip === IP && con.body.domains.some((x) => x.host === HOST && x.status === 'waiting' && x.organization), con.body);
  check('a customer cannot open the console list', [401, 403].includes((await call('/platform/v1/site-domains', { tenant: null, token: admin })).status));
  ready.add(HOST);
  const conCheck = await call(`/platform/v1/site-domains/${row.id}/check`, { tenant: null, token: owner, method: 'POST' });
  live = (await pub(`host/${HOST}`)).body;
  check('once https answers, it is live with the site on it', conCheck.body.status === 'live' && live.found && live.site.slug === 'mithas-sweets' && live.domain === HOST && (await pub(`host/www.${HOST}`)).body.found, conCheck.body);
  const bell = JSON.stringify((await call('/api/v1/notifications', M)).body);
  check('the person who added it is told', bell.includes(`${HOST} is live`));

  // ── Visitor counter ──
  await site('', { method: 'PATCH', body: { countVisitors: true } });
  live = (await pub(`host/${HOST}`)).body;
  check('the visitor counter is off until it is switched on', !!live.trackingKey && (await site()).body.site.countVisitors === true, live.trackingKey);
  const script = await call(`/public/track/mycompany/${live.trackingKey}/t.js`, { tenant: null });
  check('its script answers', script.status === 200 && script.buf.toString().includes('/pv'));

  // ── From the browser on the customer's domain ──
  const cors = async (path, origin, method = 'GET') => (await fetch(API + path, { method, headers: { Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' } })).headers;
  const pre = await cors(`/public/forms/mycompany/${form}`, `https://${HOST}`, 'OPTIONS');
  check('a customer’s domain may send the public form, without cookies', pre.get('access-control-allow-origin') === '*' && !pre.get('access-control-allow-credentials'), [...pre]);
  const sent = await call(`/public/forms/mycompany/${form}`, { tenant: null, method: 'POST', origin: `https://${HOST}`, body: { name: 'Site Visitor', mobile: `94${Date.now().toString().slice(-8)}`, landing_page: `https://${HOST}/contact` } });
  check('the enquiry from the site is taken', [200, 201].includes(sent.status) && sent.headers.get('access-control-allow-origin') === '*', sent.body);
  const apiCors = await cors('/api/v1/website', `https://${HOST}`, 'OPTIONS'), auth = await cors('/api/v1/auth/login', `https://${HOST}`, 'OPTIONS');
  check('it may not call anything of the signed-in app', !apiCors.get('access-control-allow-origin') && !auth.get('access-control-allow-origin'));
  const ours = await cors(`/public/forms/mycompany/${form}`, 'http://localhost:3030');
  check('the UBOS web address works as before', ours.get('access-control-allow-origin') === 'http://localhost:3030' && ours.get('access-control-allow-credentials') === 'true');

  // ── A landing page on its own domain ──
  const lp = (await call('/api/v1/landing-pages', { ...M, method: 'POST', body: { title: `Offer ${tag}` } })).body;
  const LP = `offers.${HOST}`;
  const put = await call(`/api/v1/landing-pages/${lp.id}`, { ...M, method: 'PATCH', body: { isPublished: true } });
  const lpDomain = (await addDomain({ kind: 'landing', targetId: lp.id, host: LP })).body.id;
  const lpRow = (await domains(lp.id, 'landing'))[0];
  zone.set(`A ${LP}`, IP); zone.set(`TXT _ubos.${LP}`, lpRow.records.at(-1).value); ready.add(LP);
  const lpCheck = (await checkDomain(lpDomain)).body;
  check('a landing page works on its own domain too', lpRow.records.map((r) => r.name).join() === 'offers,_ubos.offers' && lpCheck.status === 'live' && (await pub(`host/${LP}`)).body.kind === 'landing', [put.status, lpCheck]);

  // ── Who may do what ──
  const R = { token: rm, workspace: VASTU };
  const no = [await site('', R), await site('', { ...R, method: 'PATCH', body: { name: 'X' } }), await site('/images', { ...R, method: 'POST', raw: PNG }), await addDomain({ kind: 'website', targetId: siteId, host: 'x.in' }, R), await checkDomain(row.id, R)];
  check('a relationship manager cannot see or change the site', no.every((t) => t.status === 403), no.map((t) => t.status));
  const A2 = { token: admin, workspace: OTHER };
  const line2 = [await save(home.id, { title: 'X' }, A2), await addDomain({ kind: 'website', targetId: siteId, host: 'x.in' }, A2), await checkDomain(row.id, A2)];
  check('another business line cannot touch it', line2.every((t) => t.status === 404), line2.map((t) => t.status));
  const foreign = [await save(home.id, { title: 'X' }, B), await addDomain({ kind: 'website', targetId: siteId, host: 'x.in' }, B), await checkDomain(row.id, B), await call(`/api/v1/site-domains/${row.id}`, { ...B, method: 'DELETE' })];
  check('another organization cannot touch it', foreign.every((t) => t.status === 404), foreign.map((t) => t.status));

  // ── The same name in another organization ──
  await site('', { ...B, method: 'POST', body: { name: 'Copycat' } });
  const theirs = (await site('', B)).body.site.id;
  await site('', { ...B, method: 'PATCH', body: { isPublished: true } });
  const claim = (await addDomain({ kind: 'website', targetId: theirs, host: HOST }, B)).body.id;
  const claimed = await checkDomain(claim, B);
  check('asking for someone else’s domain gives nothing', claimed.body.status === 'dns' && (await pub(`host/${HOST}`)).body.site.org === 'mycompany', claimed.body);
  zone.set(`TXT _ubos.${HOST}`, (await domains(theirs, 'website', B))[0].records[2].value);
  await checkDomain(claim, B);
  check('the one who controls the DNS gets the name, the old holder loses it', (await pub(`host/${HOST}`)).body.site.org === 'abc' && (await domains(siteId)).length === 0);

  // ── Removing ──
  await call(`/api/v1/site-domains/${claim}`, { ...B, method: 'DELETE' });
  check('a removed domain shows nothing', (await pub(`host/${HOST}`)).body.found === false);
  const off = (await call('/platform/v1/site-domains', { tenant: null, token: owner })).body.domains.find((x) => x.id === claim);
  await call(`/platform/v1/site-domains/${claim}/taken-off`, { tenant: null, token: owner, method: 'POST' });
  const after = (await call('/platform/v1/site-domains', { tenant: null, token: owner })).body.domains;
  check('the console asks to take it off the server, then forgets it', off?.status === 'off' && !after.some((x) => x.id === claim), off);
  check('a domain in use cannot be marked as taken off', (await call(`/platform/v1/site-domains/${lpDomain}/taken-off`, { tenant: null, token: owner, method: 'POST' })).status === 400);
  await site('', { method: 'PATCH', body: { isPublished: false } });
  check('taken offline, the site is gone for visitors', (await pub('mycompany/mithas-sweets')).body.found === false);
  const log = JSON.stringify((await call('/api/v1/audit-logs?pageSize=200', { token: admin })).body);
  check('changes are in the audit log', ['website.created', 'website.published', 'site_domain.verified', 'site_domain.lost'].every((a) => log.includes(a)));
} catch (e) {
  check('the checks ran to the end', false, String(e?.stack ?? e));
} finally {
  await call('/api/v1/ai/settings', { token: admin, method: 'PUT', body: { model: 'claude-opus-5-5', isEnabled: false, monthlyLimit: 500 } });
  dns.close(); https.close(); claude.close();
}
console.log(failures ? `\n${failures} check(s) failed` : '\nAll website checks passed');
process.exit(failures ? 1 : 0);
