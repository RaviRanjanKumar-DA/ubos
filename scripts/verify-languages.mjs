// End-to-end checks for slice 6.2 (languages): the language list, a person's own screen language, the organization
// default (admins only), a customer's message language, SMS/email templates in several languages, and sending the
// version in the customer's language (email lands in Mailpit). Screen translations themselves: unit tests + screenshots.
// Usage: npm run verify:languages   (API + Mailpit running, seeded)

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
  return Promise.all(list.map(async (m) => ({ subject: m.Subject, text: (await (await fetch(`${MAILPIT}/api/v1/message/${m.ID}`)).json()).Text })));
};

const admin = await login('admin@mycompany.local');
const rm = await login('arjun');
const manager = await login('manager@mycompany.local');
const abc = await login('admin@abc.local', 'abc');
const me = (await call('/api/v1/auth/me', { token: admin })).body;
const VASTU = me.workspaces.find((w) => w.name.startsWith('Vastu')).id;
const R = { token: rm, workspace: VASTU };
const M = { token: manager, workspace: VASTU };
const A = { token: admin };
const stamp = String(Date.now()).slice(-6);

try {
  const langs = (await call('/api/v1/languages', R)).body.languages;
  check('list: Indian languages, Hindi screens ready', langs.length >= 10 && langs.find((l) => l.code === 'hi')?.screens === true && langs.find((l) => l.code === 'ta')?.screens === false && langs.find((l) => l.code === 'hi').native === 'हिन्दी', langs);
  const me0 = (await call('/api/v1/auth/me', R)).body;
  check('me: no own language yet, organization default English', me0.user.language === null && me0.tenant.defaultLanguage === 'en', [me0.user, me0.tenant.defaultLanguage]);

  // Own language
  const setHi = await call('/api/v1/languages/me', { ...R, method: 'PATCH', body: { language: 'hi' } });
  check('own: anyone can pick their screen language', setHi.status === 200 && (await call('/api/v1/auth/me', R)).body.user.language === 'hi', setHi.body);
  check('own: unknown languages are refused', (await call('/api/v1/languages/me', { ...R, method: 'PATCH', body: { language: 'xx' } })).status === 400);
  check('own: it is only theirs', (await call('/api/v1/auth/me', M)).body.user.language === null);
  await call('/api/v1/languages/me', { ...R, method: 'PATCH', body: { language: null } });
  check('own: back to the organization default', (await call('/api/v1/auth/me', R)).body.user.language === null);

  // Organization default
  check('org: an RM cannot change the default', (await call('/api/v1/languages/organization', { ...R, method: 'PATCH', body: { defaultLanguage: 'hi' } })).status === 403);
  check('org: a manager of one business line cannot either', (await call('/api/v1/languages/organization', { ...M, method: 'PATCH', body: { defaultLanguage: 'hi' } })).status === 403);
  const orgHi = await call('/api/v1/languages/organization', { ...A, method: 'PATCH', body: { defaultLanguage: 'hi' } });
  check('org: the admin sets Hindi; everyone sees it as default', orgHi.status === 200 && (await call('/api/v1/auth/me', R)).body.tenant.defaultLanguage === 'hi', orgHi.body);
  check('org: another organization is untouched', (await call('/api/v1/auth/me', { tenant: 'abc', token: abc })).body.tenant.defaultLanguage === 'en');
  await call('/api/v1/languages/organization', { ...A, method: 'PATCH', body: { defaultLanguage: 'en' } });

  // Customer language
  const lead = (await call('/api/v1/leads', { ...R, method: 'POST', body: { name: `Bhasha ${stamp}`, mobile: `98${stamp}11`, email: `bhasha${stamp}@example.com`, customFields: { property_type: 'Home' } } })).body;
  const L = lead.id;
  const C = (await call(`/api/v1/leads/${L}`, R)).body.customerId;
  const cust = await call(`/api/v1/customers/${C}`, { ...A, method: 'PATCH', body: { language: 'hi' } });
  check('customer: preferred language is saved and shown', cust.status === 200 && (await call(`/api/v1/customers/${C}`, A)).body.language === 'hi', cust.body);
  check('customer: unknown languages are refused', (await call(`/api/v1/customers/${C}`, { ...A, method: 'PATCH', body: { language: 'klingon' } })).status === 400);
  const logs = (await call(`/api/v1/customers/${C}`, A)).body.timeline;
  check('customer: the change is on the timeline', logs.some((e) => e.newValue?.language === 'hi'), logs.slice(0, 3));

  // Templates per language
  const name = `welcome_${stamp}`;
  const en = await call('/api/v1/outreach/templates', { ...M, method: 'POST', body: { channel: 'email', name, language: 'en', subject: 'Welcome {{1}}', body: 'Hello {{1}}, we will call you soon.', variables: ['name'] } });
  const hi = await call('/api/v1/outreach/templates', { ...M, method: 'POST', body: { channel: 'email', name, language: 'hi', subject: 'स्वागत है {{1}}', body: 'नमस्ते {{1}}, हम जल्द ही आपको कॉल करेंगे।', variables: ['name'] } });
  const dup = await call('/api/v1/outreach/templates', { ...M, method: 'POST', body: { channel: 'email', name, language: 'hi', subject: 'x', body: 'x' } });
  check('templates: the same name in another language is a version; same language twice is refused', en.status === 201 && hi.status === 201 && hi.body.language === 'hi' && dup.body.code === 'DUPLICATE_TEMPLATE', [en.body, hi.body, dup.body]);
  check('templates: default language is English', (await call('/api/v1/outreach/templates', { ...M, method: 'POST', body: { channel: 'email', name: `plain_${stamp}`, subject: 'Hi', body: 'Hi' } })).body.language === 'en');

  // Sending picks the customer's version
  const s1 = await call(`/api/v1/leads/${L}/outreach`, { ...R, method: 'POST', body: { templateId: en.body.id } });
  await new Promise((r) => setTimeout(r, 800));
  let inbox = await mailFor(`bhasha${stamp}@example.com`);
  check('send: choosing the English template sends the Hindi version to a Hindi customer', s1.status === 201 && inbox.length === 1 && inbox[0].subject === `स्वागत है Bhasha ${stamp}` && inbox[0].text.includes(`नमस्ते Bhasha ${stamp}`), [s1.body, inbox]);
  const log = (await call(`/api/v1/leads/${L}/outreach`, R)).body.messages[0];
  check('send: the message log shows the Hindi text', log.body.startsWith('नमस्ते'), log);
  await call(`/api/v1/customers/${C}`, { ...A, method: 'PATCH', body: { language: 'ta' } });
  await call(`/api/v1/leads/${L}/outreach`, { ...R, method: 'POST', body: { templateId: en.body.id } });
  await new Promise((r) => setTimeout(r, 800));
  inbox = await mailFor(`bhasha${stamp}@example.com`);
  check('send: no Tamil version, so the chosen (English) one goes', inbox.some((m) => m.subject === `Welcome Bhasha ${stamp}`), inbox.map((m) => m.subject));
  await call(`/api/v1/customers/${C}`, { ...A, method: 'PATCH', body: { language: null } });
  await call(`/api/v1/leads/${L}/outreach`, { ...R, method: 'POST', body: { templateId: hi.body.id } });
  await new Promise((r) => setTimeout(r, 800));
  inbox = await mailFor(`bhasha${stamp}@example.com`);
  check('send: with no customer language, the chosen version goes as it is', inbox.filter((m) => m.subject.startsWith('स्वागत')).length === 2, inbox.map((m) => m.subject));
  await call(`/api/v1/outreach/templates/${hi.body.id}`, { ...M, method: 'PATCH', body: { isArchived: true } });
  await call(`/api/v1/customers/${C}`, { ...A, method: 'PATCH', body: { language: 'hi' } });
  await call(`/api/v1/leads/${L}/outreach`, { ...R, method: 'POST', body: { templateId: en.body.id } });
  await new Promise((r) => setTimeout(r, 800));
  inbox = await mailFor(`bhasha${stamp}@example.com`);
  check('send: an archived version is never used', inbox.filter((m) => m.subject.startsWith('Welcome')).length === 2, inbox.map((m) => m.subject));

  const audit = (await call('/api/v1/audit-logs?take=50', A)).body;
  const items = Array.isArray(audit) ? audit : audit.items ?? [];
  check('audit: language changes are logged', items.some((l) => l.action === 'user.language_changed') && items.some((l) => l.action === 'settings.language_changed'), items.slice(0, 6).map((l) => l.action));
} catch (e) {
  console.error(e);
  failures++;
}
console.log(failures ? `\n${failures} check(s) failed` : '\nAll language checks passed');
process.exit(failures ? 1 : 0);
