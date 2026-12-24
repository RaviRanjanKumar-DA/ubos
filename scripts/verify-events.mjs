// End-to-end checks for slice 5.11 (events and class videos): event pages, free and paid registration (Razorpay stand-in,
// signed webhook), seats and payment holds, QR ticket and check-in, walk-ins, mark-paid, reminders a day and an hour
// before, cancellation, permissions, isolation; class videos (links and encrypted chunked uploads), portal library gated
// by active access, signed range streaming, watch progress, revoke. Razorpay is a local stand-in on :4597.
// Usage: yarn verify:events   (freshly seeded API, Mailpit running)

import { createServer } from 'node:http';
import { createHmac, randomBytes } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const API = process.env.API_URL ?? 'http://localhost:4000';
const MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
const HOOK_SECRET = 'whsec-events-test';
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 400)}` : ''}`);
  if (!cond) failures++;
}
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
  return { status: res.status, body: json, buf, headers: res.headers };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 10_000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await sleep(300); } };
const mails = async (to) => ((await (await fetch(`${MAILPIT}/api/v1/messages`)).json()).messages ?? []).filter((m) => m.To?.some((x) => x.Address === to));
const mailText = async (id) => (await (await fetch(`${MAILPIT}/api/v1/message/${id}`)).json()).Text ?? '';
const login = async (id, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier: id, password: PASSWORD } })).body.accessToken;

// ── Razorpay stand-in ──
const made = [];
let seq = 0;
const server = createServer((req, res) => {
  let data = ''; req.on('data', (c) => (data += c));
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/v1/payment_links') { const b = JSON.parse(data); made.push(b); return res.end(JSON.stringify({ id: `plink_ev${++seq}`, short_url: `https://rzp.test/ev${seq}`, status: 'created' })); }
    res.statusCode = 404; res.end('{}');
  });
});
await new Promise((r) => server.listen(4597, r));

const admin = await login('admin@mycompany.local');
const manager = await login('manager@mycompany.local');
const rm = await login('arjun');
const abc = await login('admin@abc.local', 'abc');
const me = (await call('/api/v1/auth/me', { token: admin })).body;
const VASTU = me.workspaces.find((w) => w.name.startsWith('Vastu')).id;
const M = { token: manager, workspace: VASTU };
const A = { token: admin, workspace: VASTU };
const stamp = Date.now();
const hrs = (h) => new Date(Date.now() + h * 3_600_000).toISOString();
const mob = (n) => `96${String(stamp).slice(-6)}${String(n).padStart(2, '0')}`;
const email = (n) => `ev${n}.${stamp}@example.com`;
const pub = (path, opts = {}) => call(`/public/events/mycompany${path}`, { tenant: null, ...opts });
const mkEvent = async (body) => (await call('/api/v1/events', { ...M, method: 'POST', body: { kind: 'workshop', mode: 'online', startsAt: hrs(72), endsAt: hrs(74), ...body } })).body;
const patch = (id, body) => call(`/api/v1/events/${id}`, { ...M, method: 'PATCH', body });
const regs = async (id) => (await call(`/api/v1/events/${id}/registrations`, M)).body;
const tokenOf = (url) => url.split('/t/')[1];

