// End-to-end checks for slice 8.4 (certificates): designs, giving to people of an event and a course and by hand,
// numbers and codes, queued email, public check page, cancelling, customer portal, permissions, isolation, erasing.
// Usage: yarn verify:certificates   (freshly seeded API, Mailpit running)

const API = process.env.API_URL ?? 'http://localhost:4000';
const MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 400)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body } = {}) {
  const h = { 'Content-Type': 'application/json' };
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  if (workspace) h['X-Workspace'] = workspace;
  const res = await fetch(API + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 10_000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await sleep(500); } };
const mails = async (to) => ((await (await fetch(`${MAILPIT}/api/v1/messages`)).json()).messages ?? []).filter((m) => m.To?.some((x) => x.Address === to));
const mailText = async (id) => (await (await fetch(`${MAILPIT}/api/v1/message/${id}`)).json()).Text ?? '';
const login = async (id, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier: id, password: PASSWORD } })).body.accessToken;

const [admin, manager, rm, abc] = [await login('admin@mycompany.local'), await login('manager@mycompany.local'), await login('arjun'), await login('admin@abc.local', 'abc')];
const lines = (await call('/api/v1/auth/me', { token: admin })).body.workspaces;
const VASTU = lines.find((w) => w.name.startsWith('Vastu')).id;
const OTHER = lines.find((w) => w.id !== VASTU).id;
const M = { token: manager, workspace: VASTU };
const A = { token: admin, workspace: VASTU };
const stamp = Date.now();
const hrs = (h) => new Date(Date.now() + h * 3_600_000).toISOString();
const mob = (n) => `95${String(stamp).slice(-6)}${String(n).padStart(2, '0')}`;
const email = (n) => `cert${n}.${stamp}@example.com`;
const C = (path, opts = {}) => call(`/api/v1/certificates${path}`, { ...M, ...opts });
const give = (body, who = M) => call('/api/v1/certificates/give', { ...who, method: 'POST', body: { issuedOn: '2026-12-24', ...body } });
const pub = (code, org = 'mycompany') => call(`/public/certificates/${org}/${code}`, { tenant: null });
const LOOK = { style: 'classic', color: '#0f5c4c', showLogo: true, heading: 'Certificate of Completion', intro: 'This is to certify that', line: 'has successfully completed', signer1: 'Neha Batra', signer1Title: 'Director', signer2: null, signer2Title: null };

