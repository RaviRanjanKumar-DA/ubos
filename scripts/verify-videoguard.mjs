// End-to-end checks for slice 8.17 (class videos are hard to copy): the student's name on the video, an address that works
// only in the browser that opened it and only in a player, one screen at a time, settings, permissions, isolation, merge.
// Usage: yarn verify:videoguard   (freshly seeded API, Mailpit running)

import { randomBytes } from 'node:crypto';

const API = process.env.API_URL ?? 'http://localhost:4000';
const MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
const check = (name, cond, detail) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 500)}` : ''}`); if (!cond) failures++; };
/** `jar` is one browser: it keeps the cookies it is given. */
async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body, raw, headers = {}, jar } = {}) {
  const h = { 'Content-Type': 'application/json', ...headers };
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  if (workspace) h['X-Workspace'] = workspace;
  if (jar?.uvd) h.Cookie = `uvd=${jar.uvd}`;
  const res = await fetch(path.startsWith('http') ? path : API + path, { method, headers: h, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  const set = res.headers.getSetCookie().find((c) => c.startsWith('uvd='));
  if (jar && set) { jar.uvd = set.match(/uvd=([^;]+)/)[1]; jar.set = set; }
  const buf = Buffer.from(await res.arrayBuffer());
  let json; try { json = JSON.parse(buf.toString()); } catch { json = buf.toString(); }
  return { status: res.status, body: json, buf };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 10_000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await sleep(300); } };
const login = async (id, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier: id, password: PASSWORD } })).body.accessToken;

const [admin, manager, rm, abc] = [await login('admin@mycompany.local'), await login('manager@mycompany.local'), await login('arjun'), await login('admin@abc.local', 'abc')];
const lines = (await call('/api/v1/auth/me', { token: admin })).body.workspaces;
const VASTU = lines.find((w) => w.name.startsWith('Vastu')).id, OTHER = lines.find((w) => w.id !== VASTU).id;
const A = { token: admin, workspace: VASTU }, M = { token: manager, workspace: VASTU };
const stamp = Date.now();
const P = (path, opts = {}) => call(`/portal/v1/mycompany${path}`, { tenant: null, ...opts });
const guard = (body, who = M) => call('/api/v1/videos/protection', { ...who, ...(body ? { method: 'PATCH', body } : {}) });

