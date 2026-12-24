// End-to-end checks for slice 8.3: making a survey, asking a customer by email and by link, the public page (works once,
// open link, spam box), automatic requests after a ticket is resolved, low rating alerts and follow-up, results, CSV,
// who can see and do what, tenant isolation and the audit trail.
// Usage: yarn verify:surveys   (API + Mailpit running, seeded)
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
const login = async (id, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier: id, password: PASSWORD } })).body.accessToken;
const mails = async (to) => {
  const list = ((await (await fetch(`${MAILPIT}/api/v1/messages?limit=200`)).json()).messages ?? []).filter((m) => m.To.some((x) => x.Address === to));
  return Promise.all(list.map(async (m) => (await (await fetch(`${MAILPIT}/api/v1/message/${m.ID}`)).json())));
};
const keyIn = (text) => text.match(/\/survey\/mycompany\/([A-Za-z0-9_-]+)/)?.[1];

const admin = await login('admin@mycompany.local');
const manager = await login('manager@mycompany.local');
const rm = await login('arjun');
const auditor = await login('auditor@mycompany.local');
const abc = await login('admin@abc.local', 'abc');
const me = (await call('/api/v1/auth/me', { token: admin })).body;
const VASTU = me.workspaces.find((w) => w.name.startsWith('Vastu')).id;
const LOGO = me.workspaces.find((w) => w.name.startsWith('Logo')).id;
const NEHA = (await call('/api/v1/auth/me', { token: manager })).body.user?.id ?? (await call('/api/v1/auth/me', { token: manager })).body.id;
const S = String(Date.now()).slice(-8);
const M = { token: manager, workspace: VASTU };
const get = (p, o = M) => call(p, o);
const send = (method, p, body, o = M) => call(p, { ...o, method, body });
const pub = (key, body, tenant = 'mycompany') => call(`/public/surveys/${tenant}/${key}`, body ? { tenant: null, method: 'POST', body } : { tenant: null });
const runJobs = () => call('/api/v1/automation/run-now', { token: admin, method: 'POST' });
const customer = async (n, email) => {
  const l = await send('POST', '/api/v1/leads', { name: `Survey ${n} ${S}`, mobile: `9${n}${S}`, ...(email ? { email } : {}), customFields: { property_type: 'Home' }, ownerId: NEHA });
  const d = (await get(`/api/v1/leads/${l.body.id ?? l.body.leadId}`)).body;
  return { leadId: d.id, id: d.customer?.id ?? d.customerId };
};

// Making a survey
const Q = [
  { id: 'staff', type: 'rating', label: 'Our staff', required: true },
  { id: 'from', type: 'choice', label: 'How did you find us?', required: false, options: ['Friend', 'Google'] },
  { id: 'again', type: 'yesno', label: 'Will you come again?', required: false },
  { id: 'more', type: 'text', label: 'What can be better?', required: false },
];
const base = { name: `Rating ${S}`, question: 'How did we do?', thanks: 'Many thanks', questions: Q, lowRating: 2 };
const made = await send('POST', '/api/v1/surveys', base);
check('a manager makes a survey', made.status === 201 && made.body.id, made);
const id = made.body.id;
check('a salesperson cannot make one', (await send('POST', '/api/v1/surveys', base, { token: rm, workspace: VASTU })).status === 403);
check('an auditor cannot make one', (await send('POST', '/api/v1/surveys', base, { token: auditor, workspace: VASTU })).status === 403);
check('a choice question needs two choices', (await send('POST', '/api/v1/surveys', { ...base, questions: [{ id: 'x', type: 'choice', label: 'Pick', options: ['One', 'One'] }] })).status === 400);
check('more than 10 questions are refused', (await send('POST', '/api/v1/surveys', { ...base, questions: Array.from({ length: 11 }, (_, i) => ({ id: `q${i}`, type: 'text', label: 'Why?' })) })).status === 400);
const off = (await get(`/api/v1/surveys/${id}`)).body;
check('nothing automatic is on by itself, and no open link', off.onTicketResolved === false && off.onProcessCompleted === false && off.openUrl === null && off.openKey === undefined, off);

