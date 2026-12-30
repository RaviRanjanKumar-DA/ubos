// End-to-end checks for bulk calling (8.37): new and existing customers, pasted numbers, customers with bills only,
// sticky, shared and temporary callers and what each may open, people who said no to calls, automatic cloud calls with
// the provider's report, calling hours, the licence switch and isolation. CallerDesk is a local stand-in on :4598.
// Usage: yarn verify:bulkcalling   (API running with DIALER_ANY_HOUR=true, DATABASE_URL set, freshly seeded; seed again afterwards)
import { createServer } from 'node:http';
import { PrismaClient } from '@prisma/client';

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
const PORT = Number(process.env.VERIFY_CALL_PORT ?? 4598);
const db = new PrismaClient();
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 500)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant, token, workspace, method = 'GET', body } = {}) {
  const headers = { 'Content-Type': 'application/json', 'X-UBOS-CSRF': '1' };
  if (tenant) headers['X-Tenant'] = tenant;
  if (token) headers.Authorization = `Bearer ${token}`;
  if (workspace) headers['X-Workspace'] = workspace;
  const res = await fetch(path.startsWith('http') ? path : API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  try { return { status: res.status, body: JSON.parse(text) }; } catch { return { status: res.status, body: text }; }
}
const login = async (identifier, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier, password: PASSWORD } })).body.accessToken;
const clicks = [];
let refuse = false, camp = 9100;
const server = createServer((req, res) => {
  const q = Object.fromEntries(new URL(req.url, 'http://x').searchParams);
  res.writeHead(200, { 'Content-Type': 'application/json' });
  if (refuse) return res.end(JSON.stringify({ type: 'error', message: 'Low balance' }));
  clicks.push({ ...q, campid: ++camp });
  res.end(JSON.stringify({ type: 'success', message: 'Call initiated', campid: camp }));
});
await new Promise((r) => server.listen(PORT, r));

