// End-to-end checks for slice 5.3 (lead lists and segments): permissions, static lists (add, remove, empty, copy),
// segments that update themselves, the leads-page list filter, list report, lead page, automation triggers / condition /
// actions, call campaigns and broadcasts from a list, archive and restore, tenant isolation.
// Usage: npm run verify:lists   (API running, freshly seeded)

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 400)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body } = {}) {
  const h = { 'Content-Type': 'application/json' };
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  if (workspace) h['X-Workspace'] = workspace;
  const res = await fetch(API + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json, total: Number(res.headers.get('X-Total-Count') ?? -1) };
}
const login = async (id, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier: id, password: PASSWORD } })).body.accessToken;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 15_000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await sleep(300); } };

const admin = await login('admin@mycompany.local');
const manager = await login('manager@mycompany.local');
const rm = await login('arjun');
const abc = await login('admin@abc.local', 'abc');
const me = (await call('/api/v1/auth/me', { token: admin })).body;
const ws = Object.fromEntries(me.workspaces.map((w) => [w.name, w.id]));
const VASTU = ws['Vastu Consultation / Audit'];
const COURSE = ws['Course / Software'];
const A = { token: admin, workspace: VASTU };
const AO = { token: admin }; // no business line chosen
const M = { token: manager, workspace: VASTU };
const R = { token: rm, workspace: VASTU };
let n = 0;
const mkLead = async (name, who = R, workspace = VASTU) => (await call('/api/v1/leads', { ...who, workspace, method: 'POST', body: { name, mobile: `98207${String(100000 + ++n).slice(1)}`, customFields: workspace === VASTU ? { property_type: 'Home' } : { course: 'Numerology Basic' } } })).body;
const mkList = (body, who = M) => call('/api/v1/lists', { ...who, method: 'POST', body });
const leadsIn = (listId, who = M) => call(`/api/v1/leads?listId=${listId}`, who);
const add = (listId, body, who = M) => call(`/api/v1/lists/${listId}/add`, { ...who, method: 'POST', body });

