// End-to-end checks for slice 5.16: two-way sync of meetings and calls with each person's Google Calendar or Outlook calendar, and outside
// busy times blocking booking links. Google and Microsoft are played by a local stand-in on :4597, so this proves UBOS's side only; real
// accounts must still be checked (docs/CONNECTED_ACCOUNTS.md).
// Usage: npm run verify:calendar   (API started with CONNECT_STANDIN_URL=http://localhost:4597 and the test GOOGLE_* / MICROSOFT_* ids; seeded).

import { createServer } from 'http';

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 400)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body, headers } = {}) {
  const h = { 'Content-Type': 'application/json', ...(headers ?? {}) };
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  if (workspace) h['X-Workspace'] = workspace;
  const res = await fetch(API + path, { method, headers: h, redirect: 'manual', body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json, headers: res.headers };
}
const login = async (identifier, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier, password: PASSWORD } })).body.accessToken;

// ── Stand-in calendars ──
// Each store: id -> event in the provider's own shape. Calls are counted per method so "nothing changed" can be proved.
const g = { events: new Map(), seq: 0, calls: { POST: 0, PATCH: 0, DELETE: 0 }, refreshes: 0, refuse: false, tokens: new Set() };
const ms = { events: new Map(), seq: 0, calls: { POST: 0, PATCH: 0, DELETE: 0 }, tokens: new Set() };
const json = (res, code, v) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(v === undefined ? '' : JSON.stringify(v)); };
const server = createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  let raw = ''; for await (const c of req) raw += c;
  const p = u.pathname;
  if (p.endsWith('/authorize')) {
    check(`the ${p.split('/')[1]} sign-in asks for calendar permission only`, /calendar|Calendars/.test(u.searchParams.get('scope')) && !/gmail|Mail\./.test(u.searchParams.get('scope')), u.searchParams.get('scope'));
    res.writeHead(302, { Location: `${u.searchParams.get('redirect_uri')}?code=code-${p.split('/')[1]}&state=${encodeURIComponent(u.searchParams.get('state'))}` }); return res.end();
  }
  if (p === '/google/token') {
    const f = new URLSearchParams(raw);
    if (f.get('grant_type') === 'refresh_token') { g.refreshes++; if (g.refuse) return json(res, 400, { error: 'invalid_grant' }); g.tokens.add('g-fresh'); return json(res, 200, { access_token: 'g-fresh', expires_in: 3600 }); }
    g.tokens.add('g-short'); return json(res, 200, { access_token: 'g-short', refresh_token: 'gr1', expires_in: 1 }); // expires at once: the next call refreshes
  }
  if (p === '/microsoft/token') { ms.tokens.add('m-tok'); return json(res, 200, { access_token: 'm-tok', refresh_token: 'mr1', expires_in: 3600 }); }
  if (p === '/google/userinfo') return json(res, 200, { email: 'arjun@gmail.example' });
  if (p === '/microsoft/userinfo') return json(res, 200, { preferred_username: 'Neha@Outlook.Example' });
  const tok = (req.headers.authorization ?? '').replace('Bearer ', '');
  let m;
  if (p.startsWith('/gcal/')) {
    if (!g.tokens.has(tok) || (g.refuse && tok === 'g-fresh')) return json(res, 401, {});
    if (p === '/gcal/calendars/primary/events' && req.method === 'GET') {
      const from = new Date(u.searchParams.get('timeMin')), to = new Date(u.searchParams.get('timeMax'));
      return json(res, 200, { items: [...g.events.values()].filter((e) => new Date(e.start.dateTime ?? e.start.date) < to && new Date(e.end.dateTime ?? e.end.date) > from) });
    }
    if (p === '/gcal/calendars/primary/events' && req.method === 'POST') { g.calls.POST++; const id = `g${++g.seq}`; const e = { id, status: 'confirmed', ...JSON.parse(raw) }; g.events.set(id, e); return json(res, 200, e); }
    if ((m = p.match(/^\/gcal\/calendars\/primary\/events\/(\w+)$/))) {
      const e = g.events.get(m[1]);
      if (req.method === 'DELETE') { g.calls.DELETE++; if (!e) return json(res, 410, {}); g.events.delete(m[1]); return json(res, 204); }
      if (req.method === 'PATCH') { g.calls.PATCH++; if (!e) return json(res, 404, {}); Object.assign(e, JSON.parse(raw)); return json(res, 200, e); }
    }
    return json(res, 404, {});
  }
  if (p.startsWith('/mscal/')) {
    if (!ms.tokens.has(tok)) return json(res, 401, {});
    if (req.headers.prefer !== 'outlook.timezone="UTC"') return json(res, 400, { error: 'expected UTC' });
    if (p === '/mscal/me/calendarView') {
      const from = new Date(u.searchParams.get('startDateTime')), to = new Date(u.searchParams.get('endDateTime'));
      return json(res, 200, { value: [...ms.events.values()].filter((e) => new Date(`${e.start.dateTime}Z`) < to && new Date(`${e.end.dateTime}Z`) > from) });
    }
    if (p === '/mscal/me/events' && req.method === 'POST') { ms.calls.POST++; const id = `AAMk${++ms.seq}`; const e = { id, showAs: 'busy', ...JSON.parse(raw) }; ms.events.set(id, e); return json(res, 201, e); }
    if ((m = p.match(/^\/mscal\/me\/events\/(\w+)$/))) {
      const e = ms.events.get(m[1]);
      if (req.method === 'DELETE') { ms.calls.DELETE++; if (!e) return json(res, 404, {}); ms.events.delete(m[1]); return json(res, 204); }
      if (req.method === 'PATCH') { ms.calls.PATCH++; if (!e) return json(res, 404, {}); Object.assign(e, JSON.parse(raw)); return json(res, 200, e); }
    }
    return json(res, 404, {});
  }
  json(res, 404, {});
});
await new Promise((r) => server.listen(4597, r));

