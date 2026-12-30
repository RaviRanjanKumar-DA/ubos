// End-to-end checks for slice 8.28: jobs with a public page, candidates, interviews, offer letters and hiring.
// Personal data is the point: nothing leaks to strangers, other organizations or interviewers, and everything can be erased.
// Usage: yarn verify:recruitment (API in development mode, Mailpit, freshly seeded).

import { PrismaClient } from '@prisma/client';

const API = process.env.API_URL ?? 'http://localhost:4000', MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 500)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body } = {}) {
  const h = { 'Content-Type': 'application/json', 'X-Tenant': tenant };
  if (token) h.Authorization = `Bearer ${token}`;
  if (workspace) h['X-Workspace'] = workspace;
  const res = await fetch(API + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json, headers: res.headers };
}
const login = async (identifier, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier, password: PASSWORD } })).body.accessToken;
const must = (r, what) => { if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`); return r.body; };
const mails = async (to) => {
  const list = ((await (await fetch(`${MAILPIT}/api/v1/messages?limit=200`)).json()).messages ?? []).filter((m) => m.To.some((x) => x.Address === to));
  return Promise.all(list.map(async (m) => (await (await fetch(`${MAILPIT}/api/v1/message/${m.ID}`)).json())));
};

const R = '/api/v1/recruitment', IST = (n = 0) => new Date(Date.now() + n * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const send = (path, body) => fetch(API + path, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body });
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF');
const person = (o = {}) => ({ name: 'Neha Verma', mobile: '9811122233', email: 'neha.verma@example.com', city: 'Pune', years: 3, consent: true, _hp: '', _t: 9000, ...o });
const waitMail = async (to, has) => { for (let i = 0; i < 20; i++) { const m = (await mails(to)).find((x) => x.Subject.includes(has)); if (m) return m; await new Promise((r) => setTimeout(r, 250)); } return null; };

const admin = await login('admin@mycompany.local'), manager = await login('manager@mycompany.local'), agent = await login('arjun'), abc = await login('admin@abc.local', 'abc');
const A = (path, method = 'GET', body) => call(R + path, { token: admin, method, body }), me = async (token, tenant) => (await call('/api/v1/auth/me', { token, tenant })).body;
const agentId = (await me(agent)).user?.id ?? (await me(agent)).id;

const owner = (await call('/platform/v1/auth/login', { method: 'POST', body: { email: 'owner@ubos.local', password: PASSWORD } })).body.accessToken, P = (path, method = 'GET', body) => call(`/platform/v1${path}`, { token: owner, method, body });
const tenant = (await P('/tenants')).body, idOf = (slug) => (tenant.items ?? tenant.tenants ?? tenant).find((t) => t.slug === slug).id, id = idOf('mycompany');
// The second organization gets hiring too, so that being shut out is a matter of whose data it is.
must(await P(`/tenants/${idOf('abc')}/modules`, 'PUT', { modules: ['sales', 'hr'] }), 'abc licence');

// ── Jobs ──
const home = must(await A(''), 'overview');
check('The overview gives the public address and the team', home.url.endsWith('/jobs/mycompany') && home.people.length > 2 && home.jobs.length === 0, home);
check('Someone without the right sees nothing', (await call(R, { token: agent })).status === 403);
const base = { title: 'Sales executive', description: 'You visit customers in Pune, show our products and write offers.', city: 'Pune', openings: 2, yearsMin: 1, yearsMax: 3, skills: ['Sales'], payMinPaise: 2_000_000, payMaxPaise: 3_000_000, questions: [{ id: 'q1', type: 'yesno', label: 'Do you have a two-wheeler?', required: true }] };
const job = must(await A('/jobs', 'POST', base), 'job').id;
check('A pay range the wrong way round is refused', (await A('/jobs', 'POST', { ...base, payMinPaise: 9_000_000 })).status === 400);
const slug = (await A(`/jobs/${job}`)).body.job.slug;
check('A draft is not public', (await call(`/public/jobs/mycompany/${slug}`)).status === 404 && (await call('/public/jobs/mycompany')).body.jobs.length === 0);
const empty = must(await A('/jobs', 'POST', { title: 'Helper' }), 'job 2').id;
check('A job without a description does not go online', (await A(`/jobs/${empty}/status`, 'POST', { status: 'open' })).body.error?.code === 'NO_DESCRIPTION' || (await A(`/jobs/${empty}/status`, 'POST', { status: 'open' })).status === 400);
must(await A(`/jobs/${job}/status`, 'POST', { status: 'open' }), 'open');
const pub = (await call(`/public/jobs/mycompany/${slug}`)).body;
check('An open job has a public page', pub.job?.title === 'Sales executive' && pub.job.payMinPaise === 2_000_000 && pub.keepMonths === 12, pub);
check('The public page tells nothing internal', !/createdBy|departmentId|"id":"[0-9a-f-]{36}|tenantId/.test(JSON.stringify(pub)));
must(await A(`/jobs/${job}`, 'PUT', { ...base, showPay: false }), 'hide pay');
check('Hidden pay stays hidden', !JSON.stringify((await call(`/public/jobs/mycompany/${slug}`)).body).includes('2000000'));
check('Another organization does not show this job', (await call(`/public/jobs/abc/${slug}`)).status === 404);

// ── Applying ──
const apply = (o, org = 'mycompany') => call(`/public/jobs/${org}/${slug}`, { method: 'POST', body: person(o) });
check('Without agreeing nothing is kept', (await apply({ consent: false, answers: { q1: 'Yes' } })).status === 400);
check('A question with * must be answered', (await apply({ answers: {} })).status === 400);
const done = await apply({ answers: { q1: 'Yes' }, message: 'I know the city well.' });
check('A stranger can apply', done.status === 200 && done.body.upload?.length > 20, done);
let list = (await A(`/jobs/${job}`)).body.candidates;
check('The application arrives once, as new', list.length === 1 && list[0].stage === 'applied' && !list[0].resume, list);
const cand = list[0].id;
const again = await apply({ name: 'Somebody', answers: { q1: 'No' } });
check('A second application looks the same from outside and changes nothing', again.status === 200 && Object.keys(again.body).join() === Object.keys(done.body).join() && (await A(`/candidates/${cand}`)).body.candidate.name === 'Neha Verma', again);
check('A bot is thanked and dropped', (await apply({ mobile: '9811100000', _hp: 'x', answers: { q1: 'Yes' } })).status === 200 && (await A(`/jobs/${job}`)).body.candidates.length === 1);
check('The applicant gets a confirmation', !!(await waitMail('neha.verma@example.com', 'We received your application')));
const up = (token, file, name = 'neha cv.pdf') => send(`/public/jobs/mycompany/resume?${new URLSearchParams({ token, name })}`, file);
check('A web page dressed up as a résumé is refused', (await up(done.body.upload, Buffer.from('<html><script>1</script>'))).status === 400);
check('A wrong token cannot add a file', (await up('x'.repeat(43), PDF)).status === 409);
check('The résumé is added', (await up(done.body.upload, PDF)).status === 200 && (await A(`/candidates/${cand}`)).body.candidate.resumeName === 'neha cv.pdf');
check('The token works once', (await up(done.body.upload, PDF)).status === 409);
check('The answer to a second application gives no hint either', (await up(again.body.upload, PDF)).status === 200);
const cv = await fetch(`${API}${R}/candidates/${cand}/resume`, { headers: { Authorization: `Bearer ${admin}`, 'X-Tenant': 'mycompany' } });
check('The team downloads it, never opened in the browser', cv.status === 200 && /^attachment/.test(cv.headers.get('content-disposition')) && cv.headers.get('x-content-type-options') === 'nosniff' && Buffer.from(await cv.arrayBuffer()).equals(PDF));
const view = (await A(`/candidates/${cand}`)).body;
check('Token and storage place are never given out', !/uploadHash|resumeKey|tokenHash/.test(JSON.stringify(view)) && view.candidate.answers[0].value === 'Yes');
check('Another organization cannot open the candidate or the résumé', (await call(R, { token: abc, tenant: 'abc' })).status === 200 && (await call(`${R}/candidates/${cand}`, { token: abc, tenant: 'abc' })).status === 404 && (await call(`${R}/candidates/${cand}/resume`, { token: abc, tenant: 'abc' })).status === 404);
check('Someone without the right cannot either', (await call(`${R}/candidates/${cand}`, { token: agent })).status === 403 && (await call(`${R}/candidates/${cand}/resume`, { token: agent })).status === 403);

// ── Interviews ──
const at = new Date(Date.now() + 2 * 86_400_000).toISOString(), plan = { startsAt: at, minutes: 30, mode: 'video', interviewerIds: [agentId] };
check('An interview in the past is refused', (await A(`/candidates/${cand}/interviews`, 'POST', { ...plan, startsAt: '2020-01-01T10:00:00Z' })).status === 400);
const iv = must(await A(`/candidates/${cand}/interviews`, 'POST', plan), 'interview');
const mail = await waitMail('neha.verma@example.com', 'Invitation to an interview');
check('The candidate is invited with a video room and a calendar file', iv.told && /https:\/\/\S+/.test(mail?.Text ?? '') && mail.Attachments.some((a) => a.FileName === 'interview.ics'), mail?.Text);
check('The candidate moves to the interview step', (await A(`/candidates/${cand}`)).body.candidate.stage === 'interview');
const mine = (await call(`${R}/interviews`, { token: agent })).body;
check('The interviewer finds it without the hiring right', mine.length === 1 && mine[0].name === 'Neha Verma', mine);
const seen = (await call(`${R}/interviews/${iv.id}`, { token: agent })).body;
check('… sees the answers, but not mobile, email or pay', seen.candidate?.answers.length === 1 && seen.candidate.mobile === null && !/9811122233|neha\.verma|payNow/.test(JSON.stringify(seen)), seen);
check('… and may read the résumé of this one', (await call(`${R}/interviews/${iv.id}/resume`, { token: agent })).status === 200);
const rm = await login('rm2@mycompany.local');
check('A colleague who does not hold it sees nothing', (await call(`${R}/interviews/${iv.id}`, { token: rm })).status === 404 && (await call(`${R}/interviews/${iv.id}/resume`, { token: rm })).status === 404);
check('Feedback waits for the interview', (await call(`${R}/interviews/${iv.id}/feedback`, { token: agent, method: 'PUT', body: { rating: 5, advice: 'yes' } })).status === 400);
const soon = new Date(Date.now() + 5 * 60_000).toISOString();
must(await A(`/interviews/${iv.id}`, 'PUT', { ...plan, startsAt: soon, mode: 'phone' }), 'move');
check('A new time is told', !!(await waitMail('neha.verma@example.com', 'New time for your interview')));
check('For a phone interview the number is shown', (await call(`${R}/interviews/${iv.id}`, { token: agent })).body.candidate.mobile?.endsWith('9811122233'));
must(await call(`${R}/interviews/${iv.id}/feedback`, { token: agent, method: 'PUT', body: { rating: 4, advice: 'yes', text: 'Good with people' } }), 'feedback');
const after = (await A(`/candidates/${cand}`)).body;
check('The feedback reaches the hiring team and the interview is held', after.interviews[0].status === 'done' && after.interviews[0].feedback[0].rating === 4);

// ── Offer ──
const offer = { designation: 'Sales executive', ctcPaise: 30_000_000, joiningOn: IST(20), validUntil: IST(7), duties: '', probation: '6 months', notice: '30 days' };
const of1 = must(await A(`/candidates/${cand}/offers`, 'POST', offer), 'offer');
check('A letter with an empty field is not sent', of1.open.join() === 'duties' && (await A(`/offers/${of1.id}/send`, 'POST')).status === 400, of1);
const letter = (await A(`/candidates/${cand}`)).body.offers[0].letter;
check('The letter has name, pay and place', letter.includes('Neha Verma') && letter.includes('₹3,00,000') && letter.includes('Pune'), letter);
must(await A(`/offers/${of1.id}`, 'PATCH', { letter: letter.replace('{{duties}}', 'selling to shops') }), 'edit');
const sent = must(await A(`/offers/${of1.id}/send`, 'POST'), 'send'), token = sent.url.split('/').pop();
check('The offer goes out by email with a private link', sent.told && (await waitMail('neha.verma@example.com', 'Your offer letter'))?.Text.includes(token));
check('A sent letter cannot be changed', (await A(`/offers/${of1.id}`, 'PATCH', { letter })).status === 409);
check('There is only one open offer at a time', (await A(`/candidates/${cand}/offers`, 'POST', offer)).status === 409);
const O = (org, tk, body) => call(`/public/offer/${org}/${tk}`, body ? { method: 'POST', body } : {});
check('The link opens the letter, and only at this organization', (await O('mycompany', token)).body.letter?.includes('selling to shops') && (await O('abc', token)).status === 404 && (await O('mycompany', 'x'.repeat(43))).status === 404);
const fresh = must(await A(`/offers/${of1.id}/send`, 'POST'), 'resend').url.split('/').pop();
check('A new link ends the old one', (await O('mycompany', token)).status === 404 && (await O('mycompany', fresh)).status === 200);
check('Accepting needs a name and the tick', (await O('mycompany', fresh, { answer: 'accept', name: 'Neha Verma' })).status === 400);
const both = await Promise.all([O('mycompany', fresh, { answer: 'accept', name: 'Neha Verma', agree: true }), O('mycompany', fresh, { answer: 'accept', name: 'Neha Verma', agree: true })]);
check('Two answers at once count as one', both.filter((r) => r.status === 200).length === 1 && both.filter((r) => r.status === 409).length === 1, both);
check('An accepted offer cannot be declined afterwards', (await O('mycompany', fresh, { answer: 'decline' })).status === 409);
check('The accepted letter stays readable', (await O('mycompany', fresh)).body.acceptedName === 'Neha Verma');
check('Someone with an accepted offer is not turned down by mistake', (await A(`/candidates/${cand}/stage`, 'POST', { stage: 'rejected' })).status === 409);

// ── Hiring ──
check('Hiring needs the right to manage employees', (await call(`${R}/candidates/${cand}/hire`, { token: agent, method: 'POST', body: { joiningOn: IST(20) } })).status === 403);
const hires = await Promise.all([A(`/candidates/${cand}/hire`, 'POST', { joiningOn: IST(20) }), A(`/candidates/${cand}/hire`, 'POST', { joiningOn: IST(20) })]);
const hired = hires.find((r) => r.status < 300)?.body;
check('Two presses make one employee', hires.filter((r) => r.status < 300).length === 1, hires);
const emp = (await call(`/api/v1/hr/employees/${hired?.employeeId}`, { token: admin })).body;
check('The employee file has position, pay and joining date', emp.name === 'Neha Verma' && emp.designation === 'Sales executive' && emp.ctcPaise === 30_000_000 && String(emp.joiningDate).startsWith(IST(20)), emp);
check('A hired person is not erased from here', (await A(`/candidates/${cand}`, 'DELETE')).status === 409);

// ── Not selected, and erasing ──
const two = must(await A(`/jobs/${job}/candidates`, 'POST', { name: 'Ravi Das', mobile: '9811133344', email: 'ravi.das@example.com', source: 'referral' }), 'by hand').id;
must(await A(`/candidates/${two}/notes`, 'POST', { text: 'Came to the shop' }), 'note');
const no = must(await A(`/candidates/${two}/stage`, 'POST', { stage: 'rejected', reason: 'Asked for too much', tell: true }), 'reject'), noMail = await waitMail('ravi.das@example.com', 'Your application');
check('The answer is polite and never tells the inner reason', no.told && noMail && !noMail.Text.includes('too much'), noMail?.Text);
must(await A(`/candidates/${two}`, 'DELETE'), 'erase');
const three = must(await A(`/jobs/${job}/candidates`, 'POST', { name: 'Sana Khan', mobile: '9811155566' }), 'by hand').id;
const of3 = must(await A(`/candidates/${three}/offers`, 'POST', { ...offer, duties: 'selling' }), 'offer').id, link3 = must(await A(`/offers/${of3}/send`, 'POST'), 'send');
check('Without an email the link is shared by hand', link3.told === false && link3.mobile.endsWith('9811155566'));
must(await O('mycompany', link3.url.split('/').pop(), { answer: 'decline', reason: 'Too far away' }), 'decline');
const third = (await A(`/candidates/${three}`)).body;
check('A declined offer is noted with its reason', third.candidate.stage === 'withdrawn' && third.offers[0].declineReason === 'Too far away', third.offers);
check('An erased person is gone', (await A(`/candidates/${two}`)).status === 404);
must(await A('/setting', 'PUT', { about: 'We sell tiles.', keepMonths: 6, offerText: null }), 'setting');
check('The page tells the time details are kept', (await call(`/public/jobs/mycompany/${slug}`)).body.keepMonths === 6 && (await call('/public/jobs/mycompany')).body.about === 'We sell tiles.');
// Seven months later: the one who said no goes, the employee stays.
const db = new PrismaClient(), old = new Date(Date.now() - 215 * 86_400_000);
await db.jobCandidate.updateMany({ where: { id: { in: [three, cand] } }, data: { stageAt: old, createdAt: old } });
must(await call('/api/v1/automation/run-now', { token: admin, method: 'POST' }), 'run now');
check('After the set time a person who was not hired is erased, an employee is not', (await A(`/candidates/${three}`)).status === 404 && (await A(`/candidates/${cand}`)).status === 200);
await db.$disconnect();
const log = (await call('/api/v1/audit-logs?limit=200', { token: admin })).body, acts = JSON.stringify(log);
check('The log knows applying, reading, sending, hiring and erasing', ['recruitment.applied', 'recruitment.resume_opened', 'recruitment.offer_accepted', 'recruitment.hired', 'recruitment.candidate_erased'].every((x) => acts.includes(x)));

// ── Closing and the licence ──
must(await A(`/jobs/${job}/status`, 'POST', { status: 'closed' }), 'close');
check('A closed job is gone for strangers', (await call(`/public/jobs/mycompany/${slug}`)).status === 404 && (await apply({ mobile: '9811144455', answers: { q1: 'Yes' } })).status === 404);
const lic = (await P(`/tenants/${id}/modules`)).body;
const off = await P(`/tenants/${id}/modules`, 'PUT', { modules: lic.modules ?? lic.selected, servicesOff: ['svc.recruitment'] });
check('Without the service in the licence, page and API are closed', off.status < 300 && (await A('')).status === 403 && (await call('/public/jobs/mycompany')).status === 404 && (await O('mycompany', fresh)).status === 404, off);
void manager;
console.log(failures ? `\n${failures} check(s) failed` : '\nAll recruitment checks passed');
process.exit(failures ? 1 : 0);
