// End-to-end checks for slice 6.1 (custom modules): designing modules with fields and who sees them, records with
// checked values, links to leads, customers and other records, scope (own / team / workspace), list filters, CSV and
// group-by report, rules (set a field, notify, create a task), related records on a lead, audit, isolation.
// Usage: npm run verify:custom   (API running, seeded)

const API = process.env.API_URL ?? 'http://localhost:4000';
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
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const admin = await login('admin@mycompany.local');
const rm = await login('arjun');
const manager = await login('manager@mycompany.local');
const rm2 = await login('rm2@mycompany.local');
const auditor = await login('auditor@mycompany.local');
const abc = await login('admin@abc.local', 'abc');
const me = (await call('/api/v1/auth/me', { token: admin })).body;
const ws = Object.fromEntries(me.workspaces.map((w) => [w.name, w.id]));
const VASTU = ws['Vastu Consultation / Audit'];
const COURSE = ws['Course / Software'];
const A = { token: admin, workspace: VASTU };
const R = { token: rm, workspace: VASTU };
const M = { token: manager, workspace: VASTU };
const R2 = { token: rm2, workspace: COURSE };
const AU = { token: auditor, workspace: VASTU };
const users = (await call('/api/v1/users', { token: admin })).body;
const uid = (email) => users.find((u) => u.email === email).id;
const ARJUN = uid('rm@mycompany.local'), NEHA = uid('manager@mycompany.local'), SIMRAN = uid('rm2@mycompany.local');
const roles = (await call('/api/v1/roles', { token: admin })).body;
const RM_ROLE = roles.find((r) => r.name === 'RM').id;
const MANAGER_ROLE = roles.find((r) => r.name === 'Manager').id;
const stamp = String(Date.now()).slice(-6);
const leadsBody = (await call('/api/v1/leads?take=50', R)).body;
const arjunLeads = Array.isArray(leadsBody) ? leadsBody : leadsBody.items;
const LEAD = arjunLeads[0].id;
const otherLeads = (await call('/api/v1/leads?take=50', R2)).body;
const SIMRAN_LEAD = (Array.isArray(otherLeads) ? otherLeads : otherLeads.items)[0].id;