// Asking by link
const c1 = await customer('1', `survey1.${S}@example.com`);
const l1 = await send('POST', `/api/v1/surveys/${id}/send`, { customerId: c1.id, how: 'link' });
const k1 = keyIn(l1.body.url ?? '');
check('a link is made for one customer', l1.status === 200 && k1?.length >= 30, l1);
const page = await pub(k1);
check('the page shows the questions', page.status === 200 && page.body.state === 'open' && page.body.questions.length === 4 && page.body.question === 'How did we do?', page);
check('the page says nothing about the customer', !JSON.stringify(page.body).includes(S) && !JSON.stringify(page.body).includes(c1.id), page.body);
check('the link does not open under another organization', (await pub(k1, undefined, 'abc')).status === 404);
check('a made-up link is not found', (await pub('A'.repeat(32))).status === 404 && (await pub('x')).status === 404);
check('stars are needed', (await pub(k1, { answers: { staff: 5 } })).status === 400);
check('a required question is needed', (await pub(k1, { rating: 5 })).body.code === 'CHECK_ANSWERS');
check('an answer that is not a choice is refused', (await pub(k1, { rating: 5, answers: { staff: 5, from: 'Radio' } })).status === 400);
check('a filled spam box saves nothing', (await pub(k1, { rating: 1, answers: { staff: 1 }, _hp: 'x' })).status === 200 && (await pub(k1)).body.state === 'open');
const two = await Promise.all([1, 2].map(() => pub(k1, { rating: 5, comment: 'Very good', answers: { staff: 4, from: 'Google', again: true, more: '=1+1' } })));
check('sent twice at once, it counts once', two.map((r) => r.status).sort().join() === '200,409', two);
check('the link is used up', (await pub(k1)).body.state === 'answered' && (await pub(k1, { rating: 1, answers: { staff: 1 } })).status === 409);
check('it shows on the lead', JSON.stringify((await get(`/api/v1/leads/${c1.leadId}`)).body).includes('★★★★★') || JSON.stringify((await get(`/api/v1/leads/${c1.leadId}/activities`)).body).includes('★★★★★'));

// Asking by email
const mail1 = await send('POST', `/api/v1/surveys/${id}/send`, { customerId: c1.id, how: 'email' });
check('the survey is emailed', mail1.status === 200 && !mail1.body.url, mail1);
const got = await mails(`survey1.${S}@example.com`);
check('the email has the question and a working link', got.length === 1 && got[0].Text.includes('How did we do?') && (await pub(keyIn(got[0].Text))).body.state === 'open', got.length);
check('not twice on one day', (await send('POST', `/api/v1/surveys/${id}/send`, { customerId: c1.id, how: 'email' })).body.code === 'ASKED_TODAY');
const c2 = await customer('2');
check('without an email address it says so', (await send('POST', `/api/v1/surveys/${id}/send`, { customerId: c2.id, how: 'email' })).body.code === 'NO_EMAIL');
check('an auditor cannot ask', (await send('POST', `/api/v1/surveys/${id}/send`, { customerId: c1.id, how: 'link' }, { token: auditor, workspace: VASTU })).status === 403);
check('a salesperson cannot ask a customer they cannot see', (await send('POST', `/api/v1/surveys/${id}/send`, { customerId: c1.id, how: 'link' }, { token: rm, workspace: VASTU })).status === 404);

// After a ticket is resolved
const save = (p) => send('PUT', `/api/v1/surveys/${id}`, { ...base, ...p });
const ticket = async (c) => (await send('POST', '/api/v1/tickets', { customerId: c.id, leadId: c.leadId, subject: `Survey ticket ${S}` })).body.id;
const setTicket = (t, status) => send('PATCH', `/api/v1/tickets/${t}`, { status });
const c3 = await customer('3', `survey3.${S}@example.com`);
await setTicket(await ticket(c3), 'resolved'); await runJobs();
check('nothing is sent while the setting is off', (await mails(`survey3.${S}@example.com`)).length === 0);
check('the setting is saved', (await save({ onTicketResolved: true })).status === 200);
const t3 = await ticket(c3);
await send('PATCH', `/api/v1/tickets/${t3}`, { assigneeId: NEHA });
await setTicket(t3, 'resolved'); await setTicket(t3, 'closed'); await runJobs();
const auto = await mails(`survey3.${S}@example.com`);
check('a resolved ticket sends one email', auto.length === 1, auto.length);
const c4 = await customer('4', `survey4.${S}@example.com`);
const t4 = await ticket(c4);
await setTicket(t4, 'resolved'); await setTicket(t4, 'open'); await runJobs();
check('no email when the ticket was opened again', (await mails(`survey4.${S}@example.com`)).length === 0);
await setTicket(await ticket(c3), 'resolved'); await runJobs();
check('the same customer is not asked again within a week', (await mails(`survey3.${S}@example.com`)).length === 1);

// After an after-sale process is completed
await save({ onTicketResolved: true, onProcessCompleted: true });
const tpl = await call('/api/v1/process-templates', { token: admin, workspace: VASTU, method: 'POST', body: { name: `One step ${S}`, trigger: 'manual', steps: [{ name: 'Deliver', assignTo: 'lead_owner' }] } });
const c5 = await customer('5', `survey5.${S}@example.com`);
const runId = (await send('POST', `/api/v1/leads/${c5.leadId}/processes`, { templateId: tpl.body.id })).body.id;
const getRun = async () => (await get(`/api/v1/leads/${c5.leadId}/processes`)).body.runs.find((x) => x.id === runId);
const finished = await send('POST', `/api/v1/process-steps/${(await getRun())?.steps[0].id}/complete`, {});
await runJobs();
const after = await mails(`survey5.${S}@example.com`);
check('a completed process sends one email', finished.status === 201 && after.length === 1, [tpl.status, runId, finished.body, after.length]);
await pub(keyIn(after[0]?.Text ?? ''), { rating: 4, answers: { staff: 4 } });
check('the rating is saved on the process', (await getRun())?.rating === 4, await getRun());