const admin = await login('admin@mycompany.local');
const rm = await login('arjun');
const manager = await login('manager@mycompany.local');
const abc = await login('admin@abc.local', 'abc');
const me = (await call('/api/v1/auth/me', { token: admin })).body;
const WS = Object.fromEntries(me.workspaces.map((w) => [w.name, w.id]));
const VASTU = WS['Vastu Consultation / Audit'];
const users = (await call('/api/v1/users', { token: admin })).body;
const uid = (e) => users.find((x) => x.email === e).id;
const ARJUN = uid('rm@mycompany.local'), NEHA = uid('manager@mycompany.local');
const post = (p, token, body, method = 'POST') => call(p, { token, workspace: VASTU, method, body: body ?? {} });
const get = (p, token) => call(p, { token, workspace: VASTU });
const DAY = 86_400_000, HOUR = 3_600_000;
const at = (days, hourIst, min = 0) => { const d = new Date(Date.now() + days * DAY); const ist = new Date(d.getTime() + 5.5 * HOUR); ist.setUTCHours(hourIst, min, 0, 0); return new Date(ist.getTime() - 5.5 * HOUR); };
const gByTitle = (t) => [...g.events.values()].find((e) => e.summary === t);
const task = async (token, body) => (await post('/api/v1/tasks', token, { durationMin: 30, ...body })).body;
const sync = (token, id) => post(`/api/v1/calendar-sync/${id}/sync`, token);
const tasksOf = async (token, assigneeId) => (await get(`/api/v1/tasks?status=all&assigneeId=${assigneeId}&from=${encodeURIComponent(new Date(Date.now() - 2 * DAY).toISOString())}&to=${encodeURIComponent(new Date(Date.now() + 30 * DAY).toISOString())}`, token)).body;

// ── Before connecting ──
const info = (await get('/api/v1/calendar-sync', rm)).body;
check('both calendars are offered when the server has the sign-in apps', info.providers?.gcal === true && info.providers?.mscal === true && info.accounts.length === 0, info);
check('an unknown provider is refused', (await post('/api/v1/calendar-sync/yahoo/start', rm)).status === 404);
check('signing in is required', (await call('/api/v1/calendar-sync')).status === 401);

