// End-to-end checks for slice 8.10: ready setup by business type. A preview writes nothing, a new business line starts with
// its type's setup, an old one keeps everything it has, adding twice adds nothing, the shorter menu, sign-up, rights and tenants.
// Usage: yarn verify:readysetup   (API + Mailpit running, seeded)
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
const login = async (id, tenant = 'mycompany', password = PASSWORD) => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier: id, password } })).body.accessToken;
const ALL = ['stages', 'fields', 'lists', 'messages', 'process', 'menu'];
const run = Date.now().toString(36);

const token = await login('admin@mycompany.local');
const me = (await call('/api/v1/auth/me', { token })).body;
const VASTU = me.workspaces.find((w) => w.name.startsWith('Vastu')).id;
const at = (ws, o = {}) => ({ token, workspace: ws, ...o });
const settings = async (ws) => (await call(`/api/v1/workspaces/${ws}/settings`, at(ws))).body;
/** Everything of a business line that a setup could touch. */
const everything = async (ws) => ({
  s: await settings(ws), scripts: (await call(`/api/v1/call-scripts?workspaceId=${ws}`, at(ws))).body, replies: (await call('/api/v1/quick-replies', at(ws))).body,
  mails: (await call('/api/v1/outreach/templates?channel=email', at(ws))).body.templates, processes: (await call('/api/v1/process-templates', at(ws))).body,
});

// ── List and preview ──
const list = (await call('/api/v1/ready-setups', { token })).body;
check('the types asked for are there: coaching, clinic, shop, agency', ['education', 'healthcare', 'retail', 'design_services'].every((k) => list.types?.some((t) => t.key === k)), list);
const before = await everything(VASTU);
const plan = (await call(`/api/v1/ready-setups/${VASTU}/education?language=hi`, { token })).body;
check('a business line with leads gets a new pipeline, its own stays', plan.stages?.mode === 'add' && plan.stages.pipeline === 'Admissions', plan.stages);
check('the preview speaks the chosen language', plan.messages?.script === 'नई पूछताछ पर पहली कॉल', plan.messages);
check('a preview writes nothing', JSON.stringify(await everything(VASTU)) === JSON.stringify(before));

// ── Adding to a line in use ──
const some = await call(`/api/v1/ready-setups/${VASTU}/education`, { token, method: 'POST', body: { parts: ['fields'], language: 'en' } });
let now = await everything(VASTU);
check('only the ticked part is added', some.status === 200 && now.s.fields.length === before.s.fields.length + plan.fields.length && now.s.pipelines.length === before.s.pipelines.length && now.replies.length === before.replies.length && !now.s.menuHidden.length, now.s.fields.length);
await call(`/api/v1/ready-setups/${VASTU}/education`, { token, method: 'POST', body: { parts: ALL, language: 'en' } });
now = await everything(VASTU);
const kept = (a, b, key) => a.every((x) => { const y = b.find((z) => z.id === x.id); return y && key(x) === key(y); });
check('every old stage, field, source, reply, script and process is still the same',
  kept(before.s.pipelines, now.s.pipelines, (p) => JSON.stringify(p)) && kept(before.s.fields, now.s.fields, (f) => JSON.stringify(f)) && kept(before.s.sources, now.s.sources, (x) => x.label)
  && kept(before.replies, now.replies, (x) => x.body) && kept(before.scripts, now.scripts, (x) => x.body) && kept(before.processes, now.processes, (x) => `${x.name}${x.trigger}${x.steps.length}`) && before.s.valueFieldKey === (before.s.valueFieldKey ? now.s.valueFieldKey : null));
const adm = now.s.pipelines.find((p) => p.name === 'Admissions');
check('the new pipeline has one winning and one losing stage, chances and follow-ups', adm?.stages.filter((s) => s.isWon).map((s) => s.name).join() === 'Admission done' && adm.stages.filter((s) => s.isLost).length === 1 && adm.stages[2].winProbability === 40 && adm.stages[1].followUpDays === 2, adm);
check('script, replies, email and process are added', now.scripts.some((s) => s.title === 'First call to a new enquiry') && now.replies.some((r) => r.title === 'Demo class invite') && now.mails.some((m) => m.name === 'admission_details') && now.processes.some((p) => p.name === 'New admission' && p.steps.length === 5));
const autos = now.processes.filter((p) => p.trigger === 'won').length;
check('two processes never start on the same win because of this', autos === Math.max(1, before.processes.filter((p) => p.trigger === 'won').length), autos);
const again = (await call(`/api/v1/ready-setups/${VASTU}/education`, { token, method: 'POST', body: { parts: ALL, language: 'en' } })).body;
check('adding it again adds nothing', again.stages.mode === 'skip' && !again.fields.length && !again.messages.replies.length && again.messages.email === null && again.process.mode === 'skip' && !again.menu.length && JSON.stringify(await everything(VASTU)) === JSON.stringify(now), again);
const lead = await call('/api/v1/leads', at(VASTU, { method: 'POST', body: { name: 'Ready Student', mobile: `9${String(Date.now()).slice(-9)}`, customFields: { property_type: 'Office', preferred_batch: 'Evening' } } }));
check('a lead can use the new fields', lead.status < 300, lead.body);