// A low rating
const low = await pub(keyIn(auto[0].Text), { rating: 1, comment: 'Late reply', answers: { staff: 2 } });
check('the ticket survey is answered', low.status === 200 && low.body.thanks === 'Many thanks', low);
check('the ticket shows the rating', JSON.stringify((await get(`/api/v1/tickets/${t3}`)).body.messages).includes('★☆☆☆☆ — Late reply'));
const bell = JSON.stringify((await call('/api/v1/notifications', { token: admin })).body);
check('a low rating alerts the people who manage the help desk', bell.includes('gave 1 star'), bell.slice(0, 300));
const lowRows = (await get(`/api/v1/surveys/${id}/answers?show=open`)).body;
check('it waits in the follow-up list', lowRows.total === 1 && lowRows.rows[0].comment === 'Late reply', lowRows);
const follow = (o) => send('POST', `/api/v1/surveys/answers/${lowRows.rows[0].id}/follow-up`, { note: 'Called and said sorry' }, o);
check('an auditor cannot mark it done', (await follow({ token: auditor, workspace: VASTU })).status === 403);
check('it is marked as followed up once', (await follow()).status === 200 && (await follow()).status === 409);
check('and leaves the list', (await get(`/api/v1/surveys/${id}/answers?show=open`)).body.total === 0 && (await get(`/api/v1/surveys/${id}/answers?show=low`)).body.rows[0].handledNote === 'Called and said sorry');

// Open link
check('the open link is switched on', (await save({ onTicketResolved: true, openLink: true })).status === 200);
const open = (await get(`/api/v1/surveys/${id}`)).body;
const ko = keyIn(open.openUrl ?? '');
check('it has a link and a QR code', !!ko && open.openQr?.startsWith('data:image/png'), open.openUrl);
check('anyone can answer more than once', (await pub(ko, { rating: 4, answers: { staff: 5 }, name: '=Walk in', phone: `95${S}` })).status === 200 && (await pub(ko)).body.state === 'open');
check('a wrong mobile is refused', (await pub(ko, { rating: 4, answers: { staff: 5 }, phone: '12' })).body.code === 'INVALID_MOBILE');

// Results
const r = (await get(`/api/v1/surveys/${id}/results`)).body;
check('the figures add up', r.answers === 4 && r.average === 3.5 && r.happyPct === 75 && r.stars.join() === '1,0,0,2,1' && r.asked === 4 && r.answeredOfAsked === 3, r);
check('each question is counted', r.questions[0].average === 3.8 && r.questions[1].counts[1].count === 1 && r.questions[2].counts[0].count === 1 && r.questions[3].answers === 1, r.questions);
const csv = await call(`/api/v1/surveys/${id}/answers.csv`, { token: admin, workspace: VASTU });
check('the CSV has the answers, and no live formulas', csv.status === 200 && csv.body.includes('Very good') && csv.body.includes("'=1+1") && csv.body.includes("'=Walk in"), csv.body);
check('the CSV needs the export permission', (await call(`/api/v1/surveys/${id}/answers.csv`, { token: rm, workspace: VASTU })).status === 403);
const mine = await call(`/api/v1/surveys/${id}/answers`, { token: rm, workspace: VASTU });
check('a salesperson does not see answers about other people’s customers', mine.status === 403 || mine.body.rows.every((x) => !['Very good', 'Late reply'].includes(x.comment)) && !mine.body.rows.some((x) => x.kind === 'open'), mine.body);
check('the customer page has the rating', (await get(`/api/v1/surveys/customers/${c1.id}`)).body.rows.some((x) => x.rating === 5));

// Walls
check('another business line does not see the survey', (await call(`/api/v1/surveys/${id}`, { token: admin, workspace: LOGO })).status === 404);
const abcWs = (await call('/api/v1/auth/me', { tenant: 'abc', token: abc })).body.workspaces[0].id;
const A = { tenant: 'abc', token: abc, workspace: abcWs };
check('another organization cannot read or change it', (await get(`/api/v1/surveys/${id}`, A)).status !== 200 && (await send('PUT', `/api/v1/surveys/${id}`, base, A)).status !== 200 && (await get(`/api/v1/surveys/${id}/answers`, A)).status !== 200);
check('without signing in nothing opens', (await call(`/api/v1/surveys/${id}`)).status === 401);

// Off and removed
await save({ openLink: true, isActive: false });
check('switched off, the open link closes', (await pub(ko)).status === 404 && (await send('POST', `/api/v1/surveys/${id}/send`, { customerId: c1.id, how: 'link' })).body.code === 'SURVEY_OFF');
check('a link already sent still works', (await pub(keyIn(got[0].Text))).body.state === 'open');
check('a survey is removed', (await send('DELETE', `/api/v1/surveys/${id}`)).status === 200 && (await get(`/api/v1/surveys/${id}`)).status === 404);
check('and its links stop', (await pub(keyIn(got[0].Text))).status === 404);
const logs = JSON.stringify((await call('/api/v1/audit-logs?limit=100', { token: admin })).body);
check('every step is in the audit log', ['survey.created', 'survey.updated', 'survey.sent', 'survey.answered', 'survey.followed_up', 'survey.exported', 'survey.archived'].every((a) => logs.includes(a)));

console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