const vLeads = (await get('/api/v1/leads', admin)).body;
const lead = vLeads.find((l) => l.ownerId === ARJUN);
const stamp = String(Date.now()).slice(-6);
const meeting = await task(rm, { type: 'meeting', title: `Site visit ${stamp}`, notes: 'Private: customer budget 40 lakh', dueAt: at(2, 11).toISOString(), leadId: lead.id, location: 'Noida sector 62' });
const callT = await task(rm, { type: 'call', title: `Ring back ${stamp}`, dueAt: at(2, 15).toISOString() });
const todo = await task(rm, { type: 'task', title: `Send quote ${stamp}`, dueAt: at(2, 17).toISOString() });
const old = await task(rm, { type: 'meeting', title: `Far future ${stamp}`, dueAt: at(90, 11).toISOString() });
// An outside event, an all-day one and one marked free, already in Google.
g.events.set('ext1', { id: 'ext1', status: 'confirmed', summary: 'Doctor appointment', start: { dateTime: at(3, 10, 30).toISOString() }, end: { dateTime: at(3, 11).toISOString() } });
g.events.set('ext2', { id: 'ext2', status: 'confirmed', summary: 'Diwali', start: { date: at(4, 0).toISOString().slice(0, 10) }, end: { date: at(5, 0).toISOString().slice(0, 10) } });
g.events.set('ext3', { id: 'ext3', status: 'confirmed', summary: 'Focus (free)', transparency: 'transparent', start: { dateTime: at(3, 14).toISOString() }, end: { dateTime: at(3, 15).toISOString() } });

// Booking link before the busy time is known.
const everyDay = Object.fromEntries(['0', '1', '2', '3', '4', '5', '6'].map((d) => [d, [[600, 720]]]));
const link = (await post('/api/v1/booking-links', rm, { title: `Calendar check ${stamp}`, durationMin: 30, bufferMin: 0, noticeHours: 1, horizonDays: 14, hours: everyDay })).body;
const ist = (s) => new Date(s).toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' });
const day3 = at(3, 0).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const slotsOn = async (date) => (await call(`/public/booking/mycompany/${link.slug}`, { tenant: null })).body.days.find((d) => d.date === date)?.slots ?? [];
check('before connecting, 10:30 on that day is free to book', (await slotsOn(day3)).map(ist).includes('10:30'));

// ── Connecting Google (the state must match this browser) ──
const connect = async (provider, token) => {
  const s = await post(`/api/v1/calendar-sync/${provider}/start`, token);
  const cookie = (s.headers.get('set-cookie') ?? '').split(';')[0];
  const sent = await fetch(s.body.url, { redirect: 'manual' });
  return { cookie, callback: sent.headers.get('location') };
};
const finish = async ({ cookie, callback }, useCookie = true) => (await fetch(callback, { redirect: 'manual', headers: useCookie ? { Cookie: cookie } : {} })).headers.get('location') ?? '';
const stolen = await connect('gcal', rm);
check('a return link without this browser\'s cookie is refused', (await finish(stolen, false)).includes('STATE_INVALID'));
const gConn = await connect('gcal', rm);
const back = await finish(gConn);
check('connecting Google returns to the calendar page', back.includes('/app/calendar?result=CALENDAR_OK'), back);
const acc = (await get('/api/v1/calendar-sync', rm)).body.accounts[0];
check('the calendar shows as connected and already synced', acc?.provider === 'gcal' && acc.email === 'arjun@gmail.example' && acc.status === 'active' && !!acc.lastSyncAt, acc);
check('the short-lived token was refreshed for the first sync', g.refreshes >= 1, g.refreshes);

