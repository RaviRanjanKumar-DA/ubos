// End-to-end checks for slice 8.16 (class recordings from Zoom go into the course): set-up and signed messages, matching
// by event and by fixed meeting, choosing the best file, parts, copying in pieces with going on after a cut, a check
// before students see it, left out, failed and tried again, the search for missed ones, permissions, isolation.
// Zoom is a local stand-in on :4597. Usage: yarn verify:recordings   (Mailpit running, freshly seeded API with ZOOM_STANDIN_URL=http://localhost:4597 RECORDING_TICK_MS=1000)

import { createServer } from 'node:http';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
const MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025';
const STORE = process.env.STORAGE_DIR;
const SECRET = 'zoom-secret-token-test';
const STANDIN = 'http://localhost:4597';
let failures = 0;
const check = (name, cond, detail) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 500)}` : ''}`); if (!cond) failures++; };
let watching = ''; // the browser's mark that videos are tied to (8.17)
async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body, raw, headers = {} } = {}) {
  const h = { 'Content-Type': 'application/json', ...headers };
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  if (workspace) h['X-Workspace'] = workspace;
  if (watching) h.Cookie = watching;
  const res = await fetch(path.startsWith('http') ? path : API + path, { method, headers: h, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  watching = res.headers.get('set-cookie')?.match(/uvd=[^;]+/)?.[0] ?? watching;
  const buf = Buffer.from(await res.arrayBuffer());
  let json; try { json = JSON.parse(buf.toString()); } catch { json = buf.toString(); }
  return { status: res.status, body: json, buf };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 20_000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await sleep(300); } };
const login = async (id, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier: id, password: PASSWORD } })).body.accessToken;
const sha = (b) => createHash('sha256').update(b).digest('hex');