try {
  // ── Designing ──
  check('designer: an RM cannot create modules', (await call('/api/v1/custom-objects', { ...R, method: 'POST', body: { name: 'Site', pluralName: 'Sites' } })).status === 403);
  const bad = await call('/api/v1/custom-objects', { ...A, method: 'POST', body: { key: 'Owner', name: 'Xx', pluralName: 'Xxs' } });
  check('designer: keys must be small letters', bad.status === 400 && bad.body.code === 'INVALID_KEY', bad.body);
  const resv = await call('/api/v1/custom-objects', { ...A, method: 'POST', body: { key: 'report', name: 'Xx', pluralName: 'Xxs' } });
  check('designer: reserved words cannot be keys', resv.status === 400 && /reserved/.test(resv.body.message), resv.body);
  const pKey = `properties_${stamp}`;
  const prop = await call('/api/v1/custom-objects', { ...A, method: 'POST', body: { key: pKey, name: 'Property', pluralName: 'Properties', icon: 'home', description: 'Sites we audit', workspaceIds: [VASTU] } });
  check('designer: admin creates a module in one business line', prop.status === 201 && prop.body.key === pKey && prop.body.fields.length === 0, prop.body);
  const P = prop.body.id;
  const dup = await call('/api/v1/custom-objects', { ...A, method: 'POST', body: { key: pKey, name: 'Property', pluralName: 'Properties' } });
  check('designer: a key is used once', dup.status === 400 && dup.body.code === 'KEY_TAKEN', dup.body);
  const vKey = `visits_${stamp}`;
  const visit = (await call('/api/v1/custom-objects', { ...A, method: 'POST', body: { key: vKey, name: 'Site visit', pluralName: 'Site visits', workspaceIds: [VASTU] } })).body;
  const V = visit.id;

  const field = (o, body) => call(`/api/v1/custom-objects/${o}/fields`, { ...A, method: 'POST', body });
  const fAddr = await field(P, { label: 'Address', type: 'text', required: true });
  check('fields: a key is made from the label, the first text field becomes the title', fAddr.status === 201 && fAddr.body.key === 'address', fAddr.body);
  const noOpt = await field(P, { label: 'Facing', type: 'select' });
  check('fields: a pick-one field needs choices', noOpt.status === 400 && noOpt.body.code === 'OPTIONS_REQUIRED', noOpt.body);
  const dupOpt = await field(P, { label: 'Facing', type: 'select', options: ['North', 'North'] });
  check('fields: choices are unique', dupOpt.status === 400 && dupOpt.body.code === 'DUPLICATE_OPTION', dupOpt.body);
  await field(P, { label: 'Facing', type: 'select', options: ['North', 'East', 'South', 'West'] });
  await field(P, { label: 'Plot size', type: 'number' });
  await field(P, { label: 'Fee', type: 'amount' });
  await field(P, { label: 'Rooms', type: 'multi_select', options: ['Kitchen', 'Pooja', 'Bedroom'] });
  await field(P, { label: 'Owner email', type: 'email' });
  await field(P, { label: 'Audit done', type: 'checkbox' });
  await field(P, { label: 'Lead', type: 'lead' });
  const fStatus = (await field(P, { label: 'Stage', type: 'select', options: ['New', 'Visited', 'Closed'] })).body;
  const noTarget = await field(V, { label: 'Property', type: 'record' });
  check('fields: a link to records must name its module', noTarget.status === 400 && noTarget.body.code === 'INVALID_TARGET', noTarget.body);
  await field(V, { label: 'Notes', type: 'text' });
  await field(V, { label: 'Property', type: 'record', targetObjectId: P });
  await field(V, { label: 'Visit date', type: 'date', required: true });
  const objs = (await call('/api/v1/custom-objects?all=true', A)).body;
  const pObj = objs.find((o) => o.id === P);
  check('designer: the module lists its fields in order with the title field set', pObj.titleFieldKey === 'address' && pObj.fields.map((f) => f.key).join(',') === 'address,facing,plot_size,fee,rooms,owner_email,audit_done,lead,stage', pObj.fields.map((f) => f.key));

  // ── Who sees it ──
  check('access: an RM in Vastu sees both modules', (await call('/api/v1/custom-objects', R)).body.some((o) => o.id === P));
  check('access: an RM of another business line does not', !(await call('/api/v1/custom-objects', R2)).body.some((o) => o.id === P));
  check('access: their record list is not found', (await call(`/api/v1/records/${pKey}`, R2)).status === 404);
  await call(`/api/v1/custom-objects/${V}`, { ...A, method: 'PATCH', body: { roleIds: [MANAGER_ROLE] } });
  check('access: a module open only to managers is hidden from the RM', !(await call('/api/v1/custom-objects', R)).body.some((o) => o.id === V) && (await call('/api/v1/custom-objects', M)).body.some((o) => o.id === V));
  await call(`/api/v1/custom-objects/${V}`, { ...A, method: 'PATCH', body: { roleIds: [] } });

  // ── Records ──
  const rec = (who, data, extra = {}) => call(`/api/v1/records/${pKey}`, { ...who, method: 'POST', body: { data, ...extra } });
  const missing = await rec(R, { facing: 'North' });
  check('records: required fields are checked', missing.status === 400 && missing.body.code === 'INVALID_VALUES' && missing.body.details.errors.address, missing.body);
  const wrong = await rec(R, { address: 'X', facing: 'Up', plot_size: 'big', owner_email: 'nope', rooms: ['Garage'] });
  check('records: each bad value is named', wrong.status === 400 && ['facing', 'plot_size', 'owner_email', 'rooms'].every((k) => wrong.body.details.errors[k]), wrong.body);
  const r1 = await rec(R, { address: '12 MG Road, Pune', facing: 'East', plot_size: '1,200', fee: '₹ 5,500.50', rooms: ['Kitchen', 'Pooja', 'Kitchen'], owner_email: 'Owner@Example.com', audit_done: 'true', lead: LEAD, stage: 'New', junk: 'x' });
  check('records: values are cleaned (numbers, amount, email, picks) and unknown keys dropped', r1.status === 201 && r1.body.number === 1 && r1.body.title === '12 MG Road, Pune' && r1.body.data.plot_size === 1200 && r1.body.data.fee === 5500.5 && r1.body.data.owner_email === 'owner@example.com' && r1.body.data.rooms.length === 2 && r1.body.data.audit_done === true && !('junk' in r1.body.data) && r1.body.ownerId === ARJUN, r1.body);
  const R1 = r1.body.id;
  const hiddenLead = await rec(R, { address: 'Y', lead: SIMRAN_LEAD });
  check('records: a link to a lead the person cannot see is refused', hiddenLead.status === 400 && hiddenLead.body.code === 'INVALID_LINK', hiddenLead.body);
  const r2 = await rec(M, { address: '7 Lake View, Nagpur', facing: 'North', plot_size: 800, fee: 3000, stage: 'Visited' });
  const r3 = await rec(A, { address: '3 Hill Road, Nashik', facing: 'East', fee: 4500, stage: 'New' }, { ownerId: ARJUN });
  check('records: admin can give a record to an RM; numbers go up', r2.body.number === 2 && r3.status === 201 && r3.body.number === 3 && r3.body.ownerId === ARJUN, r3.body);
  const toOther = await rec(R, { address: 'Z' }, { ownerId: NEHA });
  check('records: an RM cannot give records to others', toOther.status === 403 && toOther.body.code === 'OWNER_NOT_ALLOWED', toOther.body);
  const toOutsider = await rec(A, { address: 'Z' }, { ownerId: SIMRAN });
  check('records: owners must work in the business line', toOutsider.status === 403, toOutsider.body);

  // Scope
  const listR = (await call(`/api/v1/records/${pKey}`, R)).body;
  check('scope: the RM sees only own records', listR.total === 2 && listR.items.every((i) => i.ownerId === ARJUN), listR.items.map((i) => i.ownerName));
  const listM = (await call(`/api/v1/records/${pKey}`, M)).body;
  check('scope: the manager sees the whole business line', listM.total === 3, listM.total);
  check('scope: the RM cannot open the manager\'s record', (await call(`/api/v1/records/${pKey}/${r2.body.id}`, R)).status === 404);
  check('scope: the RM cannot change the manager\'s record', (await call(`/api/v1/records/${pKey}/${r2.body.id}`, { ...R, method: 'PATCH', body: { data: { stage: 'Closed' } } })).status === 404);
  const audList = await call(`/api/v1/records/${pKey}`, AU);
  check('scope: the auditor reads all records but cannot edit', audList.body.total === 3 && audList.body.canEdit === false && (await rec(AU, { address: 'Q' })).status === 403, audList.body.total);
  check('labels: the lead link shows the customer name', !!listR.labels[LEAD] && listR.labels[LEAD] !== 'Lead (hidden)', listR.labels);

  // Filters
  const east = (await call(`/api/v1/records/${pKey}?field=facing&value=East`, M)).body;
  check('filter: by a pick-one field', east.total === 2, east.items.map((i) => i.title));
  check('filter: by a pick-several choice', (await call(`/api/v1/records/${pKey}?field=rooms&value=Pooja`, M)).body.total === 1);
  check('filter: by yes/no', (await call(`/api/v1/records/${pKey}?field=audit_done&value=true`, M)).body.total === 1);
  check('filter: text search and record number', (await call(`/api/v1/records/${pKey}?q=lake`, M)).body.total === 1 && (await call(`/api/v1/records/${pKey}?q=3`, M)).body.items.some((i) => i.number === 3));
  check('filter: by owner', (await call(`/api/v1/records/${pKey}?owner=${NEHA}`, M)).body.total === 1);
  check('filter: unknown fields are refused', (await call(`/api/v1/records/${pKey}?field=nope&value=1`, M)).status === 400);

  // Edit
  const e1 = await call(`/api/v1/records/${pKey}/${R1}`, { ...R, method: 'PATCH', body: { data: { address: '12A MG Road, Pune', facing: 'West' } } });
  check('edit: changed fields are saved, others kept, title follows', e1.status === 200 && e1.body.title === '12A MG Road, Pune' && e1.body.data.facing === 'West' && e1.body.data.fee === 5500.5, e1.body);
  const clear = await call(`/api/v1/records/${pKey}/${R1}`, { ...R, method: 'PATCH', body: { data: { address: '' } } });
  check('edit: a required field cannot be cleared', clear.status === 400 && clear.body.details.errors.address, clear.body);
  const one = (await call(`/api/v1/records/${pKey}/${R1}`, R)).body;
  check('detail: owner, rights and history', one.record.owner.id === ARJUN && one.canEdit && one.canDelete === false && one.history.some((h) => h.action === 'custom_record.updated' && h.changed.includes('address')), { canDelete: one.canDelete, h: one.history });

  // Linked records
  const v1 = await call(`/api/v1/records/${vKey}`, { ...R, method: 'POST', body: { data: { notes: 'First visit', property: R1, visit_date: '2026-12-20' } } });
  check('links: a visit links to a property the RM can see', v1.status === 201 && v1.body.title === 'First visit', v1.body);
  const vHidden = await call(`/api/v1/records/${vKey}`, { ...R, method: 'POST', body: { data: { notes: 'x', property: r2.body.id, visit_date: '2026-12-20' } } });
  check('links: not to one outside their scope', vHidden.status === 400 && vHidden.body.code === 'INVALID_LINK', vHidden.body);
  const vBadDate = await call(`/api/v1/records/${vKey}`, { ...R, method: 'POST', body: { data: { notes: 'x', visit_date: '20-12-2026' } } });
  check('links: dates are checked', vBadDate.status === 400 && vBadDate.body.details.errors.visit_date, vBadDate.body);
  const relProp = (await call(`/api/v1/related/record/${R1}`, R)).body;
  check('related: the property shows its visits', relProp.length === 1 && relProp[0].object.key === vKey && relProp[0].records[0].via.includes('Property'), relProp);
  const relLead = (await call(`/api/v1/related/lead/${LEAD}`, R)).body;
  check('related: the lead shows the property that points at it', relLead.some((g) => g.object.key === pKey && g.records.some((r) => r.id === R1)), relLead);
  check('related: a lead out of scope is not found', (await call(`/api/v1/related/lead/${SIMRAN_LEAD}`, R)).status === 404);

  // Report and CSV
  const rep = (await call(`/api/v1/records/${pKey}/report?groupBy=facing&sum=fee`, M)).body;
  const repEast = rep.groups.find((g) => g.key === 'East');
  check('report: count and sum per choice', rep.total === 3 && rep.sumLabel === 'Fee' && repEast?.count === 1 && repEast.sum === 4500 && rep.groups.find((g) => g.key === 'West')?.sum === 5500.5, rep);
  const repOwner = (await call(`/api/v1/records/${pKey}/report?groupBy=owner`, M)).body;
  check('report: per owner with names', repOwner.groups.some((g) => g.label === 'Arjun (RM)' && g.count === 2), repOwner);
  check('report: sums only number fields', (await call(`/api/v1/records/${pKey}/report?groupBy=facing&sum=address`, M)).status === 400);
  const csv = await fetch(`${API}/api/v1/records/${pKey}/export`, { headers: { 'X-Tenant': 'mycompany', Authorization: `Bearer ${manager}`, 'X-Workspace': VASTU } });
  const csvText = await csv.text();
  check('export: CSV with labels and formatted values', csv.headers.get('content-type')?.includes('text/csv') && csvText.split('\n')[0].includes('Plot size') && csvText.includes('₹4,500') && csvText.includes('Kitchen, Pooja'), csvText.slice(0, 300));

  // ── Rules ──
  const ruleBad = await call(`/api/v1/custom-objects/${P}/rules`, { ...A, method: 'POST', body: { name: 'Bad', trigger: 'created', actions: [{ type: 'set_field', fieldKey: 'nope', value: 1 }] } });
  check('rules: actions must use fields of the module', ruleBad.status === 400 && ruleBad.body.code === 'INVALID_FIELD', ruleBad.body);
  const rule1 = await call(`/api/v1/custom-objects/${P}/rules`, { ...A, method: 'POST', body: {
    name: 'Visited → task', trigger: 'updated', watchField: 'stage', conditions: [{ field: 'stage', op: 'eq', value: 'Visited' }],
    actions: [{ type: 'set_field', fieldKey: 'audit_done', value: true }, { type: 'notify_owner', text: 'Visited {{title}}' }, { type: 'create_task', title: 'Send report for {{address}}', dueHours: 48 }] } });
  check('rules: admin adds a rule with three actions', rule1.status === 201, rule1.body);
  const rule2 = await call(`/api/v1/custom-objects/${P}/rules`, { ...A, method: 'POST', body: { name: 'New → tell manager', trigger: 'created', actions: [{ type: 'notify_user', userId: NEHA, text: 'New property {{title}}' }] } });
  check('rules: a created rule notifies a named person', rule2.status === 201, rule2.body);
  const r4 = await rec(R, { address: '9 Temple St, Ujjain', facing: 'South', fee: 2000, stage: 'New' });
  await wait(300);
  const nNeha = (await call('/api/v1/notifications', M)).body.items;
  check('rules: the created rule ran (notification to the manager)', nNeha.some((n) => n.title === 'New property 9 Temple St, Ujjain'), nNeha.slice(0, 3).map((n) => n.title));
  await call(`/api/v1/records/${pKey}/${r4.body.id}`, { ...R, method: 'PATCH', body: { data: { fee: 2500 } } });
  await wait(300);
  check('rules: a change to another field does not fire the stage rule', (await call(`/api/v1/records/${pKey}/${r4.body.id}`, R)).body.record.data.audit_done !== true);
  // The manager moves the stage (notifications never go to the person who made the change).
  await call(`/api/v1/records/${pKey}/${r4.body.id}`, { ...M, method: 'PATCH', body: { data: { stage: 'Visited' } } });
  await wait(400);
  const after = (await call(`/api/v1/records/${pKey}/${r4.body.id}`, R)).body.record;
  check('rules: set field ran', after.data.audit_done === true, after.data);
  const nArjun = (await call('/api/v1/notifications', R)).body.items;
  check('rules: owner notified with the title filled in', nArjun.some((n) => n.title === 'Visited 9 Temple St, Ujjain' && n.link === `/app/records/${pKey}/${r4.body.id}`), nArjun.slice(0, 3));
  const tasks = (await call(`/api/v1/tasks?assigneeId=${ARJUN}&status=open`, R)).body;
  const taskList = Array.isArray(tasks) ? tasks : tasks.items;
  check('rules: a task for the owner with the field filled in', taskList.some((t) => t.title === 'Send report for 9 Temple St, Ujjain'), taskList.map((t) => t.title).slice(0, 5));
  const rulesNow = (await call(`/api/v1/custom-objects/${P}/rules`, A)).body;
  check('rules: run counts are kept', rulesNow.find((r) => r.id === rule1.body.id).runs === 1 && rulesNow.find((r) => r.id === rule2.body.id).runs === 1, rulesNow.map((r) => [r.name, r.runs, r.lastError]));
  // A rule that breaks keeps its error and never undoes the save.
  const brokenRule = await call(`/api/v1/custom-objects/${P}/rules`, { ...A, method: 'POST', body: { name: 'Broken', trigger: 'updated', watchField: 'fee', actions: [{ type: 'set_field', fieldKey: 'facing', value: 'Up' }] } });
  const saved = await call(`/api/v1/records/${pKey}/${r4.body.id}`, { ...R, method: 'PATCH', body: { data: { fee: 2600 } } });
  await wait(300);
  const broken = (await call(`/api/v1/custom-objects/${P}/rules`, A)).body.find((r) => r.id === brokenRule.body.id);
  check('rules: a broken rule keeps its error and the save stands', saved.status === 200 && saved.body.data.fee === 2600 && /choices/.test(broken.lastError ?? ''), broken);
  await call(`/api/v1/custom-objects/${P}/rules/${brokenRule.body.id}`, { ...A, method: 'PATCH', body: { isActive: false } });
  const paused = (await call(`/api/v1/custom-objects/${P}/rules`, A)).body.find((r) => r.id === brokenRule.body.id);
  check('rules: a rule can be paused', paused.isActive === false);

  // ── Designer changes ──
  const arch = await call(`/api/v1/custom-objects/${P}/fields/${fAddr.body.id}`, { ...A, method: 'PATCH', body: { isArchived: true } });
  check('fields: the title field cannot be removed before another is picked', arch.status === 400 && arch.body.code === 'TITLE_FIELD', arch.body);
  const stageArch = await call(`/api/v1/custom-objects/${P}/fields/${fStatus.id}`, { ...A, method: 'PATCH', body: { label: 'Status' } });
  check('fields: a label can be renamed', stageArch.status === 200 && stageArch.body.label === 'Status', stageArch.body);
  const retitle = await call(`/api/v1/custom-objects/${P}`, { ...A, method: 'PATCH', body: { titleFieldKey: 'owner_email' } });
  const afterRetitle = (await call(`/api/v1/records/${pKey}/${R1}`, R)).body.record.title;
  check('designer: a new title field re-titles records', retitle.status === 200 && afterRetitle === 'owner@example.com', afterRetitle);
  await call(`/api/v1/custom-objects/${P}`, { ...A, method: 'PATCH', body: { titleFieldKey: 'address' } });

  // Delete
  check('delete: the RM has no delete right', (await call(`/api/v1/records/${pKey}/${R1}/delete`, { ...R, method: 'POST' })).status === 403);
  const del = await call(`/api/v1/records/${pKey}/${r2.body.id}/delete`, { ...M, method: 'POST' });
  check('delete: the manager removes a record; it leaves lists and reports', del.status === 200 && (await call(`/api/v1/records/${pKey}`, M)).body.total === 3);

  // Archive module
  await call(`/api/v1/custom-objects/${V}`, { ...A, method: 'PATCH', body: { isArchived: true } });
  check('archive: an archived module disappears for users and shows in the archive', !(await call('/api/v1/custom-objects', M)).body.some((o) => o.id === V) && (await call('/api/v1/custom-objects/archived', A)).body.some((o) => o.id === V));
  check('archive: its records are not found', (await call(`/api/v1/records/${vKey}`, M)).status === 404);

  // ── Audit and isolation ──
  const logs = (await call('/api/v1/audit-logs?entity=custom_record&take=50', { token: admin })).body;
  const logItems = Array.isArray(logs) ? logs : logs.items ?? [];
  check('audit: record changes are logged', logItems.some((l) => l.action === 'custom_record.created') && logItems.some((l) => l.action === 'custom_record.deleted'), logItems.slice(0, 5).map((l) => l.action));
  check('isolation: another organization does not see the module', !(await call('/api/v1/custom-objects?all=true', { tenant: 'abc', token: abc })).body.some((o) => o.key === pKey));
  check('isolation: nor its records', (await call(`/api/v1/records/${pKey}`, { tenant: 'abc', token: abc })).status === 404);
  const verifyChain = await call('/api/v1/audit-logs/verify', { token: admin });
  check('audit: the chain still verifies', verifyChain.body.valid === true, verifyChain.body);
} catch (e) {
  console.error(e);
  failures++;
}
console.log(failures ? `\n${failures} check(s) failed` : '\nAll custom module checks passed');
process.exit(failures ? 1 : 0);
