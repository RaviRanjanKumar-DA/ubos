// End-to-end checks for slice 6.6: help desk settings (SLA in business hours, holidays, the clock pausing while
// waiting on the customer), the public help centre (public articles only, search, feedback, raising a ticket with a
// confirmation email), and handing a ticket to sales as a lead.
// Usage: npm run verify:helpcentre   (API + Mailpit running, seeded)
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { addBusinessMinutes } = require('../packages/shared/dist/index.js');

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
const started = Date.now() - 3000;
const mailFor = async (to) => {
  const list = ((await (await fetch(`${MAILPIT}/api/v1/messages?limit=200`)).json()).messages ?? []).filter((m) => new Date(m.Created).getTime() >= started && m.To.some((t) => t.Address === to));
  return list.map((m) => m.Subject);
};
const near = (a, b, min = 2) => Math.abs(new Date(a).getTime() - new Date(b).getTime()) <= min * 60_000;
const istDay = (d) => new Date(new Date(d).getTime() + 330 * 60_000).toISOString().slice(0, 10);

const admin = await login('admin@mycompany.local');
const manager = await login('manager@mycompany.local');
const rm = await login('arjun');
const auditor = await login('auditor@mycompany.local');
const abc = await login('admin@abc.local', 'abc');
const me = (await call('/api/v1/auth/me', { token: admin })).body;
const WS = Object.fromEntries(me.workspaces.map((w) => [w.name, w.id]));
const VASTU = WS['Vastu Consultation / Audit'], LOGO = WS['Logo Designing'];
const M = { token: manager, workspace: VASTU };
const S = String(Date.now()).slice(-6);
const H = (path, opts = {}) => call(`/public/help/mycompany${path}`, { tenant: null, ...opts });
const ALL_DAYS = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [d, [[600, 1140]]]));
let holidayId = null;