try {
  const org = await db.tenant.findUniqueOrThrow({ where: { slug: 'mycompany' } });
  const arjun = await db.user.findFirstOrThrow({ where: { tenantId: org.id, email: 'rm@mycompany.local' }, include: { roles: true } });
  const neha = await db.user.findFirstOrThrow({ where: { tenantId: org.id, email: 'manager@mycompany.local' } });
  // Two more callers with exactly Arjun's rights (own leads only).
  const helper = async (email, name, mobile) => {
    const { id: _i, roles: _r, email: _e, username: _u, mobile: _m, employeeCode: _c, ...same } = arjun;
    const u = await db.user.findFirst({ where: { tenantId: org.id, email } }) ?? await db.user.create({ data: { ...JSON.parse(JSON.stringify(same)), email, name, mobile, teamId: null } });
    if (!(await db.userRole.count({ where: { userId: u.id } }))) for (const { id: _x, userId: _y, ...r } of arjun.roles) await db.userRole.create({ data: { ...r, userId: u.id } });
    return u;
  };
  const kavita = await helper('kavita@mycompany.local', 'Kavita (RM)', '+919876522221'), tarun = await helper('tarun@mycompany.local', 'Tarun (Temp)', '+919876522222');
  const VASTU = arjun.roles[0].workspaceId;
  const as = async (id) => ({ tenant: 'mycompany', token: await login(id), workspace: VASTU });
  const M = await as('manager@mycompany.local'), AD = await as('admin@mycompany.local'), A = await as('arjun'), K = await as('kavita@mycompany.local'), T = await as('tarun@mycompany.local');
  const post = (who, path, body = {}) => call(`/api/v1${path}`, { ...who, method: 'POST', body });
  const get = (who, path) => call(`/api/v1${path}`, who);
  const patch = (who, id, body) => call(`/api/v1/call-campaigns/${id}`, { ...who, method: 'PATCH', body });
  const next = async (who, id) => (await post(who, `/call-campaigns/${id}/next`)).body;
  const outcome = (who, item, disposition, extra = {}) => post(who, `/call-campaigns/items/${item}/outcome`, { disposition, ...extra });

  // A list of its own, so the seed's leads do not matter.
  const stamp = Date.now().toString().slice(-5);
  let n = 0;
  const number = () => `9${stamp}${String(1000 + n++)}`;
  await db.workspaceOption.upsert({ where: { id: `verify-src-${VASTU}` }, create: { id: `verify-src-${VASTU}`, tenantId: org.id, workspaceId: VASTU, kind: 'lead_source', value: `bulk${stamp}`, label: 'Bulk test' }, update: { value: `bulk${stamp}` } });
  const stages = await db.leadStage.findMany({ where: { pipeline: { workspaceId: VASTU } }, orderBy: { position: 'asc' } });
  const open = stages.find((s) => !s.isWon && !s.isLost), won = stages.find((s) => s.isWon), lost = stages.find((s) => s.isLost);
  const customer = (name) => db.customer.create({ data: { tenantId: org.id, name, mobile: `+91${number()}`, code: `T${stamp}${n}` } });
  const lead = (c, ownerId, stage = open, extra = {}) => db.lead.create({ data: { tenantId: org.id, workspaceId: VASTU, pipelineId: stage.pipelineId, stageId: stage.id, customerId: c.id, source: `bulk${stamp}`, ownerId, ...extra } });
  const fresh = [];
  for (const [i, owner] of [arjun.id, arjun.id, neha.id, neha.id, null, null].entries()) { const c = await customer(`Fresh ${i}`); fresh.push({ c, l: await lead(c, owner) }); }
  const buyer = await customer('Buyer Twice'); const buyerWon = await lead(buyer, arjun.id, won), buyerOpen = await lead(buyer, arjun.id);
  const buyer2 = await customer('Buyer Won'); const b2 = await lead(buyer2, arjun.id, won);
  const gone = await customer('Lost One'); await lead(gone, arjun.id, lost);
  const refusedCalls = await customer('No Calls'); await lead(refusedCalls, arjun.id);
  await db.customerConsent.create({ data: { tenantId: org.id, customerId: refusedCalls.id, channel: 'call', granted: false, source: 'test' } });
  const refusedAds = await customer('No Offers'); await lead(refusedAds, arjun.id);
  await db.customerConsent.create({ data: { tenantId: org.id, customerId: refusedAds.id, channel: 'marketing', granted: false, source: 'test' } });
  const filter = { sources: [`bulk${stamp}`] };
  const preview = async (audience, purpose = 'sales', f = filter) => (await post(M, '/call-campaigns/preview', { filter: f, audience, purpose })).body;

  // ── Who is on the list ──
  const pNew = await preview('new'), pOld = await preview('existing'), pBoth = await preview('both'), pService = await preview('new', 'service');
  check('new customers: open leads of people who never bought', pNew.leads === 6 && pNew.refused === 2, pNew);
  check('existing customers: each buyer once, lost leads never', pOld.leads === 2, pOld);
  check('both together', pBoth.leads === 8, pBoth);
  check('a service call reaches people who refused marketing, never people who refused calls', pService.leads === 7 && pService.refused === 1, pService);
  await db.lead.updateMany({ where: { id: fresh[0].l.id }, data: { lastActivityAt: new Date() } });
  check('customers nobody was in touch with for some days', (await preview('new', 'sales', { ...filter, quietDays: 30 })).leads === 5);
  const make = async (body) => (await post(M, '/call-campaigns', { filter, audience: 'new', maxAttempts: 2, retryAfterMin: 5, ...body })).body;
  const old = await make({ name: 'Buyers', audience: 'existing', agentIds: [arjun.id] });
  const oldItems = await db.callCampaignItem.findMany({ where: { campaignId: old.id } });
  check('a buyer with an open lead is called on that one', oldItems.length === 2 && oldItems.some((i) => i.leadId === buyerOpen.id) && !oldItems.some((i) => i.leadId === buyerWon.id) && oldItems.some((i) => i.leadId === b2.id), oldItems.length);
  const o1 = await next(A, old.id);
  check('existing customers stay in the queue although their lead is won', o1.item && ['new', 'existing'].includes(o1.item.customer) && o1.total === 2 && o1.finished === 0, o1);
  await post(A, `/call-campaigns/items/${o1.item.id}/skip`);

  // ── Callers: what is refused ──
  const bad = async (b) => (await post(M, '/call-campaigns', { name: 'Bad', filter, agentIds: [arjun.id, tarun.id], ...b })).body.code;
  check('impossible caller set-ups are refused', (await Promise.all([bad({ assignMode: 'sticky', mode: 'predictive' }), bad({ assignMode: 'sticky', tempAgentIds: [tarun.id] }), bad({ assignMode: 'shared', tempAgentIds: [kavita.id] }), bad({ assignMode: 'shared', tempAgentIds: [tarun.id], tempUntil: '2020-01-01' })])).every((c) => c === 'BAD_CALLERS'));
  check('a caller cannot make or change a campaign', (await post(A, '/call-campaigns', { name: 'Mine', filter, agentIds: [arjun.id], assignMode: 'shared' })).status === 403 && (await patch(A, old.id, { assignMode: 'shared' })).status === 403 && (await post(A, `/call-campaigns/${old.id}/numbers`, { rows: [{ name: 'X', mobile: number() }] })).status === 403);

  // ── Sticky ──
  const S = await make({ name: 'Sticky', agentIds: [arjun.id, kavita.id], assignMode: 'sticky' });
  const sItems = await db.callCampaignItem.findMany({ where: { campaignId: S.id } });
  const of = (id) => sItems.filter((i) => i.stickyAgentId === id);
  check('each customer has one caller: owners keep theirs, the rest are spread evenly', sItems.length === 6 && of(arjun.id).length === 3 && of(kavita.id).length === 3 && [0, 1].every((i) => sItems.find((x) => x.leadId === fresh[i].l.id).stickyAgentId === arjun.id), sItems.map((i) => i.stickyAgentId));
  const kLead = of(kavita.id)[0].leadId;
  check('a sticky caller may open their customers, and nobody else’s', (await get(K, `/leads/${kLead}`)).status === 200 && (await get(K, `/leads/${fresh[0].l.id}`)).status === 404, [(await get(K, `/leads/${kLead}`)).status]);
  const k1 = await next(K, S.id);
  check('the caller gets their own customer', of(kavita.id).some((i) => i.id === k1.item.id) && k1.item.mine && !k1.item.standIn, k1.item);
  await post(K, `/call-campaigns/items/${k1.item.id}/dialed`);
  const miss = await outcome(K, k1.item.id, 'not_answered');
  await db.callCampaignItem.update({ where: { id: k1.item.id }, data: { nextAt: new Date(Date.now() - 1000), position: -1 } });
  const others = [];
  for (let i = 0; i < 4; i++) { const x = await next(A, S.id); if (!x.item) { others.push(x.reason); break; } others.push(x.item.id); await outcome(A, x.item.id, 'interested'); }
  check('the retry waits for the same caller, never another one', miss.body.willRetry && !others.includes(k1.item.id) && others.at(-1) === 'others_customers' && (await next(K, S.id)).item.id === k1.item.id, others);
  const due = new Date(Date.now() + 86_400_000).toISOString();
  await outcome(K, k1.item.id, 'interested', { followUpAt: due });
  check('the follow-up stays with the sticky caller', (await db.followUp.findFirst({ where: { leadId: k1.item.leadId, doneAt: null } }))?.userId === kavita.id);
  const S2 = await make({ name: 'Sticky again', agentIds: [arjun.id, kavita.id], assignMode: 'sticky', stickyBy: 'last_caller' });
  const again = await db.callCampaignItem.findMany({ where: { campaignId: S2.id } });
  check('the next campaign gives a customer back to the same caller', again.length === 6 && again.every((i) => i.stickyAgentId === sItems.find((x) => x.leadId === i.leadId).stickyAgentId));
  const away = await next(T, S2.id);
  check('someone who is not a caller gets nothing', away.code === 'NOT_ON_CAMPAIGN', away);
  await patch(M, S2.id, { agentIds: [arjun.id, kavita.id, tarun.id], tempAgentIds: [tarun.id], stickyWaitMin: 5 });
  const early = await next(T, S2.id);
  await db.callCampaign.update({ where: { id: S2.id }, data: { createdAt: new Date(Date.now() - 3_600_000) } });
  const standIn = await next(T, S2.id);
  check('a temporary caller steps in only after a sticky caller was away', early.item === null && early.reason === 'others_customers' && standIn.item?.standIn === true && !standIn.item.mine, [early.reason, standIn.item]);
  check('…sees the customer while the call is open, and no longer', (await get(T, `/leads/${standIn.item.leadId}`)).status === 200 && (await outcome(T, standIn.item.id, 'not_answered')).status === 201 && (await get(T, `/leads/${standIn.item.leadId}`)).status === 404);
  await patch(M, S2.id, { agentIds: [arjun.id, tarun.id] });
  check('when a caller leaves, their customers go to the others and close to them', (await db.callCampaignItem.count({ where: { campaignId: S2.id, stickyAgentId: { not: arjun.id } } })) === 0 && (await next(K, S2.id)).code === 'NOT_ON_CAMPAIGN');
  await patch(M, S.id, { archived: true });
  check('an archived campaign opens nothing any more', (await get(K, `/leads/${kLead}`)).status === 404);

  // ── Shared and temporary ──
  const P = await make({ name: 'Shared', agentIds: [kavita.id, tarun.id], assignMode: 'shared', tempAgentIds: [tarun.id], tempUntil: due });
  const [p1, p2] = await Promise.all([next(K, P.id), next(T, P.id)]);
  check('any free caller takes the next customer, never the same one', p1.item && p2.item && p1.item.id !== p2.item.id, [p1.item?.id, p2.item?.id]);
  check('they see only the customer of their open call', (await get(K, `/leads/${p1.item.leadId}`)).status === 200 && (await get(K, `/leads/${p2.item.leadId}`)).status === 404 && (await get(K, '/leads')).body.filter((l) => l.source === `bulk${stamp}`).length === 1);
  await post(T, `/call-campaigns/items/${p2.item.id}/dialed`);
  await db.callCampaign.update({ where: { id: P.id }, data: { tempUntil: new Date(Date.now() - 1000) } });
  check('after the last day the open call can still be saved, then it is over', (await get(T, `/leads/${p2.item.leadId}`)).status === 404 && (await outcome(T, p2.item.id, 'interested')).status === 201 && (await next(T, P.id)).reason === 'temp_over');
  await post(K, `/call-campaigns/items/${p1.item.id}/skip`);
  const O = await make({ name: 'Own only', agentIds: [kavita.id], assignMode: 'access' });
  check('“own leads only” never opens other people’s leads', (await next(K, O.id)).reason === 'not_your_leads');

  // ── Numbers and bills ──
  const E = await post(M, '/call-campaigns', { name: 'Pasted', agentIds: [kavita.id], assignMode: 'shared' });
  const newNo = number();
  const rows = [{ name: 'Pasted New', mobile: newNo, city: 'Pune' }, { name: 'Whoever', mobile: buyer2.mobile }, { name: 'Bad', mobile: '12' }, { name: 'No', mobile: refusedCalls.mobile }];
  const num = (await post(M, `/call-campaigns/${E.body.id}/numbers`, { rows })).body;
  check('pasted numbers: new ones become leads, known ones are matched, refusals and bad ones are left out', num.added === 2 && num.created === 1 && num.invalid === 1 && num.refused === 1, num);
  check('…the known customer keeps their name, and is called on the lead they have', (await db.customer.findUnique({ where: { id: buyer2.id } })).name === 'Buyer Won' && (await db.callCampaignItem.count({ where: { campaignId: E.body.id, leadId: b2.id } })) === 1);
  check('the same numbers again add nobody', (await post(M, `/call-campaigns/${E.body.id}/numbers`, { rows })).body.added === 0);
  const more = await post(M, `/call-campaigns/${E.body.id}/leads`, { filter, audience: 'both' });
  check('more customers can be added later, without the ones already there', more.body.added === 7, more.body);
  const billed = await customer('Counter Buyer');
  await db.invoice.create({ data: { tenantId: org.id, workspaceId: VASTU, customerId: billed.id, status: 'issued', issuedAt: new Date(), placeOfSupply: '27', customerName: billed.name, totalPaise: 5000, createdById: neha.id } });
  const before = (await get(AD, '/call-campaigns/options')).body.billed;
  const bill = await post(AD, `/call-campaigns/${E.body.id}/billed`);
  check('buyers who only have a bill get a lead and join the list', before >= 1 && bill.body.added >= 1 && (await db.callCampaignItem.count({ where: { campaignId: E.body.id, lead: { customerId: billed.id } } })) === 1, [before, bill.body]);

  // ── Asked not to be called after the list was made ──
  const Q = await make({ name: 'Late no', agentIds: [arjun.id], assignMode: 'shared' });
  const firstUp = await db.callCampaignItem.findFirst({ where: { campaignId: Q.id }, orderBy: { position: 'asc' }, include: { lead: true } });
  await db.customerConsent.create({ data: { tenantId: org.id, customerId: firstUp.lead.customerId, channel: 'call', granted: false, source: 'test' } });
  const q1 = await next(A, Q.id);
  check('a customer who says no later is not called either', q1.item.id !== firstUp.id && (await db.callCampaignItem.findUnique({ where: { id: firstUp.id } })).closedReason === 'no_calls');
  await post(A, `/call-campaigns/items/${q1.item.id}/skip`);

  // ── Automatic cloud calls ──
  const owner = (await call('/platform/v1/auth/login', { method: 'POST', body: { email: 'owner@ubos.local', password: PASSWORD } })).body.accessToken;
  const plat = (path, method = 'GET', body) => call(`/platform/v1${path}`, { token: owner, method, body });
  check('the page says when cloud calling is not connected', (await get(M, '/call-campaigns/options')).body.cloud.ready === false);
  const hook = (await plat('/calling', 'PUT', { authCode: 'bulk-auth-code-1', isActive: true, apiBase: `http://localhost:${PORT}/api` })).body.webhookUrl;
  await plat(`/tenants/${org.id}/calling`, 'PUT', { isEnabled: true, monthlyMinutes: null, numbers: ['01204567890'] });
  check('…and through whom calls go when it is', (await get(M, '/call-campaigns/options')).body.cloud.ready === true);
  const C = await make({ name: 'Cloud', agentIds: [kavita.id], assignMode: 'shared', mode: 'cloud', wrapSec: 5 });
  const c1 = await next(K, C.id);
  check('a cloud campaign tells the screen how to go on by itself', c1.mode === 'cloud' && c1.wrapSec === 5 && c1.hoursOpen === true, [c1.mode, c1.wrapSec]);
  const place = (who, id) => post(who, `/call-campaigns/items/${id}/call`);
  refuse = true;
  const no = await place(K, c1.item.id);
  refuse = false;
  check('when the provider refuses, no outcome is owed', no.status === 502 && (await db.callCampaignItem.findUnique({ where: { id: c1.item.id } })).dialedAt === null, no.body);
  check('nobody else can place that call', (await place(A, c1.item.id)).status === 404);
  const two = await Promise.all([place(K, c1.item.id), place(K, c1.item.id)]);
  const placed = clicks.at(-1);
  check('the caller’s phone is rung, then the customer; two clicks are one call', clicks.length === 1 && placed.calling_party_a === '9876522221' && two.map((r) => r.status).sort().join() === '201,409', two.map((r) => r.body));
  const state = async (id) => (await get(K, `/call-campaigns/items/${id}/call`)).body;
  check('the screen waits for the report', (await state(c1.item.id)).state === 'ringing');
  const ist = (min) => new Date(Date.now() - min * 60_000 + 19_800_000).toISOString().slice(0, 19).replace('T', ' ');
  const report = (c, sid, talk) => call(hook, { method: 'POST', body: { SourceNumber: c.calling_party_a, DestinationNumber: '01204567890', DialWhomNumber: c.calling_party_b, CallDuration: String(talk + 10), TalkDuration: String(talk), Status: talk ? 'ANSWER' : 'NOANSWER', StartTime: ist(0), EndTime: ist(0), CallSid: sid, Direction: 'WEBOBD', campid: String(c.campid) } });
  await report(placed, `bulk.${stamp}.1`, 65);
  const answered = await state(c1.item.id);
  check('an answered call shows its talk time', answered.state === 'answered' && answered.talkSec === 65, answered);
  await outcome(K, c1.item.id, 'interested');
  const calls = await db.call.findMany({ where: { leadId: c1.item.leadId, campaignId: C.id } });
  check('the outcome goes on that call, once, on the caller’s name', calls.length === 1 && calls[0].channel === 'cloud' && calls[0].userId === kavita.id && calls[0].disposition === 'interested', calls.length);
  const c2 = await next(K, C.id);
  await place(K, c2.item.id);
  await report(clicks.at(-1), `bulk.${stamp}.2`, 0);
  check('an unanswered call is reported, and comes back for another try', (await state(c2.item.id)).state === 'unanswered' && (await outcome(K, c2.item.id, 'not_answered')).body.willRetry === true);
  const c3 = await next(K, C.id);
  await patch(M, C.id, { status: 'paused' });
  check('a paused campaign places no call', (await place(K, c3.item.id)).body.code === 'CAMPAIGN_NOT_ACTIVE');

  // ── The customer rings back ──
  await patch(M, S.id, { archived: true });
  const R = await make({ name: 'Ring back', agentIds: [kavita.id], assignMode: 'sticky' });
  const mineNow = await db.callCampaignItem.findFirst({ where: { campaignId: R.id, lead: { ownerId: neha.id } }, include: { lead: { include: { customer: true } } } });
  await call(hook, { method: 'POST', body: { SourceNumber: mineNow.lead.customer.mobile.slice(3), DestinationNumber: '01204567890', DialWhomNumber: '', CallDuration: '9', TalkDuration: '0', Status: 'NOANSWER', StartTime: ist(0), EndTime: ist(0), CallSid: `bulk.${stamp}.3`, Direction: 'IVR' } });
  const back = await db.task.findFirst({ where: { leadId: { in: (await db.lead.findMany({ where: { customerId: mineNow.lead.customerId } })).map((l) => l.id) }, type: 'call', title: { startsWith: 'Call back' } } });
  check('a missed call from the customer becomes a task for their sticky caller', back?.assigneeId === kavita.id, back);

  // ── A manager who sees only a team ──
  const leadRole = await db.role.findFirstOrThrow({ where: { tenantId: org.id, permissions: { some: { scope: 'TEAM', permission: { key: 'crm.campaign.manage' } } } } });
  const lena = await helper('lena@mycompany.local', 'Lena (Team leader)', '+919876522223');
  await db.userRole.updateMany({ where: { userId: lena.id }, data: { roleId: leadRole.id } });
  const LE = await as('lena@mycompany.local');
  const grabs = await Promise.all([patch(LE, S2.id, { agentIds: [lena.id] }), patch(LE, S2.id, { assignMode: 'shared' }), patch(LE, S2.id, { tempAgentIds: [], tempUntil: null })]);
  check('a team leader cannot open another manager’s list to more people', grabs.every((r) => r.status === 403 && r.body.code === 'NOT_YOUR_CAMPAIGN'), grabs.map((r) => r.body));
  check('…but may still pause it', (await patch(LE, S2.id, { status: 'paused' })).status === 200 && (await patch(LE, S2.id, { status: 'active' })).status === 200);

  // ── Report, licence, isolation ──
  const rep = (await get(M, `/call-campaigns/${S2.id}/report`)).body;
  check('the report shows each caller’s customers and who is temporary', rep.assignMode === 'sticky' && rep.callers.find((c) => c.userId === arjun.id).customers === 6 && rep.callers.find((c) => c.userId === tarun.id).temporary === true, rep.callers);
  const abc = { tenant: 'abc', token: await login('admin@abc.local', 'abc') };
  const foreign = await Promise.all([post(abc, `/call-campaigns/${S2.id}/leads`, { filter }), post(abc, `/call-campaigns/${S2.id}/numbers`, { rows: [{ name: 'X', mobile: number() }] }), post(abc, `/call-campaigns/items/${c3.item.id}/call`), post(abc, `/call-campaigns/${S2.id}/billed`)]);
  check('another organization reaches none of it', foreign.every((r) => [403, 404].includes(r.status)), foreign.map((r) => r.status));
  const usage = (await plat('/usage')).body.rows.find((r) => r.tenantId === org.id);
  check('the owner sees how many campaign calls were made', usage.uses.bulkCall >= 3, usage.uses);
  await db.tenantEntitlement.upsert({ where: { tenantId_featureKey: { tenantId: org.id, featureKey: 'svc.bulkcalls' } }, create: { tenantId: org.id, featureKey: 'svc.bulkcalls', enabled: false }, update: { enabled: false } });
  const off = await Promise.all([get(M, '/call-campaigns'), post(K, `/call-campaigns/${C.id}/next`)]);
  check('switched off in the licence: closed for everybody', off.every((r) => r.status === 403), off.map((r) => r.status));
  check('…while normal calls keep working', (await get(M, '/calls')).status === 200);
} catch (e) {
  console.error(e); failures++;
} finally {
  await db.tenantEntitlement.deleteMany({ where: { featureKey: 'svc.bulkcalls', enabled: false } });
  await db.platformCallingAccount.deleteMany({}).catch(() => undefined);
  await db.$disconnect();
  server.close();
}
console.log(failures ? `\n${failures} check(s) failed` : '\nAll bulk calling checks passed');
process.exit(failures ? 1 : 0);