const sv = gByTitle(`Site visit ${stamp}`), rb = gByTitle(`Call: Ring back ${stamp}`);
check('the meeting went to Google at the right time and length', !!sv && new Date(sv.start.dateTime).getTime() === at(2, 11).getTime() && new Date(sv.end.dateTime).getTime() - new Date(sv.start.dateTime).getTime() === 30 * 60_000, sv);
check('the call went too, marked as a call', !!rb);
check('plain to-do tasks stay out unless asked', !gByTitle(`Send quote ${stamp}`));
check('tasks beyond two months are left for later', !gByTitle(`Far future ${stamp}`));
check('private notes never leave UBOS; the event links back instead', !JSON.stringify(sv).includes('40 lakh') && sv.description.includes(`/app/leads/${lead.id}`) && sv.location === 'Noida sector 62', sv);

const cal = (await get(`/api/v1/calendar?from=${encodeURIComponent(at(0, 0).toISOString())}&to=${encodeURIComponent(at(10, 0).toISOString())}`, rm)).body;
const busy = cal.filter((e) => e.kind === 'busy');
check('the outside event shows as Busy, without its title', busy.length === 1 && busy[0].title === 'Busy' && !JSON.stringify(cal).includes('Doctor'), busy);
check('all-day and free events do not block time', busy.every((b) => b.durationMin === 30));
check('UBOS\'s own events are not counted as busy twice', !busy.some((b) => new Date(b.at).getTime() === at(2, 11).getTime()));
const slots3 = (await slotsOn(day3)).map(ist);
check('booking links skip the outside busy time', !slots3.includes('10:30') && slots3.includes('10:00') && slots3.includes('11:00'), slots3);
check('another person does not see Arjun\'s busy time on their own calendar', !(await get(`/api/v1/calendar?from=${encodeURIComponent(at(0, 0).toISOString())}&to=${encodeURIComponent(at(10, 0).toISOString())}`, manager)).body.some((e) => e.kind === 'busy'));

// ── Nothing changed: nothing is sent again ──
const before = { ...g.calls };
await sync(rm, acc.id);
check('a second sync with no changes sends nothing', g.calls.POST === before.POST && g.calls.PATCH === before.PATCH, [before, g.calls]);

// ── UBOS → Google ──
await post(`/api/v1/tasks/${meeting.id}`, rm, { title: `Site visit (moved) ${stamp}`, dueAt: at(2, 12).toISOString(), durationMin: 60 }, 'PATCH');
await sync(rm, acc.id);
const sv2 = g.events.get(sv.id);
check('a change in UBOS updates the same Google event', g.calls.PATCH === before.PATCH + 1 && sv2.summary === `Site visit (moved) ${stamp}` && new Date(sv2.start.dateTime).getTime() === at(2, 12).getTime() && new Date(sv2.end.dateTime).getTime() === at(2, 13).getTime(), sv2);

// ── Google → UBOS ──
sv2.start = { dateTime: at(2, 16).toISOString() }; sv2.end = { dateTime: at(2, 17, 30).toISOString() }; sv2.summary = `Site visit with family ${stamp}`;
const p1 = g.calls.PATCH;
const r1 = await sync(rm, acc.id);
const moved = (await tasksOf(rm, ARJUN)).find((t) => t.id === meeting.id);
check('moving the event in Google moves the task in UBOS', r1.body.changed === 1 && new Date(moved.dueAt).getTime() === at(2, 16).getTime() && moved.durationMin === 90 && moved.title === `Site visit with family ${stamp}`, [r1.body, moved]);
check('...and is not sent back to Google', g.calls.PATCH === p1, g.calls);
await sync(rm, acc.id);
check('...not even on the next sync', g.calls.PATCH === p1, g.calls);
const ld = (await get(`/api/v1/leads/${lead.id}`, rm)).body;
check('the lead timeline says the meeting was moved in Google Calendar', ld.activities?.some((a) => a.data?.taskId === meeting.id && /moved in Google Calendar/.test(a.remark ?? '')), ld.activities?.slice(0, 3));
const auditRows = (await call('/api/v1/audit-logs', { token: admin })).body;
check('the change from the calendar is in the audit log', auditRows.some((a) => a.action === 'task.calendar_changed' && a.entityId === meeting.id), auditRows.slice(0, 5).map((a) => a.action));

