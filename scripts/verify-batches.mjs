// End-to-end checks for slice 8.13 (batches): timetable, students and parents, attendance, fee bills (by hand and
// automatic), messages to parents by email, SMS and WhatsApp, the student's portal, permissions, isolation, merge, erase.
// Usage: yarn verify:batches   (freshly seeded API, Mailpit running, DATABASE_URL set)
import { createServer } from 'node:http';
import { createHmac } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

const API = process.env.API_URL ?? 'http://localhost:4000';
const MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 500)}` : ''}`);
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
const mails = async (to) => ((await (await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`)).json()).messages ?? []);
const mailText = async (id) => (await (await fetch(`${MAILPIT}/api/v1/message/${id}`)).json()).Text ?? '';
const login = async (id, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier: id, password: PASSWORD } })).body.accessToken;

const db = new PrismaClient();
const [admin, manager, rm, abc] = [await login('admin@mycompany.local'), await login('manager@mycompany.local'), await login('arjun'), await login('admin@abc.local', 'abc')];
const lines = (await call('/api/v1/auth/me', { token: admin })).body.workspaces;
const VASTU = lines.find((w) => w.name.startsWith('Vastu')).id, OTHER = lines.find((w) => w.id !== VASTU).id;
const users = (await call('/api/v1/users', { token: admin })).body;
const ARJUN = users.find((u) => u.email === 'rm@mycompany.local').id;
const M = { token: manager, workspace: VASTU }, A = { token: admin, workspace: VASTU }, T = { token: rm, workspace: VASTU };
const stamp = Date.now();
const email = (n) => `batch${n}.${stamp}@example.com`;
const mob = (n) => `97${String(stamp).slice(-6)}${n}${n}`;
const B = (path, opts = {}) => call(`/api/v1/batches${path}`, { ...M, ...opts });
const send = (method) => (path, body, who = {}) => B(path, { method, body, ...who });
const [post, put, patch] = [send('POST'), send('PUT'), send('PATCH')];
const ist = (n = 0) => new Date(Date.now() + n * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const month = ist().slice(0, 7);
const run = () => call('/api/v1/automation/run-now', { token: admin, method: 'POST' });

// Stand-in for the SMS gateway and Meta.
const sms = [], wa = [], SECRET = 'app-secret';
const gate = createServer(async (req, res) => {
  let b = ''; for await (const c of req) b += c;
  if (req.url.startsWith('/send')) sms.push(Object.fromEntries(new URL(req.url, 'http://x').searchParams));
  else wa.push(JSON.parse(b || '{}'));
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ messages: [{ id: `wamid.${stamp}.${wa.length}` }], id: `s${sms.length}` }));
});
await new Promise((r) => gate.listen(4596, r));

try {
  const product = async (name, accessKind = 'course') => (await call('/api/v1/products', { ...A, method: 'POST', body: { name: `${name} ${stamp}`, mrpPaise: 500_000, gstRate: 18, accessKind, validityDays: 365 } })).body;
  const customer = async (name, n) => (await call(`/api/v1/leads/${(await call('/api/v1/leads', { ...M, method: 'POST', body: { name, mobile: mob(n), email: email(n), customFields: { property_type: 'Home' } } })).body.id}`, A)).body.customerId;
  const course = await product('Maths Class 10'), plain = await product('Plain service', 'none');
  const [riya, kabir, meena, dev] = [await customer('Riya Sharma', 1), await customer('Kabir Sethi', 2), await customer('Meena Shah', 3), await customer('Dev Rao', 4)];
  await call('/api/v1/access', { ...M, method: 'POST', body: { customerId: riya, packageId: course.id } });

  // ── Making a batch ──
  const none = [await B('', T), await post('', { packageId: course.id, name: 'X batch', startsOn: ist() }, T)];
  check('someone without the events permission cannot open or make batches', none.every((r) => r.status === 403), none.map((r) => r.status));
  const base = { packageId: course.id, name: 'Morning 10A', startsOn: ist(-40), days: [0, 1, 2, 3, 4, 5, 6], startTime: '07:00', endTime: '08:30', room: 'Room 2', capacity: 3, teacherId: ARJUN, feeKind: 'monthly', feePaise: 200_000, feeDay: 1 };
  const bad = [await post('', { ...base, packageId: plain.id }), await post('', { ...base, endTime: '06:00' }), await post('', { ...base, endsOn: ist(-50) }), await post('', { ...base, days: [7] }), await post('', { ...base, feePaise: 0 }), await post('', { ...base, startsOn: '2026-02-30' }), await post('', { ...base, tenantId: 'x' })];
  check('wrong course, times, dates, days, fee and unknown fields are refused', bad.every((r) => [400, 404].includes(r.status)), bad.map((r) => r.status));
  const made = await post('', base), id = made.body.id;
  const b0 = (await B(`/${id}`)).body;
  check('a batch keeps its timetable and teacher', b0.name === 'Morning 10A' && b0.days.length === 7 && b0.next === ist() && b0.teacherId === ARJUN && b0.feePaise === 200_000 && b0.gstRate === 18, [made.body, b0]);

  // ── Students and parents ──
  const cand = (await B(`/${id}/candidates`)).body, found = (await B(`/${id}/candidates?q=kabir`)).body;
  check('people with the course are offered first, others by search', cand.length === 1 && cand[0].id === riya && cand[0].hasCourse && found.some((c) => c.id === kabir && !c.hasCourse), [cand, found]);
  const add = await post(`/${id}/students`, { customerIds: [riya, kabir, meena], joinedOn: ist(-40) });
  const full = await post(`/${id}/students`, { customerIds: [dev] });
  const again = await post(`/${id}/students`, { customerIds: [riya] });
  const students = (await B(`/${id}`)).body.students;
  const [sr, sk, sm] = [riya, kabir, meena].map((c) => students.find((s) => s.customerId === c).id);
  check('students get roll numbers; seats are kept and nobody is added twice', add.body.added === 3 && full.status === 409 && again.body.added === 0 && students.map((s) => s.rollNo).join() === '1,2,3', [add.body, full.body, students]);
  const stranger = await post(`/${id}/students`, { customerIds: [VASTU] });
  check('an unknown customer cannot be added', stranger.status === 404, stranger.body);
  const parent = { name: 'Mr Sharma', relation: 'Father', mobile: mob(7), email: email('p1'), agreed: true };
  const pBad = [await put(`/${id}/students/${sr}/parent`, { ...parent, agreed: false }), await put(`/${id}/students/${sr}/parent`, { ...parent, mobile: null, email: null }), await put(`/${id}/students/${sr}/parent`, { ...parent, mobile: '123' })];
  const pOk = [await put(`/${id}/students/${sr}/parent`, parent), await put(`/${id}/students/${sk}/parent`, { name: 'Mrs Sethi', email: email('p2'), agreed: true })];
  check('a parent is saved only with a contact and their agreement', pBad.every((r) => r.status === 400) && pOk.every((r) => r.status === 200), [pBad.map((r) => r.status), pOk.map((r) => r.body)]);

  // ── How parents are told ──
  await call('/api/v1/integrations/sms_dlt/setup', { token: admin, method: 'PUT', body: { values: { provider: 'Other', apiKey: 'k', senderId: 'BATRAA', entityId: '1201159000000000001', gatewayUrl: 'http://localhost:4596/send?to={to}&text={text}' }, activate: true } });
  await call('/api/v1/integrations/whatsapp/setup', { token: admin, method: 'PUT', body: { values: { phoneNumberId: 'PN1', wabaId: 'WABA', accessToken: 'meta-token-123', appSecret: SECRET, apiBase: 'http://localhost:4596/v21.0', businessLine: VASTU }, activate: true } });
  const tSms = await call('/api/v1/outreach/templates', { ...M, method: 'POST', body: { channel: 'sms', name: 'absent_alert', language: 'en', category: 'utility', body: '{#var#} was absent on {#var#}.', variables: ['name', 'city'], dltTemplateId: '1207161234567890123' } });
  const tWa = await db.messageTemplate.create({ data: { tenantId: (await db.tenant.findUnique({ where: { slug: 'mycompany' } })).id, channel: 'whatsapp', name: 'fee_due', language: 'en', category: 'utility', body: '{{1}} is due for {{2}} by {{3}}', variables: ['name', 'name', 'name'], createdById: ARJUN } });
  const off = { email: false, templateId: null, fill: [] };
  const how = { absent: { email: true, templateId: tSms.body.id, fill: ['student', 'date'] }, fee: { email: true, templateId: tWa.id, fill: ['amount', 'student', 'due'] }, notice: { email: true, templateId: null, fill: [] } };
  const setBad = [await put('/parent-messages', { ...how, absent: { ...how.absent, fill: ['student'] } }), await put('/parent-messages', { ...how, absent: { ...how.absent, fill: ['student', 'amount'] } }), await put('/parent-messages', { ...how, absent: { ...off, templateId: VASTU } })];
  const before = (await B('/parent-messages')).body.occasions;
  const setOk = await put('/parent-messages', how);
  check('automatic messages start switched off; a template needs every blank filled with something that fits', !before.absent.email && !before.fee.email && setBad.every((r) => [400, 404].includes(r.status)) && setOk.status === 200, [before, setBad.map((r) => r.status), setOk.body]);

  // ── Attendance ──
  const mark = (date, marks, who = {}, extra = {}) => put(`/${id}/attendance`, { date, marks, ...extra }, who);
  const wrong = [await mark(ist(1), { [sr]: 'present' }), await mark(ist(), { [VASTU]: 'present' }), await mark(ist(), { [sr]: 'maybe' }), await mark(ist(), {})];
  check('no attendance for a future day, a stranger, an unknown mark or nobody', wrong.every((r) => [400, 409].includes(r.status)), wrong.map((r) => r.status));
  const first = await mark(ist(), { [sr]: 'absent', [sk]: 'absent', [sm]: 'absent' });
  const fixed = await mark(ist(), { [sr]: 'absent', [sk]: 'late', [sm]: 'absent' });
  const q1 = (await B(`/${id}/messages`)).body;
  check('parents of absent students are queued; a corrected mark takes the message back', first.body.messages === 3 && fixed.body.messages === 0 && q1.length === 2 && q1.every((m) => m.student === 'Riya Sharma' && m.status === 'queued'), [first.body, fixed.body, q1]);
  await run();
  check('nothing goes out during the ten minutes for corrections', (await mails(email('p1'))).length === 0 && sms.length === 0);
  await db.parentMessage.updateMany({ where: { batchId: id }, data: { sendAfter: new Date() } });
  await run();
  const am = await until(async () => (await mails(email('p1')))[0]);
  await run();
  check('then one email and one SMS go out, with the words filled in', !!am && am.Subject.startsWith('Riya Sharma was absent on') && (await mails(email('p1'))).length === 1 && sms.length === 1 && sms[0].to === `91${mob(7)}` && /^Riya Sharma was absent on \d+ \w+ \d{4}\.$/.test(sms[0].text), [am?.Subject, sms]);
  const old = await mark(ist(-20), { [sr]: 'absent', [sk]: 'present', [sm]: 'leave' });
  await mark(ist(-19), {}, {}, { held: false, note: 'Holiday' });
  check('filling in an old day tells nobody', old.status === 200 && old.body.messages === 0, old.body);
  const st = (await B(`/${id}`)).body.students;
  check('late counts as present, leave is left out, a day without class does not count', st.find((s) => s.id === sk).attendance.percent === 100 && st.find((s) => s.id === sr).attendance.percent === 0 && st.find((s) => s.id === sm).attendance.absent === 1 && st.find((s) => s.id === sm).attendance.leave === 1, st.map((s) => s.attendance));
  const reg = (await B(`/${id}/register?month=${month}`)).body, csv = (await B(`/${id}/register.csv?month=${month}`)).body;
  check('the month register and its spreadsheet', reg.rows.length === 3 && reg.days.some((d) => d.date === ist()) && String(csv).includes('Riya Sharma') && String(csv).startsWith('Roll no,Student'), String(csv).slice(0, 200));

  // ── A teacher ──
  const role = await db.userRole.findFirst({ where: { userId: ARJUN } });
  const perm = await db.permission.findUnique({ where: { key: 'events.checkin' } });
  await db.rolePermission.create({ data: { roleId: role.roleId, permissionId: perm.id, scope: 'WORKSPACE' } });
  const second = (await post('', { packageId: course.id, name: 'Evening', startsOn: ist(), days: [1] })).body.id;
  const tl = (await B('', T)).body, tb = (await B(`/${id}`, T)).body;
  const tNo = [await B(`/${second}`, T), await B(`/${id}/fees`, T), await B(`/${id}/messages`, T), await patch(`/${id}`, { name: 'Mine' }, T), await post(`/${id}/notice`, { subject: 'Hi all', message: 'Hello' }, T), await B('/parent-messages', T), await mark(ist(-20), { [sr]: 'present' }, T)];
  const tYes = await mark(ist(-1), { [sr]: 'present', [sk]: 'present', [sm]: 'present' }, T);
  check('a teacher sees only their own batch, without parents, contacts or fees', tl.rows.length === 1 && tl.rows[0].id === id && !tl.canManage && !JSON.stringify(tb).includes('Sethi"') === false && !('parent' in tb.students[0]) && !('customerId' in tb.students[0]) && !('feePaise' in tb), tb);
  check('a teacher takes attendance for the last week, and nothing else', tYes.status === 200 && tNo.every((r) => [400, 403, 404].includes(r.status)), [tYes.body, tNo.map((r) => r.status)]);

  // ── Fees ──
  const noProfile = await post(`/${id}/fees`, { month });
  check('without billing details no bill is made and the reason is given', noProfile.body.billed === 0 && noProfile.body.problems.length === 1 && /billing details/i.test(noProfile.body.problems[0].why), noProfile.body);
  await call('/api/v1/billing-profile', { ...M, method: 'PUT', body: { legalName: 'Batraa Classes Pvt Ltd', gstin: '27AAPFU0939F1ZV', stateCode: '27', address: '12 MG Road, Pune', invoicePrefix: 'BF' } });
  await patch(`/${id}/students/${sm}`, { feePaise: 0 });
  await patch(`/${id}/students/${sk}`, { feePaise: 150_000 });
  const [b1, b2] = await Promise.all([post(`/${id}/fees`, { month }), post(`/${id}/fees`, { month })]);
  const fees = (await B(`/${id}/fees?month=${month}`)).body;
  const fr = fees.rows.find((r) => r.id === sr), fk = fees.rows.find((r) => r.id === sk), fm = fees.rows.find((r) => r.id === sm);
  check('one GST bill each, even when two people press the button together; own fee and free students are kept', b1.body.billed + b2.body.billed === 2 && fr.totalPaise === 236_000 && fk.totalPaise === 177_000 && fm.state === 'free' && fees.unbilled === 0, [b1.body, b2.body, fees]);
  const inv = (await call(`/api/v1/invoices/${fr.invoiceId}`, M)).body;
  check('the bill is an ordinary issued invoice naming the batch and the month', inv.status === 'issued' && /^BF\//.test(inv.number) && inv.items[0].description.includes('Morning 10A') && inv.cgstPaise === 18_000, inv.items);
  const early = await post(`/${id}/fees`, { month: `${Number(month.slice(0, 4)) + 1}-12` });
  check('no bills far ahead', early.status === 400, early.body);
  await run();
  await run();
  const fMail = await until(async () => (await mails(email('p1'))).find((m) => m.Subject.startsWith('Fee for Riya')));
  const tpl = wa.filter((w) => w.template?.name === 'fee_due');
  check('the parent is told of the due fee once, by email and WhatsApp', !!fMail && (await mailText(fMail.ID)).includes('₹2,360') && (await mails(email('p1'))).filter((m) => m.Subject.startsWith('Fee for')).length === 1 && tpl.length === 1 && tpl[0].to === `91${mob(7)}` && tpl[0].template.components[0].parameters[1].text === 'Riya Sharma', [fMail?.Subject, wa]);
  await call(`/api/v1/invoices/${fr.invoiceId}/payments`, { ...M, method: 'POST', body: { amountPaise: 236_000, mode: 'upi' } });
  await call(`/api/v1/invoices/${fk.invoiceId}/cancel`, { ...M, method: 'POST', body: { reason: 'Wrong fee' } });
  const after = (await B(`/${id}/fees?month=${month}`)).body.rows;
  const re = await post(`/${id}/fees`, { month });
  check('a payment shows as paid; a cancelled bill can be made again', after.find((r) => r.id === sr).state === 'paid' && after.find((r) => r.id === sk).state === 'unbilled' && re.body.billed === 1, [after, re.body]);
  const prev = new Date(`${month}-01T00:00:00Z`); prev.setUTCMonth(prev.getUTCMonth() - 3);
  const before3 = (await B(`/${id}/fees?month=${prev.toISOString().slice(0, 7)}`)).body.rows;
  check('no fee for months before the student joined', before3.length === 0, before3);

  // ── Automatic bills ──
  await patch(`/${second}`, { feeKind: 'monthly', feePaise: 100_000, autoBill: true });
  await post(`/${second}/students`, { customerIds: [dev] });
  await run();
  const auto = (await B(`/${second}/fees?month=${month}`)).body.rows[0];
  await run();
  const count = await db.invoice.count({ where: { customerId: dev } });
  check('automatic bills are made once, in the name of the person who switched them on', auto?.state === 'due' && auto.totalPaise === 118_000 && count === 1, [auto, count]);
  await db.batch.update({ where: { id: second }, data: { autoBillById: ARJUN } });
  await db.batchFee.deleteMany({ where: { student: { batchId: second } } });
  await run();
  const stopped = (await B(`/${second}`)).body;
  check('when that person may no longer issue bills, none is made and the batch says so', (await db.invoice.count({ where: { customerId: dev } })) === 1 && /can no longer issue/.test(stopped.autoBillNote ?? ''), stopped.autoBillNote);

  // ── Notice, stop ──
  const note = await post(`/${id}/notice`, { subject: 'Holiday on Friday\r\nBcc: x@example.com', message: 'No class on Friday.\nSee you on Monday.' });
  await run();
  const nm = await until(async () => (await mails(email('p2'))).find((m) => m.Subject.startsWith('Holiday')));
  check('a notice reaches every parent with a contact; a line break in the subject adds no header', note.body.queued === 2 && note.body.noContact === 1 && !!nm && nm.Bcc?.length !== 1 && (await mails('x@example.com')).length === 0, [note.body, nm]);
  const hook = (await call('/api/v1/integrations/whatsapp/setup', { token: admin })).body.webhookUrl;
  const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: 'WABA', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: 'PN1' }, contacts: [{ wa_id: `91${mob(7)}`, profile: { name: 'Mr Sharma' } }], messages: [{ from: `91${mob(7)}`, id: `wamid.stop.${stamp}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: 'STOP' } }] } }] }] });
  await fetch(API + new URL(hook).pathname + new URL(hook).search, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': `sha256=${createHmac('sha256', SECRET).update(raw).digest('hex')}` }, body: raw });
  const quiet = await post(`/${id}/notice`, { subject: 'Second notice', message: 'Hello' });
  check('a parent who replies STOP on WhatsApp gets nothing more', quiet.body.queued === 1 && quiet.body.noContact === 2, quiet.body);

  // ── Portal ──
  await call('/api/v1/portal/settings', { token: admin, method: 'PUT', body: { isEnabled: true, title: 'Desk', welcome: null, brandColor: '#0A7F5C', supportEmail: null, supportPhone: null, showInvoices: true, showTickets: true, showAccess: true, showDocuments: true, smsTemplateId: null, ticketWorkspaceId: VASTU } });
  const P = (path, opts = {}) => call(`/portal/v1/mycompany${path}`, { tenant: null, ...opts });
  const l = await P('/login', { method: 'POST', body: { identifier: email(1) } });
  const code = await until(async () => (await mails(email(1))).map((m) => m.Subject?.match(/\b\d{6}\b/)?.[0]).find(Boolean));
  const token = (await P('/verify', { method: 'POST', body: { challenge: l.body.challenge, code } })).body.token;
  const mine = (await P('/batches', { token })).body;
  check('a student sees their own batch and attendance, nobody else', mine.length === 1 && mine[0].name === 'Morning 10A' && mine[0].attendance.percent === 33 && mine[0].recent.length === 3 && !JSON.stringify(mine).includes('Kabir') && (await P('/batches')).status === 401, mine);

  // ── Leaving, isolation, merge, privacy, audit ──
  await patch(`/${id}/students/${sm}`, { leftOn: ist() });
  const joined = await post(`/${id}/students`, { customerIds: [dev] });
  const day = (await B(`/${id}/attendance`)).body.students, past = (await B(`/${id}/attendance?date=${ist(-1)}`)).body.students;
  check('someone who left frees a seat, is off today’s list and stays on old days', joined.body.added === 1 && !day.some((s) => s.id === sm) && past.some((s) => s.id === sm), [joined.body, day]);
  const X = { token: abc, tenant: 'abc', workspace: (await call('/api/v1/auth/me', { token: abc, tenant: 'abc' })).body.workspaces[0].id };
  const away = [await B(`/${id}`, X), await B(`/${id}/register`, X), await B(`/${id}/fees`, X), await mark(ist(), { [sr]: 'present' }, X), await put(`/${id}/students/${sr}/parent`, parent, X), await B(`/${id}`, { token: admin, workspace: OTHER }), await post(`/${id}/fees`, { month }, { token: admin, workspace: OTHER })];
  check('another organization or business line reaches nothing', away.every((r) => [401, 403, 404].includes(r.status)), away.map((r) => r.status));
  const twin = await customer('Riya S', 5);
  const mg = await call('/api/v1/customers/merge', { token: admin, method: 'POST', body: { primaryId: twin, duplicateId: riya, reason: 'Same person' } });
  const moved = (await B(`/${id}`)).body.students.find((s) => s.id === sr);
  await call(`/api/v1/customers/merges/${mg.body.mergeId}/undo`, { token: admin, method: 'POST' });
  const back = (await B(`/${id}`)).body.students.find((s) => s.id === sr);
  check('batch and parent follow a merged customer, and come back on undo', moved?.name === 'Riya S' && moved.parent?.name === 'Mr Sharma' && back?.customerId === riya && back.parent?.name === 'Mr Sharma', [mg.body, moved, back]);
  const cust = (await call(`/api/v1/customers/${riya}`, { token: admin })).body;
  const exported = JSON.stringify((await call(`/api/v1/privacy/customers/${riya}/export`, { token: admin })).body);
  const erased = await call(`/api/v1/privacy/customers/${riya}/erase`, { token: admin, method: 'POST', body: { confirmCode: cust.code ?? cust.customer?.code } });
  check('the privacy export holds attendance and the parent; erasing removes the parent and the messages', exported.includes('Morning 10A') && exported.includes('Mr Sharma') && erased.status === 200 && (await db.studentParent.count({ where: { customerId: riya } })) === 0 && (await db.parentMessage.count({ where: { studentId: sr } })) === 0, erased.body);
  await post(`/${second}/archive`);
  const audit = await db.auditLog.findMany({ where: { action: { startsWith: 'batch.' } }, select: { action: true } });
  check('everything is audited', ['batch.created', 'batch.updated', 'batch.students_added', 'batch.parent_saved', 'batch.attendance_saved', 'batch.fees_billed', 'batch.notice_sent', 'batch.archived', 'batch.parent_messages_changed'].every((a) => audit.some((x) => x.action === a)) && (await B(`/${second}`)).status === 404, [...new Set(audit.map((x) => x.action))]);
} catch (e) {
  check('the suite ran to the end', false, String(e?.stack ?? e));
}
gate.close();
await db.$disconnect();
console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
