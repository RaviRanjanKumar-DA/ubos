// End-to-end checks for slice 8.31: the customer community. Who comes in, posts, photos without place data, comments,
// likes, reports, challenges, points and streak, the board, mails, erasing a customer and the licence.
// Usage: yarn verify:community   (API and Mailpit running, freshly seeded; run `yarn db:seed` afterwards)
import { PrismaClient } from '@prisma/client';

const API = process.env.API_URL ?? 'http://localhost:4000', MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 700)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body, raw } = {}) {
  const h = { 'Content-Type': raw ? 'application/octet-stream' : 'application/json' };
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  if (workspace) h['X-Workspace'] = workspace;
  const res = await fetch(API + path, { method, headers: h, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  const bytes = Buffer.from(await res.arrayBuffer());
  let json; try { json = JSON.parse(bytes.toString()); } catch { json = bytes; }
  return { status: res.status, body: json, headers: res.headers };
}
const must = (r, what) => { if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`); return r.body; };
const until = async (fn, ms = 10_000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await new Promise((r) => setTimeout(r, 400)); } };
const login = async (identifier, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier, password: PASSWORD } })).body.accessToken;
const mails = async (to) => ((await (await fetch(`${MAILPIT}/api/v1/messages?limit=200`)).json()).messages ?? []).filter((m) => m.To?.some((x) => x.Address === to));
const day = (add) => new Date(Date.now() + add * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const date = (add) => new Date(`${day(add)}T00:00:00Z`);

const db = new PrismaClient(), stamp = Date.now(), C = '/api/v1/community';
const [admin, manager, rm, abc] = [await login('admin@mycompany.local'), await login('manager@mycompany.local'), await login('arjun'), await login('admin@abc.local', 'abc')];
const lines = (await call('/api/v1/auth/me', { token: admin })).body.workspaces, line = lines.find((w) => w.name.startsWith('Vastu')).id, other = lines.find((w) => w.id !== line).id;
const org = await db.tenant.findUniqueOrThrow({ where: { slug: 'mycompany' } });
const app = (path, method = 'GET', body, token = admin) => call(`/api/v1${path}`, { token, workspace: line, method, body });
const T = (path, method = 'GET', body, token = admin) => app(`/community${path}`, method, body, token);
const P = (path, opts = {}) => call(`/portal/v1/mycompany${path}`, { tenant: null, ...opts });
const email = (n) => `member${n}.${stamp}@example.com`;
await fetch(`${MAILPIT}/api/v1/messages`, { method: 'DELETE' });
must(await app('/portal/settings', 'PUT', { isEnabled: true, title: 'Customer Desk', welcome: null, brandColor: '#0A7F5C', supportEmail: null, supportPhone: null, showInvoices: true, showTickets: true, showAccess: true, showDocuments: true, smsTemplateId: null, ticketWorkspaceId: line }), 'portal');
const customer = async (name, n) => must(await app(`/leads/${must(await app('/leads', 'POST', { name, mobile: `97${String(stamp).slice(-6)}${n}${n}`, email: email(n), customFields: { property_type: 'Home' } }), 'lead').id}`), 'lead').customerId;
const signIn = async (n) => {
  const l = must(await P('/login', { method: 'POST', body: { identifier: email(n) } }), 'login');
  const code = await until(async () => (await mails(email(n))).map((m) => m.Subject?.match(/\b\d{6}\b/)?.[0]).find(Boolean));
  return must(await P('/verify', { method: 'POST', body: { challenge: l.challenge, code } }), 'verify').token;
};
const product = async (name) => must(await app('/products', 'POST', { name: `${name} ${stamp}`, mrpPaise: 500_000, gstRate: 18, accessKind: 'course', validityDays: 365 }), 'product').id;
const pkg = await product('Yoga Basics'), pkg2 = await product('Other course');
const ids = [await customer('Riya Sharma', 1), await customer('Kabir Sethi', 2), await customer('Meera Nair', 3), await customer('Dev Rao', 4), await customer('Outsider Jain', 5)];
for (const id of ids.slice(0, 4)) must(await app('/access', 'POST', { customerId: id, packageId: pkg }), 'access');
const tokens = []; for (const n of [1, 2, 3, 4, 5]) tokens.push(await signIn(n));
const as = (token) => (path, method = 'GET', body, raw) => P(`/community${path}`, { token, method, body, raw });
const [riya, kabir, meera, dev, outsider] = tokens.map(as);

// ── Opening it ──
check('only people who may look after it see the page', (await T('', 'GET', undefined, rm)).status === 403 && (await call(C)).status === 401);
const nobody = await T('', 'POST', { name: 'Yoga friends', isOpen: true }), foreign = await T('', 'POST', { name: 'Yoga friends', packageIds: [org.id] });
const id = must(await T('', 'POST', { name: 'Yoga friends', about: 'Practise together', packageIds: [pkg] }), 'community').id;
check('it opens only when it is clear who may come in', nobody.body.code === 'NOBODY' && foreign.status === 400, [nobody, foreign]);
check('while it is closed no customer sees it', must(await riya(''), 'list').length === 0 && (await riya(`/${id}`)).status === 404);
must(await T(`/${id}`, 'PATCH', { isOpen: true }), 'open');
check('another business line and another company do not see it', (await call(`${C}/${id}`, { token: admin, workspace: other })).status === 404 && (await call(`${C}/${id}`, { token: abc, tenant: 'abc', workspace: (await call('/api/v1/auth/me', { token: abc, tenant: 'abc' })).body.workspaces[0].id })).status === 404);
let home = must(await riya(`/${id}`), 'home');
check('whoever has the course comes in, under a short name', must(await riya(''), 'list')[0].name === 'Yoga friends' && home.me.name === 'Riya S.' && home.me.points === 0 && home.me.streak === 0, home);
check('others stay outside, and nobody without a sign-in', must(await outsider(''), 'list').length === 0 && (await outsider(`/${id}/posts`)).status === 404 && (await P(`/community/${id}`)).status === 401);
check('a name may not carry a phone number or a website', (await riya(`/${id}/me`, 'PATCH', { name: 'Call 9876543210' })).status === 400 && (await riya(`/${id}/me`, 'PATCH', { name: 'shop.com' })).status === 400 && must(await riya(`/${id}/me`, 'PATCH', { name: 'Riya' }), 'name').name === 'Riya');

// ── Posts, photos ──
const p1 = must(await riya(`/${id}/posts`, 'POST', { text: 'My first day <img src=x onerror=alert(1)>' }), 'post').id;
const seg = (m, text) => Buffer.concat([Buffer.from([0xff, m, 0, text.length + 2]), Buffer.from(text)]), jpg = Buffer.concat([Buffer.from([0xff, 0xd8]), seg(0xe0, 'JFIF'), seg(0xe1, 'Exif GPS 28.61N HOME'), seg(0xdb, 'TABLE'), Buffer.from([0xff, 0xda, 0, 2, 1, 2, 3, 0xff, 0xd9])]);
const photo = must(await riya(`/${id}/photos`, 'POST', undefined, jpg), 'photo').id, wrong = await riya(`/${id}/photos`, 'POST', undefined, Buffer.from('<svg onload=alert(1)>'));
const unseen = await kabir(`/${id}/photos/${photo}`), stolen = await kabir(`/${id}/posts`, 'POST', { text: 'mine', photoId: photo });
const p2 = must(await riya(`/${id}/posts`, 'POST', { text: 'Sunrise', photoId: photo }), 'photo post').id, got = await kabir(`/${id}/photos/${photo}`);
check('a photo is shown without the place where it was taken', wrong.status === 400 && got.status === 200 && got.headers.get('content-type') === 'image/jpeg' && got.body.includes('TABLE') && !got.body.includes('GPS'), [wrong.status, got.status]);
check('a photo belongs to whoever sent it, and is closed until it is posted', unseen.status === 404 && stolen.status === 400 && (await outsider(`/${id}/photos/${photo}`)).status === 404, [unseen.status, stolen.status]);
const feed = must(await kabir(`/${id}/posts`), 'feed');
check('members see posts with short names only, no contact and no id of the person', feed.posts.length === 2 && feed.posts[0].id === p2 && feed.posts[0].by.name === 'Riya' && !/@|97\d{6}|memberId|customerId|Sharma/.test(JSON.stringify(feed)), feed);
check('an empty post is refused', (await riya(`/${id}/posts`, 'POST', { text: '  ' })).status === 400);
const seenByTeam = must(await T(`/${id}/posts`), 'team feed');
check('the team sees the same posts and the photo', seenByTeam.posts.length === 2 && (await T(`/photos/${photo}`)).status === 200 && (await call(`${C}/photos/${photo}`, { token: admin, workspace: other })).status === 404);

// ── Points and streak ──
home = must(await riya(`/${id}`), 'home');
check('two posts bring points, a third the same day none more', home.me.points === 10 && home.me.streak === 1 && home.me.todayDone, home.me);
const p3 = must(await riya(`/${id}/posts`, 'POST', { text: 'And a third' }), 'third').id;
check('the daily limit holds', must(await riya(`/${id}`), 'home').me.points === 10);
const l1 = must(await kabir(`/${id}/posts/${p1}/like`, 'POST'), 'like'), l2 = must(await kabir(`/${id}/posts/${p1}/like`, 'POST'), 'again'), own = await riya(`/${id}/posts/${p1}/like`, 'POST');
check('a like counts once, and never for your own post', l1.likes === 1 && l2.likes === 1 && own.status === 400 && must(await riya(`/${id}`), 'home').me.points === 11, [l1, l2, own.status]);
must(await kabir(`/${id}/posts/${p1}/like`, 'DELETE'), 'unlike');
check('taking the like back takes its point back', must(await riya(`/${id}`), 'home').me.points === 10 && must(await kabir(`/${id}/posts`), 'feed').posts.find((p) => p.id === p1).likes === 0);
must(await kabir(`/${id}/posts/${p1}/like`, 'POST'), 'like');
const notMine = await kabir(`/${id}/posts/${p1}`, 'DELETE');
must(await riya(`/${id}/posts/${p1}`, 'DELETE'), 'remove');
check('only the author removes a post, and its points go with it', notMine.status === 403 && must(await riya(`/${id}`), 'home').me.points === 5 && !must(await kabir(`/${id}/posts`), 'feed').posts.some((p) => p.id === p1) && (await db.communityPost.findUnique({ where: { id: p1 } })).text === '');
const riyaM = await db.communityMember.findFirstOrThrow({ where: { communityId: id, customerId: ids[0] } });
await db.communityMember.update({ where: { id: riyaM.id }, data: { lastDay: date(-1), streak: 6, bestStreak: 6 } });
const c1 = must(await riya(`/${id}/posts/${p3}/comments`, 'POST', { text: 'Still going' }), 'comment').id;
check('the next day the streak grows', must(await riya(`/${id}`), 'home').me.streak === 7);
await db.communityMember.update({ where: { id: riyaM.id }, data: { lastDay: date(-3) } });
const broken = must(await riya(`/${id}`), 'home').me;
check('a missed day ends it, the best one stays', broken.streak === 0 && broken.best === 7, broken);

// ── Learning counts ──
const course = must(await app('/courses', 'POST', { packageId: pkg, withVideos: false }), 'course').id, full = must(await app(`/courses/${course}`), 'course');
const chapterId = full.chapters[0]?.id ?? must(await app(`/courses/${course}/chapters`, 'POST', { title: 'One' }), 'chapter').id;
const lesson = must(await app(`/courses/${course}/lessons`, 'POST', { chapterId, title: 'Breathing', kind: 'text', body: 'In and out' }), 'lesson').id;
must(await app(`/courses/${course}`, 'PATCH', { isPublished: true }), 'publish');
const before = must(await riya(`/${id}`), 'home').me.points;
must(await P(`/courses/${course}/lessons/${lesson}`, { token: tokens[0] }), 'read'); must(await P(`/courses/${course}/lessons/${lesson}/done`, { token: tokens[0], method: 'POST' }), 'done'); must(await P(`/courses/${course}/lessons/${lesson}/done`, { token: tokens[0], method: 'POST' }), 'done twice');
const studied = must(await riya(`/${id}`), 'home').me;
check('a finished lesson of the course brings points once and keeps the streak', studied.points === before + 10 && studied.streak === 1, [before, studied]);

// ── Comments ──
must(await kabir(`/${id}/posts/${p2}/comments`, 'POST', { text: 'Beautiful' }), 'comment');
const talk = must(await riya(`/${id}/posts/${p2}/comments`), 'comments');
check('comments stand under the post with their count', talk.length === 1 && talk[0].by.name === 'Kabir S.' && !talk[0].by.mine && must(await riya(`/${id}/posts`), 'feed').posts.find((p) => p.id === p2).comments === 1, talk);
check('a comment is removed by its author only', (await kabir(`/${id}/comments/${c1}`, 'DELETE')).status === 403 && (await riya(`/${id}/comments/${c1}`, 'DELETE')).status === 200 && must(await riya(`/${id}/posts/${p3}/comments`), 'comments').length === 0);

// ── The team ──
const news = must(await T(`/${id}/posts`, 'POST', { text: 'Live class on Sunday\nSee you at 7', mailAll: true }), 'team post').id;
must(await T(`/posts/${news}`, 'PATCH', { pinned: true }), 'pin'); must(await kabir(`/${id}/posts`, 'POST', { text: 'Hello all' }), 'post');
const top = must(await riya(`/${id}/posts`), 'feed').posts;
check('a pinned post of the team stands on top, marked as the team and without a staff name', top[0].id === news && top[0].by.team && top[0].by.name === null && top.filter((p) => p.id === news).length === 1, top[0]);
must(await dev(`/${id}/me`, 'PATCH', { mails: false }), 'mails off');
const run = async () => must(await app('/automation/run-now', 'POST'), 'timers');
await run(); await run();
const sent = async (n) => (await mails(email(n))).filter((m) => m.Subject === 'Yoga friends: Live class on Sunday').length;
await until(async () => (await sent(1)) && (await sent(3)));
check('members get the mail once; whoever turned it off and outsiders do not', (await sent(1)) === 1 && (await sent(2)) === 1 && (await sent(3)) === 1 && (await sent(4)) === 0 && (await sent(5)) === 0, [await sent(1), await sent(2), await sent(3), await sent(4), await sent(5)]);
must(await T(`/${id}`, 'PATCH', { membersPost: false }), 'team only');
check('when only the team posts, members can still comment', (await kabir(`/${id}/posts`, 'POST', { text: 'x y' })).status === 403 && (await kabir(`/${id}/posts/${news}/comments`, 'POST', { text: 'I come' })).status === 201);
must(await T(`/${id}`, 'PATCH', { membersPost: true }), 'all post');

// ── Reports ──
const bad = must(await dev(`/${id}/posts`, 'POST', { text: 'Buy my things' }), 'bad').id;
const selfReport = await dev(`/${id}/posts/${bad}/report`, 'POST', { reason: 'mine' });
must(await riya(`/${id}/posts/${bad}/report`, 'POST', { reason: 'Advertising' }), 'report'); must(await riya(`/${id}/posts/${bad}/report`, 'POST', { reason: 'Again' }), 'twice'); must(await kabir(`/${id}/posts/${bad}/report`, 'POST', { reason: 'Spam' }), 'report');
const still = must(await meera(`/${id}/posts`), 'feed').posts.some((p) => p.id === bad);
must(await meera(`/${id}/posts/${bad}/report`, 'POST', { reason: 'Spam too' }), 'report');
const list = must(await T(`/${id}/reports`), 'reports');
check('three members hide a post until the team has looked; one member counts once', selfReport.status === 400 && still && !must(await meera(`/${id}/posts`), 'feed').posts.some((p) => p.id === bad) && must(await dev(`/${id}/posts`), 'feed').posts.find((p) => p.id === bad).hidden === 'reports' && list.length === 1 && list[0].reasons.length === 3, [still, list]);
check('the team is told about the first report', (await db.notification.count({ where: { tenantId: org.id, title: 'A post was reported in Yoga friends' } })) >= 1);
must(await T(`/${id}/reports`, 'POST', { postId: bad, keep: true }), 'keep'); must(await meera(`/${id}/posts/${bad}/report`, 'POST', { reason: 'Again' }), 'again');
check('what the team keeps comes back, and the same members cannot hide it again', must(await meera(`/${id}/posts`), 'feed').posts.some((p) => p.id === bad) && must(await T(`/${id}/reports`), 'reports').length === 0);
must(await T(`/posts/${bad}`, 'PATCH', { hidden: true }), 'hide');
check('hidden by the team, its points are gone', must(await dev(`/${id}`), 'home').me.points === 0 && !must(await riya(`/${id}/posts`), 'feed').posts.some((p) => p.id === bad));

// ── Challenge ──
const badCh = [await T(`/${id}/challenges`, 'POST', { title: '7 days', startsOn: day(0), days: 3, needDays: 5 }), await T(`/${id}/challenges`, 'POST', { title: '7 days', startsOn: day(-9), days: 3, needDays: 2 })];
const ch = must(await T(`/${id}/challenges`, 'POST', { title: 'Three days of yoga', startsOn: day(-1), days: 5, needDays: 2, needsPhoto: true }), 'challenge').id, later = must(await T(`/${id}/challenges`, 'POST', { title: 'New year', startsOn: day(3), days: 5, needDays: 5 }), 'later').id;
check('a challenge must be possible', badCh.every((r) => r.status === 400), badCh.map((r) => r.status));
const noPhoto = await meera(`/${id}/posts`, 'POST', { text: 'Done', challengeId: ch }), tooEarly = await meera(`/${id}/posts`, 'POST', { text: 'Done', challengeId: later });
const shot = async (who) => must(await who(`/${id}/photos`, 'POST', undefined, jpg), 'photo').id;
const in1 = must(await meera(`/${id}/posts`, 'POST', { photoId: await shot(meera), challengeId: ch }), 'check-in').id, in2 = await meera(`/${id}/posts`, 'POST', { photoId: await shot(meera), challengeId: ch });
let mine = must(await meera(`/${id}`), 'home'), c = mine.challenges.find((x) => x.id === ch);
check('one check-in a day, with the photo it asks for, only while it runs', noPhoto.body.code === 'NEEDS_PHOTO' && tooEarly.body.code === 'NOT_RUNNING' && in2.status === 409 && c.mine.done === 1 && c.mine.today && !c.mine.finished && c.people === 1 && mine.me.points === 5, [noPhoto.body, tooEarly.body, in2.status, c, mine.me]);
const meeraM = await db.communityMember.findFirstOrThrow({ where: { communityId: id, customerId: ids[2] } });
await db.communityCheckin.updateMany({ where: { memberId: meeraM.id }, data: { day: date(-1) } }); await db.communityPoint.updateMany({ where: { memberId: meeraM.id, kind: 'checkin' }, data: { day: date(-1), ref: `${ch}:${day(-1)}` } });
const in3 = must(await meera(`/${id}/posts`, 'POST', { photoId: await shot(meera), challengeId: ch }), 'day two').id;
mine = must(await meera(`/${id}`), 'home'); c = mine.challenges.find((x) => x.id === ch);
check('enough days finish it, with extra points', c.mine.finished && c.finished === 1 && mine.me.points === 60, [c, mine.me]);
must(await meera(`/${id}/posts/${in3}`, 'DELETE'), 'remove');
check('without the check-in it is not finished', must(await meera(`/${id}`), 'home').me.points === 5 && !must(await meera(`/${id}`), 'home').challenges.find((x) => x.id === ch).mine.finished);
check('the posts of a challenge can be read alone', must(await riya(`/${id}/posts?challenge=${ch}`), 'feed').posts.map((p) => p.id).join() === in1);
must(await T(`/challenges/${ch}`, 'PATCH', { closed: true }), 'end');
check('ended early nobody checks in any more', (await kabir(`/${id}/posts`, 'POST', { text: 'Hi', challengeId: ch })).body.code === 'NOT_RUNNING' && (await T(`/challenges/${ch}`, 'PATCH', { days: 9 })).status === 400);

// ── Board ──
const week = must(await kabir(`/${id}/board?period=all`), 'board');
check('the board shows places, points and me', week.rows[0].place === 1 && week.rows.every((r, i, a) => !i || a[i - 1].points >= r.points) && week.rows.filter((r) => r.mine).length === 1 && week.me.place >= 1 && !/customer|memberId/.test(JSON.stringify(week)), week);
await db.communityPoint.updateMany({ where: { memberId: riyaM.id }, data: { day: date(-40) } });
check('old points count for all time but not this week', !must(await kabir(`/${id}/board?period=week`), 'board').rows.some((r) => r.name === 'Riya') && must(await kabir(`/${id}/board?period=all`), 'board').rows.some((r) => r.name === 'Riya'));

// ── Pages, blocking ──
await db.communityPost.createMany({ data: Array.from({ length: 45 }, (_, i) => ({ tenantId: org.id, communityId: id, memberId: meeraM.id, text: `Old ${i}`, createdAt: new Date(Date.now() - 86_400_000 * 9) })) });
const got2 = []; for (let last = '', more = true; more && got2.length < 200;) { const f = must(await riya(`/${id}/posts${last ? `?before=${last}` : ''}`), 'page'); got2.push(...f.posts.map((p) => p.id)); last = f.posts.at(-1).id; more = f.more; }
check('older posts come page by page, none twice and none lost', new Set(got2).size === got2.length && got2.length === await db.communityPost.count({ where: { communityId: id, deletedAt: null, hiddenAt: null } }), [got2.length]);
const people = must(await T(`/${id}/members`), 'members'), devM = people.find((m) => m.customer?.id === ids[3]);
must(await T(`/members/${devM.id}`, 'PATCH', { blocked: true }), 'block');
check('a blocked member is out at once', (await dev(`/${id}`)).body.code === 'COMMUNITY_BLOCKED' && must(await dev(''), 'list').length === 0 && (await dev(`/${id}/posts`, 'POST', { text: 'Hello?' })).status === 403);
await db.customerAccess.updateMany({ where: { customerId: ids[1] }, data: { status: 'revoked' } });
check('when the access ends the community ends too', (await kabir(`/${id}/posts`)).status === 404);

// ── Privacy, trail, owner panel, licence ──
const data = must(await app(`/privacy/customers/${ids[0]}/export`), 'export');
check('the export of a customer holds what they wrote', JSON.stringify(data.community ?? data).includes('Sunrise'));
const erased = await app(`/privacy/customers/${ids[0]}/erase`, 'POST', { confirmCode: (await db.customer.findUnique({ where: { id: ids[0] } })).code });
const left = JSON.stringify(must(await meera(`/${id}/posts`), 'feed')) + JSON.stringify(must(await meera(`/${id}/board?period=all`), 'board'));
check('erased, their posts, photo and name are gone from the community', erased.status < 300 && !/Sunrise|"Riya"/.test(left) && (await meera(`/${id}/photos/${photo}`)).status === 404, erased);
const trail = (await db.auditLog.findMany({ where: { tenantId: org.id, entityId: id }, select: { action: true } })).map((a) => a.action);
check('what the team does is in the audit log', ['community.created', 'community.changed', 'community.team_post', 'community.hidden', 'community.shown', 'community.challenge_added', 'community.member_blocked'].every((a) => trail.includes(a)), trail);
const owner = (await call('/platform/v1/auth/login', { method: 'POST', body: { email: 'owner@ubos.local', password: PASSWORD } })).body.accessToken, usage = JSON.stringify((await call('/platform/v1/usage', { token: owner })).body);
check('the owner panel counts posts, without their words', /"communityPost"/.test(usage) && !usage.includes('Yoga friends'));
await db.tenantEntitlement.upsert({ where: { tenantId_featureKey: { tenantId: org.id, featureKey: 'svc.community' } }, create: { tenantId: org.id, featureKey: 'svc.community', enabled: false }, update: { enabled: false } });
check('without the licence neither the team nor the portal has it', (await T('')).status === 403 && must(await meera(''), 'list').length === 0 && (await meera(`/${id}`)).status === 404);
await db.$disconnect();
console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll community checks passed.');
process.exit(failures ? 1 : 0);
