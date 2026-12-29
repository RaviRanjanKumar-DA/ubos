// End-to-end checks for slice 8.30: staff training. A course for staff only, people and groups, studying, tests,
// finishing, reminders, late people and the licence.
// Usage: yarn verify:training   (API and Mailpit running, freshly seeded; run `yarn db:seed` afterwards)
import { PrismaClient } from '@prisma/client';

const API = process.env.API_URL ?? 'http://localhost:4000', MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 600)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body, raw } = {}) {
  const h = { 'Content-Type': raw ? 'application/octet-stream' : 'application/json', 'X-Tenant': tenant };
  if (token) h.Authorization = `Bearer ${token}`;
  if (workspace) h['X-Workspace'] = workspace;
  const res = await fetch(API + path, { method, headers: h, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json, headers: res.headers };
}
const login = async (identifier, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier, password: PASSWORD } })).body.accessToken;
const must = (r, what) => { if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`); return r.body; };
const until = async (fn, ms = 10_000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await new Promise((r) => setTimeout(r, 400)); } };
const day = (add) => new Date(Date.now() + add * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

const db = new PrismaClient(), T = '/api/v1/training';
const [admin, manager, rm, rm2, abc] = [await login('admin@mycompany.local'), await login('manager@mycompany.local'), await login('arjun'), await login('rm2@mycompany.local'), await login('admin@abc.local', 'abc')];
const ws = (await call('/api/v1/auth/me', { token: admin })).body.workspaces, line = ws.find((w) => w.name.startsWith('Vastu')).id, other = ws.find((w) => w.id !== line).id;
const as = (token, base = T, workspace = line) => (path, method = 'GET', body) => call(base + path, { token, workspace, method, body });
const A = as(admin), C = as(admin, '/api/v1/courses'), Q = as(admin, '/api/v1/assessments'), R = as(rm, `${T}/my`, null), R2 = as(rm2, `${T}/my`, null); // learners may belong to any business line
const person = (email) => db.user.findFirstOrThrow({ where: { email } });
const rmU = await person('rm@mycompany.local'), rm2U = await person('rm2@mycompany.local'), adminU = await person('admin@mycompany.local'), org = await db.tenant.findUniqueOrThrow({ where: { slug: 'mycompany' } });
const told = (userId, words) => db.notification.count({ where: { userId, title: { contains: words } } });

// ── A course for staff ──
check('only people who manage training see who learns', (await as(rm)('')).status === 403 && (await as(rm)('', 'POST', { name: 'Mine' })).status === 403 && (await call(T)).status === 401);
const id = must(await A('', 'POST', { name: 'Welcome to the team' }), 'course').id, twice = await A('', 'POST', { name: 'welcome to the TEAM' });
const row = must(await A(''), 'list').find((c) => c.id === id), course = must(await C(`/${id}`), 'builder');
check('a course for staff is made once, as a draft with its first chapter', twice.status === 409 && row.forStaff && !row.isPublished && course.forStaff && course.chapters.length === 1, [twice.status, row]);
const products = [...must(await call('/api/v1/products', { token: admin, workspace: line }), 'products'), ...must(await call('/api/v1/products?archived=true', { token: admin, workspace: line }), 'old products')];
check('it is no product: nobody can sell it', !JSON.stringify(products).includes('Welcome to the team') && must(await C(''), 'courses').some((c) => c.course?.id === id && c.course.forStaff));
const early = [await A(`/${id}/people`, 'POST', { userIds: [rmU.id] }), await A(`/${id}/groups`, 'PUT', { rules: [{ kind: 'everyone' }] })];
check('a draft cannot be given to anybody', early.every((r) => r.status === 400 && r.body.code === 'NOT_PUBLISHED'), early);
const chapterId = course.chapters[0].id, lesson = async (body) => must(await C(`/${id}/lessons`, 'POST', { chapterId, ...body }), 'lesson').id;
const hello = await lesson({ title: 'Hello', kind: 'text', body: 'How we work' });
const video = must(await call('/api/v1/videos', { token: admin, workspace: line, method: 'POST', body: { packageId: course.packageId, title: 'Our office', source: 'youtube', url: 'https://youtu.be/dQw4w9WgXcQ' } }), 'video').id, watch = await lesson({ title: 'Our office', kind: 'video', videoId: video });
const rules = await lesson({ title: 'Rules', kind: 'file' }), PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(3000, 65), Buffer.from('\n%%EOF')]);
must(await call(`/api/v1/courses/${id}/lessons/${rules}/file?name=rules.pdf`, { token: admin, workspace: line, method: 'POST', raw: PDF }), 'pdf');
must(await C(`/${id}`, 'PATCH', { inOrder: true, isPublished: true }), 'publish');
const test = must(await Q('', 'POST', { packageId: course.packageId, title: 'What did you learn?', kind: 'test' }), 'test').id;
must(await Q(`/${test}/questions`, 'POST', { type: 'single', text: 'When do we open?', marks: 4, options: [{ id: 'a', text: 'At 9' }, { id: 'b', text: 'At 10' }], correct: ['b'] }), 'question');
const essay = must(await Q(`/${test}/questions`, 'POST', { type: 'long', text: 'Why are you here?', marks: 6 }), 'question');
must(await Q(`/${test}`, 'PATCH', { isPublished: true }), 'publish test');

// ── Giving it ──
check('nobody has it before it is given', must(await R('/courses'), 'mine').length === 0 && (await R(`/courses/${id}/lessons/${hello}`)).status === 404 && (await R(`/videos/${video}/play`, 'POST')).status === 404 && (await R(`/tests/${test}/start`, 'POST')).status >= 403);
const bad = [await A(`/${id}/people`, 'POST', { userIds: [rmU.id], dueOn: day(-1) }), await A(`/${id}/people`, 'POST', { userIds: ['00000000-0000-4000-8000-000000000000'] }), await A(`/${id}/people`, 'POST', { userIds: [(await db.user.findFirstOrThrow({ where: { email: 'admin@abc.local' } })).id] }), await A(`/${id}/people`, 'POST', { userIds: [] })];
check('an old last day, strangers and people of another company are refused', bad.every((r) => r.status === 400), bad.map((r) => r.status));
const gave = must(await A(`/${id}/people`, 'POST', { userIds: [rmU.id], dueOn: day(5) }), 'give'), again = must(await A(`/${id}/people`, 'POST', { userIds: [rmU.id], dueOn: day(5) }), 'again');
check('a person gets it once and is told once', gave.added === 1 && again.added === 0 && (await told(rmU.id, 'New training for you: Welcome to the team')) === 1, [gave, again]);
check('another business line and another company do not see it', (await call(`${T}/${id}`, { token: admin, workspace: other })).status === 404 && (await call(`${T}/${id}`, { token: abc, tenant: 'abc', workspace: (await call('/api/v1/auth/me', { token: abc, tenant: 'abc' })).body.workspaces[0].id })).status === 404);

// ── Studying ──
let mine = must(await R('/courses'), 'mine')[0];
const states = () => mine.chapters.flatMap((c) => c.lessons).map((l) => `${l.open ? 'open' : 'shut'}${l.done ? '+done' : ''}`).join();
check('they see the course with its last day; the test counts as a step', mine.of === 4 && mine.done === 0 && mine.dueOn === day(5) && mine.state === 'new' && states() === 'open,shut,shut', mine);
check('a colleague without the course sees nothing', must(await R2('/courses'), 'rm2').length === 0 && (await R2(`/courses/${id}/lessons/${hello}`)).status === 404 && must(await R2('/tests'), 'tests').length === 0);
const shut = await R(`/courses/${id}/lessons/${rules}`), read = must(await R(`/courses/${id}/lessons/${hello}`), 'read');
must(await R(`/courses/${id}/lessons/${hello}/done`, 'POST'), 'done');
const play = must(await R(`/videos/${video}/play`, 'POST'), 'play');
must(await R(`/videos/${video}/progress`, 'POST', { watched: true }), 'watched');
must(await R(`/courses/${id}/lessons/${rules}`), 'open pdf');
const file = await R(`/courses/${id}/lessons/${rules}/file`);
must(await R(`/courses/${id}/lessons/${rules}/done`, 'POST'), 'done');
mine = must(await R('/courses'), 'mine')[0];
check('lessons open one after the other: text, video and PDF', shut.status === 403 && read.body === 'How we work' && play.kind === 'iframe' && file.status === 200 && states() === 'open+done,open+done,open+done', [shut.status, play, file.status, states()]);
check('without the test the course is not finished', mine.done === 3 && mine.percent === 75 && !mine.finished && mine.state === 'started' && !(await told(adminU.id, 'finished the training')), mine);

// ── The test ──
const listed = must(await R('/tests'), 'tests'), tryId = must(await R(`/tests/${test}/start`, 'POST'), 'start').id, paper = must(await R(`/tries/${tryId}`), 'paper');
const choice = paper.questions.find((q) => q.type === 'single').id, long = paper.questions.find((q) => q.type === 'long').id;
check('the test is theirs, without the right answers, and a colleague cannot open the paper', listed.length === 1 && !JSON.stringify(paper).includes('"correct"') && (await R2(`/tries/${tryId}`)).status === 404, paper);
must(await R(`/tries/${tryId}/answers/${choice}`, 'PUT', { choice: ['b'] }), 'answer'); must(await R(`/tries/${tryId}/answers/${long}`, 'PUT', { text: 'To help' }), 'answer');
const photo = await call(`${T}/my/tries/${tryId}/answers/${long}/files?name=note.pdf`, { token: rm, method: 'POST', raw: PDF });
check('a file can be added to an answer and read again', photo.status === 201 && (await R(`/tries/${tryId}/files/${photo.body.id}`)).status === 200 && (await R2(`/tries/${tryId}/files/${photo.body.id}`)).status === 404, photo);
must(await R(`/tries/${tryId}/hand-in`, 'POST'), 'hand in');
const papers = must(await Q(`/${test}/attempts`), 'papers');
check('whoever checks the paper sees the name of the colleague', papers.length === 1 && papers[0].staff === rmU.name && papers[0].customer === null, papers);
check('a paper that is being checked does not finish the course', !must(await R('/courses'), 'mine')[0].finished);
// Somebody else checks it: nobody is told about what they did themselves.
must(await as(manager, '/api/v1/assessments')(`/${test}/attempts/${tryId}/marks`, 'PUT', { marks: { [long]: { marks: 5, note: 'Good' } }, remark: 'Well done' }), 'marks');
mine = must(await R('/courses'), 'mine')[0];
let d = must(await A(`/${id}`), 'detail'), me = d.people.find((p) => p.userId === rmU.id);
check('passing the last test finishes it, and the person who gave it is told', mine.finished && mine.state === 'done' && me.state === 'done' && me.tests.passed === 1 && me.tests.best === 90 && (await told(adminU.id, `${rmU.name} finished the training: Welcome to the team`)) === 1, [mine, me]);
await lesson({ title: 'A late lesson', kind: 'text', body: 'New' });
check('a lesson added later does not take the finish away', must(await R('/courses'), 'mine')[0].finished && must(await A(`/${id}`), 'detail').people[0].state === 'done');
const viewers = must(await call(`/api/v1/videos/${video}/viewers`, { token: admin, workspace: line }), 'viewers');
check('the list of who watched a video names them too', viewers.some((v) => v.staff === rmU.name && v.completedAt), viewers);
check('their study is no customer and gives no certificate', (await db.certificate.count({ where: { customerId: { startsWith: 'trainee:' } } })) === 0 && !JSON.stringify(must(await C(`/${id}/students`), 'students')).includes(rmU.name));

// ── Groups ──
const active = await db.user.count({ where: { tenantId: org.id, isActive: true } }), role = await db.role.findFirstOrThrow({ where: { tenantId: org.id, users: { some: { userId: rm2U.id } } } });
const badRules = [await A(`/${id}/groups`, 'PUT', { rules: [{ kind: 'team' }] }), await A(`/${id}/groups`, 'PUT', { rules: [{ kind: 'everyone' }, { kind: 'everyone' }] }), await A(`/${id}/groups`, 'PUT', { rules: [{ kind: 'role', refId: org.id }] })];
check('a group must exist and stand in the list once', badRules.every((r) => r.status === 400), badRules.map((r) => r.status));
check('the size of a group is known before', must(await A('/group?kind=everyone'), 'count').people === active && must(await A(`/group?kind=role&refId=${role.id}`), 'count').people >= 1);
must(await A(`/${id}/groups`, 'PUT', { rules: [{ kind: 'role', refId: role.id, days: 7 }] }), 'groups');
d = must(await A(`/${id}`), 'detail');
check('everybody in the group gets it, with the days to finish', d.people.find((p) => p.userId === rm2U.id)?.dueOn === day(7) && d.people.find((p) => p.userId === rmU.id).dueOn === day(5), d.people);
must(await A(`/people/${d.people.find((p) => p.userId === rm2U.id).id}`, 'DELETE'), 'take');
const run = () => call('/api/v1/automation/run-now', { token: admin, workspace: line, method: 'POST' }).then((r) => must(r, 'timers'));
await run();
check('what a person took away does not come back by the group', must(await R2('/courses'), 'rm2').length === 0 && (await R2(`/courses/${id}/lessons/${hello}`)).status === 404);
await db.user.update({ where: { id: rm2U.id }, data: { isActive: false } });
must(await A(`/${id}/groups`, 'PUT', { rules: [{ kind: 'everyone', days: 3 }] }), 'everyone');
check('people who left get nothing', !must(await A(`/${id}`), 'detail').people.some((p) => p.userId === rm2U.id) && must(await A(`/${id}`), 'detail').people.length === active - 1);
await db.user.update({ where: { id: rm2U.id }, data: { isActive: true } });
must(await A(`/${id}/people`, 'POST', { userIds: [rm2U.id], dueOn: day(2) }), 'give back');
check('given again by a person, it is there again', must(await R2('/courses'), 'rm2').length === 1);

// ── Reminders ──
await fetch(`${MAILPIT}/api/v1/messages`, { method: 'DELETE' });
const mails = async (words) => ((await (await fetch(`${MAILPIT}/api/v1/messages`)).json()).messages ?? []).filter((m) => m.Subject.includes(words) && m.To.some((x) => x.Address === 'rm2@mycompany.local'));
await run(); await run();
check('one reminder before the last day, in the app and by mail', (await told(rm2U.id, 'Please finish by')) === 1 && !!(await until(async () => (await mails('Please finish by')).length === 1)), await mails(''));
check('whoever has finished gets none', (await told(rmU.id, 'Please finish by')) === 0);
await db.trainingPerson.updateMany({ where: { userId: rm2U.id }, data: { dueOn: new Date(`${day(-1)}T00:00:00Z`) } });
await run(); await run();
const lateRow = must(await A(''), 'list').find((c) => c.id === id);
check('when the day is over they are late, told once, and the giver hears it', (await told(rm2U.id, 'Your training is late')) === 1 && (await told(adminU.id, 'Training is late: Welcome to the team')) === 1 && lateRow.late === 1 && must(await R2('/courses'), 'rm2')[0].state === 'late', lateRow);
const p2 = must(await A(`/${id}`), 'detail').people.find((p) => p.userId === rm2U.id).id;
must(await A(`/people/${p2}`, 'PATCH', { dueOn: day(20) }), 'later');
check('a new last day starts afresh', must(await R2('/courses'), 'rm2')[0].state === 'new' && (await as(rm)(`/people/${p2}`, 'PATCH', { dueOn: null })).status === 403);
const reminded = must(await A(`/${id}/remind`, 'POST'), 'remind').told;
check('a reminder by hand reaches only those who are not finished, and not the sender', reminded === active - 2 && (await told(rmU.id, 'Please finish your training')) === 0, reminded);

// ── Draft, trail, owner panel, licence ──
must(await C(`/${id}`, 'PATCH', { isPublished: false }), 'draft');
check('back in draft nobody can study it', must(await R('/courses'), 'mine').length === 0 && (await R(`/videos/${video}/play`, 'POST')).status === 404 && must(await R('/tests'), 'tests').length === 0);
must(await C(`/${id}`, 'PATCH', { isPublished: true }), 'publish');
const trail = (await db.auditLog.findMany({ where: { tenantId: org.id, entityId: id }, select: { action: true } })).map((a) => a.action);
check('every step is in the audit log', ['training.course_created', 'training.given', 'training.groups_changed', 'training.day_changed', 'training.taken_away'].every((a) => trail.includes(a)), trail);
const owner = (await call('/platform/v1/auth/login', { method: 'POST', body: { email: 'owner@ubos.local', password: PASSWORD } })).body.accessToken;
check('the owner panel counts the people in training', /"trainee"/.test(JSON.stringify((await call('/platform/v1/usage', { token: owner })).body)));
await db.tenantEntitlement.upsert({ where: { tenantId_featureKey: { tenantId: org.id, featureKey: 'svc.training' } }, create: { tenantId: org.id, featureKey: 'svc.training', enabled: false }, update: { enabled: false } });
check('without the licence neither the page nor the studying works', (await A('')).status === 403 && (await R('/courses')).status === 403);
await db.$disconnect();
console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll staff training checks passed.');
process.exit(failures ? 1 : 0);
