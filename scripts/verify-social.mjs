// End-to-end checks for slice 8.26: the post calendar for Instagram, Facebook and LinkedIn.
// A post must never appear twice, and a post that did not go out must never stay unnoticed.
// The networks and Claude are local stand-ins on :4597 and :4593. Usage: yarn verify:social
// (API with CONNECT_STANDIN_URL=http://localhost:4597, META_APP_ID/SECRET, LINKEDIN_CLIENT_ID/SECRET, AI_BASE_URL=http://localhost:4593/anthropic, freshly seeded).

import { createServer } from 'http';

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 500)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body, bytes } = {}) {
  const h = { 'Content-Type': bytes ? 'application/octet-stream' : 'application/json', 'X-Tenant': tenant };
  if (token) h.Authorization = `Bearer ${token}`;
  if (workspace) h['X-Workspace'] = workspace;
  const res = await fetch(API + path, { method, headers: h, body: bytes ?? (body === undefined ? undefined : JSON.stringify(body)) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json, headers: res.headers };
}
const login = async (identifier, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier, password: PASSWORD } })).body.accessToken;
const must = (r, what) => { if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`); return r.body; };

// ── Stand-ins ──
const net = { photos: [], feed: [], boxes: [], published: [], li: [], uploads: 0, scopes: [], liDown: false, fbExpired: false, fbRefuse: false, polls: 0 };
const json = (res, status, body, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
const server = createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c)).on('end', () => {
    const u = new URL(req.url, 'http://localhost:4597'), p = u.pathname, raw = Buffer.concat(chunks), form = Object.fromEntries(new URLSearchParams(raw.toString('latin1'))), auth = req.headers.authorization;
    let m;
    if (p === '/dialog' || p === '/linkedin/oauth/authorization') { net.scopes.push(u.searchParams.get('scope')); res.writeHead(302, { Location: `${u.searchParams.get('redirect_uri')}?code=c1&state=${encodeURIComponent(u.searchParams.get('state'))}` }); return res.end(); }
    if (p === '/graph/oauth/access_token') return json(res, 200, { access_token: 'user-token' });
    if (p === '/graph/me/accounts') return json(res, 200, { data: [{ id: '1001', name: 'Vastu Page', access_token: 'page-1001', instagram_business_account: { id: '2001', username: 'vastu' } }] });
    if (p.startsWith('/graph/')) {
      if (auth !== 'Bearer page-1001') return json(res, 401, { error: { code: 190, message: 'Bad token' } });
      if (net.fbExpired) return json(res, 400, { error: { code: 190, message: 'The session has ended' } });
      if (net.fbRefuse) return json(res, 400, { error: { code: 100, message: 'Refused by Facebook' } });
      if (p === '/graph/1001/photos') { net.photos.push(form); return json(res, 200, form.published === 'false' ? { id: `ph${net.photos.length}` } : { id: 'ph', post_id: `1001_${net.photos.length}` }); }
      if (p === '/graph/1001/feed') { net.feed.push(form); return json(res, 200, { id: `1001_f${net.feed.length}` }); }
      if (p === '/graph/2001/media') { net.boxes.push(form); return json(res, 200, { id: `box${net.boxes.length}` }); }
      if (p === '/graph/2001/media_publish') { net.published.push(form.creation_id); return json(res, 200, { id: `ig${net.published.length}` }); }
      if ((m = p.match(/^\/graph\/box\d+$/))) return json(res, 200, { status_code: ++net.polls % 2 ? 'IN_PROGRESS' : 'FINISHED' });
      if ((m = p.match(/^\/graph\/(ig\d+)$/))) return json(res, 200, { permalink: `https://www.instagram.com/p/${m[1]}/` });
    }
    if (p === '/linkedin/oauth/accessToken') return json(res, 200, { access_token: 'li-token', expires_in: 3 * 86_400 });
    if (p === '/linkedin/v2/userinfo') return json(res, 200, { sub: 'abc123', name: 'Neha LinkedIn' });
    if (p === '/linkedin/rest/images') return json(res, 200, { value: { uploadUrl: 'http://localhost:4597/linkedin/upload', image: `urn:li:image:${net.uploads + 1}` } });
    if (p === '/linkedin/upload') { if (raw[0] === 0xff && raw[1] === 0xd8) net.uploads++; res.writeHead(201); return res.end(); }
    if (p === '/linkedin/rest/posts') { net.li.push({ body: JSON.parse(raw.toString()), version: req.headers['linkedin-version'], auth }); return net.liDown ? json(res, 503, { message: 'busy' }) : json(res, 201, {}, { 'x-restli-id': `urn:li:share:${net.li.length}` }); }
    json(res, 404, { error: { message: `no ${p}` } });
  });
});
const ai = createServer((req, res) => {
  req.resume().on('end', () => json(res, 200, { id: 'm', type: 'message', role: 'assistant', model: 'claude', stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ ideas: [{ text: 'Naya batch Monday se #batch', photo: 'Your classroom' }, { text: '  ', photo: '' }] }) }], usage: { input_tokens: 10, output_tokens: 10 } }));
});

