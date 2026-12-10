// End-to-end checks for slice 5.1: data protection (DPDP Act): privacy notice and grievance officer, consent records
// (manual, opt-out links, web forms), data requests with due dates, "download their data" and erasure.
// Usage: npm run verify:privacy   (API running, freshly seeded; run `npm run db:seed` afterwards).
const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 400)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body, headers = {} } = {}) {
  const h = { 'Content-Type': 'application/json', ...headers };
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  if (workspace) h['X-Workspace'] = workspace;
  const res = await fetch(API + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json, text };
}
const login = async (id) => (await call('/api/v1/auth/login', { method: 'POST', body: { identifier: id, password: PASSWORD } })).body.accessToken;
const admin = await login('admin@mycompany.local');
const manager = await login('manager@mycompany.local');
const rm = await login('arjun');
const me = (await call('/api/v1/auth/me', { token: admin })).body;
const VASTU = me.workspaces.find((w) => w.name === 'Vastu Consultation / Audit').id;
const A = { token: admin }, M = { token: manager, workspace: VASTU }, R = { token: rm, workspace: VASTU };

// ---- Settings ----
const s0 = await call('/api/v1/privacy/settings', A);
check('before set-up, forms do not need consent and the defaults show', s0.status === 200 && s0.body.id === null && s0.body.requireFormConsent === false && s0.body.responseDays === 30, s0.body);
const form = await call('/api/v1/forms', { ...M, method: 'POST', body: { name: 'Privacy test form', title: 'Enquire', source: 'website_form', fields: [{ target: 'name', label: 'Name', required: true }, { target: 'mobile', label: 'Mobile', required: true }] } });
const FORM = `/public/forms/mycompany/${form.body.slug}`;
const early = await call(FORM, { tenant: null, method: 'POST', body: { name: 'Early Visitor', mobile: '9840770001' } });
check('existing forms keep working until the privacy settings are saved', form.status === 201 && early.status === 200, [form.body, early.body]);
const NOTICE = { noticeText: 'We collect your name and mobile to reply to your enquiry. Contact our grievance officer to see or erase your data.', noticeUrl: 'https://example.com/privacy', grievanceName: 'Neha Grievance', grievanceEmail: 'privacy@mycompany.local', grievancePhone: '9800000000', requireFormConsent: true, responseDays: 15 };
check('a manager cannot change the privacy settings', (await call('/api/v1/privacy/settings', { ...M, method: 'PUT', body: NOTICE })).status === 403);
check('the grievance officer is required', (await call('/api/v1/privacy/settings', { ...A, method: 'PUT', body: { ...NOTICE, grievanceEmail: '' } })).status === 400);
const s1 = await call('/api/v1/privacy/settings', { ...A, method: 'PUT', body: NOTICE });
check('an admin saves the notice as version 1', s1.status === 200 && s1.body.noticeVersion === 1 && !!s1.body.noticeUpdatedAt, s1.body);
const s2 = await call('/api/v1/privacy/settings', { ...A, method: 'PUT', body: { ...NOTICE, newVersion: true } });
const s3 = await call('/api/v1/privacy/settings', { ...A, method: 'PUT', body: { ...NOTICE, responseDays: 20 } });
check('a new notice version counts up only when asked', s2.body.noticeVersion === 2 && s3.body.noticeVersion === 2 && s3.body.responseDays === 20, [s2.body.noticeVersion, s3.body.noticeVersion]);

// ---- Web form consent ----
const pub = await call(FORM, { tenant: null });
check('the hosted form carries the notice, link, version and grievance officer', pub.body.privacy?.required === true && pub.body.privacy.version === 2 && pub.body.privacy.url === NOTICE.noticeUrl && pub.body.privacy.grievance?.name === 'Neha Grievance', pub.body.privacy);
const noTick = await call(FORM, { tenant: null, method: 'POST', body: { name: 'Form Person', mobile: '9840770002' } });
check('a form without the consent tick is refused', noTick.status === 400 && noTick.body.code === 'CONSENT_REQUIRED', noTick.body);
const ok = await call(FORM, { tenant: null, method: 'POST', body: { name: 'Form Person', mobile: '9840770002', _consent: true, _marketing: true }, headers: { 'User-Agent': 'verify-privacy/1.0' } });
const fCust = (await call('/api/v1/customers?q=9840770002', A)).body[0];
const fc = (await call(`/api/v1/privacy/customers/${fCust?.id}/consents`, A)).body;
check('a ticked form records use-of-data and marketing consent with notice version and browser', ok.status === 200 && fc.current?.processing?.granted === true && fc.current.marketing?.granted === true && fc.history.every((h) => h.source === 'web_form' && h.noticeVersion === 2 && h.ip) && fc.history.length === 2, fc);
const ok2 = await call(FORM, { tenant: null, method: 'POST', body: { name: 'Second Person', mobile: '9840770003', _consent: 'on' } });
const c2 = (await call('/api/v1/customers?q=9840770003', A)).body[0];
const fc2 = (await call(`/api/v1/privacy/customers/${c2?.id}/consents`, A)).body;
check('without the optional box only use-of-data is recorded', ok2.status === 200 && fc2.current.processing?.granted === true && !fc2.current.marketing, fc2.current);

