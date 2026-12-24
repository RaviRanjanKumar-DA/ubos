// End-to-end checks for slice 8.11 (course builder): building, ordering, files, publishing, lessons that open over days or
// one after the other, the student portal, video lock, new-lesson email, certificates, merge, permissions, isolation.
// Usage: yarn verify:courses   (freshly seeded API, Mailpit running)

const API = process.env.API_URL ?? 'http://localhost:4000';
const MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 500)}` : ''}`);
  if (!cond) failures++;
}
let watching = ''; // the browser's mark that videos are tied to (8.17)
async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body, raw, headers } = {}) {
  const h = { ...(raw ? {} : { 'Content-Type': 'application/json' }), ...headers };
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  if (workspace) h['X-Workspace'] = workspace;
  if (watching) h.Cookie = watching;
  const res = await fetch(path.startsWith('http') ? path : API + path, { method, headers: h, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  watching = res.headers.get('set-cookie')?.match(/uvd=[^;]+/)?.[0] ?? watching;
  const buf = Buffer.from(await res.arrayBuffer());
  let json; try { json = JSON.parse(buf.toString()); } catch { json = buf.toString(); }
  return { status: res.status, body: json, buf, headers: res.headers };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 10_000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await sleep(500); } };
const mails = async (to) => ((await (await fetch(`${MAILPIT}/api/v1/messages`)).json()).messages ?? []).filter((m) => m.To?.some((x) => x.Address === to));
const mailText = async (id) => (await (await fetch(`${MAILPIT}/api/v1/message/${id}`)).json()).Text ?? '';
const login = async (id, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier: id, password: PASSWORD } })).body.accessToken;

const [admin, manager, rm, abc] = [await login('admin@mycompany.local'), await login('manager@mycompany.local'), await login('arjun'), await login('admin@abc.local', 'abc')];
const lines = (await call('/api/v1/auth/me', { token: admin })).body.workspaces;
const VASTU = lines.find((w) => w.name.startsWith('Vastu')).id, OTHER = lines.find((w) => w.id !== VASTU).id;
const M = { token: manager, workspace: VASTU }, A = { token: admin, workspace: VASTU };
const stamp = Date.now();
const email = (n) => `course${n}.${stamp}@example.com`;
const istDay = (back) => new Date(Date.now() - back * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const C = (path, opts = {}) => call(`/api/v1/courses${path}`, { ...M, ...opts });
const post = (path, body, opts = {}) => C(path, { method: 'POST', body, ...opts });
const patch = (path, body) => C(path, { method: 'PATCH', body });
const P = (path, opts = {}) => call(`/portal/v1/mycompany${path}`, { tenant: null, ...opts });
const signIn = async (n) => {
  const l = await P('/login', { method: 'POST', body: { identifier: email(n) } });
  const code = await until(async () => (await mails(email(n))).map((m) => m.Subject?.match(/\b\d{6}\b/)?.[0]).find(Boolean));
  return (await P('/verify', { method: 'POST', body: { challenge: l.body.challenge, code } })).body.token;
};
const flat = (c) => c.chapters.flatMap((x) => x.lessons);
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(3000, 65), Buffer.from('\n%%EOF')]);