try {
  // ── Permissions and creation rules ──
  const rmTry = await mkList({ name: 'RM list', kind: 'static', workspaceId: VASTU }, R);
  const mgrOrg = await mkList({ name: 'Org list by manager', kind: 'static', workspaceId: null });
  const otherWs = await mkList({ name: 'Elsewhere', kind: 'static', workspaceId: COURSE });
  const L1 = await mkList({ name: 'Workshop March — attended', kind: 'static', workspaceId: VASTU, description: 'Came to the workshop' });
  const ORG = await mkList({ name: 'All lines VIP', kind: 'static', workspaceId: null }, AO);
  check('lists: people without list rights get 403; managers make business-line lists only; org admins make org-wide lists',
    rmTry.status === 403 && mgrOrg.status === 403 && mgrOrg.body.code === 'ORG_LIST_FORBIDDEN' && L1.status === 201 && L1.body.kind === 'static' && ORG.status === 201 && ORG.body.workspaceId === null,
    [rmTry.status, mgrOrg.body, L1.status, ORG.status]);
  check('lists: a manager cannot make a list in a business line they have no access to', otherWs.status === 403, [otherWs.status, otherWs.body]);
  const badKind = await mkList({ name: 'x', kind: 'dynamic', workspaceId: VASTU });
  check('lists: name and kind are validated', badKind.status === 400, badKind.body);

  // ── Static list: add, already in, skipped, filter, remove ──
  const l1 = await mkLead('ListStatic One'), l2 = await mkLead('ListStatic Two'), l3 = await mkLead('ListStatic Three');
  const courseLead = await mkLead('ListStatic Course', A, COURSE);
  const a1 = await add(L1.body.id, { leadIds: [l1.id, l2.id, l3.id] });
  const a2 = await add(L1.body.id, { leadIds: [l1.id, l2.id, courseLead.id] });
  check('add: chosen leads are added once; leads already in it are counted; leads of another business line are skipped',
    a1.status === 201 && a1.body.added === 3 && a2.body.added === 0 && a2.body.already === 2 && a2.body.skipped === 1, [a1.body, a2.body]);
  const both = await add(L1.body.id, { leadIds: [l1.id], query: { q: 'x' } });
  const none = await add(L1.body.id, {});
  check('add: send either chosen leads or filters', both.status === 400 && none.status === 400, [both.status, none.status]);
  const in1 = await leadsIn(L1.body.id);
  check('leads page: ?listId= shows exactly the list (with X-Total-Count)', in1.status === 200 && in1.total === 3 && in1.body.every((l) => [l1.id, l2.id, l3.id].includes(l.id)), [in1.status, in1.total]);
  const combo = await call(`/api/v1/leads?listId=${L1.body.id}&q=Three`, M);
  check('leads page: the list filter combines with other filters', combo.total === 1 && combo.body[0]?.id === l3.id, combo.total);
  const rmAdd = await add(L1.body.id, { leadIds: [l1.id] }, R);
  check('add: people without list rights cannot add', rmAdd.status === 403, rmAdd.status);
  const rem = await call(`/api/v1/lists/${L1.body.id}/remove`, { ...M, method: 'POST', body: { leadIds: [l3.id] } });
  const in2 = await leadsIn(L1.body.id);
  check('remove: chosen leads leave the list; the leads themselves stay', rem.body.removed === 1 && in2.total === 2 && (await call(`/api/v1/leads/${l3.id}`, M)).status === 200, [rem.body, in2.total]);

  // ── Segments ──
  const empty = await mkList({ name: 'Everyone', kind: 'smart', workspaceId: VASTU, query: { sort: 'score_desc' } });
  const badQ = await mkList({ name: 'Bad', kind: 'smart', workspaceId: VASTU, query: { followUp: 'someday' } });
  check('segments: need at least one filter, and filters follow the leads-page rules', empty.status === 400 && empty.body.code === 'SEGMENT_EMPTY' && badQ.status === 400, [empty.body, badQ.status]);
  await mkLead('SegCheck Alpha'); await mkLead('SegCheck Beta');
  const SEG = await mkList({ name: 'SegCheck people', kind: 'smart', workspaceId: VASTU, query: { q: 'SegCheck', sort: 'created_asc', listId: L1.body.id, evil: 'x' } });
  check('segments: saved filters are cleaned (no sort, nested list or unknown keys)', SEG.status === 201 && JSON.stringify(SEG.body.query) === JSON.stringify({ q: 'SegCheck' }), SEG.body);
  const s1 = (await leadsIn(SEG.body.id)).total;
  await mkLead('SegCheck Gamma');
  const s2 = (await leadsIn(SEG.body.id)).total;
  check('segments: update themselves as leads change (2 → 3)', s1 === 2 && s2 === 3, [s1, s2]);
  const segAdd = await add(SEG.body.id, { leadIds: [l1.id] });
  const segRem = await call(`/api/v1/lists/${SEG.body.id}/remove`, { ...M, method: 'POST', body: { all: true } });
  check('segments: leads cannot be added or removed by hand', segAdd.body.code === 'NOT_STATIC' && segRem.body.code === 'NOT_STATIC', [segAdd.body, segRem.body]);
  const ed = await call(`/api/v1/lists/${SEG.body.id}`, { ...M, method: 'PATCH', body: { query: { q: 'SegCheck Alpha' } } });
  check('segments: changing the filters changes who is in it', ed.status === 200 && (await leadsIn(SEG.body.id)).total === 1, ed.body);
  await call(`/api/v1/lists/${SEG.body.id}`, { ...M, method: 'PATCH', body: { query: { q: 'SegCheck' } } });
  const staticQ = await call(`/api/v1/lists/${L1.body.id}`, { ...M, method: 'PATCH', body: { query: { q: 'x' } } });
  check('static lists have no filters to edit', staticQ.body.code === 'NOT_A_SEGMENT', staticQ.body);

  // ── Add all matching, copy ──
  const L2 = await mkList({ name: 'SegCheck follow-up', kind: 'static', workspaceId: VASTU });
  const af = await add(L2.body.id, { query: { q: 'SegCheck', sort: 'created_desc' } });
  check('add all matching: every lead matching the leads-page filters is added', af.body.added === 3 && (await leadsIn(L2.body.id)).total === 3, af.body);
  const viaList = await add(L2.body.id, { query: { listId: L1.body.id } });
  check('add all matching: works from another list too', viaList.body.added === 2 && (await leadsIn(L2.body.id)).total === 5, viaList.body);
  const cp = await call(`/api/v1/lists/${SEG.body.id}/copy`, { ...M, method: 'POST', body: { name: 'SegCheck frozen' } });
  await mkLead('SegCheck Delta');
  const frozen = (await leadsIn(cp.body.id)).total, live = (await leadsIn(SEG.body.id)).total;
  check('copy: freezes a segment into a static list that no longer changes', cp.status === 201 && cp.body.kind === 'static' && cp.body.added === 3 && frozen === 3 && live === 4, [cp.body, frozen, live]);

  // ── Report, index counts, lead page ──
  const rep = await call(`/api/v1/lists/${L2.body.id}`, M);
  const byStage = rep.body.report?.byStage?.reduce((s, b) => s + b.count, 0);
  check('report: totals with leads by stage, owner and source', rep.status === 200 && rep.body.report.total === 5 && byStage === 5 && rep.body.report.byOwner.length >= 1 && rep.body.report.bySource.length >= 1, rep.body.report);
  const idx = await call('/api/v1/lists', M);
  const row = idx.body.lists?.find((l) => l.id === SEG.body.id);
  check('index: lists with live counts; the manager may manage', idx.status === 200 && row?.count === 4 && idx.body.canManage === true && idx.body.lists.some((l) => l.id === ORG.body.id), [idx.status, row]);
  const rmIdx = await call('/api/v1/lists', R);
  check('index: people who only view leads see lists (no manage rights)', rmIdx.status === 200 && rmIdx.body.canManage === false && rmIdx.body.lists.some((l) => l.id === L1.body.id), [rmIdx.status, rmIdx.body.canManage]);
  const of = await call(`/api/v1/lists/of-lead/${l1.id}`, M);
  const ofIds = (of.body ?? []).map((x) => x.id);
  check('lead page: shows the static lists a lead is in and the segments it matches', of.status === 200 && ofIds.includes(L1.body.id) && ofIds.includes(L2.body.id) && !ofIds.includes(SEG.body.id), of.body);
  const ofSeg = await call(`/api/v1/lists/of-lead/${(await call('/api/v1/leads?q=SegCheck Alpha', M)).body[0].id}`, M);
  check('lead page: a matching segment is listed', ofSeg.body.some((x) => x.id === SEG.body.id), ofSeg.body);

  // ── Org-wide list rules ──
  const mgrEditOrg = await call(`/api/v1/lists/${ORG.body.id}`, { ...M, method: 'PATCH', body: { name: 'Hacked' } });
  const mgrAddOrg = await add(ORG.body.id, { leadIds: [l1.id] });
  const admAddOrg = await add(ORG.body.id, { leadIds: [l1.id, courseLead.id] }, AO);
  check('org-wide lists: only org admins change them, and they take leads from every business line',
    mgrEditOrg.status === 403 && mgrAddOrg.status === 403 && admAddOrg.body.added === 2, [mgrEditOrg.status, mgrAddOrg.status, admAddOrg.body]);

  // ── Automation: triggers, list condition, list actions ──
  const opts = (await call('/api/v1/automation/options', M)).body;
  check('automation: list triggers, actions and the list picker are offered',
    ['lead.list_added', 'lead.list_removed'].every((t) => opts.triggers.some((x) => x.value === t)) && ['add_to_list', 'remove_from_list'].every((t) => opts.actions.some((x) => x.value === t)) && opts.fields.some((f) => f.value === 'list') && opts.lists.some((l) => l.value === L1.body.id),
    { triggers: opts.triggers?.length, lists: opts.lists?.length });
  const L3 = await mkList({ name: 'Hot (auto)', kind: 'static', workspaceId: VASTU });
  const incomplete = await call('/api/v1/automation/rules', { ...M, method: 'POST', body: { name: 'no list', trigger: 'lead.created', actions: [{ type: 'add_to_list' }] } });
  check('automation: add to list needs a list', incomplete.body.code === 'ACTION_INCOMPLETE', incomplete.body);
  const r1 = await call('/api/v1/automation/rules', { ...M, method: 'POST', body: { name: 'Workshop → Hot', trigger: 'lead.list_added', conditions: [{ field: 'list', op: 'eq', value: L1.body.id }], actions: [{ type: 'add_to_list', listId: L3.body.id }, { type: 'add_remark', text: 'Joined the workshop list' }] } });
  const r2 = await call('/api/v1/automation/rules', { ...M, method: 'POST', body: { name: 'Left workshop', trigger: 'lead.list_removed', conditions: [{ field: 'list', op: 'eq', value: L1.body.id }], actions: [{ type: 'remove_from_list', listId: L3.body.id }] } });
  check('automation: rules on list triggers are saved', r1.status === 201 && r2.status === 201, [r1.body, r2.body]);
  const l4 = await mkLead('ListAuto Four');
  await add(L2.body.id, { leadIds: [l4.id] }); // another list: the condition must not match
  await add(L1.body.id, { leadIds: [l4.id] });
  const inHot = await until(async () => (await leadsIn(L3.body.id)).body.some((l) => l.id === l4.id));
  const remark = await until(async () => (await call(`/api/v1/leads/${l4.id}`, M)).body.activities?.some((a) => a.remark === 'Joined the workshop list'));
  check('automation: "added to list" fires, the list condition matches, and "add to list" runs', inHot && remark, { inHot, remark });
  const runs = (await call(`/api/v1/automation/runs?ruleId=${r1.body.id}`, M)).body;
  check('automation: the rule ran once (adding to another list did not match the condition)', Array.isArray(runs) && runs.filter((x) => x.leadId === l4.id).length === 1, runs);
  await call(`/api/v1/lists/${L1.body.id}/remove`, { ...M, method: 'POST', body: { leadIds: [l4.id] } });
  const outHot = await until(async () => !(await leadsIn(L3.body.id)).body.some((l) => l.id === l4.id));
  check('automation: "removed from list" fires and "remove from list" runs', outHot, outHot);
  const segAct = await call('/api/v1/automation/rules', { ...M, method: 'POST', body: { name: 'into segment', trigger: 'lead.created', actions: [{ type: 'add_to_list', listId: SEG.body.id }] } });
  const l5 = await mkLead('ListAuto Five');
  const failed = await until(async () => (await call(`/api/v1/automation/runs?ruleId=${segAct.body.id}`, M)).body.find((x) => x.leadId === l5.id));
  check('automation: adding to a segment fails with a clear reason in the run log', failed?.status === 'failed' && /Segments fill themselves/.test(failed.detail ?? ''), failed);
  await call(`/api/v1/automation/rules/${segAct.body.id}`, { ...M, method: 'PATCH', body: { isActive: false } });
  const flowOk = await call('/api/v1/automation/flows', { ...M, method: 'POST', body: { name: 'List flow', trigger: 'lead.list_added', graph: { steps: [{ id: 'a1', type: 'action', action: { type: 'add_to_list', listId: L3.body.id } }] } } });
  check('flows: list trigger and list action are accepted', [200, 201].includes(flowOk.status), [flowOk.status, flowOk.body]);

  // ── Webhook event names ──
  const ev = await call('/api/v1/webhooks', AO);
  check('webhooks: list events can be subscribed to', ev.status === 200 && ['lead.list_added', 'lead.list_removed'].every((e) => ev.body.events.some((x) => x.value === e)), [ev.status]);

  // ── Call campaigns and broadcasts from a list ──
  const copts = (await call('/api/v1/call-campaigns/options', M)).body;
  const prevAll = (await call('/api/v1/call-campaigns/preview', { ...M, method: 'POST', body: {} })).body.leads;
  const prevList = (await call('/api/v1/call-campaigns/preview', { ...M, method: 'POST', body: { listId: L2.body.id } })).body.leads;
  check('campaigns: lists are offered and a campaign can take its leads from a list', copts.lists?.some((l) => l.value === L2.body.id) && prevList === 6 && prevAll > prevList, { prevAll, prevList });
  const camp = await call('/api/v1/call-campaigns', { ...M, method: 'POST', body: { name: 'Workshop callers', agentIds: [copts.users[0].value], filter: { listId: L1.body.id } } });
  check('campaigns: created from a list with exactly its leads', camp.status === 201 && camp.body.leads === 2, camp.body);
  const bNone = await call('/api/v1/outreach/broadcasts', { ...M, method: 'POST', body: { name: 'x', templateId: '00000000-0000-4000-8000-000000000000' } });
  check('broadcasts: need chosen leads or a list', bNone.status === 400, bNone.body);

  // ── Archive / restore ──
  const rmArch = await call(`/api/v1/lists/${L2.body.id}/archive`, { ...R, method: 'POST' });
  const arch = await call(`/api/v1/lists/${L2.body.id}/archive`, { ...M, method: 'POST' });
  const gone = await leadsIn(L2.body.id);
  const addArch = await add(L2.body.id, { leadIds: [l1.id] });
  const optsAfter = (await call('/api/v1/automation/options', M)).body;
  check('archive: lists are archived, not deleted; filters and adding stop; pick-lists drop them',
    rmArch.status === 403 && arch.body.isArchived === true && gone.status === 400 && gone.body.code === 'LIST_NOT_FOUND' && addArch.body.code === 'LIST_ARCHIVED' && !optsAfter.lists.some((l) => l.value === L2.body.id),
    [rmArch.status, arch.body, gone.body, addArch.body]);
  const rest = await call(`/api/v1/lists/${L2.body.id}/restore`, { ...M, method: 'POST' });
  check('restore: members are kept', rest.body.isArchived === false && (await leadsIn(L2.body.id)).total === 6, rest.body);
  const emptied = await call(`/api/v1/lists/${L2.body.id}/remove`, { ...M, method: 'POST', body: { all: true } });
  check('empty: takes everyone out in one go', emptied.body.removed === 6 && (await leadsIn(L2.body.id)).total === 0, emptied.body);

  // ── Deleted leads, isolation, audit ──
  await call('/api/v1/leads/delete', { ...A, method: 'POST', body: { leadIds: [l2.id], reason: 'test' } });
  check('deleted leads drop out of list counts', (await leadsIn(L1.body.id)).total === 1, (await leadsIn(L1.body.id)).total);
  const abcList = await call(`/api/v1/lists/${L1.body.id}`, { token: abc, tenant: 'abc' });
  const abcIdx = await call('/api/v1/lists', { token: abc, tenant: 'abc' });
  const abcLeads = await call(`/api/v1/leads?listId=${L1.body.id}`, { token: abc, tenant: 'abc' });
  check('isolation: another organization cannot see or use the lists', abcList.status === 404 && !abcIdx.body.lists?.some((l) => l.id === L1.body.id) && abcLeads.status === 400, [abcList.status, abcLeads.status]);
  const audit = await call('/api/v1/audit-logs', AO);
  const actions = JSON.stringify(audit.body);
  check('audit: list changes are logged', audit.status === 200 && ['lead_list.created', 'lead_list.members_added', 'lead_list.archived'].every((a) => actions.includes(a)), audit.status);
} catch (e) {
  console.error(e);
  failures++;
}
console.log(failures ? `\n${failures} check(s) failed` : '\nAll lead list checks passed');
process.exit(failures ? 1 : 0);