// ---- Manual consent and opt-outs ----
const lead = (await call('/api/v1/leads', { ...R, method: 'POST', body: { name: 'Privacy Person', mobile: '9840770010', email: 'privacy.person@example.com', source: 'website', remark: 'Lives at 12 MG Road, wants a Vastu audit', customFields: { property_type: 'Home' } } })).body;
const CID = lead.customerId;
check('a salesperson cannot record consent for a customer they cannot edit', (await call(`/api/v1/privacy/customers/${CID}/consents`, { ...R, method: 'POST', body: { channel: 'whatsapp', granted: false } })).status === 403);
const wd = await call(`/api/v1/privacy/customers/${CID}/consents`, { ...M, method: 'POST', body: { channel: 'whatsapp', granted: false, note: 'Asked on the phone' } });
const cust1 = (await call(`/api/v1/customers/${CID}`, { token: admin })).body;
let cv = (await call(`/api/v1/privacy/customers/${CID}/consents`, A)).body;
check('withdrawing WhatsApp consent records it and turns on the WhatsApp opt-out', wd.status === 201 && cv.current.whatsapp?.granted === false && cv.optOut.whatsapp === true && cv.history[0].by === 'Sales Manager' || (wd.status === 201 && cv.optOut.whatsapp === true && cv.history[0].note === 'Asked on the phone'), [wd.status, cv]);
await call(`/api/v1/privacy/customers/${CID}/consents`, { ...M, method: 'POST', body: { channel: 'whatsapp', granted: true } });
cv = (await call(`/api/v1/privacy/customers/${CID}/consents`, A)).body;
check('giving it again turns the opt-out off and keeps both in the history', cv.optOut.whatsapp === false && cv.history.filter((h) => h.channel === 'whatsapp').length === 2, cv);
check('an unknown channel is refused', (await call(`/api/v1/privacy/customers/${CID}/consents`, { ...M, method: 'POST', body: { channel: 'fax', granted: true } })).status === 400);
await call(`/api/v1/leads/${lead.id}/outreach/opt-out`, { ...R, method: 'POST', body: { channel: 'sms', optedOut: true } });
cv = (await call(`/api/v1/privacy/customers/${CID}/consents`, A)).body;
check('the existing SMS opt-out button also leaves a consent record', cv.current.sms?.granted === false && cv.current.sms.source === 'manual' && cv.optOut.sms === true, cv.current);
check('a salesperson can read the consent history of their customer', (await call(`/api/v1/privacy/customers/${CID}/consents`, R)).status === 200);

// ---- Data requests ----
check('a manager cannot see data requests', (await call('/api/v1/privacy/requests', M)).status === 403);
const req = await call('/api/v1/privacy/requests', { ...A, method: 'POST', body: { customerId: CID, kind: 'erase', requesterName: 'Privacy Person', requesterContact: '9840770010', via: 'email', details: 'Please delete my details' } });
const days = (new Date(req.body.dueAt) - new Date(req.body.createdAt)) / 86_400_000;
check('a request is logged with a due date from the response time (20 days)', req.status === 201 && req.body.status === 'open' && Math.round(days) === 20, req.body);
const access = (await call('/api/v1/privacy/requests', { ...A, method: 'POST', body: { kind: 'access', requesterName: 'Unknown Caller', requesterContact: 'x@example.com', via: 'phone' } })).body;
const list = (await call('/api/v1/privacy/requests?status=open', A)).body;
check('open requests list with their customer and an overdue flag', list.length === 2 && list.find((r) => r.id === req.body.id)?.customer?.id === CID && list.every((r) => r.overdue === false), list);
check('closing needs an outcome', (await call(`/api/v1/privacy/requests/${access.id}/close`, { ...A, method: 'POST', body: { status: 'rejected' } })).status === 400);
const rej = await call(`/api/v1/privacy/requests/${access.id}/close`, { ...A, method: 'POST', body: { status: 'rejected', outcome: 'Could not confirm who was asking' } });
check('a request can be rejected with a reason, once', rej.status === 200 && (await call(`/api/v1/privacy/requests/${access.id}/close`, { ...A, method: 'POST', body: { status: 'done', outcome: 'again' } })).status === 404);