try {
  await fetch(`${MAILPIT}/api/v1/messages`, { method: 'DELETE' });
  await call('/api/v1/portal/settings', { token: admin, method: 'PUT', body: { isEnabled: true, title: 'Batraa Customer Desk', welcome: null, brandColor: '#0A7F5C', supportEmail: null, supportPhone: null, showInvoices: true, showTickets: true, showAccess: true, showDocuments: true, smsTemplateId: null, ticketWorkspaceId: VASTU } });
  const product = async (name) => (await call('/api/v1/products', { ...A, method: 'POST', body: { name: `${name} ${stamp}`, mrpPaise: 500_000, gstRate: 18, accessKind: 'course', validityDays: 365 } })).body;
  const video = async (packageId, title) => (await call('/api/v1/videos', { ...M, method: 'POST', body: { packageId, title, source: 'youtube', url: 'https://youtu.be/dQw4w9WgXcQ' } })).body;
  const customer = async (name, n) => (await call(`/api/v1/leads/${(await call('/api/v1/leads', { ...M, method: 'POST', body: { name, mobile: `96${String(stamp).slice(-6)}${n}${n}`, email: email(n), customFields: { property_type: 'Home' } } })).body.id}`, A)).body.customerId;
  const grant = (customerId, packageId, startsOn) => call('/api/v1/access', { ...M, method: 'POST', body: { customerId, packageId, startsOn } });
  const pkg = await product('Lo Shu Course'), pkg2 = await product('Second Course');
  const v1 = await video(pkg.id, 'Class 1'), v2 = await video(pkg.id, 'Class 2'), foreign = await video(pkg2.id, 'Other class');
  const riya = await customer('Riya Sharma', 1), kabir = await customer('Kabir Sethi', 2);
  await grant(riya, pkg.id); await grant(kabir, pkg.id, istDay(3));
  const riyaT = await signIn(1), kabirT = await signIn(2);

  // ── Permissions, starting ──
  const rmTry = [await call('/api/v1/courses', { token: rm, workspace: VASTU }), await call('/api/v1/courses', { token: rm, workspace: VASTU, method: 'POST', body: { packageId: pkg.id } })];
  check('only people who manage events can see or build courses', rmTry.every((r) => r.status === 403), rmTry.map((r) => r.status));
  const before = (await C('')).body.find((x) => x.packageId === pkg.id);
  check('a course product is listed with its students and videos before it is built', before?.course === null && before.students === 2 && before.videos === 2, before);
  const made = await post('', { packageId: pkg.id, withVideos: true });
  const twice = await post('', { packageId: pkg.id });
  const wrongLine = await post('', { packageId: pkg2.id }, { token: admin, workspace: OTHER });
  const id = made.body.id;
  let c = (await C(`/${id}`)).body;
  check('building starts once, with the class videos as the first chapter', made.status === 201 && twice.status === 409 && wrongLine.status === 404 && c.chapters.length === 1 && flat(c).map((l) => l.title).join() === 'Class 1,Class 2' && !c.isPublished, [made.status, twice.status, wrongLine.status, c]);
  const lib1 = (await P('/videos', { token: riyaT })).body, none = (await P('/courses', { token: riyaT })).body;
  check('while it is a draft, students keep their class videos as before', lib1[0]?.videos.length === 2 && none.length === 0, [lib1, none]);

  // ── Lessons ──
  const ch2 = (await post(`/${id}/chapters`, { title: 'Practice' })).body.id, ch1 = c.chapters[0].id;
  const text = (await post(`/${id}/lessons`, { chapterId: ch2, title: 'Read me first', kind: 'text', body: 'Hello <img src=x onerror=alert(1)>' })).body.id;
  const file = (await post(`/${id}/lessons`, { chapterId: ch2, title: 'Workbook', kind: 'file' })).body.id;
  const bad = [
    await post(`/${id}/lessons`, { chapterId: ch2, title: 'X video', kind: 'video', videoId: foreign.id }), await post(`/${id}/lessons`, { chapterId: ch2, title: 'X video', kind: 'video', videoId: v1.id }),
    await post(`/${id}/lessons`, { chapterId: ch2, title: 'X video', kind: 'video' }), await post(`/${id}/lessons`, { chapterId: ch2, title: 'X kind', kind: 'html' }), await post(`/${id}/lessons`, { chapterId: ch2, title: 'X extra', kind: 'text', fileKey: '../../etc/passwd' }),
    await patch(`/${id}/lessons/${text}`, { openDay: -1 }), await patch(`/${id}/lessons/${text}`, { videoId: v1.id }), await patch(`/${id}/lessons/${file}`, { fileKey: 'x' }),
  ];
  check('a video of another course, the same video twice, unknown kinds and hidden fields are refused', bad.map((r) => r.status).join() === '400,409,400,400,400,400,400,400', bad.map((r) => r.status));
  const put = (raw, name = 'work/../book.pdf', lesson = file) => C(`/${id}/lessons/${lesson}/file?name=${encodeURIComponent(name)}`, { method: 'POST', raw, headers: { 'Content-Type': 'application/octet-stream' } });
  const html = await put(Buffer.from('<html><script>alert(1)</script></html>'), 'book.pdf');
  const big = await put(Buffer.concat([PDF, Buffer.alloc(20 * 1024 * 1024)])).catch(() => ({ status: 400 }));
  const onText = await put(PDF, 'a.pdf', text);
  const okFile = await put(PDF);
  c = (await C(`/${id}`)).body;
  check('only a real PDF or picture under 20 MB is taken, with a safe name', html.status === 400 && big.status === 400 && onText.status === 400 && okFile.status === 200 && !/[/\\]/.test(flat(c).find((l) => l.id === file).fileName), [html.status, big.status, onText.status, okFile.status, flat(c).at(-1)]);
  const staffFile = await C(`/${id}/lessons/${file}/file`);
  check('staff can open the file they uploaded', staffFile.status === 200 && staffFile.buf.equals(PDF) && staffFile.headers.get('content-type').startsWith('application/pdf') && staffFile.headers.get('x-content-type-options') === 'nosniff', staffFile.status);
  const order = [{ id: ch2, lessons: [text, file] }, { id: ch1, lessons: flat(c).filter((l) => l.kind === 'video').map((l) => l.id) }];
  const lost = await C(`/${id}/order`, { method: 'PUT', body: { chapters: [{ id: ch2, lessons: [text] }, order[1]] } });
  const moved = await C(`/${id}/order`, { method: 'PUT', body: { chapters: order } });
  const [L1, L2] = order[1].lessons;
  check('chapters and lessons can be put in a new order; an order that loses a lesson is refused', lost.status === 409 && flat(moved.body).map((l) => l.id).join() === [text, file, L1, L2].join(), [lost.status, moved.body]);
  const full = await post(`/${id}/chapters/${ch2}/archive`);
  check('a chapter with lessons cannot be removed', full.status === 400, full.body);

  // ── Publishing, opening over days: one lesson each day ──
  const empty = (await post('', { packageId: pkg2.id })).body.id;
  const noLessons = await patch(`/${empty}`, { isPublished: true });
  const pub = await patch(`/${id}`, { about: 'Learn the grid', pace: 'steady', paceCount: 1, paceEvery: 1, emailNew: true, isPublished: true });
  check('an empty course cannot be published; a small change leaves the other settings alone', noLessons.status === 400 && pub.body.isPublished && pub.body.days === 3 && (await patch(`/${id}`, { about: 'Learn the grid well' })).body.pace === 'steady', [noLessons.body, pub.body]);
  const R = async (path, opts) => P(`/courses${path}`, { token: riyaT, ...opts }), K = async (path, opts) => P(`/courses${path}`, { token: kabirT, ...opts });
  const r1 = (await R('')).body[0], k1 = (await K('')).body[0];
  check('a new student has day one only and sees the date of the next; one who joined three days ago has four', flat(r1).map((l) => l.open).join() === 'true,false,false,false' && flat(r1)[1].opensAt === new Date(`${istDay(-1)}T00:00:00+05:30`).toISOString() && flat(k1).every((l) => l.open), [r1, k1]);
  check('shut lessons give away nothing but their title', !/Workbook.pdf|videoId|fileKey|onerror/.test(JSON.stringify([r1, k1])), null);
  const shut = [await R(`/${id}/lessons/${file}`), await R(`/${id}/lessons/${file}/file`), await R(`/${id}/lessons/${file}/done`, { method: 'POST' }), await R(`/${id}/lessons/${L1}`)];
  check('a lesson that is not open yet cannot be read, downloaded or finished', shut.every((r) => r.status === 403), shut.map((r) => r.status));
  const vShut = [await P(`/videos/${v1.id}/play`, { token: riyaT, method: 'POST' }), await P(`/videos/${v1.id}/progress`, { token: riyaT, method: 'POST', body: { watched: true } })];
  const lib2 = (await P('/videos', { token: riyaT })).body;
  check('its video does not play by a direct request either, and leaves the plain video list', vShut.every((r) => r.status === 404) && lib2.length === 0, [vShut.map((r) => r.status), lib2]);

  // ── Studying ──
  const early = await R(`/${id}/lessons/${text}/done`, { method: 'POST' });
  const read = await R(`/${id}/lessons/${text}`), fin = await R(`/${id}/lessons/${text}/done`, { method: 'POST' });
  const r2 = (await R('')).body[0];
  check('a text lesson opens and is marked finished', early.status === 400 && read.body.body.startsWith('Hello') && fin.status === 200 && r2.done === 1 && r2.of === 4 && r2.percent === 25, [early.status, read.body, fin.body, r2.percent]);
  await K(`/${id}/lessons/${file}`);
  const kf = await K(`/${id}/lessons/${file}/file`), noToken = await P(`/courses/${id}/lessons/${file}/file`);
  check('an open file downloads only for the signed-in student and is not cached', kf.buf.equals(PDF) && kf.headers.get('cache-control').includes('no-store') && noToken.status === 401, [kf.status, noToken.status]);
  await K(`/${id}/lessons/${file}/done`, { method: 'POST' });
  const tick = await K(`/${id}/lessons/${L1}/done`, { method: 'POST' });
  for (const v of [v1, v2]) { await P(`/videos/${v.id}/play`, { token: kabirT, method: 'POST' }); await P(`/videos/${v.id}/progress`, { token: kabirT, method: 'POST', body: { watched: true } }); }
  await K(`/${id}/lessons/${text}`); await K(`/${id}/lessons/${text}/done`, { method: 'POST' });
  const k2 = (await K('')).body[0];
  const people = (await C(`/${id}/students`)).body, cert = (await call(`/api/v1/certificates/people?packageId=${pkg.id}`, M)).body;
  const of = (n) => people.find((p) => p.name === n);
  check('a video lesson is finished by watching; the whole course adds up', tick.status === 400 && k2.finished && k2.percent === 100, [tick.status, k2]);
  check('staff see how far each student is and what comes next', people.length === 2 && of('Kabir Sethi').finished && of('Kabir Sethi').next === null && of('Riya Sharma').done === 1 && of('Riya Sharma').next === 'Workbook', people);
  check('the certificate list counts lessons: only the student who finished is ready', cert.find((p) => p.name === 'Kabir Sethi').ready && !cert.find((p) => p.name === 'Riya Sharma').ready, cert);
  const own = (await call('/api/v1/videos', { ...M, method: 'POST', body: { packageId: pkg2.id, title: 'Uploaded', source: 'upload' } })).body;
  await call(`/api/v1/videos/${own.id}/file`, { ...M, method: 'PUT', raw: Buffer.alloc(2000, 7), headers: { 'Content-Type': 'video/mp4', 'Content-Range': 'bytes 0-1999/2000' } });
  await grant(kabir, pkg2.id);
  const stream = (await P(`/videos/${own.id}/play`, { token: kabirT, method: 'POST' })).body;
  const cheat = await P(`/videos/${own.id}/progress`, { token: kabirT, method: 'POST', body: { watched: true } });
  const streamed = await call(stream.src, { tenant: null, headers: { Range: 'bytes=0-9' } });
  const upLesson = (await post(`/${empty}/lessons`, { chapterId: (await C(`/${empty}`)).body.chapters[0].id, title: 'Read before', kind: 'text', body: 'Text' })).body.id;
  const upVideo = (await post(`/${empty}/lessons`, { chapterId: (await C(`/${empty}`)).body.chapters[0].id, title: 'Other class', kind: 'video', videoId: foreign.id })).body.id;
  await patch(`/${empty}`, { isPublished: true, inOrder: true });
  const cut = await call(stream.src, { tenant: null, headers: { Range: 'bytes=0-9' } });
  check('an uploaded video cannot be ticked off unwatched, and its stream stops when the course no longer gives it', cheat.status === 400 && streamed.status === 206 && cut.status === 404, [cheat.status, streamed.status, cut.status]);

  // ── One after the other ──
  const s1 = (await K('')).body.find((x) => x.id === empty);
  const jump = await K(`/${empty}/lessons/${upVideo}`), jumpPlay = await P(`/videos/${foreign.id}/play`, { token: kabirT, method: 'POST' });
  await K(`/${empty}/lessons/${upLesson}`); await K(`/${empty}/lessons/${upLesson}/done`, { method: 'POST' });
  const next = await K(`/${empty}/lessons/${upVideo}`), nextPlay = await P(`/videos/${foreign.id}/play`, { token: kabirT, method: 'POST' });
  check('one after the other: the next lesson opens when the one before is finished', !flat(s1)[1].open && flat(s1)[1].needs === upLesson && jump.status === 403 && jumpPlay.status === 404 && next.status === 200 && nextPlay.status === 200, [s1, jump.status, jumpPlay.status, next.status, nextPlay.status]);

  // ── New-lesson email ──
  await fetch(`${MAILPIT}/api/v1/messages`, { method: 'DELETE' });
  const asha = await customer('Asha Rao', 3), dev = await customer('Dev Rao', 4);
  await grant(asha, pkg.id, istDay(2)); await grant(dev, pkg.id);
  for (let i = 0; i < 2; i++) await call('/api/v1/automation/run-now', { token: admin, method: 'POST' });
  const got = await until(async () => (await mails(email(3))).find((m) => m.Subject.startsWith('New in Lo Shu Course')));
  await sleep(1500);
  const all = (await mails(email(3))).filter((m) => m.Subject.startsWith('New in'));
  const body = got ? await mailText(got.ID) : '';
  check('a new lesson is told by email once a day, only today\'s, with the way in', all.length === 1 && got.Subject.includes('Class 1') && !body.includes('Workbook') && body.includes('/portal/mycompany?tab=courses'), [all.map((m) => m.Subject), body]);
  check('nobody is mailed on the first day or about what they already finished', !(await mails(email(4))).some((m) => m.Subject.startsWith('New in')) && !(await mails(email(2))).some((m) => m.Subject.startsWith('New in Lo Shu')), null);

  // ── Changing a live course ──
  await patch(`/${id}`, { pace: 'days' }); await patch(`/${id}/lessons/${text}`, { openDay: 30 }); await patch(`/${id}/lessons/${file}`, { openDay: 30 });
  const r3 = (await R('')).body[0];
  check('moving a lesson to a later day does not take it from someone who already opened it', flat(r3).find((l) => l.id === text).open && !flat(r3).find((l) => l.id === file).open, r3);
  await post(`/${id}/lessons/${L2}/archive`);
  const gone = await P(`/videos/${v2.id}/play`, { token: kabirT, method: 'POST' });
  check('a removed lesson leaves the course and its video stops playing', gone.status === 404 && flat((await K('')).body.find((x) => x.id === id)).length === 3, gone.status);
  const acc = (await call(`/api/v1/access?customerId=${riya}`, A)).body.rows[0];
  await call(`/api/v1/access/${acc.id}/revoke`, { ...M, method: 'POST', body: { reason: 'Refunded' } });
  const cutOff = [await R(`/${id}/lessons/${text}`), await R(`/${id}/lessons/${text}/file`)];
  check('when access is taken back the course is gone at once', (await R('')).body.length === 0 && cutOff.every((r) => r.status === 404), cutOff.map((r) => r.status));
  await call(`/api/v1/access/${acc.id}/restore`, { ...M, method: 'POST' });

  // ── Merge, export, isolation, audit ──
  const merged = await call('/api/v1/customers/merge', { token: admin, method: 'POST', body: { primaryId: asha, duplicateId: riya, reason: 'Same person' } });
  const after = (await C(`/${id}/students`)).body.find((p) => p.name === 'Asha Rao');
  await call(`/api/v1/customers/merges/${merged.body.mergeId}/undo`, { token: admin, method: 'POST' });
  const undone = (await C(`/${id}/students`)).body;
  check('study progress follows a merged customer, and back when the merge is undone', after?.done === 1 && undone.find((p) => p.name === 'Asha Rao').done === 0 && undone.find((p) => p.name === 'Riya Sharma').done === 1, [merged.body, after, undone]);
  const X = { token: abc, tenant: 'abc', workspace: (await call('/api/v1/auth/me', { token: abc, tenant: 'abc' })).body.workspaces[0].id };
  const other = [await call(`/api/v1/courses/${id}`, X), await call(`/api/v1/courses/${id}`, { ...X, method: 'PATCH', body: { isPublished: false } }), await call(`/api/v1/courses/${id}/lessons/${file}/file`, X), await call(`/api/v1/courses/${id}/students`, X), await call(`/api/v1/courses/${id}`, { token: admin, workspace: OTHER }), await call(`/portal/v1/abc/courses`, { tenant: null, token: kabirT })];
  check('another organization or business line cannot see, change or download anything', other.every((r) => [401, 403, 404].includes(r.status)), other.map((r) => r.status));
  const audit = JSON.stringify((await call('/api/v1/audit-logs', { token: admin })).body);
  check('building, publishing, files and removing are audited', ['course.created', 'course.published', 'course.lesson_added', 'course.file_uploaded', 'course.lesson_removed'].every((a) => audit.includes(a)), null);
} catch (e) {
  check('the suite ran to the end', false, String(e?.stack ?? e));
}
console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