try {
  await fetch(`${MAILPIT}/api/v1/messages`, { method: 'DELETE' });

  // ── Permissions and set-up ──
  const rmList = await call('/api/v1/events', { token: rm, workspace: VASTU });
  const mgrList = await call('/api/v1/events', M);
  check('events need the events permissions (a sales executive is refused; a manager is allowed)', rmList.status === 403 && mgrList.status === 200, [rmList.status, mgrList.status]);
  const badTimes = await call('/api/v1/events', { ...M, method: 'POST', body: { title: 'Bad times', startsAt: hrs(10), endsAt: hrs(9) } });
  check('an event cannot end before it starts', badTimes.status === 400 && badTimes.body.code === 'BAD_TIMES', badTimes.body);

  // ── Free event ──
  const free = await mkEvent({ title: `Numerology Basics ${stamp}`, capacity: 2, joinUrl: 'https://zoom.us/j/123456789', description: 'Two hours on the basics.' });
  const draftPage = await pub(`/${free.slug}`);
  check('a draft event has no public page', !!free.id && draftPage.status === 404, [free, draftPage.status]);
  await patch(free.id, { status: 'published' });
  const page = await pub(`/${free.slug}`);
  check('an open event shows its page with seats left and no join link', page.status === 200 && page.body.state === 'open' && page.body.seatsLeft === 2 && !JSON.stringify(page.body).includes('zoom.us'), page.body);

  const r1 = await pub(`/${free.slug}/register`, { method: 'POST', body: { name: 'Riya Sharma', mobile: mob(1), email: email(1) } });
  check('a visitor registers for a free event and gets a ticket link', r1.status === 200 && r1.body.ok && /\/e\/mycompany\/t\//.test(r1.body.ticketUrl) && r1.body.payUrl === null, r1.body);
  const tk1 = tokenOf(r1.body.ticketUrl);
  const m1 = await until(async () => (await mails(email(1)))[0]);
  const m1text = m1 ? await mailText(m1.ID) : '';
  check('the ticket is emailed with the private ticket link', m1text.includes(r1.body.ticketUrl) && m1?.Subject?.includes('Numerology Basics'), m1?.Subject);
  const t1 = await pub(`/t/${tk1}`);
  check('the ticket page shows a QR code and the join link once confirmed', t1.status === 200 && t1.body.status === 'confirmed' && t1.body.qrSvg?.includes('<svg') && t1.body.joinUrl === 'https://zoom.us/j/123456789' && t1.body.code.length === 8, { ...t1.body, qrSvg: !!t1.body.qrSvg });
  const list1 = await regs(free.id);
  check('staff see the registration but never the ticket or payment link', list1.length === 1 && list1[0].status === 'confirmed' && !JSON.stringify(list1).includes(tk1) && !('payUrl' in list1[0]) && !!list1[0].leadId, list1);
  const lead1 = (await call(`/api/v1/leads/${list1[0].leadId}`, A)).body;
  check('the registration becomes a lead with the registration on its journey', lead1.mobile?.endsWith(mob(1).slice(-10)) && JSON.stringify(lead1).includes('Registered for Numerology Basics'), lead1.mobile);

  const again = await pub(`/${free.slug}/register`, { method: 'POST', body: { name: 'Riya S', mobile: mob(1), email: email(1) } });
  const resent = await until(async () => (await mails(email(1))).length >= 2);
  check('registering twice keeps one registration and re-sends the ticket', again.body.already === true && !again.body.ticketUrl && (await regs(free.id)).length === 1 && resent, again.body);
  const bot = await pub(`/${free.slug}/register`, { method: 'POST', body: { name: 'Bot', mobile: mob(9), email: email(9), website: 'http://spam' } });
  check('a bot filling the hidden field is quietly ignored', bot.status === 200 && (await regs(free.id)).length === 1, bot.body);
  await pub(`/${free.slug}/register`, { method: 'POST', body: { name: 'Kabir Rao', mobile: mob(2), email: email(2) } });
  const full = await pub(`/${free.slug}/register`, { method: 'POST', body: { name: 'Late Comer', mobile: mob(3), email: email(3) } });
  const fullPage = await pub(`/${free.slug}`);
  check('seats run out: the next visitor is told it is full', full.status === 400 && full.body.code === 'EVENT_FULL' && fullPage.body.state === 'full' && fullPage.body.seatsLeft === 0, [full.body, fullPage.body.state]);

  // ── Check-in ──
  const scan = await call(`/api/v1/events/${free.id}/check-in`, { ...M, method: 'POST', body: { code: r1.body.ticketUrl } });
  const scan2 = await call(`/api/v1/events/${free.id}/check-in`, { ...M, method: 'POST', body: { code: tk1 } });
  const other = await mkEvent({ title: `Other Event ${stamp}` });
  const wrong = await call(`/api/v1/events/${other.id}/check-in`, { ...M, method: 'POST', body: { code: r1.body.ticketUrl } });
  check('scanning the QR checks the person in once; a ticket for another event is refused', scan.body.name === 'Riya Sharma' && scan.body.already === false && scan2.body.already === true && wrong.status === 404, [scan.body, scan2.body, wrong.status]);
  const t1b = await pub(`/t/${tk1}`);
  const lead1b = JSON.stringify((await call(`/api/v1/leads/${list1[0].leadId}`, A)).body);
  check('the ticket shows the check-in and the lead journey says they attended', !!t1b.body.checkedInAt && lead1b.includes('Attended Numerology Basics'), t1b.body.checkedInAt);
  await patch(free.id, { capacity: 5 });
  const walk = await call(`/api/v1/events/${free.id}/registrations`, { ...M, method: 'POST', body: { name: 'Walk In', mobile: mob(4), paidPaise: 50_000, paymentMode: 'cash' } });
  const fe = (await call(`/api/v1/events/${free.id}`, M)).body;
  check('a walk-in added at the door is confirmed with the cash collected', walk.status === 201 && walk.body.status === 'confirmed' && walk.body.source === 'staff' && fe.confirmed === 3 && fe.checkedIn === 1 && fe.revenuePaise === 50_000, [walk.body, fe]);
  const rmScan = await call(`/api/v1/events/${free.id}/check-in`, { token: rm, workspace: VASTU, method: 'POST', body: { code: tk1 } });
  check('people without the check-in permission cannot check anyone in', rmScan.status === 403, rmScan.status);

  // ── Paid event ──
  const paid = await mkEvent({ title: `Vastu Masterclass ${stamp}`, pricePaise: 99_900, capacity: 1, mode: 'in_person', venue: 'Hotel Pride, Pune' });
  const noGateway = await patch(paid.id, { status: 'published' });
  check('a paid event cannot open until Razorpay is connected', noGateway.status === 400 && noGateway.body.code === 'GATEWAY_OFF', noGateway.body);
  await call('/api/v1/integrations/razorpay/setup', { token: admin, method: 'PUT', body: { values: { keyId: 'rzp_test_ev', apiSecret: 'rzp-ev-secret', webhookSecret: HOOK_SECRET, mode: 'test', apiBase: 'http://localhost:4597' }, activate: true } });
  const setup = (await call('/api/v1/integrations/razorpay/setup', { token: admin })).body;
  check('with Razorpay connected the paid event opens', (await patch(paid.id, { status: 'published' })).status === 200);
  const p1 = await pub(`/${paid.slug}/register`, { method: 'POST', body: { name: 'Meera Iyer', mobile: mob(5), email: email(5) } });
  const link = made.at(-1);
  check('registering for a paid event gives a Razorpay link for the ticket price', p1.status === 200 && p1.body.payUrl === `https://rzp.test/ev${seq}` && link.amount === 99_900 && link.notes.ubos_event_registration_id && link.callback_url === p1.body.ticketUrl, [p1.body, link]);
  const tp = await pub(`/t/${tokenOf(p1.body.ticketUrl)}`);
  check('an unpaid ticket shows the pay button, no QR code', tp.body.status === 'pending' && tp.body.payUrl === p1.body.payUrl && tp.body.qrSvg === null, { ...tp.body, qrSvg: !!tp.body.qrSvg });
  const held = await pub(`/${paid.slug}/register`, { method: 'POST', body: { name: 'Second Person', mobile: mob(6), email: email(6) } });
  check('an unpaid registration holds the seat while the payment link is open', held.status === 400 && held.body.code === 'EVENT_FULL', held.body);
  const hook = (body) => { const raw = JSON.stringify(body); return call(setup.webhookUrl, { tenant: null, method: 'POST', raw, headers: { 'X-Razorpay-Signature': createHmac('sha256', HOOK_SECRET).update(raw).digest('hex') } }); };
  const paidEvt = { event: 'payment_link.paid', payload: { payment_link: { entity: { id: `plink_ev${seq}`, amount_paid: 99_900, status: 'paid' } }, payment: { entity: { id: `pay_ev_${stamp}`, amount: 99_900, method: 'upi', captured: true } } } };
  const h1 = await hook(paidEvt);
  const tp2 = await pub(`/t/${tokenOf(p1.body.ticketUrl)}`);
  const pr = (await regs(paid.id)).find((r) => r.name === 'Meera Iyer');
  check('the signed Razorpay webhook confirms the ticket and records the payment', h1.status === 200 && tp2.body.status === 'confirmed' && tp2.body.qrSvg?.includes('<svg') && pr.paymentMode === 'online' && pr.amountPaise === 99_900 && !!pr.paidAt, [h1.body, pr]);
  const h2 = await hook(paidEvt);
  check('the same webhook twice changes nothing', h2.body.duplicate === true && (await regs(paid.id)).filter((r) => r.status === 'confirmed').length === 1, h2.body);
  const paidMail = await until(async () => (await mails(email(5))).length >= 2);
  check('the attendee gets the confirmed ticket by email after paying', !!paidMail);

  // Mark paid (cash at the office)
  await patch(paid.id, { capacity: 3 });
  const p2 = await pub(`/${paid.slug}/register`, { method: 'POST', body: { name: 'Cash Payer', mobile: mob(7), email: email(7) } });
  const pend = (await regs(paid.id)).find((r) => r.name === 'Cash Payer');
  const rmPaid = await call(`/api/v1/event-registrations/${pend.id}/mark-paid`, { token: rm, workspace: VASTU, method: 'POST', body: { paymentMode: 'cash' } });
  const mp = await call(`/api/v1/event-registrations/${pend.id}/mark-paid`, { ...M, method: 'POST', body: { paymentMode: 'upi', reference: 'UPI123' } });
  check('a manager can mark an unpaid ticket paid (cash or UPI); others cannot', p2.body.payUrl && rmPaid.status === 403 && mp.body.status === 'confirmed' && mp.body.paymentMode === 'upi' && mp.body.amountPaise === 99_900, [rmPaid.status, mp.body]);

  // ── Reminders ──
  const soon = await mkEvent({ title: `Soon Webinar ${stamp}`, startsAt: hrs(5), endsAt: hrs(6), joinUrl: 'https://meet.google.com/abc-defg-hij' });
  await patch(soon.id, { status: 'published' });
  const rs = await pub(`/${soon.slug}/register`, { method: 'POST', body: { name: 'Reminder Person', mobile: mob(8), email: email(8) } });
  await call('/api/v1/automation/run-now', { token: admin, method: 'POST' });
  const rem1 = await until(async () => (await mails(email(8))).find((m) => m.Subject.startsWith('Reminder:')));
  const remText = rem1 ? await mailText(rem1.ID) : '';
  await call('/api/v1/automation/run-now', { token: admin, method: 'POST' });
  await sleep(800);
  check('a day-before reminder goes out once, with the ticket link', !!rem1 && remText.includes(rs.body.ticketUrl) && (await mails(email(8))).filter((m) => m.Subject.startsWith('Reminder:')).length === 1, rem1?.Subject);
  await patch(soon.id, { startsAt: hrs(0.5), endsAt: hrs(1.5) });
  await call('/api/v1/automation/run-now', { token: admin, method: 'POST' });
  const rem2 = await until(async () => (await mails(email(8))).find((m) => m.Subject.startsWith('Starting in an hour:')));
  check('an hour before, the "starting in an hour" reminder goes out', !!rem2, (await mails(email(8))).map((m) => m.Subject));

  // ── Cancel ──
  const cancel = await patch(soon.id, { status: 'cancelled' });
  const cMail = await until(async () => (await mails(email(8))).find((m) => m.Subject.startsWith('Cancelled:')));
  const reopen = await patch(soon.id, { status: 'published' });
  const lateReg = await pub(`/${soon.slug}/register`, { method: 'POST', body: { name: 'Too Late', mobile: mob(10), email: email(10) } });
  check('cancelling emails everyone registered and closes registration for good', cancel.body.cancelledNotified === 1 && !!cMail && reopen.body.code === 'EVENT_CANCELLED' && lateReg.body.code === 'EVENT_CANCELLED', [cancel.body.cancelledNotified, reopen.body, lateReg.body]);

  // ── Isolation ──
  const abcSee = await call(`/api/v1/events/${free.id}`, { token: abc, tenant: 'abc' });
  const abcPub = await call(`/public/events/abc/${free.slug}`, { tenant: null });
  check('another organization cannot see the event, by id or by address', [400, 404].includes(abcSee.status) && abcPub.status === 404, [abcSee.status, abcPub.status]);

  // ── Class videos ──
  const course = (await call('/api/v1/products', { ...A, method: 'POST', body: { name: `Video Course ${stamp}`, mrpPaise: 500_000, gstRate: 18, accessKind: 'course', validityDays: 365 } })).body;
  const vo = (await call('/api/v1/videos/options', M)).body;
  check('courses (packages with access) are offered for videos', vo.courses.some((c) => c.value === course.id), vo.courses);
  const badLink = await call('/api/v1/videos', { ...M, method: 'POST', body: { packageId: course.id, title: 'Bad', source: 'youtube', url: 'https://evil.example.com/watch?v=dQw4w9WgXcQ' } });
  const yt = await call('/api/v1/videos', { ...M, method: 'POST', body: { packageId: course.id, title: 'Class 1: Introduction', source: 'youtube', url: 'https://youtu.be/dQw4w9WgXcQ' } });
  check('a video link must be a real YouTube/Vimeo/Drive/Zoom address', badLink.status === 400 && badLink.body.code === 'VIDEO_LINK_INVALID' && yt.status === 201, [badLink.body, yt.status]);
  const up = (await call('/api/v1/videos', { ...M, method: 'POST', body: { packageId: course.id, title: 'Class 2: Lo Shu grid', source: 'upload', eventId: free.id } })).body;
  const file = randomBytes(1024 * 1024 * 2 + 12345);
  const half = 1024 * 1024 + 777;
  const put = (from, to) => call(`/api/v1/videos/${up.id}/file`, { ...M, method: 'PUT', raw: file.subarray(from, to + 1), headers: { 'Content-Type': 'video/mp4', 'Content-Range': `bytes ${from}-${to}/${file.length}` } });
  const badType = await call(`/api/v1/videos/${up.id}/file`, { ...M, method: 'PUT', raw: file.subarray(0, 10), headers: { 'Content-Type': 'text/html', 'Content-Range': `bytes 0-9/${file.length}` } });
  const u1 = await put(0, half - 1);
  const resume = (await call(`/api/v1/videos/${up.id}/file`, M)).body;
  const u2 = await put(half, file.length - 1);
  check('a video uploads in pieces and can resume where it stopped; only video files are accepted', badType.status === 400 && u1.body.status === 'uploading' && resume.received === half && u2.body.status === 'ready' && u2.body.received === file.length, [badType.body, u1.body, resume, u2.body]);
  const findFile = (dir) => { for (const n of readdirSync(dir)) { const p = join(dir, n); if (statSync(p).isDirectory()) { const f = findFile(p); if (f) return f; } else if (n === up.id) return p; } return null; };
  const stored = process.env.STORAGE_DIR ? findFile(process.env.STORAGE_DIR) : null;
  const disk = stored ? readFileSync(stored) : Buffer.alloc(0);
  check('the uploaded video is stored encrypted, in chunks', disk.subarray(0, 3).toString() === 'UB2' && !disk.includes(file.subarray(5000, 5064)), stored);

  // Portal: only with active access
  const base = { isEnabled: true, title: 'Batraa Customer Desk', welcome: null, brandColor: '#0A7F5C', supportEmail: null, supportPhone: null, showInvoices: true, showTickets: true, showAccess: true, showDocuments: true, smsTemplateId: null, ticketWorkspaceId: VASTU };
  await call('/api/v1/portal/settings', { token: admin, method: 'PUT', body: base });
  const P = (path, opts = {}) => call(`/portal/v1/mycompany${path}`, { tenant: null, ...opts });
  const cust = (await call(`/api/v1/leads/${list1[0].leadId}`, A)).body.customerId;
  await fetch(`${MAILPIT}/api/v1/messages`, { method: 'DELETE' });
  const l = await P('/login', { method: 'POST', body: { identifier: email(1) } });
  const code = (await until(async () => (await mails(email(1)))[0]))?.Subject?.match(/\d{6}/)?.[0];
  const ptoken = (await P('/verify', { method: 'POST', body: { challenge: l.body.challenge, code } })).body.token;
  const PT = (path, opts = {}) => P(path, { token: ptoken, ...opts });
  const none = await PT('/videos');
  const noPlay = await PT(`/videos/${yt.body.id}/play`, { method: 'POST' });
  check('without access to the course the customer sees no videos and cannot open one', ptoken && Array.isArray(none.body) && none.body.length === 0 && noPlay.status === 404, [none.body, noPlay.status]);
  const acc = (await call('/api/v1/access', { ...M, method: 'POST', body: { customerId: cust, packageId: course.id } })).body;
  const lib = (await PT('/videos')).body;
  check('with active access the course and both videos appear in the portal, in order', lib.length === 1 && lib[0].videos.map((v) => v.title).join('|') === 'Class 1: Introduction|Class 2: Lo Shu grid', lib);
  const pyt = (await PT(`/videos/${yt.body.id}/play`, { method: 'POST' })).body;
  const pup = (await PT(`/videos/${up.id}/play`, { method: 'POST' })).body;
  check('YouTube plays embedded (privacy mode); uploads play from a signed stream address', pyt.kind === 'iframe' && pyt.src.startsWith('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ') && pup.kind === 'file' && /\/media\/v1\/mycompany\/videos\/.+\?p=/.test(pup.src), [pyt, pup]);
  const r0 = await call(pup.src, { tenant: null, headers: { Range: 'bytes=0-99' } });
  const edge = 1024 * 1024 - 10;
  const rEdge = await call(pup.src, { tenant: null, headers: { Range: `bytes=${edge}-${edge + 19}` } });
  check('the stream answers byte ranges with the right bytes, across chunk edges', r0.status === 206 && r0.headers.get('content-range') === `bytes 0-99/${file.length}` && r0.buf.equals(file.subarray(0, 100)) && rEdge.buf.equals(file.subarray(edge, edge + 20)), [r0.status, r0.headers.get('content-range')]);
  const forged = await call(pup.src.replace(/\.[^.]+$/, '.AAAA'), { tenant: null, headers: { Range: 'bytes=0-9' } });
  check('a tampered stream address is refused', forged.status === 403, forged.status);
  const g1 = (await PT(`/videos/${up.id}/progress`, { method: 'POST', body: { watchedSeconds: 30, position: 50, duration: 100 } })).body;
  const g2 = (await PT(`/videos/${up.id}/progress`, { method: 'POST', body: { watchedSeconds: 30, position: 95, duration: 100 } })).body;
  const w = (await PT(`/videos/${yt.body.id}/progress`, { method: 'POST', body: { watched: true } })).body;
  const viewers = (await call(`/api/v1/videos/${up.id}/viewers`, M)).body;
  const vlist = (await call(`/api/v1/videos?packageId=${course.id}`, M)).body;
  check('watching is tracked: progress, finished at 90%, "watched" for embeds; staff see who watched', g1.percent === 50 && !g1.completed && g2.completed && w.completed && viewers[0]?.customer?.id === cust && !!viewers[0].completedAt && vlist.find((v) => v.id === up.id).viewers === 1, [g1, g2, w, viewers[0]]);
  await call(`/api/v1/access/${acc.id}/revoke`, { ...M, method: 'POST', body: { reason: 'Refund given' } });
  const afterRevoke = await PT(`/videos/${up.id}/play`, { method: 'POST' });
  const oldStream = await call(pup.src, { tenant: null, headers: { Range: 'bytes=0-9' } });
  check('when access ends the videos close at once, including an open stream address', afterRevoke.status === 404 && oldStream.status === 404 && (await PT('/videos')).body.length === 0, [afterRevoke.status, oldStream.status]);
  const rmVideos = await call('/api/v1/videos', { token: rm, workspace: VASTU });
  await call(`/api/v1/videos/${yt.body.id}/archive`, { ...M, method: 'POST' });
  check('only people who manage events handle videos; archived videos leave the list', rmVideos.status === 403 && !(await call(`/api/v1/videos?packageId=${course.id}`, M)).body.some((v) => v.id === yt.body.id), rmVideos.status);

  const audit = JSON.stringify((await call('/api/v1/audit-logs', { token: admin })).body);
  check('event, ticket and video changes are audited', ['event.created', 'event.published', 'event.cancelled', 'event_registration.added', 'event_registration.marked_paid', 'class_video.uploaded', 'class_video.archived'].every((a) => audit.includes(a)), null);
} catch (e) {
  check('the suite ran to the end', false, String(e?.stack ?? e));
} finally {
  server.close();
}
console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