/** The header of a JPEG with this size; enough for UBOS, which only reads the header. */
const jpeg = (w, h) => Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9]);

async function main() {
  await Promise.all([new Promise((r) => server.listen(4597, r)), new Promise((r) => ai.listen(4593, r))]);
  const [admin, rm, abc] = await Promise.all([login('admin@mycompany.local'), login('arjun'), login('admin@abc.local', 'abc')]);
  const ws = must(await call('/api/v1/auth/me', { token: admin }), 'me').workspaces, W = ws[0].id, W2 = ws[1].id;
  const S = '/api/v1/social', A = { token: admin, workspace: W };
  const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10), range = `?from=${day(-40)}&to=${day(40)}`;
  const list = async (o = A) => must(await call(S + range, o), 'list');
  const post = (body, o = A) => call(`${S}/posts`, { ...o, method: 'POST', body });
  const run = async () => must(await call('/api/v1/automation/run-now', { ...A, method: 'POST', body: {} }), 'run now');
  const read = async (id) => must(await call(`${S}/posts/${id}`, A), 'read');
  const act = (t, a, extra = {}) => call(`${S}/targets/${t}`, { ...A, method: 'POST', body: { act: a, ...extra } });
  const upload = async (w, h, o = A) => call(`${S}/photos`, { ...o, method: 'POST', bytes: jpeg(w, h) });

  // ── Connecting ──
  const connect = async (network, o = A) => {
    const s = await call(`${S}/connect/${network}`, { ...o, method: 'POST', body: {} }), cookie = (s.headers.get('set-cookie') ?? '').split(';')[0];
    if (!s.body.url) return { status: s.status };
    const callback = (await fetch(s.body.url, { redirect: 'manual' })).headers.get('location');
    return { cookie, callback };
  };
  const finish = async (c, useCookie = true) => (await fetch(c.callback, { redirect: 'manual', headers: useCookie ? { Cookie: c.cookie } : {} })).headers.get('location') ?? '';
  const metaTry = await connect('meta');
  check('Facebook is asked for posting rights only', /pages_manage_posts/.test(net.scopes[0]) && !/leads_retrieval/.test(net.scopes[0]), net.scopes);
  await finish(metaTry, false);
  check('without this browser’s cookie nothing is connected', !(await list()).accounts.length);
  const back = await finish(await connect('meta'));
  check('the page and its Instagram account are connected', back.includes('/app/social?result=SOCIAL_OK') && (await list()).accounts.map((a) => a.network).join() === 'facebook,instagram', back);
  check('the lead connection of Connected accounts is untouched', !must(await call('/api/v1/connected/facebook', { token: admin }), 'fb').pages.length);
  await finish(await connect('linkedin'));
  let d = await list();
  const acc = Object.fromEntries(d.accounts.map((a) => [a.network, a.id]));
  check('LinkedIn is connected, with the day its sign-in ends', d.accounts.length === 3 && !!d.accounts.find((a) => a.network === 'linkedin').expiresAt, d.accounts);
  check('no token ever leaves the server', !/page-1001|li-token|tokenEncrypted/.test(JSON.stringify(d)));
  check('another business line does not see the accounts', !(await list({ token: admin, workspace: W2 })).accounts.length);

  // ── Photos ──
  const p1 = must(await upload(1080, 1080), 'photo').id, p2 = must(await upload(1080, 1350), 'photo').id, wide = must(await upload(3000, 1000), 'photo').id;
  const seen = await fetch(`${API}/public/social-photo/${p1}.jpg`);
  check('Instagram can fetch the photo', seen.status === 200 && seen.headers.get('content-type') === 'image/jpeg' && seen.headers.get('x-content-type-options') === 'nosniff');
  check('only JPEG pictures are taken', (await call(`${S}/photos`, { ...A, method: 'POST', bytes: Buffer.from('<svg onload=alert(1)>') })).status === 400);
  check('a guessed photo address finds nothing', (await fetch(`${API}/public/social-photo/x.jpg`)).status === 404);

  // ── Writing ──
  const all = [{ network: 'facebook', accountId: acc.facebook }, { network: 'instagram', accountId: acc.instagram }, { network: 'linkedin', accountId: acc.linkedin }];
  const bad = await post({ text: 'Hello', targets: all, now: true });
  check('Instagram without a photo is refused before sending', bad.status === 400 && /Instagram/.test(bad.body.message), bad.body);
  check('so is a photo that is too wide', (await post({ text: 'Hello', photoIds: [wide], targets: all, now: true })).status === 400);
  const draft = must(await post({ text: 'Half', targets: all }), 'draft');
  check('a draft may be unfinished', draft.publishAt === null && (await list()).drafts.length === 1);
  check('a time in the past is refused', (await post({ text: 'x', targets: [all[0]], publishAt: new Date(Date.now() - 3_600_000) })).status === 400);
  check('an account of another network is refused', (await post({ text: 'x', targets: [{ network: 'facebook', accountId: acc.linkedin }] })).status === 400);
  check('an account of another business line is refused', (await post({ text: 'x', targets: [all[0]] }, { token: admin, workspace: W2 })).status === 400);
  check('a photo of another business line is refused', (await post({ text: 'x', photoIds: [p1], targets: [{ network: 'facebook', accountId: null }] }, { token: admin, workspace: W2 })).status === 400);
  const later = must(await call(`${S}/posts/${draft.id}`, { ...A, method: 'PUT', body: { text: 'Later', photoIds: [p1], targets: all, publishAt: new Date(Date.now() + 86_400_000) } }), 'plan');
  await run();
  check('a planned post waits for its time', !net.feed.length && !net.published.length && (await read(later.id)).targets.every((t) => t.state === 'waiting'));

  // ── Sending ──
  const go = must(await post({ text: 'Diwali offer (50%) #vastu', link: 'https://ubos.example/x', photoIds: [p1, p2], targets: all, now: true }), 'now');
  await run();
  let g = await read(go.id);
  check('one post reaches all three networks', g.targets.every((t) => t.state === 'posted' && /^https:\/\//.test(t.url)), g.targets);
  check('Facebook gets one post with both photos', net.feed.length === 1 && net.feed[0]['attached_media[1]'] && net.photos.every((x) => x.published === 'false') && net.feed[0].message.includes('https://ubos.example/x'), net.feed);
  check('Instagram gets one post with both photos, once they are ready', net.boxes.length === 3 && net.boxes[2].media_type === 'CAROUSEL' && net.published.join() === 'box3', net.boxes);
  const li = net.li[0];
  check('LinkedIn gets the photos and the signs written its way', net.uploads === 2 && li.body.content.multiImage.images.length === 2 && li.body.commentary.includes('\\(50%\\) #vastu') && li.body.author === 'urn:li:person:abc123' && /^\d{6}$/.test(li.version), li);
  await run(); await run();
  check('running again posts nothing twice', net.feed.length === 1 && net.published.length === 1 && net.li.length === 1);
  check('a post that is out cannot be changed or deleted', (await call(`${S}/posts/${go.id}`, { ...A, method: 'PUT', body: { text: 'x', targets: all } })).status === 409 && (await call(`${S}/posts/${go.id}`, { ...A, method: 'DELETE' })).status === 409);
  const link = must(await post({ text: 'Read this', link: 'https://ubos.example/y', targets: [all[0]], now: true }), 'link'); await run();
  check('a link without photos becomes a preview on Facebook', net.feed[1]?.link === 'https://ubos.example/y' && (await read(link.id)).targets[0].state === 'posted', net.feed[1]);
  const double = must(await post({ text: 'At the same time', targets: [all[0]], now: true }), 'double'); await Promise.all([run(), run(), run()]);
  check('three runs at once post it once', net.feed.filter((f) => f.message === 'At the same time').length === 1 && (await read(double.id)).targets[0].state === 'posted', net.feed);

  // ── When it goes wrong ──
  net.liDown = true;
  const lost = must(await post({ text: 'No answer', targets: [all[2]], now: true }), 'lost'); await run(); await run();
  let t = (await read(lost.id)).targets[0];
  check('without a clear answer it is not sent again; a person looks', t.state === 'unsure' && net.li.length === 2, t);
  check('"try again" is not possible before somebody looked', (await act(t.id, 'again')).status === 409);
  net.liDown = false;
  must(await act(t.id, 'not_there'), 'not there'); must(await act(t.id, 'again'), 'again'); await run();
  check('after "it is not there" it can be sent again', (await read(lost.id)).targets[0].state === 'posted' && net.li.length === 3);
  net.fbRefuse = true;
  const no = must(await post({ text: 'Refused', targets: [all[0]], now: true }), 'refused'); await run();
  t = (await read(no.id)).targets[0];
  check('a refusal is shown with its reason and stands under "Needs you"', t.state === 'failed' && /Refused by Facebook/.test(t.error) && (await list()).attention.some((p) => p.id === no.id), t);
  const bell = JSON.stringify((await call('/api/v1/notifications', { token: admin })).body);
  check('whoever planned it is told', /Not posted on Facebook/.test(bell) && /Look if your post is on LinkedIn/.test(bell) && /Connect LinkedIn again soon/.test(bell), bell.slice(0, 400));
  net.fbRefuse = false; net.fbExpired = true;
  must(await act(t.id, 'again'), 'again'); await run();
  check('an ended sign-in is shown at the account', (await list()).accounts.find((a) => a.network === 'facebook').status === 'expired' && (await read(no.id)).targets[0].state === 'failed');
  net.fbExpired = false;
  await finish(await connect('meta')); must(await act(t.id, 'again'), 'again'); await run();
  check('after connecting again it goes out', (await read(no.id)).targets[0].state === 'posted');

  // ── By hand ──
  const hand = must(await post({ text: 'By hand', photoIds: [p1], targets: [{ network: 'instagram', accountId: null }], now: true }), 'hand'); const before = net.published.length; await run();
  t = (await read(hand.id)).targets[0];
  check('without an account UBOS reminds instead of posting', t.state === 'todo' && net.published.length === before && /Time to post on Instagram/.test(JSON.stringify((await call('/api/v1/notifications', { token: admin })).body)), t);
  check('a dangerous link is refused', (await act(t.id, 'posted', { url: 'javascript:alert(1)' })).status === 400);
  must(await act(t.id, 'posted', { url: 'https://www.instagram.com/p/mine/' }), 'posted');
  check('it is marked as posted by hand', (await read(hand.id)).targets[0].state === 'posted');

  // ── Disconnecting, ideas ──
  must(await call(`${S}/accounts/${acc.linkedin}/disconnect`, { ...A, method: 'POST', body: {} }), 'disconnect');
  check('a disconnected account is gone and takes no posts', !(await list()).accounts.some((a) => a.network === 'linkedin') && (await post({ text: 'x', targets: [all[2]] })).status === 400);
  must(await call('/api/v1/ai/settings', { token: admin, method: 'PUT', body: { apiKey: 'sk-ant-standin-key-000000', model: 'claude-opus-5-5', monthlyLimit: 100, isEnabled: true } }), 'ai key');
  const ideas = must(await call(`${S}/ideas`, { ...A, method: 'POST', body: { about: 'New evening batch' } }), 'ideas').ideas;
  check('AI ideas come back, empty ones left out', ideas.length === 1 && /batch/.test(ideas[0].text), ideas);

  // ── Rights, other organizations, licence ──
  check('a salesperson cannot see or write posts', (await call(S + range, { token: rm, workspace: W })).status === 403 && (await post({ text: 'x', targets: [all[0]] }, { token: rm, workspace: W })).status === 403);
  const abcWs = must(await call('/api/v1/auth/me', { token: abc, tenant: 'abc' }), 'abc me').workspaces[0].id, B = { token: abc, tenant: 'abc', workspace: abcWs };
  const O = { token: (await call('/platform/v1/auth/login', { method: 'POST', body: { email: 'owner@ubos.local', password: PASSWORD } })).body.accessToken };
  const abcId = must(await call('/platform/v1/tenants', O), 'tenants').find((x) => x.slug === 'abc').id, mine = must(await call('/platform/v1/tenants', O), 'tenants').find((x) => x.slug === 'mycompany').id;
  const licence = async (id, body) => must(await call(`/platform/v1/tenants/${id}/modules`, { ...O, method: 'PUT', body }), 'licence');
  await licence(abcId, { modules: ['sales', 'marketing'] });
  check('another organization finds none of it', !(await list(B)).posts.length && (await call(`${S}/posts/${go.id}`, B)).status === 404 && (await call(`${S}/targets/${g.targets[0].id}`, { ...B, method: 'POST', body: { act: 'posted' } })).status === 404);
  await licence(abcId, { modules: null });
  const off = must(await post({ text: 'Licence off', targets: [all[0]], now: true }), 'off');
  await licence(mine, { modules: ['sales', 'marketing', 'automation'], servicesOff: ['svc.social'] });
  const sent = net.feed.length; await run();
  check('switched off on the licence: the page is closed and nothing is posted', (await call(S + range, A)).status === 403 && net.feed.length === sent);
  await licence(mine, { modules: null });
  check('switched on again: the post still waits', (await read(off.id)).targets[0].state !== 'failed');
  const usage = must(await call('/platform/v1/usage', O), 'usage');
  check('the owner sees how many posts went out', JSON.stringify(usage).includes('"social":'), usage);
  const audit = JSON.stringify((await call('/api/v1/audit-logs?limit=200', { token: admin })).body);
  check('connecting and posting are in the audit log', audit.includes('social_post.posted') && audit.includes('social_account.connected'), audit.slice(0, 300));
}

try { await main(); } catch (e) { check('the script ran to its end', false, e.stack ?? String(e)); }
server.close(); ai.close();
console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll social post checks passed');
process.exit(failures ? 1 : 0);
