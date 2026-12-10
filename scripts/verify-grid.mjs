// End-to-end checks for slice 5.14 (spreadsheet view): grid columns and who may edit them, many cell edits at once
// with the lead page's rules (scope, permissions, field-level security, custom-field validation, stage and status
// lists, eligible owners, unique mobiles), per-cell errors that never stop other cells, customer grid, saved grid
// views (columns, frozen, group by, widths), journey and audit, isolation.
// Usage: npm run verify:grid   (API running, freshly seeded)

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

const admin = await login('admin@mycompany.local');
const rm = await login('arjun'); // RM in Vastu: own leads only, cannot assign or change customers
const auditor = await login('auditor@mycompany.local');
const abc = await login('admin@abc.local', 'abc');
const me = (await call('/api/v1/auth/me', { token: admin })).body;
const ws = Object.fromEntries(me.workspaces.map((w) => [w.name, w.id]));
const VASTU = ws['Vastu Consultation / Audit'];
const A = { token: admin, workspace: VASTU };
const R = { token: rm, workspace: VASTU };
const users = (await call('/api/v1/users', { token: admin })).body;
const ARJUN = users.find((u) => u.email === 'rm@mycompany.local').id;
const ADMIN = users.find((u) => u.email === 'admin@mycompany.local').id;
const roles = (await call('/api/v1/roles', { token: admin })).body;
const RM_ROLE = roles.find((r) => r.name === 'RM').id;
const stamp = String(Date.now()).slice(-6);
const cells = (edits, who = A) => call('/api/v1/grid/leads/cells', { ...who, method: 'POST', body: { edits } });
const res = (r, id, field) => r.body.results?.find((x) => x.id === id && x.field === field);
const lead = async (id, who = A) => (await call(`/api/v1/leads/${id}`, who)).body;