try {
  const course = (await call('/api/v1/products', { ...A, method: 'POST', body: { name: `Guarded Course ${stamp}`, mrpPaise: 100_000, gstRate: 18, accessKind: 'course', validityDays: 365 } })).body;
  const file = randomBytes(5000);
  const add = async (title) => {
    const v = (await call('/api/v1/videos', { ...M, method: 'POST', body: { packageId: course.id, title, source: 'upload' } })).body;
    await call(`/api/v1/videos/${v.id}/file`, { ...M, method: 'PUT', raw: file, headers: { 'Content-Type': 'video/mp4', 'Content-Range': `bytes 0-${file.length - 1}/${file.length}` } });
    return v.id;
  };
  const v1 = await add('Class 1'), v2 = await add('Class 2');
  const yt = (await call('/api/v1/videos', { ...M, method: 'POST', body: { packageId: course.id, title: 'On YouTube', source: 'youtube', url: 'https://youtu.be/dQw4w9WgXcQ' } })).body.id;
  await call('/api/v1/portal/settings', { token: admin, method: 'PUT', body: { isEnabled: true, title: 'Desk', welcome: null, brandColor: '#0A7F5C', supportEmail: null, supportPhone: null, showInvoices: true, showTickets: true, showAccess: true, showDocuments: true, smsTemplateId: null, ticketWorkspaceId: VASTU } });

  const student = async (name, n) => {
    const email = `guard${n}.${stamp}@example.com`, mobile = `98${String(stamp + n).slice(-8)}`;
    const lead = (await call('/api/v1/leads', { ...A, method: 'POST', body: { name, mobile, email, customFields: { property_type: 'Home' } } })).body;
    const id = (await call(`/api/v1/leads/${lead.id ?? lead.lead?.id}`, A)).body.customerId;
    await call('/api/v1/access', { ...M, method: 'POST', body: { customerId: id, packageId: course.id } });
    const l = await P('/login', { method: 'POST', body: { identifier: email } });
    const code = (await until(async () => ((await (await fetch(`${MAILPIT}/api/v1/messages`)).json()).messages ?? []).find((m) => m.To?.some((x) => x.Address === email))))?.Subject?.match(/\d{6}/)?.[0];
    return { id, mobile, email, token: (await P('/verify', { method: 'POST', body: { challenge: l.body.challenge, code } })).body.token };
  };
  const riya = await student('Riya Guard', 1), kabir = await student('Kabir Guard', 2);
  const code = (await call(`/api/v1/customers/${riya.id}`, A)).body;
  const laptop = {}, phone = {};
  const play = (id, jar, who = riya) => P(`/videos/${id}/play`, { token: who.token, method: 'POST', jar });
  const get = (src, jar, headers = {}) => call(src, { tenant: null, jar, headers: { Range: 'bytes=0-99', ...headers } });

  // ── The name on the video ──
  const start = await guard();
  check('a business line starts with the name on and one screen off, and is told how many videos play from other sites', start.body.watermark === true && start.body.oneScreen === false && start.body.outside >= 1, start.body);
  const p1 = await play(v1, laptop);
  const custCode = code.code ?? code.customer?.code;
  check('a student gets their own name, last digits and number for the video, never the full mobile or email', p1.body.mark === `Riya Guard · ••${riya.mobile.slice(-4)} · ${custCode}` && !JSON.stringify(p1.body).includes(riya.mobile) && !JSON.stringify(p1.body).includes(riya.email), p1.body);
  const py = await play(yt, laptop);
  check('a YouTube video carries the name too', py.body.kind === 'iframe' && py.body.mark === p1.body.mark, py.body);
  const staff = await call(`/api/v1/videos/${v1}/preview`, { ...M, method: 'POST', jar: {} });
  check('a staff preview shows the staff member’s name', /· Staff$/.test(staff.body.mark), staff.body);

  // ── The address ──
  check('the browser’s mark is out of reach of page scripts and signs nobody in', /HttpOnly/i.test(laptop.set) && /SameSite=Lax/i.test(laptop.set) && !laptop.set.startsWith('ubos_'), laptop.set);
  const own = await get(p1.body.src, laptop, { 'Sec-Fetch-Dest': 'video' });
  check('the video plays in the browser that opened it', own.status === 206 && own.buf.equals(file.subarray(0, 100)), own.status);
  const noCookie = await get(p1.body.src), other = await get(p1.body.src, { uvd: randomBytes(24).toString('base64url') });
  check('a copied address gives nothing to a download program or another browser', noCookie.status === 403 && noCookie.body.code === 'STREAM_DEVICE' && other.status === 403, [noCookie.body, other.body]);
  const dest = []; for (const d of ['document', 'iframe', 'empty']) dest.push(await get(p1.body.src, laptop, { 'Sec-Fetch-Dest': d }));
  check('in the same browser it does not open as a page or a download', dest.every((r) => r.status === 403 && r.body.code === 'STREAM_ONLY_PLAYER'), dest.map((r) => r.body));
  await play(v1, phone);
  const [v, exp, , kind, sig] = new URL(p1.body.src).searchParams.get('p').split('.');
  const phoneDev = new URL((await play(v1, phone)).body.src).searchParams.get('p').split('.')[2];
  const swapped = p1.body.src.replace(/p=.*/, `p=${v}.${exp}.${phoneDev}.${kind}.${sig}`), wrongVideo = p1.body.src.replace(v1, v2);
  const oldKind = p1.body.src.replace(/p=.*/, `p=${v}.${exp}.${sig}`);
  check('the browser, the video and the time in an address cannot be changed', (await get(swapped, phone)).status === 403 && (await get(wrongVideo, laptop)).status === 403 && (await get(oldKind, laptop)).status === 403 && (await get(p1.body.src.replace(`.${kind}.`, '.x.'), laptop)).status === 403);

  // ── Download programs and scripts that have the cookie as well ──
  const chrome = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36' };
  const strict = (await P(`/videos/${v1}/play`, { token: riya.token, method: 'POST', jar: laptop, headers: { ...chrome, 'Sec-Fetch-Dest': 'empty' } })).body.src;
  const [silent, player] = [await get(strict, laptop), await get(strict, laptop, { 'Sec-Fetch-Dest': 'video' })];
  check('a download program that copies the cookie from Chrome is refused', silent.status === 403 && silent.body.code === 'STREAM_ONLY_PLAYER' && player.status === 206, [silent.body, player.status]);
  check('and cannot turn the strict address into a loose one', (await get(strict.replace(/\.s\./, '.o.'), laptop)).status === 403);
  const big = (await call('/api/v1/videos', { ...M, method: 'POST', body: { packageId: course.id, title: 'Long class', source: 'upload' } })).body.id;
  // A real MP4 frame (the length, 100 seconds, stands at the end) around noise.
  const box = (name, body) => { const h = Buffer.alloc(8); h.writeUInt32BE(8 + body.length); h.write(name, 4, 'latin1'); return Buffer.concat([h, body]); };
  const mvhd = Buffer.alloc(100); mvhd.writeUInt32BE(1000, 12); mvhd.writeUInt32BE(100_000, 16);
  const noise = Buffer.concat([box('ftyp', Buffer.from('isom0000')), box('mdat', randomBytes(10 * 1024 * 1024)), box('moov', box('mvhd', mvhd))]);
  const BIG = noise.length, part = 4 * 1024 * 1024;
  for (let at = 0; at < BIG; at += part) await call(`/api/v1/videos/${big}/file`, { ...M, method: 'PUT', raw: noise.subarray(at, at + part), headers: { 'Content-Type': 'video/mp4', 'Content-Range': `bytes ${at}-${Math.min(BIG, at + part) - 1}/${BIG}` } });
  const longSrc = (await play(big, laptop)).body.src, t0 = Date.now();
  let at = 0, first = 0, same = true;
  while (at < BIG) { const r = await get(longSrc, laptop, { 'Sec-Fetch-Dest': 'video', Range: `bytes=${at}-` }); if (r.status !== 206 || !r.buf.length) { same = false; break; } same &&= r.buf.equals(noise.subarray(at, at + r.buf.length)); at += r.buf.length; if (!first && at >= 6 * 1024 * 1024) first = Date.now() - t0; }
  const took = Date.now() - t0;
  check('a student starts at once, but a script cannot pull the whole file at full speed', same && first < 1500 && took > 5000, { first, took, at });
  const rush = await Promise.all(Array.from({ length: 12 }, (_, i) => get(longSrc, laptop, { 'Sec-Fetch-Dest': 'video', Range: `bytes=${i * 1000}-${i * 1000 + 262_143}` })));
  check('asking many times at once does not make it faster', rush.every((r) => [206, 429].includes(r.status)) && Date.now() - t0 - took > 1000, [rush.map((r) => r.status), Date.now() - t0 - took]);
  check('another student is not slowed down', await (async () => { const jar = {}, s = Date.now(); const r = await get((await play(big, jar, kabir)).body.src, jar); return r.status === 206 && Date.now() - s < 1500; })());

  // ── Uploaded videos only ──
  await guard({ ownOnly: true });
  const link = { packageId: course.id, title: 'Another link', source: 'drive', url: 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUv/view' };
  const refused = await call('/api/v1/videos', { ...M, method: 'POST', body: link }), swap = await call(`/api/v1/videos/${yt}`, { ...M, method: 'PATCH', body: { url: 'https://youtu.be/aaaaaaaaaaa' } });
  check('with “uploaded only” no link can be added or changed; the title still can', refused.body.code === 'OWN_ONLY' && swap.body.code === 'OWN_ONLY' && (await call(`/api/v1/videos/${yt}`, { ...M, method: 'PATCH', body: { title: 'Old link' } })).status === 200, [refused.body, swap.body]);
  check('links that are there already still play', (await play(yt, laptop)).status < 300);
  await guard({ ownOnly: false });
  const badJar = { uvd: 'short;x' }; await play(v1, badJar);
  check('a mark that UBOS did not make is replaced', /^[\w-]{32}$/.test(badJar.uvd), badJar);

  // ── One screen at a time ──
  const free = [await get(p1.body.src, laptop), await get((await play(v1, phone)).body.src, phone)];
  check('without the rule two screens may play', free.every((r) => r.status === 206), free.map((r) => r.status));
  const noRight = [await guard({ oneScreen: true }, { token: rm, workspace: VASTU }), await guard(null, { token: rm, workspace: VASTU })];
  check('only people who manage events see or change the protection', noRight.every((r) => r.status === 403), noRight.map((r) => r.status));
  const wrong = [await guard({ oneScreen: 'yes' }), await guard({ download: true })];
  const on = await guard({ oneScreen: true });
  check('one setting changes alone; unknown ones are refused', wrong.every((r) => r.status === 400) && on.body.oneScreen === true && on.body.watermark === true, [wrong.map((r) => r.status), on.body]);
  const a1 = (await play(v1, laptop)).body, a2 = (await play(v2, laptop)).body;
  const tabs = [await get(a1.src, laptop), await get(a2.src, laptop)];
  check('two tabs of one browser are one screen', tabs.every((r) => r.status === 206), tabs.map((r) => r.status));
  const b1 = (await play(v2, phone)).body;
  const [lap, pho] = [await get(a1.src, laptop), await get(b1.src, phone)];
  check('opening a video on the phone stops the laptop', lap.status === 403 && lap.body.code === 'STREAM_TAKEN' && pho.status === 206, [lap.body, pho.status]);
  const why = await get(a1.src, laptop, { 'Sec-Fetch-Dest': 'empty' });
  check('the stopped page can ask why', why.body.code === 'STREAM_TAKEN', why.body);
  const prog = (id, jar) => P(`/videos/${id}/progress`, { token: riya.token, method: 'POST', jar, body: { watchedSeconds: 30, position: 40, duration: 100 } });
  const [pl, pp] = [await prog(v1, laptop), await prog(v2, phone)];
  check('the laptop hears it with its next progress report, and what was watched still counts', pl.body.taken === true && pl.body.percent === 40 && pp.body.taken === false, [pl.body, pp.body]);
  const back = (await play(v1, laptop)).body;
  check('“Play here” brings it back, and then the phone stops', (await get(back.src, laptop)).status === 206 && (await get(b1.src, phone)).status === 403);
  await play(v1, phone, kabir);
  check('another student does not disturb it', (await get(back.src, laptop)).status === 206);
  const staffJar = {}; const prev = await call(`/api/v1/videos/${v1}/preview`, { ...M, method: 'POST', jar: staffJar });
  check('a staff preview neither stops a student nor is stopped', (await get(prev.body.src, staffJar)).status === 206 && (await get(back.src, laptop)).status === 206);
  await guard({ watermark: false });
  const plain = (await play(v1, laptop)).body;
  check('the name can be switched off; nothing else changes', plain.mark === null && (await guard()).body.oneScreen === true, plain);

  // ── Other business lines, other organizations, records ──
  const line2 = await guard(null, { token: admin, workspace: OTHER });
  const abcWs = (await call('/api/v1/auth/me', { token: abc, tenant: 'abc' })).body.workspaces[0].id;
  const abcSees = await call('/api/v1/videos/protection', { token: abc, tenant: 'abc', workspace: abcWs });
  const abcTake = await get(back.src.replace('/mycompany/', '/abc/'), laptop);
  check('another business line and another organization keep their own settings, and addresses do not cross', line2.body.watermark === true && line2.body.oneScreen === false && abcSees.body.oneScreen === false && [403, 404].includes(abcTake.status), [line2.body, abcSees.body, abcTake.status]);
  const audit = JSON.stringify((await call('/api/v1/audit-logs', { token: admin })).body);
  check('changes to the protection are in the audit log', audit.includes('class_video.protection_changed'));
  await play(v1, phone, kabir);
  const merged = await call('/api/v1/customers/merge', { token: admin, method: 'POST', body: { primaryId: riya.id, duplicateId: kabir.id, reason: 'Same person' } });
  const after = await play(v1, laptop);
  check('merging two students who both watched keeps one seat', merged.status < 300 && (await get(after.body.src, laptop)).status === 206, merged.body);
} catch (e) { console.error(e); failures++; }
console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