// ---- Download their data ----
check('a manager cannot download a customer\'s data', (await call(`/api/v1/privacy/customers/${CID}/export`, M)).status === 403);
const ex = await call(`/api/v1/privacy/customers/${CID}/export`, A);
check('the data file has the details, enquiries with remarks, and consents', ex.status === 200 && ex.body.customer?.mobile?.endsWith('9840770010') && ex.body.customer.email === 'privacy.person@example.com' && JSON.stringify(ex.body.leads).includes('12 MG Road') && ex.body.consents.length >= 3 && ex.body.organization.grievanceOfficer === 'Neha Grievance', ex.body.customer);

// ---- Erase ----
const tkt = await call('/api/v1/tickets', { token: admin, workspace: VASTU, method: 'POST', body: { customerId: CID, subject: 'Call me at 9840770010', description: 'My address is 12 MG Road' } });
check('a ticket is raised for the customer', tkt.status === 201, tkt.body);
check('a manager cannot erase', (await call(`/api/v1/privacy/customers/${CID}/erase`, { ...M, method: 'POST', body: { confirmCode: cust1.code } })).status === 403);
const wrong = await call(`/api/v1/privacy/customers/${CID}/erase`, { ...A, method: 'POST', body: { confirmCode: 'WRONG' } });
check('erasing needs the customer code typed exactly', wrong.status === 400 && wrong.body.code === 'CONFIRM_CODE', wrong.body);
const er = await call(`/api/v1/privacy/customers/${CID}/erase`, { ...A, method: 'POST', body: { confirmCode: cust1.code.toLowerCase(), requestId: req.body.id } });
check('an admin erases the customer', er.status === 200 && er.body.leads === 1 && er.body.tickets === 1, er.body);
const after = (await call(`/api/v1/customers/${CID}`, { token: admin })).body;
check('the customer record keeps only a placeholder name', after.name === `Erased customer ${cust1.code}` && after.mobile === null && after.email === null && after.alternateMobiles.length === 0, after);
const ld = (await call(`/api/v1/leads/${lead.id}`, M)).body;
check('enquiry remarks and custom fields are gone', !JSON.stringify(ld).includes('12 MG Road') && Object.keys(ld.customFields ?? {}).length === 0, ld.customFields);
const tk = (await call(`/api/v1/tickets?view=all&customerId=${CID}`, { token: admin, workspace: VASTU })).body;
check('ticket text is erased', tk.length === 1 && tk[0].subject === '[erased]', tk);
const ex2 = (await call(`/api/v1/privacy/customers/${CID}/export`, A)).body;
check('the data file now holds no personal data but keeps the consent proof', !ex2.customer?.mobile && !JSON.stringify(ex2).includes('9840770010') && !JSON.stringify(ex2).includes('MG Road') && ex2.consents.length >= 3, ex2.customer);
check('searching the old number no longer finds them', !(await call('/api/v1/customers?q=9840770010', A)).body.some((c) => c.id === CID));
const done = (await call('/api/v1/privacy/requests?status=done', A)).body.find((r) => r.id === req.body.id);
check('the linked request closes as done', done?.outcome === 'Personal data erased' && !!done.completedAt, done);
check('erasing twice is refused', (await call(`/api/v1/privacy/customers/${CID}/erase`, { ...A, method: 'POST', body: { confirmCode: cust1.code } })).body.code === 'ALREADY_ERASED');
check('consent cannot be changed after erasure', (await call(`/api/v1/privacy/customers/${CID}/consents`, { ...M, method: 'POST', body: { channel: 'email', granted: true } })).body.code === 'ERASED');
const audit = (await call('/api/v1/audit-logs', A)).body;
const rows = audit;
const erasedRow = Array.isArray(rows) ? rows.find((r) => r.action === 'customer.erased') : null;
check('the erasure is audited without personal data', !!erasedRow && !JSON.stringify(erasedRow).includes('9840770010') && !JSON.stringify(erasedRow).includes('privacy.person@'), erasedRow ?? audit);

// ---- Isolation ----
const abc = await call('/api/v1/auth/login', { tenant: 'abc', method: 'POST', body: { identifier: 'admin@abc.local', password: PASSWORD } });
if (abc.body.accessToken) {
  const other = await call(`/api/v1/privacy/customers/${fCust.id}/consents`, { tenant: 'abc', token: abc.body.accessToken });
  const otherReq = (await call('/api/v1/privacy/requests', { tenant: 'abc', token: abc.body.accessToken })).body;
  check('another organization sees none of this', other.status === 404 && Array.isArray(otherReq) && otherReq.length === 0, [other.status, otherReq]);
} else check('another organization sees none of this (login)', false, abc.body);

console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll privacy checks passed');
process.exit(failures ? 1 : 0);