try {
  // ── Settings ── (start from the defaults, so the script can run again)
  await call('/api/v1/tickets/settings', { ...M, method: 'PUT', body: { businessHoursOnly: false, hours: { 0: [], 1: [[600, 1140]], 2: [[600, 1140]], 3: [[600, 1140]], 4: [[600, 1140]], 5: [[600, 1140]], 6: [[600, 1140]] }, skipHolidays: true, helpCentre: false, ticketForm: true } });
  const s0 = (await call('/api/v1/tickets/settings', { token: rm, workspace: VASTU })).body;
  check('settings: everyone on the desk can read them', s0.businessHoursOnly === false && s0.hoursText === 'Mon–Sat 10:00–19:00' && s0.canManage === false, s0);
  check('settings: a salesperson cannot change them', (await call('/api/v1/tickets/settings', { token: rm, workspace: VASTU, method: 'PUT', body: { businessHoursOnly: true } })).status === 403);
  const bad = await call('/api/v1/tickets/settings', { ...M, method: 'PUT', body: { hours: { 1: [[600, 800], [700, 900]] } } });
  check('settings: overlapping hours are refused', bad.status === 400 && bad.body.code === 'INVALID_HOURS', bad.body);
  check('settings: a manager turns on business hours', (await call('/api/v1/tickets/settings', { ...M, method: 'PUT', body: { businessHoursOnly: true, hours: ALL_DAYS, skipHolidays: false } })).status === 200);

  // ── SLA in business hours ──
  const customers = (await call('/api/v1/customers', M)).body;
  const cust = (customers.items ?? customers)[0];
  const now = new Date();
  const t1 = (await call('/api/v1/tickets', { ...M, method: 'POST', body: { customerId: cust.id, subject: `Clock test ${S}`, priority: 'urgent' } })).body;
  const d1 = (await call(`/api/v1/tickets/${t1.id}`, M)).body;
  const hours = ALL_DAYS;
  check('sla: first response due counts only working minutes', near(d1.firstResponseDueAt, addBusinessMinutes(now, 30, hours)), [d1.firstResponseDueAt, addBusinessMinutes(now, 30, hours)]);
  check('sla: resolution due counts only working minutes', near(d1.resolutionDueAt, addBusinessMinutes(now, 240, hours)), [d1.resolutionDueAt, addBusinessMinutes(now, 240, hours)]);
  // A holiday on the day the resolution falls stops the clock that day.
  const dueDay = istDay(d1.resolutionDueAt);
  const hol = await call('/api/v1/hr/holidays', { token: admin, method: 'POST', body: { day: dueDay, name: `Test holiday ${S}` } });
  holidayId = hol.body?.id ?? null;
  await call('/api/v1/tickets/settings', { ...M, method: 'PUT', body: { skipHolidays: true } });
  const t2 = (await call('/api/v1/tickets', { ...M, method: 'POST', body: { customerId: cust.id, subject: `Holiday test ${S}`, priority: 'urgent' } })).body;
  const d2 = (await call(`/api/v1/tickets/${t2.id}`, M)).body;
  check('sla: holidays are skipped', holidayId ? istDay(d2.resolutionDueAt) !== dueDay && new Date(d2.resolutionDueAt) > new Date(d1.resolutionDueAt) : true, { dueDay, d2: d2.resolutionDueAt, hol: hol.body });
  // Priority change recounts from the start in working minutes.
  const slaRows = (await call('/api/v1/tickets/sla', M)).body;
  const lowMin = (Array.isArray(slaRows) ? slaRows : slaRows.policies ?? []).find((x) => x.priority === 'low')?.resolutionMin ?? 4320; // another test may have changed it
  await call(`/api/v1/tickets/${t1.id}`, { ...M, method: 'PATCH', body: { priority: 'low' } });
  const d1b = (await call(`/api/v1/tickets/${t1.id}`, M)).body;
  check('sla: a new priority recounts in working minutes', near(d1b.resolutionDueAt, addBusinessMinutes(new Date(d1.createdAt), lowMin, hours, holidayId ? new Set([dueDay]) : new Set())), [d1b.resolutionDueAt]);
  // Waiting on the customer moves the target on by the working minutes waited (none here: seconds).
  await call(`/api/v1/tickets/${t1.id}`, { ...M, method: 'PATCH', body: { status: 'pending' } });
  await call(`/api/v1/tickets/${t1.id}`, { ...M, method: 'PATCH', body: { status: 'open' } });
  const d1c = (await call(`/api/v1/tickets/${t1.id}`, M)).body;
  check('sla: a short wait barely moves the target', near(d1c.resolutionDueAt, d1b.resolutionDueAt, 1) && new Date(d1c.resolutionDueAt) >= new Date(d1b.resolutionDueAt), [d1b.resolutionDueAt, d1c.resolutionDueAt]);
  await call('/api/v1/tickets/settings', { ...M, method: 'PUT', body: { businessHoursOnly: false } });
  const t3 = (await call('/api/v1/tickets', { ...M, method: 'POST', body: { customerId: cust.id, subject: `Calendar test ${S}`, priority: 'urgent' } })).body;
  const d3 = (await call(`/api/v1/tickets/${t3.id}`, M)).body;
  check('sla: switched off, every minute counts again', near(d3.firstResponseDueAt, new Date(new Date(d3.createdAt).getTime() + 30 * 60_000), 1));

  // ── Help centre ──
  check('help: closed until a business line opens it', (await H('')).status === 404);
  const pub = (await call('/api/v1/kb', { ...M, method: 'POST', body: { title: `How to read your Vastu report ${S}`, body: '## Reading it\n\nStart with the **summary**. Call us if [anything](https://x.y) is unclear.', category: 'Reports', status: 'published', isPublic: true } })).body;
  const internal = (await call('/api/v1/kb', { ...M, method: 'POST', body: { title: `Internal refund rules ${S}`, body: 'Only for staff', category: 'Reports', status: 'published' } })).body;
  const draft = (await call('/api/v1/kb', { ...M, method: 'POST', body: { title: `Draft public ${S}`, body: 'Not ready', status: 'draft', isPublic: true } })).body;
  const logoPub = (await call('/api/v1/kb', { token: admin, workspace: LOGO, method: 'POST', body: { title: `Logo files ${S}`, body: 'You get PNG and SVG', status: 'published', isPublic: true } })).body;
  check('help: a salesperson cannot open the help centre', (await call('/api/v1/tickets/settings', { token: rm, workspace: VASTU, method: 'PUT', body: { helpCentre: true } })).status === 403);
  await call('/api/v1/tickets/settings', { ...M, method: 'PUT', body: { helpCentre: true, helpTitle: 'Vastu help', helpIntro: 'Answers about audits and reports', ticketForm: true } });
  const home = await H('');
  check('help: open now with its business line', home.status === 200 && home.body.lines.length === 1 && home.body.lines[0].title === 'Vastu help', home.body.lines);
  const ids = (home.body.articles ?? []).map((a) => a.id);
  check('help: only published public articles of open business lines', ids.includes(pub.id) && !ids.includes(internal.id) && !ids.includes(draft.id) && !ids.includes(logoPub.id), ids.length);
  check('help: excerpts are plain text', !home.body.articles.find((a) => a.id === pub.id)?.excerpt.includes('**'), home.body.articles.find((a) => a.id === pub.id));
  const found = (await H(`?q=${encodeURIComponent('summary')}`)).body.articles.map((a) => a.id);
  check('help: search finds words in the article', found.includes(pub.id) && !found.includes(internal.id));
  check('help: categories listed', home.body.categories.includes('Reports'));
  const art = await H(`/articles/${pub.id}`);
  check('help: an article opens', art.status === 200 && art.body.body.includes('**summary**') && art.body.line?.name === 'Vastu Consultation / Audit', art.body);
  check('help: an internal article does not open', (await H(`/articles/${internal.id}`)).status === 404);
  check('help: another organization\'s address finds nothing', (await call(`/public/help/abc/articles/${pub.id}`, { tenant: null })).status === 404);
  await H(`/articles/${pub.id}/feedback`, { method: 'POST', body: { helpful: true } });
  await H(`/articles/${pub.id}/feedback`, { method: 'POST', body: { helpful: false } });
  const kb = (await call(`/api/v1/kb/${pub.id}`, M)).body;
  check('help: views and feedback are counted for the team', kb.views >= 1 && kb.helpfulYes === 1 && kb.helpfulNo === 1 && kb.isPublic === true, kb);

  // ── Ticket from the help centre ──
  const line = home.body.lines[0].id;
  const email = `helpme${S}@example.com`;
  check('help ticket: a bad email is refused', (await H('/tickets', { method: 'POST', body: { lineId: line, name: 'Asha', email: 'nope', subject: 'Report', description: 'Where is my report?' } })).status === 400);
  check('help ticket: only open business lines', (await H('/tickets', { method: 'POST', body: { lineId: LOGO, name: 'Asha', email, subject: 'Logo', description: 'Where is my logo?' } })).body.code === 'INVALID_LINE');
  const hp = await H('/tickets', { method: 'POST', body: { lineId: line, name: 'Bot', email: `bot${S}@example.com`, subject: 'Spam', description: 'Buy now buy now', _hp: 'x' } });
  check('help ticket: a bot gets a quiet thank-you and no ticket', hp.status === 200 && hp.body.number === 0);
  const tk = await H('/tickets', { method: 'POST', body: { lineId: line, name: `Asha Help ${S}`, email, mobile: `98${S}77`, subject: 'Report not received', description: 'I paid last week but have no report.', articleId: pub.id, _consent: true } });
  check('help ticket: raised with a number', tk.status === 200 && tk.body.number > 0, tk.body);
  const list = (await call(`/api/v1/tickets?view=all&q=${encodeURIComponent('Report not received')}`, M)).body;
  const row = (list.items ?? list).find((x) => x.customerName === `Asha Help ${S}`);
  check('help ticket: it is on the desk for a new customer', !!row, list);
  const det = row ? (await call(`/api/v1/tickets/${row.id}`, M)).body : {};
  check('help ticket: source and the article it came from', det.source === 'help_centre' && det.description?.includes(`How to read your Vastu report ${S}`), det.description);
  await new Promise((r) => setTimeout(r, 800));
  check('help ticket: the customer gets a confirmation email', (await mailFor(email)).some((s) => s === `[Ticket #${tk.body.number}] We have your question`), await mailFor(email));
  const again = await H('/tickets', { method: 'POST', body: { lineId: line, name: 'Asha again', email, subject: 'Second question', description: 'Also need an invoice copy.' } });
  const list2 = (await call(`/api/v1/tickets?view=all&customerId=${det.customer?.id}`, M)).body;
  check('help ticket: the same email finds the same customer', again.status === 200 && (list2.items ?? list2).length === 2, list2);

  // ── Hand off to sales ──
  const rmTry = await call(`/api/v1/tickets/${row?.id}/handoff`, { token: auditor, workspace: VASTU, method: 'POST', body: { workspaceId: LOGO } });
  check('handoff: someone who only reads tickets cannot', [403, 404].includes(rmTry.status), rmTry);
  const lines = (await call('/api/v1/tickets/handoff-lines', M)).body;
  check('handoff: every active business line can be picked', lines.some((l) => l.id === LOGO) && lines.some((l) => l.id === VASTU));
  const ho = await call(`/api/v1/tickets/${row.id}/handoff`, { ...M, method: 'POST', body: { workspaceId: LOGO, remark: 'Wants a new logo too' } });
  check('handoff: a lead is made in the sales business line', ho.status === 201 && !!ho.body.leadId && ho.body.workspace === 'Logo Designing', ho.body);
  const lead = (await call(`/api/v1/leads/${ho.body.leadId}`, { token: admin, workspace: LOGO })).body;
  check('handoff: the lead says where it came from', lead.source === 'support_handoff' && JSON.stringify(lead).includes(`From support ticket #${tk.body.number}`), { source: lead.source });
  const det2 = (await call(`/api/v1/tickets/${row.id}`, M)).body;
  check('handoff: the ticket links the lead and notes it', det2.handoffLeadId === ho.body.leadId && det2.messages.some((m) => m.kind === 'event' && m.body.startsWith('Passed to sales (Logo Designing)')));
  const ho2 = await call(`/api/v1/tickets/${row.id}/handoff`, { ...M, method: 'POST', body: { workspaceId: LOGO } });
  check('handoff: again adds to the same open lead', ho2.body.leadId === ho.body.leadId, ho2.body);

  // ── Closing ──
  await call('/api/v1/tickets/settings', { ...M, method: 'PUT', body: { ticketForm: false } });
  check('help: the ticket form can be switched off', (await H('/tickets', { method: 'POST', body: { lineId: line, name: 'Late', email, subject: 'Late question', description: 'One more thing please' } })).body.code === 'INVALID_LINE');
  await call('/api/v1/tickets/settings', { ...M, method: 'PUT', body: { helpCentre: false, ticketForm: true } });
  check('help: closed again', (await H('')).status === 404);
} finally {
  if (holidayId) await call(`/api/v1/hr/holidays/${holidayId}/archive`, { token: admin, method: 'POST' });
}

console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll help centre checks passed');
process.exit(failures ? 1 : 0);