// Deleted in Google → cancelled in UBOS.
g.events.delete(rb.id);
const r2 = await sync(rm, acc.id);
const rbTask = (await tasksOf(rm, ARJUN)).find((t) => t.id === callT.id);
check('deleting the call in Google cancels it in UBOS', r2.body.cancelled === 1 && !!rbTask?.doneAt, [r2.body, rbTask]);
const d1 = g.calls.DELETE;
await sync(rm, acc.id);
check('a cancelled task is not sent again', !gByTitle(`Call: Ring back ${stamp}`) && g.calls.DELETE === d1);

// ── Plain tasks on request ──
const pt = await post(`/api/v1/calendar-sync/${acc.id}`, rm, { pushTasks: true }, 'PATCH');
check('a person can choose to send plain tasks too', pt.status === 200 && pt.body.pushTasks === true, pt.body);
await sync(rm, acc.id);
check('...and the to-do task goes to Google', !!gByTitle(`Send quote ${stamp}`));
await post(`/api/v1/calendar-sync/${acc.id}`, rm, { pushTasks: false }, 'PATCH');
await sync(rm, acc.id);
check('turning it off takes the to-do task back out', !gByTitle(`Send quote ${stamp}`));

// ── Reassigning takes the event out of the old person's calendar ──
const reass = await task(rm, { type: 'meeting', title: `Handover ${stamp}`, dueAt: at(5, 11).toISOString() });
await sync(rm, acc.id);
check('a new meeting goes out on the next sync', !!gByTitle(`Handover ${stamp}`));
const ra = await post(`/api/v1/tasks/${reass.id}`, manager, { assigneeId: NEHA }, 'PATCH');
await sync(rm, acc.id);
check('given to someone else, it leaves this calendar', ra.status === 200 && !gByTitle(`Handover ${stamp}`), ra.body);

// ── A booking cancelled by the visitor leaves the calendar ──
const page = (await call(`/public/booking/mycompany/${link.slug}`, { tenant: null })).body;
const slot = page.days[6].slots[0];
const booked = (await call(`/public/booking/mycompany/${link.slug}`, { tenant: null, method: 'POST', body: { name: `Cal Booker ${stamp}`, mobile: `98${String(Date.now()).slice(-8)}`, email: `calbook${stamp}@example.com`, startAt: slot } })).body;
await sync(rm, acc.id);
const bookedEv = [...g.events.values()].find((e) => e.start.dateTime && new Date(e.start.dateTime).toISOString() === slot);
check('a booked meeting goes to the host\'s Google calendar', !!bookedEv, slot);
await call(`/public/booking/mycompany/cancel/${booked.cancelToken}`, { tenant: null, method: 'POST' });
await sync(rm, acc.id);
check('cancelled by the visitor, it is removed from Google', !g.events.has(bookedEv?.id));

// ── Other people ──
check('someone else cannot sync this calendar', (await sync(manager, acc.id)).status === 404);
check('someone else cannot disconnect it', (await post(`/api/v1/calendar-sync/${acc.id}/disconnect`, manager)).status === 404);
check('someone else cannot change its settings', (await post(`/api/v1/calendar-sync/${acc.id}`, manager, { pushTasks: true }, 'PATCH')).status === 404);
check('another organization sees no calendars', (await call('/api/v1/calendar-sync', { tenant: 'abc', token: abc })).body.accounts?.length === 0);
check('unknown settings are refused', (await post(`/api/v1/calendar-sync/${acc.id}`, rm, { status: 'active' }, 'PATCH')).status === 400);