try {
  // ── Columns ──
  const colsA = (await call('/api/v1/grid/leads/columns', A)).body.columns;
  const col = (cols, k) => cols.find((c) => c.key === k);
  check('columns: built-in and custom fields, with pick lists for stage, status and owner',
    ['customerCode', 'name', 'mobile', 'stageId', 'status', 'ownerId', 'cf:property_type'].every((k) => col(colsA, k)) && col(colsA, 'stageId').options.length > 0 && col(colsA, 'ownerId').options.some((o) => o.value === ARJUN),
    colsA.map((c) => c.key));
  check('columns: admin may edit contact, stage, owner and custom fields; IDs and source are read-only',
    col(colsA, 'name').editable && col(colsA, 'ownerId').editable && col(colsA, 'cf:property_type').editable && !col(colsA, 'customerCode').editable && !col(colsA, 'source').editable,
    colsA.map((c) => [c.key, c.editable]));
  const colsR = (await call('/api/v1/grid/leads/columns', R)).body.columns;
  check('columns: an RM cannot assign or change customer details, and is told why',
    !col(colsR, 'ownerId').editable && /assign/.test(col(colsR, 'ownerId').why) && !col(colsR, 'name').editable && col(colsR, 'status').editable,
    colsR.map((c) => [c.key, c.editable, c.why]));
  const colsAll = (await call('/api/v1/grid/leads/columns', { token: admin })).body;
  check('columns: with all business lines, stage and status need one business line chosen', colsAll.workspaceId === null && !col(colsAll.columns, 'stageId').editable && !colsAll.columns.some((c) => c.key.startsWith('cf:')), colsAll.columns.map((c) => [c.key, c.editable]));

  // Two fresh leads: one Arjun's, one the admin's.
  const mk = async (name, ownerId) => (await call('/api/v1/leads', { ...A, method: 'POST', body: { name: `${name} ${stamp}`, mobile: `97${stamp}${ownerId === ARJUN ? '01' : '02'}`, customFields: { property_type: 'Home' }, ownerId } })).body.id;
  const L1 = await mk('Grid Arjun', ARJUN);
  const L2 = await mk('Grid Admin', ADMIN);
  check('setup: two leads', !!L1 && !!L2, [L1, L2]);
  const settings = (await call(`/api/v1/workspaces/${VASTU}/settings`, A)).body;
  const pipe = settings.pipelines[0];
  const open2 = pipe.stages.find((s, i) => i > 0 && !s.isWon && !s.isLost && !(s.requiredFieldKeys ?? []).length);
  const lost = pipe.stages.find((s) => s.isLost);
  const status = settings.statuses[1] ?? settings.statuses[0];

  // ── Many cells at once ──
  const r1 = await cells([
    { id: L1, field: 'cf:property_type', value: 'office' },        // case-insensitive option
    { id: L1, field: 'cf:site_visit_date', value: '05/01/2027' },   // DD/MM/YYYY
    { id: L1, field: 'status', value: status.label.toUpperCase() },  // label, any case
    { id: L1, field: 'stageId', value: open2.name },                 // stage by name
    { id: L1, field: 'city', value: 'Pune' },
    { id: L2, field: 'ownerId', value: 'Arjun' },                    // owner by name (seed name starts with Arjun?)
    { id: L2, field: 'cf:property_type', value: 'Castle' },          // not an option
    { id: L2, field: 'cf:site_visit_date', value: '31/02/2027' },    // not a date
    { id: L2, field: 'stageId', value: lost.name },                  // lost needs the lead page
    { id: L2, field: 'status', value: 'nope' },
    { id: L2, field: 'source', value: 'x' },                         // read-only
    { id: L2, field: 'mobile', value: '12' },
  ]);
  check('cells: saved and refused cells are reported one by one', r1.status === 200 && r1.body.results.length === 12 && r1.body.saved + r1.body.failed === 12, r1.body);
  check('cells: dropdown, date, status, stage and customer city saved',
    ['cf:property_type', 'cf:site_visit_date', 'status', 'stageId', 'city'].every((f) => res(r1, L1, f)?.ok) && res(r1, L1, 'cf:property_type').value === 'Office' && res(r1, L1, 'cf:site_visit_date').value === '2027-01-05',
    r1.body.results.filter((x) => x.id === L1));
  check('cells: wrong option, impossible date, lost stage, unknown status, read-only column and bad mobile refused with reasons',
    !res(r1, L2, 'cf:property_type').ok && /choices/.test(res(r1, L2, 'cf:property_type').error) && !res(r1, L2, 'cf:site_visit_date').ok
    && /lead page/.test(res(r1, L2, 'stageId').error) && !res(r1, L2, 'status').ok && /cannot be changed/.test(res(r1, L2, 'source').error) && /valid mobile/.test(res(r1, L2, 'mobile').error),
    r1.body.results.filter((x) => x.id === L2));
  const l1 = await lead(L1);
  check('cells: the lead page shows the new values', l1.customFields.property_type === 'Office' && l1.stageId === open2.id && l1.status === status.value && l1.city === 'Pune', [l1.customFields, l1.stageId, l1.status, l1.city]);
  const arjunName = users.find((u) => u.id === ARJUN).name;
  if (!res(r1, L2, 'ownerId').ok) {
    const byName = await cells([{ id: L2, field: 'ownerId', value: arjunName }]);
    check('cells: owner chosen by name', res(byName, L2, 'ownerId').ok, byName.body);
  } else check('cells: owner chosen by name', res(r1, L2, 'ownerId').value === ARJUN, res(r1, L2, 'ownerId'));
  const l2 = await lead(L2);
  check('cells: the new owner is on the lead and on its journey', l2.owner?.id === ARJUN && l1.activities.some((a) => a.type === 'status') && l2.activities.some((a) => a.type === 'assignment'), [l2.owner, l1.activities?.map((a) => a.type)]);

  // Unique mobile, same rule as the customer page.
  const dup = await cells([{ id: L2, field: 'mobile', value: `97${stamp}01` }]);
  check('cells: a mobile already on another customer is refused', !res(dup, L2, 'mobile').ok && /already on customer/.test(res(dup, L2, 'mobile').error), dup.body);
  const ownMobile = await cells([{ id: L2, field: 'mobile', value: `+91 97${stamp}09` }, { id: L2, field: 'email', value: 'Grid.Test@Example.com' }]);
  check('cells: mobile normalised and email lower-cased', res(ownMobile, L2, 'mobile').value === `+9197${stamp}09` && res(ownMobile, L2, 'email').value === 'grid.test@example.com', ownMobile.body);
  const same = await cells([{ id: L1, field: 'cf:property_type', value: 'Office' }, { id: L1, field: 'cf:property_type', value: 'Shop' }]);
  check('cells: the last value pasted into the same cell wins', same.body.results.length === 1 && res(same, L1, 'cf:property_type').value === 'Shop', same.body);

  // ── Permissions and scope ──
  const rmOwn = await cells([{ id: L1, field: 'cf:city', value: 'Nagpur' }, { id: L1, field: 'name', value: 'Changed' }, { id: L1, field: 'ownerId', value: ADMIN }], R);
  check('rm: changes own lead fields but not customer details or the owner',
    res(rmOwn, L1, 'cf:city').ok && /cannot change customers/.test(res(rmOwn, L1, 'name').error) && /cannot assign/.test(res(rmOwn, L1, 'ownerId').error), rmOwn.body);
  const vastuLeads = (await call('/api/v1/leads', A)).body;
  const notArjuns = vastuLeads.find((l) => l.ownerId !== ARJUN);
  const rmOther = await cells([{ id: notArjuns.id, field: 'status', value: status.value }], R);
  check('rm: a lead outside their access cannot be changed', !res(rmOther, notArjuns.id, 'status').ok && /not (found|in)/.test(res(rmOther, notArjuns.id, 'status').error), rmOther.body);
  const aud = await cells([{ id: L1, field: 'status', value: status.value }], { token: auditor, workspace: VASTU });
  check('auditor (read-only): nothing is changed', aud.status === 403 || (aud.body.saved === 0), aud.body);

  // Field-level security: a read-only field for the RM role.
  await call(`/api/v1/roles/${RM_ROLE}/field-rules`, { token: admin, method: 'PUT', body: { rules: [{ field: 'cf:property_type', visibility: 'read' }, { field: 'email', visibility: 'hidden' }] } });
  const colsR2 = (await call('/api/v1/grid/leads/columns', R)).body.columns;
  const locked = await cells([{ id: L1, field: 'cf:property_type', value: 'Home' }, { id: L1, field: 'cf:city', value: 'Indore' }], R);
  check('field rules: a read-only field is locked in the grid, a hidden one is not a column', !col(colsR2, 'cf:property_type').editable && !col(colsR2, 'email') && !res(locked, L1, 'cf:property_type').ok && res(locked, L1, 'cf:city').ok, [colsR2.map((c) => [c.key, c.editable]), locked.body]);
  await call(`/api/v1/roles/${RM_ROLE}/field-rules`, { token: admin, method: 'PUT', body: { rules: [] } });

  // Validation of the request itself.
  const tooMany = await cells(Array.from({ length: 501 }, () => ({ id: L1, field: 'status', value: '' })));
  const badId = await cells([{ id: 'nope', field: 'status', value: '' }]);
  check('request: more than 500 cells or a bad id refused', tooMany.status === 400 && badId.status === 400, [tooMany.status, badId.status]);
  const clear = await cells([{ id: L1, field: 'status', value: '' }, { id: L1, field: 'cf:site_visit_date', value: null }, { id: L1, field: 'stageId', value: '' }]);
  check('cells: clearing a status or an optional field works; a stage cannot be blank', res(clear, L1, 'status').ok && res(clear, L1, 'status').value === null && res(clear, L1, 'cf:site_visit_date').ok && !res(clear, L1, 'stageId').ok, clear.body);

  // ── Customer grid ──
  const ccols = (await call('/api/v1/grid/customers/columns', { token: admin })).body.columns;
  check('customer grid: columns with ID read-only', col(ccols, 'name').editable && !col(ccols, 'code').editable && col(ccols, 'leadCount'), ccols.map((c) => [c.key, c.editable]));
  const cust = l1.customerId;
  const cr = await call('/api/v1/grid/customers/cells', { token: admin, method: 'POST', body: { edits: [{ id: cust, field: 'city', value: 'Jaipur' }, { id: cust, field: 'email', value: 'not-an-email' }, { id: cust, field: 'code', value: 'X' }] } });
  check('customer grid: city saved, bad email and the ID refused', cr.status === 200 && res(cr, cust, 'city').ok && !res(cr, cust, 'email').ok && !res(cr, cust, 'code').ok, cr.body);
  const rmCust = await call('/api/v1/grid/customers/cells', { ...R, method: 'POST', body: { edits: [{ id: cust, field: 'city', value: 'X' }] } });
  check('customer grid: people without customer edit permission are refused', rmCust.status === 403, rmCust.status);
  const ccolsRm = await call('/api/v1/grid/customers/columns', R);
  check('customer grid: an RM sees the columns as read-only', ccolsRm.status === 200 && ccolsRm.body.columns.every((c) => !c.editable), ccolsRm.body);

  // ── Saved grid views ──
  const v = await call('/api/v1/views', { ...A, method: 'POST', body: { name: `Grid ${stamp}`, workspaceId: VASTU, layout: 'grid', columns: ['name', 'mobile', 'stageId', 'cf:property_type'], query: { sort: 'created_desc' }, grid: { frozen: 9, groupBy: 'stageId', widths: { name: 220, mobile: 20, x: 100 } } } });
  check('views: a grid view keeps columns, a sensible frozen count, group by and widths', v.status === 201 && v.body.layout === 'grid' && v.body.grid.frozen === 4 && v.body.grid.groupBy === 'stageId' && v.body.grid.widths.name === 220 && !('mobile' in v.body.grid.widths), v.body);
  const cv = await call('/api/v1/views', { token: admin, method: 'POST', body: { name: `Customers ${stamp}`, entity: 'customer', layout: 'grid', columns: ['code', 'name', 'city'], query: { q: '' }, grid: { frozen: 1, groupBy: 'city' } } });
  const cvBad = await call('/api/v1/views', { token: admin, method: 'POST', body: { name: 'Bad', entity: 'customer', layout: 'list', query: {} } });
  check('views: customer grid views saved; a customer list view refused', cv.status === 201 && cv.body.entity === 'customer' && cvBad.status === 400, [cv.body, cvBad.status]);
  const onlyC = (await call('/api/v1/views?entity=customer', { token: admin })).body;
  const onlyL = (await call('/api/v1/views?entity=lead', A)).body;
  check('views: listed per kind', onlyC.some((x) => x.id === cv.body.id) && !onlyC.some((x) => x.id === v.body.id) && onlyL.some((x) => x.id === v.body.id), [onlyC.map((x) => x.name), onlyL.map((x) => x.name)]);
  const up = await call(`/api/v1/views/${v.body.id}`, { ...A, method: 'PATCH', body: { columns: ['name', 'stageId'], grid: { frozen: 1, groupBy: 'cf:property_type' } } });
  check('views: changing columns re-checks the layout (group by must be a shown column)', up.status === 200 && up.body.grid.frozen === 1 && up.body.grid.groupBy === null, up.body);
  const toList = await call(`/api/v1/views/${cv.body.id}`, { token: admin, method: 'PATCH', body: { layout: 'board' } });
  check('views: a customer view cannot become a board', toList.status === 400, toList.status);
  const notMine = await call(`/api/v1/views/${v.body.id}`, { ...R, method: 'PATCH', body: { name: 'Mine now' } });
  check('views: only the owner changes a grid view', notMine.status === 403, notMine.status);

  // ── Audit and isolation ──
  const rows = (await call('/api/v1/audit-logs', { token: admin })).body;
  check('audit: grid edits are logged per field and as a batch', rows.some((x) => x.action === 'lead.grid_edit') && rows.some((x) => x.action === 'lead.fields_changed' && x.newValue?.via === 'grid'), rows.slice(0, 5).map((x) => x.action));
  const iso = await call('/api/v1/grid/leads/cells', { token: abc, tenant: 'abc', method: 'POST', body: { edits: [{ id: L1, field: 'status', value: '' }] } });
  check('isolation: another organization cannot touch these leads', iso.status === 200 && iso.body.saved === 0 && /not found/i.test(iso.body.results[0].error), iso.body);
  const isoV = (await call('/api/v1/views', { token: abc, tenant: 'abc' })).body;
  check('isolation: another organization does not see these views', !isoV.some((x) => x.id === v.body.id || x.id === cv.body.id), isoV.map((x) => x.name));
} catch (e) {
  console.error(e);
  failures++;
}
console.log(failures ? `\n${failures} grid check(s) FAILED` : '\nAll grid checks passed');
process.exit(failures ? 1 : 0);