// ── Zoom stand-in ──
const mp4 = (n) => { const b = randomBytes(n); b.writeUInt32BE(24, 0); b.write('ftypisom', 4); return b; };
const files = new Map(); // path → { data, cutOnce, status, type, needToken }
const seen = []; // requests for files
let apiMeetings = [], accountAllowed = true, tokenCalls = 0;
const byUuid = new Map();
const server = createServer((req, res) => {
  const u = new URL(req.url, STANDIN);
  const json = (code, b) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(b)); };
  if (u.pathname === '/oauth/token') {
    tokenCalls++;
    const ok = req.headers.authorization === `Basic ${Buffer.from('zoom-client:zoom-client-secret').toString('base64')}` && u.searchParams.get('account_id') === 'acc-1';
    return ok ? json(200, { access_token: 'oauth-token' }) : json(400, { reason: 'Invalid client_id or client_secret' });
  }
  if (u.pathname === '/v2/accounts/me/recordings') return accountAllowed ? json(200, { meetings: apiMeetings }) : json(400, { message: 'Invalid access token, does not contain scopes' });
  if (u.pathname === '/v2/users/me/recordings') return json(200, { meetings: apiMeetings });
  const one = u.pathname.match(/^\/v2\/meetings\/(.+)\/recordings$/);
  if (one) { const m = byUuid.get(decodeURIComponent(decodeURIComponent(one[1]))); return m ? json(200, { ...m, download_access_token: 'fresh-token' }) : json(404, { message: 'This recording does not exist' }); }
  const f = files.get(u.pathname);
  if (!f) { res.writeHead(404); return res.end(); }
  seen.push({ path: u.pathname, auth: req.headers.authorization, range: req.headers.range });
  if (f.redirect) { res.writeHead(302, { Location: f.redirect }); return res.end(); }
  if (f.token && req.headers.authorization !== `Bearer ${f.token}`) { res.writeHead(401); return res.end(); }
  if (f.type) { res.writeHead(200, { 'Content-Type': f.type }); return res.end('<html>Sign in</html>'); }
  const from = Number(req.headers.range?.match(/bytes=(\d+)-/)?.[1] ?? 0);
  res.writeHead(from ? 206 : 200, { 'Content-Type': 'video/mp4', 'Content-Length': f.data.length - from });
  if (f.cutOnce) { f.cutOnce = false; res.write(f.data.subarray(from, from + 6 * 1024 * 1024)); return setTimeout(() => res.destroy(), 700); }
  res.end(f.data.subarray(from));
});
await new Promise((r) => server.listen(4597, r));
const other = createServer((req, res) => { seen.push({ path: `other${req.url}`, auth: req.headers.authorization }); const f = files.get('/far'); res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': f.data.length }); res.end(f.data); });
await new Promise((r) => other.listen(4596, r));

const admin = await login('admin@mycompany.local');
const manager = await login('manager@mycompany.local');
const rm = await login('arjun');
const abc = await login('admin@abc.local', 'abc');
const me = (await call('/api/v1/auth/me', { token: admin })).body;
const VASTU = me.workspaces.find((w) => w.name.startsWith('Vastu')).id;
const OTHER = me.workspaces.find((w) => w.id !== VASTU).id;
const A = { token: admin, workspace: VASTU }, M = { token: manager, workspace: VASTU };
const stamp = Date.now();
const num = (n) => `9${String(stamp).slice(-8)}${String(n).padStart(2, '0')}`;
const iso = (min) => new Date(Date.now() + min * 60_000).toISOString();
const list = async (who = A) => (await call('/api/v1/recordings', who)).body;
const row = async (topicOrTitle, who = A) => (await list(who)).rows?.find((r) => r.title.includes(topicOrTitle) || r.topic === topicOrTitle);
const videos = async (pkg) => (await call(`/api/v1/videos?packageId=${pkg}`, A)).body;
const act = (id, path, body = {}, who = M) => call(`/api/v1/recordings/${id}/${path}`, { ...who, method: 'POST', body });
let n = 0;
/** A recorded meeting as Zoom tells it. `parts`: [startMin, minutes, data, extra] */
const meeting = (id, topic, parts, token = 'hook-token') => {
  const uuid = `/ab+${stamp}${++n}==`;
  const recording_files = parts.flatMap(([start, min, data, extra = {}], i) => {
    const path = `/rec/download/${n}-${i}`;
    files.set(path, { data, token, ...extra });
    const base = { recording_start: iso(start), recording_end: iso(start + min), status: 'completed' };
    return [
      { ...base, id: `${n}-${i}-a`, file_type: 'M4A', recording_type: 'audio_only', download_url: `${STANDIN}/audio` },
      { ...base, id: `${n}-${i}-g`, file_type: 'MP4', recording_type: 'gallery_view', download_url: `${STANDIN}/wrong-layout`, file_size: 1 },
      { ...base, id: `${n}-${i}-v`, file_type: 'MP4', recording_type: 'shared_screen_with_speaker_view', download_url: extra.url ?? STANDIN + path, file_size: extra.size ?? data.length },
    ];
  });
  const m = { id: Number(id), uuid, topic, recording_files };
  byUuid.set(uuid, m);
  return m;
};
/** Where the store keeps a video (one folder for each organization). */
const onDisk = (id) => (STORE ? readdirSync(STORE).map((d) => join(STORE, d, 'videos', id)).find((f) => existsSync(f)) : undefined);
let hookUrl = '';
const send = (body, { secret = SECRET, at = Math.floor(Date.now() / 1000), tamper = false } = {}) => {
  const raw = JSON.stringify(body);
  const sig = `v0=${createHmac('sha256', secret).update(`v0:${at}:${raw}`).digest('hex')}`;
  return call(hookUrl, { tenant: null, method: 'POST', raw: tamper ? raw.replace('Zoom', 'Zoon') : raw, headers: { 'x-zm-request-timestamp': String(at), 'x-zm-signature': sig } });
};
const done = (m, token = 'hook-token') => send({ event: 'recording.completed', payload: { account_id: 'acc-1', object: m }, download_token: token });

try {
  const course = (await call('/api/v1/products', { ...A, method: 'POST', body: { name: `Recorded Course ${stamp}`, mrpPaise: 500_000, gstRate: 18, accessKind: 'course', validityDays: 365 } })).body;
  const plain = (await call('/api/v1/products', { ...A, method: 'POST', body: { name: `Plain Item ${stamp}`, mrpPaise: 10_000, gstRate: 18 } })).body;

  // ── Set-up ──
  const before = await list();
  check('before Zoom is connected the page says so and offers the courses', before.connected === false && before.courses.some((c) => c.id === course.id) && !before.courses.some((c) => c.id === plain.id), before);
  const early = await call('/api/v1/recordings/sync', { ...M, method: 'POST' });
  check('looking on Zoom without a connection explains what to do', early.status === 400 && early.body.code === 'ZOOM_OFF', early.body);
  const values = { accountId: 'acc-1', apiKey: 'zoom-client', apiSecret: 'zoom-client-secret', webhookSecret: SECRET };
  const noSecret = await call('/api/v1/integrations/zoom/setup', { token: admin, method: 'PUT', body: { values: { ...values, webhookSecret: '' }, activate: true } });
  check('the Secret Token is needed, because messages are checked with it', noSecret.status === 400, noSecret.body);
  await call('/api/v1/integrations/zoom/setup', { token: admin, method: 'PUT', body: { values, activate: true } });
  const setup = (await call('/api/v1/integrations/zoom/setup', { token: admin })).body;
  hookUrl = setup.webhookUrl;
  check('saving the Zoom app gives a private webhook address and hides the secrets', /\/hooks\/mycompany\/zoom\//.test(hookUrl) && !JSON.stringify(setup).includes('zoom-client-secret') && !JSON.stringify(setup).includes(SECRET), setup.values);
  const valid = await call(hookUrl, { tenant: null, method: 'POST', body: { event: 'endpoint.url_validation', payload: { plainToken: 'qgg8vlvZRS6UYooatFL8Aw' } } });
  check('Zoom’s address check is answered as Zoom asks', valid.status === 200 && valid.body.plainToken === 'qgg8vlvZRS6UYooatFL8Aw' && valid.body.encryptedToken === createHmac('sha256', SECRET).update('qgg8vlvZRS6UYooatFL8Aw').digest('hex'), valid.body);
  const oracle = await call(hookUrl, { tenant: null, method: 'POST', body: { event: 'endpoint.url_validation', payload: { plainToken: `v0:${Math.floor(Date.now() / 1000)}:{"event":"recording.completed"}` } } });
  check('that check cannot be used to get a forged message signed', oracle.status === 400 && !oracle.body.encryptedToken, oracle.body);

  // ── A class with an event ──
  const badCourse = await call('/api/v1/events', { ...M, method: 'POST', body: { title: 'Wrong course', startsAt: iso(60), recordingPackageId: plain.id } });
  const badLink = await call('/api/v1/events', { ...M, method: 'POST', body: { title: 'Meet class', startsAt: iso(60), joinUrl: 'https://meet.google.com/abc-defg-hij', recordingPackageId: course.id } });
  check('an event takes only a real course, and a Zoom link with a meeting number', badCourse.body.code === 'PACKAGE_NOT_FOUND' && badLink.body.code === 'NO_MEETING_NUMBER', [badCourse.body, badLink.body]);
  const ev = (await call('/api/v1/events', { ...M, method: 'POST', body: { title: `Lo Shu Grid ${stamp}`, kind: 'class', startsAt: iso(-70), endsAt: iso(120), joinUrl: `https://us02web.zoom.us/j/${num(1)}?pwd=x`, recordingPackageId: course.id } })).body;
  await call('/api/v1/events', { ...M, method: 'POST', body: { title: `Same link last week ${stamp}`, startsAt: iso(-7 * 1440), joinUrl: `https://us02web.zoom.us/j/${num(1)}`, recordingPackageId: course.id } });
  await call(`/api/v1/events/${ev.id}`, { ...M, method: 'PATCH', body: { status: 'published' } });
  const page = await call(`/public/events/mycompany/${ev.slug}`, { tenant: null });
  check('the registration page says that the class is recorded, and never shows the link', page.body.recorded === true && !JSON.stringify(page.body).includes('zoom.us'), page.body);
  const moved = await call(`/api/v1/events/${ev.id}`, { ...M, method: 'PATCH', body: { joinUrl: 'https://zoom.us/my/teacher' } });
  const kept = (await call(`/api/v1/events/${ev.id}`, M)).body;
  check('a later change of the link is checked too; other edits leave the choice alone', moved.body.code === 'NO_MEETING_NUMBER' && kept.recordingPackageId === course.id, [moved.body, kept.recordingPackageId]);

  const big = mp4(9 * 1024 * 1024 + 4321), small = mp4(300_000);
  const m1 = meeting(num(1), 'Zoom topic of the class', [[-65, 40, big, { cutOnce: true }], [-20, 10, small], [-5, 1, mp4(1000)]]);
  const forged = await send({ event: 'recording.completed', payload: { object: m1 }, download_token: 'x' }, { secret: 'guess' });
  const changed = await send({ event: 'recording.completed', payload: { object: m1 }, download_token: 'x' }, { tamper: true });
  const old = await send({ event: 'recording.completed', payload: { object: m1 }, download_token: 'x' }, { at: Math.floor(Date.now() / 1000) - 4 * 3600 });
  check('messages with a wrong signature, changed text or an old time are refused', [forged, changed, old].every((r) => r.status === 401) && !(await list()).rows.length, [forged.status, changed.status, old.status]);
  const ok1 = await done(m1);
  const again = await done(m1);
  check('a real message is noted once, also when Zoom repeats it', ok1.body.added === 3 && ok1.body.matched === 3 && again.body.added === 0, [ok1.body, again.body]);
  const cut = await until(async () => { const r = (await list()).rows.find((x) => x.title.includes('Part 1')); return r?.nextAttemptAt ? r : null; });
  check('a copy that is cut off is tried again later by itself, with the reason shown', cut?.status === 'waiting' && !!cut.error, cut);
  await act(cut.id, 'retry');
  const vids = await until(async () => { const v = await videos(course.id); return v.length === 2 ? v : null; });
  check('the class is in the course by itself, named after the event, in the right order, too short a piece left out', vids?.length === 2 && vids.every((v) => v.title.startsWith(`Lo Shu Grid ${stamp} · `) && v.uploadStatus === 'ready' && v.eventId === ev.id) && vids.some((v) => v.title.endsWith('Part 1') && v.durationSec === 2400), vids);
  const partReq = seen.filter((s) => s.path === '/rec/download/1-0');
  check('the second try goes on where the first stopped', partReq.length === 2 && /^bytes=\d{7}/.test(partReq[1].range ?? ''), partReq);
  check('the best layout is taken: screen with teacher, not the gallery or the sound', !seen.some((s) => /wrong|audio/.test(s.path)), seen);
  const short = (await list()).rows.find((r) => r.status === 'skipped');
  check('the short piece is listed as left out', short?.error === 'Shorter than 2 minutes', short);
  const v1 = vids.find((v) => v.title.endsWith('Part 1'));
  const play = (await call(`/api/v1/videos/${v1.id}/preview`, { ...M, method: 'POST' })).body;
  let got = Buffer.alloc(0);
  while (got.length < big.length) { const r = await call(play.src, { tenant: null, headers: { Range: `bytes=${got.length}-` } }); if (r.status !== 206) break; got = Buffer.concat([got, r.buf]); }
  check('the copied video plays and is exactly the one on Zoom', sha(got) === sha(big), [got.length, big.length]);
  const file = onDisk(v1.id);
  if (STORE) check('it is stored encrypted, with no unencrypted rest', !!file && !readFileSync(file).includes(big.subarray(5000, 5064)) && !existsSync(`${file}.part`), file);
  const bell = (await call('/api/v1/notifications', M)).body;
  check('the person who made the event is told', JSON.stringify(bell).includes('Class recording added: Lo Shu Grid'), bell);

  // ── A fixed meeting, checked first ──
  const rmRoom = await call('/api/v1/recordings/rooms', { token: rm, workspace: VASTU, method: 'POST', body: { meeting: num(2), name: 'No right', packageId: course.id } });
  const noNumber = await call('/api/v1/recordings/rooms', { ...M, method: 'POST', body: { meeting: 'https://zoom.us/my/teacher', name: 'Personal', packageId: course.id } });
  const room = await call('/api/v1/recordings/rooms', { ...M, method: 'POST', body: { meeting: `https://zoom.us/j/${num(2)}`, name: `Daily class ${stamp}`, packageId: course.id, review: true } });
  const twice = await call('/api/v1/recordings/rooms', { ...M, method: 'POST', body: { meeting: num(2), name: 'Again', packageId: course.id } });
  check('a meeting used for every class is added once, by people with the permission', rmRoom.status === 403 && noNumber.body.code === 'NO_MEETING_NUMBER' && room.status === 201 && twice.body.code === 'MEETING_TAKEN', [rmRoom.status, noNumber.body, room.body, twice.body]);
  files.set('/far', { data: mp4(120_000) });
  await done(meeting(num(2), 'Daily', [[-90, 60, files.get('/far').data, { redirect: 'http://localhost:4596/file' }]]));
  const rev = await until(async () => { const r = await row(`Daily class ${stamp}`); return r?.status === 'review' ? r : null; });
  const far = seen.find((s) => s.path.startsWith('other'));
  check('Zoom may send the file from another server; the token is not passed on to it', rev?.status === 'review' && far && !far.auth, [rev, far]);
  const revVid = (await videos(course.id)).find((v) => v.id === rev.videoId);
  const staffPlay = await call(`/api/v1/videos/${rev.videoId}/preview`, { ...M, method: 'POST' });
  const staffSrc = await call(staffPlay.body.src, { tenant: null, headers: { Range: 'bytes=0-99' } });
  check('a recording waiting for a check plays for staff', revVid?.uploadStatus === 'review' && staffSrc.status === 206, [revVid, staffSrc.status]);
  // A student of the course, in the customer portal
  const email = `student.${stamp}@example.com`;
  const lead = (await call('/api/v1/leads', { ...A, method: 'POST', body: { name: 'Riya Student', mobile: `97${String(stamp).slice(-8)}`, email, customFields: { property_type: 'Home' } } })).body;
  const customerId = (await call(`/api/v1/leads/${lead.id ?? lead.lead?.id}`, A)).body.customerId;
  await call('/api/v1/portal/settings', { token: admin, method: 'PUT', body: { isEnabled: true, title: 'Desk', welcome: null, brandColor: '#0A7F5C', supportEmail: null, supportPhone: null, showInvoices: true, showTickets: true, showAccess: true, showDocuments: true, smsTemplateId: null, ticketWorkspaceId: VASTU } });
  await call('/api/v1/access', { ...M, method: 'POST', body: { customerId, packageId: course.id } });
  const P = (path, opts = {}) => call(`/portal/v1/mycompany${path}`, { tenant: null, ...opts });
  const l = await P('/login', { method: 'POST', body: { identifier: email } });
  const code = (await until(async () => ((await (await fetch(`${MAILPIT}/api/v1/messages`)).json()).messages ?? []).find((m) => m.To?.some((x) => x.Address === email))))?.Subject?.match(/\d{6}/)?.[0];
  const student = { token: (await P('/verify', { method: 'POST', body: { challenge: l.body.challenge, code } })).body.token };
  const sees = async () => ((await P('/videos', student)).body[0]?.videos ?? []).map((v) => v.id);
  const studentPlay = await P(`/videos/${rev.videoId}/play`, { ...student, method: 'POST' });
  const first = await sees();
  check('students see the finished classes, but not the one waiting for a check', first.includes(v1.id) && !first.includes(rev.videoId) && studentPlay.status === 404, [first, studentPlay.status]);
  const rmPub = await act(rev.id, 'publish', {}, { token: rm, workspace: VASTU });
  const pub = await act(rev.id, 'publish', { title: `Checked class ${stamp}` });
  const pub2 = await act(rev.id, 'publish');
  const ready = (await videos(course.id)).find((v) => v.id === rev.videoId);
  check('after the check it is shown to students under the title chosen, once', rmPub.status === 403 && pub.status === 200 && pub2.status === 400 && ready.uploadStatus === 'ready' && ready.title === `Checked class ${stamp}` && (await sees()).includes(rev.videoId), [rmPub.status, pub.body, pub2.body, ready]);
  const lateSkip = await act(rev.id, 'skip');
  check('a video already in the course is not taken away by “leave out”', lateSkip.status === 400, lateSkip.body);
  await done(meeting(num(2), 'Daily', [[-30, 20, small]], 'fresh-token'), 'fresh-token');
  const rev2 = await until(async () => (await list()).rows.find((r) => r.title.startsWith(`Daily class ${stamp}`) && r.status === 'review'));
  await act(rev2.id, 'skip');
  const gone = await call(`/api/v1/videos/${rev2.videoId}/preview`, { ...M, method: 'POST' });
  check('a recording left out at the check leaves the course and the disk', gone.status === 404 && !(await videos(course.id)).some((v) => v.id === rev2.videoId) && !onDisk(rev2.videoId), gone.body);
  await act(rev2.id, 'assign', { packageId: course.id, review: false });
  const back = await until(async () => { const r = (await list()).rows.find((x) => x.id === rev2.id); return r?.status === 'ready' ? r : null; });
  check('it can still be put back: Zoom is asked for it again with a new token', !!back && back.videoId !== rev2.videoId, [back, tokenCalls]);

  // ── A course with chapters ──
  const built = (await call('/api/v1/courses', { ...M, method: 'POST', body: { packageId: course.id, withVideos: false } })).body;
  await done(meeting(num(2), 'Chapter one', [[-600, 30, small]], 'fresh-token'), 'fresh-token');
  const r3 = await until(async () => { const r = await row('Chapter one'); return r?.status === 'review' ? r : null; });
  const chapters = async () => (await call(`/api/v1/courses/${built.id}`, M)).body.chapters;
  const waiting = JSON.stringify(await chapters());
  await act(r3.id, 'publish', { title: 'First live lesson' });
  const made = (await chapters()).at(-1);
  await call(`/api/v1/courses/${built.id}/chapters/${made.id}`, { ...M, method: 'PATCH', body: { title: 'Doubt classes' } });
  await done(meeting(num(1), 'Chapter two', [[-60, 30, small]], 'fresh-token'), 'fresh-token');
  const lastCh = await until(async () => { const c = (await chapters()).at(-1); return c.lessons.length === 2 ? c : null; });
  check('in a course with chapters the recording becomes a lesson, only after the check, and later ones follow into the same chapter', !waiting.includes('First live lesson') && made.lessons.length === 1 && made.title === 'Live classes' && made.lessons[0].title === 'First live lesson' && lastCh?.title === 'Doubt classes', [made, lastCh]);

  // ── Meetings without a course ──
  const secret = meeting(num(3), `Salary talk ${stamp}`, [[-50, 30, small]]);
  const un = await done(secret);
  const mgrSees = await row(`Salary talk ${stamp}`, M), adminSees = await row(`Salary talk ${stamp}`);
  check('a meeting without a course is not copied, and only people who manage integrations see its name', un.body.matched === 0 && adminSees?.status === 'unmatched' && !mgrSees && !seen.some((s) => s.path === secret.recording_files[2].download_url.replace(STANDIN, '')), [un.body, mgrSees, adminSees]);
  const mgrTake = await act(adminSees.id, 'assign', { packageId: course.id });
  const wrongPkg = await act(adminSees.id, 'assign', { packageId: plain.id }, A);
  check('others cannot take it by its id, and it cannot go into something that is not a course', mgrTake.status === 404 && wrongPkg.body.code === 'PACKAGE_NOT_FOUND', [mgrTake.body, wrongPkg.body]);
  await act(adminSees.id, 'skip', {}, A);

  // ── Problems ──
  await done(meeting(num(2), 'Expired token', [[-200, 30, small]], 'fresh-token'), 'too-old');
  const freshOk = await until(async () => { const r = await row('Expired token'); return r?.status === 'review' ? r : null; });
  check('an expired token is replaced by a new one from Zoom', !!freshOk, await row('Expired token'));
  await done(meeting(num(2), 'Login page', [[-260, 30, small, { type: 'text/html' }]]));
  const html = await until(async () => { const r = await row('Login page'); return r?.error ? r : null; });
  check('a web page instead of a video is never stored', html?.status === 'waiting' && html.error === 'Zoom did not send a video file', html);
  const lost = meeting(num(2), 'Deleted one', [[-320, 30, small]], 'nobody');
  byUuid.delete(lost.uuid);
  await done(lost, 'too-old');
  const failed = await until(async () => { const r = await row('Deleted one'); return r?.status === 'failed' ? r : null; });
  check('a recording deleted on Zoom is given up with the reason, and the person is told', failed?.error === 'This recording is no longer on Zoom' && JSON.stringify((await call('/api/v1/notifications', M)).body).includes('Class recording not added'), failed);
  await done(meeting(num(2), 'Huge one', [[-380, 30, small, { size: 3 * 1024 ** 3 }]]));
  const huge = await until(async () => { const r = await row('Huge one'); return r?.status === 'failed' ? r : null; });
  check('more than 2 GB is refused with what to do', huge?.error.includes('larger than 2 GB'), huge);
  await done(meeting(num(2), 'Evil one', [[-440, 30, small, { url: 'http://localhost:4000/health' }]]));
  const evil = await until(async () => { const r = await row('Evil one'); return r?.status === 'failed' ? r : null; });
  check('a file address outside Zoom is never opened', evil?.error === 'The file address is not a Zoom address', evil);

  // ── Search for missed ones ──
  apiMeetings = [m1, meeting(num(2), 'Missed class', [[-500, 45, small]], 'fresh-token'), meeting(num(4), 'Unknown meeting', [[-520, 45, small]])];
  accountAllowed = false;
  const sync = await call('/api/v1/recordings/sync', { ...M, method: 'POST' });
  const missed = await until(async () => { const r = await row('Missed class'); return r?.status === 'review' ? r : null; });
  check('looking on Zoom finds the class whose message never came, and nothing twice', sync.body.matched === 1 && sync.body.unmatched === 0 && !!missed && (await videos(course.id)).filter((v) => v.title.includes('Lo Shu Grid')).length === 3, [sync.body, missed]);

  // ── Changing and stopping ──
  await call(`/api/v1/recordings/rooms/${room.body.id}`, { ...M, method: 'PATCH', body: { name: `New name ${stamp}` } });
  const edited = (await list()).rooms.find((r) => r.id === room.body.id);
  check('changing the name of a meeting leaves its other choices alone', edited.name === `New name ${stamp}` && edited.review === true && edited.packageId === course.id, edited);
  const otherWs = await call(`/api/v1/recordings/rooms/${room.body.id}`, { token: admin, workspace: OTHER, method: 'DELETE' });
  await call(`/api/v1/recordings/rooms/${room.body.id}`, { ...M, method: 'DELETE' });
  const after = await done(meeting(num(2), 'After stop', [[-560, 30, small]]));
  check('another business line cannot stop it; after stopping, nothing more is copied', otherWs.status === 404 && after.body.matched === 0, [otherWs.status, after.body]);

  // ── Who sees what ──
  const rmList = await call('/api/v1/recordings', { token: rm, workspace: VASTU });
  const lineList = await list({ token: admin, workspace: OTHER });
  const abcWs = (await call('/api/v1/auth/me', { token: abc, tenant: 'abc' })).body.workspaces?.[0]?.id;
  const abcList = await call('/api/v1/recordings', { token: abc, tenant: 'abc', workspace: abcWs });
  const abcTake = await call(`/api/v1/recordings/${missed.id}/publish`, { token: abc, tenant: 'abc', workspace: abcWs, method: 'POST', body: {} });
  check('sales people, other business lines and other organizations see none of it', rmList.status === 403 && !lineList.rows.some((r) => r.packageId) && (abcList.status === 403 || abcList.body.rows?.length === 0) && [403, 404].includes(abcTake.status), [rmList.status, lineList.rows.length, abcList.status, abcTake.status]);
  const abcHook = await call(hookUrl.replace('/mycompany/', '/abc/'), { tenant: null, method: 'POST', body: {} });
  check('the webhook address works only for its own organization', abcHook.status === 404, abcHook.status);
  await call('/api/v1/integrations/zoom', { token: admin, method: 'PATCH', body: { status: 'inactive' } });
} catch (e) {
  console.error(e); failures++;
} finally { server.close(); other.close(); server.closeAllConnections?.(); other.closeAllConnections?.(); }

console.log(failures ? `\n${failures} check(s) failed` : '\nAll recording checks passed');
process.exit(failures ? 1 : 0);