// ── Outlook (Microsoft Graph) for the manager ──
const nMeeting = await task(manager, { type: 'meeting', title: `Review ${stamp}`, dueAt: at(3, 15).toISOString(), durationMin: 45 });
ms.events.set('AAMkX', { id: 'AAMkX', subject: 'Board call', showAs: 'busy', isAllDay: false, start: { dateTime: at(4, 10).toISOString().replace('.000Z', '.0000000'), timeZone: 'UTC' }, end: { dateTime: at(4, 11).toISOString().replace('.000Z', '.0000000'), timeZone: 'UTC' } });
const mConn = await connect('mscal', manager);
check('connecting Outlook returns to the calendar page', (await finish(mConn)).includes('CALENDAR_OK'));
const macc = (await get('/api/v1/calendar-sync', manager)).body.accounts.find((a) => a.provider === 'mscal');
check('the Outlook calendar is connected under the person\'s address', macc?.email === 'neha@outlook.example' && macc.status === 'active', macc);
const rev = [...ms.events.values()].find((e) => e.subject === `Review ${stamp}`);
check('the meeting went to Outlook in UTC', rev?.start.timeZone === 'UTC' && new Date(`${rev.start.dateTime}Z`).getTime() === at(3, 15).getTime() && new Date(`${rev.end.dateTime}Z`).getTime() === at(3, 15, 45).getTime(), rev);
const ncal = (await get(`/api/v1/calendar?from=${encodeURIComponent(at(0, 0).toISOString())}&to=${encodeURIComponent(at(10, 0).toISOString())}`, manager)).body;
const nbusy = ncal.filter((e) => e.kind === 'busy');
check('Outlook times without a zone are read as UTC', nbusy.length === 1 && new Date(nbusy[0].at).getTime() === at(4, 10).getTime() && nbusy[0].durationMin === 60, nbusy);
rev.isCancelled = true;
await sync(manager, macc.id);
check('an event cancelled in Outlook cancels the UBOS meeting', !!(await tasksOf(manager, NEHA)).find((t) => t.id === nMeeting.id)?.doneAt);

// ── Withdrawn permission ──
g.refuse = true;
const bad = await sync(rm, acc.id);
const accBad = (await get('/api/v1/calendar-sync', rm)).body.accounts[0];
check('a calendar that refuses access asks the person to reconnect', bad.status === 502 && bad.body.code === 'RECONNECT_CALENDAR' && accBad.status === 'error', [bad.body, accBad]);
const due = await post(`/api/v1/calendar-sync/${acc.id}/sync`, rm);
check('...and it keeps saying so until reconnected', due.body.code === 'RECONNECT_CALENDAR');
g.refuse = false;
const again = await connect('gcal', rm);
await finish(again);
const accOk = (await get('/api/v1/calendar-sync', rm)).body.accounts;
check('reconnecting fixes it without a second calendar', accOk.length === 1 && accOk[0].status === 'active' && accOk[0].id === acc.id, accOk);

// ── Disconnecting ──
const ours = [...g.events.keys()].filter((k) => k.startsWith('g')).length;
const dis = await post(`/api/v1/calendar-sync/${acc.id}/disconnect`, rm);
check('disconnecting takes UBOS\'s events out of Google', dis.status === 200 && dis.body.removed === ours && ![...g.events.keys()].some((k) => k.startsWith('g')), [dis.body, ours, [...g.events.keys()]]);
check('...leaves the person\'s own events alone', g.events.has('ext1'));
check('...and forgets the busy times', !(await get(`/api/v1/calendar?from=${encodeURIComponent(at(0, 0).toISOString())}&to=${encodeURIComponent(at(10, 0).toISOString())}`, rm)).body.some((e) => e.kind === 'busy'));
check('...so the booking time is free again', (await slotsOn(day3)).map(ist).includes('10:30'));
check('...and the tasks stay in UBOS', (await tasksOf(rm, ARJUN)).some((t) => t.id === todo.id));
check('a disconnected calendar is no longer listed', (await get('/api/v1/calendar-sync', rm)).body.accounts.length === 0);
await post(`/api/v1/calendar-sync/${macc.id}/disconnect`, manager);
await post(`/api/v1/booking-links/${link.id}`, rm, { isActive: false }, 'PATCH');
void old;

server.close();
console.log(failures ? `\n${failures} check(s) failed` : '\nAll calendar sync checks passed');
process.exit(failures ? 1 : 0);