try {
  await fetch(`${MAILPIT}/api/v1/messages`, { method: 'DELETE' });

  // ── Designs and permissions ──
  const rmTry = await call('/api/v1/certificates/options', { token: rm, workspace: VASTU });
  const rmGive = await give({ designId: VASTU, course: 'X course', person: { name: 'Nobody' } }, { token: rm, workspace: VASTU });
  check('only people who manage events can see or give certificates', rmTry.status === 403 && rmGive.status === 403, [rmTry.status, rmGive.status]);
  const badColor = await C('/designs', { method: 'POST', body: { name: 'Bad', look: { ...LOOK, color: 'red;background:url(//evil)' } } });
  const badStyle = await C('/designs', { method: 'POST', body: { name: 'Bad', look: { ...LOOK, style: 'other' } } });
  const extra = await C('/designs', { method: 'POST', body: { name: 'Bad', look: { ...LOOK, script: '<script>' } } });
  check('a design takes only known styles, real colours and known fields', [badColor, badStyle, extra].every((r) => r.status === 400), [badColor.status, badStyle.status, extra.status]);
  const d = (await C('/designs', { method: 'POST', body: { name: 'Course certificate', look: LOOK } })).body;
  const otherLine = await give({ designId: d.id, course: 'X course', person: { name: 'Nobody' } }, { token: admin, workspace: OTHER });
  check('a design is only for its own business line', !!d.id && otherLine.status === 404, otherLine.body);

  // ── Event ──
  const title = `Numerology Basics ${stamp}`;
  const ev = (await call('/api/v1/events', { ...M, method: 'POST', body: { title, kind: 'workshop', mode: 'online', startsAt: hrs(72), endsAt: hrs(74) } })).body;
  await call(`/api/v1/events/${ev.id}`, { ...M, method: 'PATCH', body: { status: 'published' } });
  const soon = (await C('/options')).body;
  check('an event that has not started is not offered', !soon.events.some((e) => e.id === ev.id) && soon.designs.length === 1, soon.events);
  const reg = async (n, name) => (await call(`/public/events/mycompany/${ev.slug}/register`, { tenant: null, method: 'POST', body: { name, mobile: mob(n), email: email(n) } })).body.ticketUrl;
  const ticket = await reg(1, 'Riya Sharma');
  await reg(2, 'Kabir Rao');
  await call(`/api/v1/events/${ev.id}/check-in`, { ...M, method: 'POST', body: { code: ticket } });
  const people = (await C(`/people?eventId=${ev.id}`)).body;
  const riya = people.find((p) => p.name === 'Riya Sharma'); const kabir = people.find((p) => p.name === 'Kabir Rao');
  check('people of an event are listed, those who came are marked', people.length === 2 && riya.ready && !kabir.ready && !riya.certificate && !!riya.customerId, people);

  const both = await Promise.all([give({ designId: d.id, eventId: ev.id, people: [riya.id], email: true }), give({ designId: d.id, eventId: ev.id, people: [riya.id], email: true })]);
  check('two people giving the same certificate at once make only one', both.every((r) => r.status === 200) && both.reduce((n, r) => n + r.body.given, 0) === 1 && both.reduce((n, r) => n + r.body.already, 0) === 1, both.map((r) => r.body));
  const url = both.find((r) => r.body.url).body.url;
  const code = url.split('/').pop();
  const stranger = await give({ designId: d.id, eventId: ev.id, people: ['11111111-1111-4111-8111-111111111111'] });
  check('someone who is not on the event list cannot be chosen', stranger.status === 404, stranger.body);

  // ── Check page ──
  const page = await pub(code);
  check('the check page shows the certificate, with a QR code of its own address', page.status === 200 && page.body.status === 'valid' && page.body.name === 'Riya Sharma' && page.body.course === title && page.body.issuedOn === '2026-12-24' && page.body.number === 'C-00001' && page.body.qrSvg.includes('<svg') && page.body.url === url, { ...page.body, qrSvg: 1 });
  check('it does not show the email, mobile or any id', !/example\.com|95\d{8}|customerId|registrationId|tenantId/.test(JSON.stringify({ ...page.body, qrSvg: '' })), page.body);
  const typed = await pub(encodeURIComponent(page.body.code.toLowerCase().replace(/-/g, ' ')));
  const wrong = await pub(code.replace(/.$/, (x) => (x === 'A' ? 'B' : 'A')));
  const byNumber = await pub('C-00001');
  const elsewhere = await pub(code, 'abc');
  check('a code typed by hand works; a wrong code, the number, or another organization does not', typed.status === 200 && [wrong, byNumber, elsewhere].every((r) => r.status === 404), [typed.status, wrong.status, byNumber.status, elsewhere.status]);

  // ── By hand, changing a design ──
  const hand = await give({ designId: d.id, course: 'Vastu Level 1', person: { name: 'Meera Joshi', email: null }, email: true });
  const handCode = hand.body.url.split('/').pop();
  await C(`/designs/${d.id}`, { method: 'PUT', body: { name: 'New look', look: { ...LOOK, heading: 'Changed heading', style: 'modern' } } });
  const old = (await pub(handCode)).body;
  check('one person can be given a certificate by hand; the number goes up by one', hand.body.given === 1 && hand.body.emails === 0 && old.number === 'C-00002' && old.course === 'Vastu Level 1', [hand.body, old.number]);
  check('changing a design does not change a certificate already given', old.look.heading === LOOK.heading && old.look.style === 'classic', old.look);
  const noCourse = await give({ designId: d.id, person: { name: 'Meera Joshi' } });
  const twoSources = await give({ designId: d.id, eventId: ev.id, packageId: ev.id, people: [riya.id] });
  const badDate = await give({ designId: d.id, course: 'Vastu', person: { name: 'Meera Joshi' }, issuedOn: '2026-02-31' });
  check('incomplete or impossible requests are refused', [noCourse, twoSources, badDate].every((r) => r.status === 400), [noCourse.status, twoSources.status, badDate.status]);

  // ── Course ──
  const course = (await call('/api/v1/products', { ...A, method: 'POST', body: { name: `Lo Shu Course ${stamp}`, mrpPaise: 500_000, gstRate: 18, accessKind: 'course', validityDays: 365 } })).body;
  const v1 = (await call('/api/v1/videos', { ...M, method: 'POST', body: { packageId: course.id, title: 'Class 1', source: 'youtube', url: 'https://youtu.be/dQw4w9WgXcQ' } })).body;
  const v2 = (await call('/api/v1/videos', { ...M, method: 'POST', body: { packageId: course.id, title: 'Class 2', source: 'youtube', url: 'https://youtu.be/dQw4w9WgXcQ' } })).body;
  await call('/api/v1/access', { ...M, method: 'POST', body: { customerId: riya.customerId, packageId: course.id } });
  await call('/api/v1/portal/settings', { token: admin, method: 'PUT', body: { isEnabled: true, title: 'Batraa Customer Desk', welcome: null, brandColor: '#0A7F5C', supportEmail: null, supportPhone: null, showInvoices: true, showTickets: true, showAccess: true, showDocuments: true, smsTemplateId: null, ticketWorkspaceId: VASTU } });
  const P = (path, opts = {}) => call(`/portal/v1/mycompany${path}`, { tenant: null, ...opts });
  const l = await P('/login', { method: 'POST', body: { identifier: email(1) } });
  const otp = await until(async () => (await mails(email(1))).map((m) => m.Subject?.match(/\b\d{6}\b/)?.[0]).find(Boolean));
  const token = (await P('/verify', { method: 'POST', body: { challenge: l.body.challenge, code: otp } })).body.token;
  await P(`/videos/${v1.id}/play`, { token, method: 'POST' });
  await P(`/videos/${v1.id}/progress`, { token, method: 'POST', body: { watched: true } });
  const half = (await C(`/people?packageId=${course.id}`)).body;
  await P(`/videos/${v2.id}/play`, { token, method: 'POST' });
  await P(`/videos/${v2.id}/progress`, { token, method: 'POST', body: { watched: true } });
  const done = (await C(`/people?packageId=${course.id}`)).body;
  check('a student is ready only after watching every class video', half.length === 1 && !half[0].ready && half[0].done === 1 && half[0].of === 2 && done[0].ready, [half, done]);
  const cg = await give({ designId: d.id, packageId: course.id, people: [riya.customerId], course: 'Lo Shu Grid, Level 1' });
  check('a course certificate can print its own course name', cg.body.given === 1 && (await pub(cg.body.url.split('/').pop())).body.course === 'Lo Shu Grid, Level 1', cg.body);

  // ── Portal ──
  const mine = await P('/certificates', { token });
  const noToken = await P('/certificates');
  check('a customer sees only their own certificates in the portal, after signing in', mine.body.length === 2 && mine.body.every((c) => ['Lo Shu Grid, Level 1', title].includes(c.course)) && noToken.status === 401, [mine.body, noToken.status]);

  // ── List, email, cancel ──
  const find = async (q) => (await C(`?q=${encodeURIComponent(q)}`)).body.rows;
  check('certificates are found by name, number and code', (await find('meera')).length === 1 && (await find('C-00002'))[0]?.name === 'Meera Joshi' && (await find(page.body.code))[0]?.name === 'Riya Sharma', await find('C-00002'));
  const row = (await find(page.body.code))[0]; const handRow = (await find('C-00002'))[0];
  const mail = await until(async () => (await mails(email(1))).find((m) => m.Subject?.startsWith('Your certificate')), 75_000);
  const text = mail ? await mailText(mail.ID) : '';
  check('the certificate is emailed once, with its link', text.includes(url) && (await mails(email(1))).filter((m) => m.Subject?.startsWith('Your certificate')).length === 1 && (await find(page.body.code))[0].emailStatus === 'sent', [mail?.Subject, text.slice(0, 200)]);
  const noMail = await C(`/${handRow.id}/email`, { method: 'POST', body: {} });
  const again = await C(`/${row.id}/email`, { method: 'POST', body: {} });
  check('it can be emailed again, not when there is no address', noMail.status === 400 && again.status === 200 && (await find(page.body.code))[0].emailStatus === 'queued', [noMail.body, again.body]);
  const noReason = await C(`/${row.id}/cancel`, { method: 'POST', body: { reason: '' } });
  const cancel = await C(`/${row.id}/cancel`, { method: 'POST', body: { reason: 'Spelling of the name is wrong' } });
  const twice = await C(`/${row.id}/cancel`, { method: 'POST', body: { reason: 'Again' } });
  check('cancelling needs a reason and works once', noReason.status === 400 && cancel.status === 200 && twice.status === 409, [noReason.status, cancel.status, twice.status]);
  const gone = await pub(code);
  check('a cancelled certificate says it is not valid, without the name, course or reason', gone.body.status === 'revoked' && !/Riya|Numerology|Spelling/.test(JSON.stringify(gone.body)) && (await find(page.body.code))[0].emailStatus === 'none', gone.body);
  const redo = await give({ designId: d.id, eventId: ev.id, people: [riya.id, kabir.id] });
  check('after cancelling, the person can be given a new one', redo.body.given === 2 && (await P('/certificates', { token })).body.length === 2, redo.body);

  // ── Isolation, removing a design, erasing, audit ──
  const abcMe = (await call('/api/v1/auth/me', { token: abc, tenant: 'abc' })).body.workspaces[0].id;
  const X = { token: abc, tenant: 'abc', workspace: abcMe };
  const abcSee = [await call(`/api/v1/certificates/people?eventId=${ev.id}`, X), await call(`/api/v1/certificates/${row.id}/cancel`, { ...X, method: 'POST', body: { reason: 'Not mine' } }), await call(`/api/v1/certificates/designs/${d.id}`, { ...X, method: 'DELETE' })];
  const abcList = await call('/api/v1/certificates', X);
  check('another organization cannot see, cancel or change anything', abcSee.every((r) => [403, 404].includes(r.status)) && !(abcList.body.rows?.length), [abcSee.map((r) => r.status), abcList.body]);
  const del = await C(`/designs/${d.id}`, { method: 'DELETE' });
  const afterDel = await give({ designId: d.id, course: 'Vastu', person: { name: 'Meera Joshi' } });
  check('a removed design cannot be used, its certificates stay valid', del.status === 200 && afterDel.status === 404 && (await pub(handCode)).body.status === 'valid', [del.status, afterDel.status]);
  const audit = JSON.stringify((await call('/api/v1/audit-logs', { token: admin })).body);
  check('designs, giving, emailing and cancelling are audited', ['certificate_design.created', 'certificate_design.updated', 'certificate_design.archived', 'certificate.given', 'certificate.emailed', 'certificate.cancelled'].every((a) => audit.includes(a)), null);
} catch (e) {
  check('the suite ran to the end', false, String(e?.stack ?? e));
}
console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