// ── A new business line ──
const plans = (await call('/api/v1/workspaces/room', { token })).body;
const made = await call('/api/v1/workspaces', { token, method: 'POST', body: { name: `Clinic ${run}`, template: 'healthcare' } });
check('a new clinic can be made', made.status < 300 && !plans.full, made.body);
const clinic = await everything(made.body.id);
check('it has the clinic stages in one pipeline, not the general ones', clinic.s.pipelines.length === 1 && clinic.s.pipelines[0].name === 'Appointments' && clinic.s.pipelines[0].stages[0].name === 'New enquiry', clinic.s.pipelines);
check('its fields, estimate as deal value, process and menu are ready', clinic.s.fields.some((f) => f.label === 'Reason for visit') && clinic.s.valueFieldKey === 'estimate_given' && clinic.processes.some((p) => p.trigger === 'won') && clinic.s.menuHidden.includes('/app/field') && !clinic.s.menuHidden.includes('/app/booking'), clinic.s.menuHidden);
const plain = await call('/api/v1/workspaces', { token, method: 'POST', body: { name: `Own name ${run}` } });
const own = await settings(plain.body.id);
check('a line with its own name starts plain, with the full menu', own.pipelines?.[0].stages.length === 8 && own.fields.length === 0 && own.menuHidden.length === 0, own);
check('and gets the shop stages in place of the unused ones', (await call(`/api/v1/ready-setups/${plain.body.id}/retail`, { token })).body.stages?.mode === 'replace');
await call(`/api/v1/ready-setups/${plain.body.id}/retail`, { token, method: 'POST', body: { parts: ['stages'], language: 'en' } });
const shop = await settings(plain.body.id);
check('stages only: one pipeline, no fields', shop.pipelines.length === 1 && shop.pipelines[0].stages.some((s) => s.name === 'Price shared') && shop.fields.length === 0, shop.pipelines);

// ── Menu ──
const menu = await call(`/api/v1/ready-setups/${VASTU}/menu`, { token, method: 'PUT', body: { hidden: ['/app/field', '/app/leads', '/evil', '/app/field'] } });
check('main pages cannot be put away, unknown ones are dropped', JSON.stringify(menu.body.menuHidden) === '["/app/field"]', menu.body);
check('the menu choice reaches everyone who signs in', (await call('/api/v1/auth/me', { token })).body.workspaces.find((w) => w.id === VASTU).menuHidden[0] === '/app/field');

// ── Rights and tenants ──
const rm = await login('arjun');
const manager = await login('manager@mycompany.local');
for (const [who, tk] of [['a sales person', rm], ['a business line manager', manager]]) {
  const r = await Promise.all([call(`/api/v1/ready-setups/${VASTU}/retail`, { token: tk, workspace: VASTU }), call(`/api/v1/ready-setups/${VASTU}/retail`, { token: tk, workspace: VASTU, method: 'POST', body: { parts: ALL, language: 'en' } }), call(`/api/v1/ready-setups/${VASTU}/menu`, { token: tk, workspace: VASTU, method: 'PUT', body: { hidden: [] } })]);
  check(`${who} cannot see, add or change it`, r.every((x) => x.status === 403), r.map((x) => x.status));
}
const abc = await login('admin@abc.local', 'abc');
const other = await Promise.all([call(`/api/v1/ready-setups/${VASTU}/retail`, { tenant: 'abc', token: abc }), call(`/api/v1/ready-setups/${VASTU}/retail`, { tenant: 'abc', token: abc, method: 'POST', body: { parts: ALL, language: 'en' } }), call(`/api/v1/ready-setups/${VASTU}/menu`, { tenant: 'abc', token: abc, method: 'PUT', body: { hidden: [] } })]);
check('another organization does not find the business line', !!abc && other.every((x) => x.status === 404), other.map((x) => x.status));
const bad = await Promise.all([call(`/api/v1/ready-setups/${VASTU}/none`, { token }), call(`/api/v1/ready-setups/x/retail`, { token }), call(`/api/v1/ready-setups/${VASTU}/retail`, { token, method: 'POST', body: { parts: [], language: 'en' } }), call(`/api/v1/ready-setups/${VASTU}/retail?language=fr`, { token })]);
check('wrong type, line, parts or language are refused', bad.map((b) => b.status).join() === '404,404,400,400', bad.map((b) => b.status));
const log = (await call('/api/v1/audit-logs?action=workspace.ready_setup_added', { token })).body;
check('adding is in the audit log', JSON.stringify(log).includes('workspace.ready_setup_added'));

// ── Sign-up ──
const email = `ready-${run}@example.com`;
await call('/public/v1/signup/code', { tenant: null, method: 'POST', body: { email } });
let code; for (let i = 0; i < 20 && !code; i++) { await new Promise((r) => setTimeout(r, 300)); const m = ((await (await fetch(`${MAILPIT}/api/v1/search?query=to:${email}`)).json()).messages ?? [])[0]; code = m && (/\b(\d{6})\b/.exec(`${m.Subject} ${m.Snippet}`) ?? [])[1]; }
const up = await call('/public/v1/signup', { tenant: null, method: 'POST', body: { email, code, orgName: 'Bright Classes', slug: `bright-${run}`, name: 'Asha Rao', password: 'Bright@2026x', businessLines: [{ name: 'Coaching / Classes', template: 'education' }] } });
const newTk = await login(email, `bright-${run}`, 'Bright@2026x');
const mine = (await call('/api/v1/auth/me', { tenant: `bright-${run}`, token: newTk })).body;
const theirs = (await call(`/api/v1/workspaces/${mine.workspaces?.[0].id}/settings`, { tenant: `bright-${run}`, token: newTk, workspace: mine.workspaces?.[0].id })).body;
check('someone who signs up as coaching starts with admissions and a shorter menu', up.status < 300 && theirs.pipelines?.[0].name === 'Admissions' && mine.workspaces[0].menuHidden.includes('/app/orders'), [up.body, theirs.pipelines]);

console.log(failures ? `${failures} check(s) FAILED` : 'All ready setup checks passed');
process.exit(failures ? 1 : 0);
