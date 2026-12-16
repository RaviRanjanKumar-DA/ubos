// End-to-end checks for slice 7.8 (journey analytics): stage paths, time between steps, time in stage, where leads
// drop (lost with reasons, still open, stuck), time to win, weekly cohorts, first contact, touchpoint paths, the
// stage flow, lead lists from a drop-off group, and security: dashboard scope, other organizations, validation,
// no personal data in the report, audit.
// Usage: npm run verify:journeys   (API running, fresh seed, DATABASE_URL set)
// Leads are made through the API, then their history is moved back in time straight in the database (owner role).

import { PrismaClient } from '@prisma/client';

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

const db = new PrismaClient();
const H = 3_600_000, D = 86_400_000;
const T0 = new Date(Date.UTC(2025, 0, 6, 4, 30)); // Mon 6 Jan 2025, 10:00 India time
const at = (h) => new Date(T0.getTime() + h * H);
try {
  const admin = await login('admin@mycompany.local');
  const manager = await login('manager@mycompany.local');
  const rm = await login('arjun');
  const abc = await login('admin@abc.local', 'abc');
  const me = (await call('/api/v1/auth/me', { token: admin })).body;
  const VASTU = Object.fromEntries(me.workspaces.map((w) => [w.name, w.id]))['Vastu Consultation / Audit'];
  const M = { token: manager, workspace: VASTU };
  const stamp = Date.now();
  const tenant = await db.tenant.findUnique({ where: { slug: 'mycompany' } });
  const pipe = await db.pipeline.findFirst({ where: { tenantId: tenant.id, workspaceId: VASTU, name: 'Consultation' }, include: { stages: true } });
  const S = Object.fromEntries(pipe.stages.map((s) => [s.name, s.id]));
  const otherPipe = await db.pipeline.findFirst({ where: { tenantId: tenant.id, workspaceId: VASTU, name: 'Site Audit' }, include: { stages: true } });
  const arjun = await db.user.findFirst({ where: { tenantId: tenant.id, OR: [{ username: 'arjun' }, { email: { startsWith: 'arjun' } }] } });

  // ── Leads with a known history ──
  const plan = {
    a: [['Contacted', 2], ['Interested', 26], ['Won', 74]],
    b: [['Contacted', 4], ['Interested', 28], ['Won', 100]],
    c: [['Contacted', 1], ['Lost', 10, 'Budget issue']],
    d: [['Contacted', 6]],
    e: [],
    f: [['Contacted', 3], ['Interested', 30]],
  };
  const ids = {};
  let n = 0;
  for (const [k, moves] of Object.entries(plan)) {
    const lead = (await call('/api/v1/leads', { ...M, method: 'POST', body: { name: `Journey ${k.toUpperCase()} ${stamp}`, mobile: `95${String(stamp).slice(-6)}${String(++n).padStart(2, '0')}`, email: `journey.${k}.${stamp}@example.com`, customFields: { property_type: 'Home' } } })).body;
    ids[k] = lead.id;
    for (const [stage, , reason] of moves) {
      const r = await call(`/api/v1/leads/${lead.id}/stage`, { ...M, method: 'PATCH', body: { stageId: S[stage], ...(reason ? { lostReason: reason } : {}) } });
      if (r.status !== 200) throw new Error(`move ${k} → ${stage}: ${JSON.stringify(r.body)}`);
    }
    // Move the history back to January 2025.
    await db.lead.update({ where: { id: lead.id }, data: { createdAt: T0, lastActivityAt: at(moves.length ? moves[moves.length - 1][1] : 0) } });
    const acts = await db.leadActivity.findMany({ where: { leadId: lead.id, type: 'stage' }, orderBy: { createdAt: 'asc' } });
    for (let i = 0; i < acts.length; i++) await db.leadActivity.update({ where: { id: acts[i].id }, data: { createdAt: at(moves[i][1]) } });
    await db.leadActivity.updateMany({ where: { leadId: lead.id, type: { not: 'stage' } }, data: { createdAt: T0 } });
    await db.leadTouch.updateMany({ where: { leadId: lead.id }, data: { at: T0 } });
  }
  // A connected call one hour in for a and c (first contact), and lead f belongs to Arjun.
  for (const k of ['a', 'c']) await db.leadActivity.create({ data: { tenantId: tenant.id, workspaceId: VASTU, leadId: ids[k], type: 'call', connected: true, durationSec: 60, createdAt: at(1) } });
  await db.lead.update({ where: { id: ids.f }, data: { ownerId: arjun.id } });

  const Q = `pipelineId=${pipe.id}&from=${T0.toISOString()}&to=${new Date(T0.getTime() + 7 * D).toISOString()}&stuckDays=14`;
  const rep = await call(`/api/v1/journeys?${Q}`, M);
  const r = rep.body;
  check('report: the six leads of that week, two won', rep.status === 200 && r.total === 6 && r.won === 2 && r.pipeline.id === pipe.id, [rep.status, r.total, r.won]);
  const top = r.paths?.[0];
  check('paths: New → Contacted → Interested → Won is the top path (2 leads, all won, typically 3.1 days)',
    top && top.steps.map((s) => r.stageNames[s]).join('>') === 'New>Contacted>Interested>Won' && top.count === 2 && top.winRate === 100 && top.medianDays === 3.1, top);
  const ci = r.transitions.find((t) => r.stageNames[t.from] === 'Contacted' && r.stageNames[t.to] === 'Interested');
  const nc = r.transitions.find((t) => r.stageNames[t.from] === 'New' && r.stageNames[t.to] === 'Contacted');
  check('time between steps: Contacted → Interested 3 leads, typically 24 h; New → Contacted 5 leads, typically 3 h', ci?.count === 3 && ci?.median === 24 && nc?.count === 5 && nc?.median === 3, [ci, nc]);
  const dwNew = r.dwell.find((d) => r.stageNames[d.stageId] === 'New');
  check('time in stage: every lead entered New; those that moved on typically left after 3 h', dwNew?.entered === 6 && dwNew?.median === 3, dwNew);
  const drop = (name) => r.dropoff.find((d) => r.stageNames[d.stageId] === name);
  check('drop-off: Contacted reached 5, 3 moved on, 1 lost (Budget issue), 1 stuck; New has 1 stuck',
    drop('Contacted')?.reached === 5 && drop('Contacted')?.movedOn === 3 && drop('Contacted')?.lost === 1 && drop('Contacted')?.stuck === 1 && drop('Contacted')?.reasons?.[0]?.reason === 'Budget issue' && drop('New')?.stuck === 1 && drop('Interested')?.stuck === 1,
    r.dropoff.map((d) => ({ ...d, stage: r.stageNames[d.stageId] })));
  check('time to win: 2 wins, both in 4–7 days', r.timeToWin.count === 2 && r.timeToWin.buckets.find((b) => b.label === '4–7 days')?.count === 2, r.timeToWin);
  check('cohorts: week of 6 Jan 2025, 6 leads, 2 won within 7 days (33.3%), 1 lost', r.cohorts.length === 1 && r.cohorts[0].week === '2025-01-06' && r.cohorts[0].leads === 6 && r.cohorts[0].won7Pct === 33.3 && r.cohorts[0].lost === 1, r.cohorts);
  check('first contact: typically 1 h (connected calls)', r.firstResponse.count === 2 && r.firstResponse.median === 1, r.firstResponse);
  check('touchpoints: paths include the channel and the call, named for people', r.touchPaths.some((t) => t.steps.includes('call')) && r.touchNames.call === 'Connected call', [r.touchPaths, r.touchNames]);
  const s0 = r.sankey.nodes.find((x) => x.step === 0);
  check('flow: step 1 is New for all 6, then links to the next stages', s0?.count === 6 && r.sankey.links.some((l) => l.step === 0 && l.count === 5), r.sankey);
  const text = JSON.stringify(r);
  check('privacy: the report holds no names, emails, mobiles or lead ids', !text.includes(`Journey A ${stamp}`) && !text.includes('@example.com') && !text.includes(String(stamp).slice(-6)) && !Object.values(ids).some((id) => text.includes(id)));

  // ── Filters, scope, validation, other organizations ──
  const own = (await call(`/api/v1/journeys?${Q}&ownerId=${arjun.id}`, M)).body;
  const rmRep = await call(`/api/v1/journeys?${Q}`, { token: rm, workspace: VASTU });
  check('filters and scope: by owner gives 1 lead; Arjun sees only what his dashboard scope allows', own.total === 1 && (rmRep.status === 403 || rmRep.body.total < 6), [own.total, rmRep.status, rmRep.body.total]);
  const abcRep = await call(`/api/v1/journeys?${Q}`, { token: abc, tenant: 'abc' });
  const noAuth = await call(`/api/v1/journeys?${Q}`, {});
  check('isolation: another organization cannot read this pipeline; signed-out callers are refused', abcRep.status === 403 && [401, 403].includes(noAuth.status), [abcRep.status, abcRep.body, noAuth.status]);
  const bad = await Promise.all([
    call(`/api/v1/journeys?pipelineId=nope`, M),
    call(`/api/v1/journeys?from=2025-02-01&to=2025-01-01&pipelineId=${pipe.id}`, M),
    call(`/api/v1/journeys?from=2020-01-01&to=2025-01-01&pipelineId=${pipe.id}`, M),
    call(`/api/v1/journeys?${Q}&channel=a;drop`, M),
    call(`/api/v1/journeys?${Q}&tenantId=x`, M),
    call(`/api/v1/journeys?${Q.replace('stuckDays=14', 'stuckDays=0')}`, M),
  ]);
  check('validation: bad pipeline id, reversed or over-long range, odd channel, unknown keys and bad stuck days are refused', bad.every((x) => x.status === 400) && bad[1].body.code === 'BAD_RANGE' && bad[2].body.code === 'BAD_RANGE', bad.map((x) => [x.status, x.body.code]));
  const opts = (await call('/api/v1/journeys/options', M)).body;
  const abcOpts = (await call('/api/v1/journeys/options', { token: abc, tenant: 'abc' })).body;
  check('options: pipelines of reachable business lines only; none from other organizations', opts.pipelines.some((p) => p.value === pipe.id) && !abcOpts.pipelines.some((p) => p.value === pipe.id), [opts.pipelines.length, abcOpts.pipelines.length]);

  // ── Lead list from a drop-off group ──
  const mk = await call('/api/v1/journeys/segment-list', { ...M, method: 'POST', body: { pipelineId: pipe.id, from: T0.toISOString(), to: new Date(T0.getTime() + 7 * D).toISOString(), stuckDays: 14, stageId: S.Contacted, kind: 'stuck', name: `Stuck at Contacted ${stamp}` } });
  const members = mk.status === 201 ? await db.leadListMember.findMany({ where: { listId: mk.body.id } }) : [];
  check('lead list: "stuck at Contacted" becomes a static list with exactly that lead', mk.status === 201 && mk.body.added === 1 && members.length === 1 && members[0].leadId === ids.d, [mk.status, mk.body, members.length]);
  const lostList = await call('/api/v1/journeys/segment-list', { ...M, method: 'POST', body: { pipelineId: pipe.id, from: T0.toISOString(), to: new Date(T0.getTime() + 7 * D).toISOString(), stageId: S.Contacted, kind: 'lost', name: `Lost at Contacted ${stamp}` } });
  const otherStage = await call('/api/v1/journeys/segment-list', { ...M, method: 'POST', body: { pipelineId: pipe.id, from: T0.toISOString(), to: new Date(T0.getTime() + 7 * D).toISOString(), stageId: otherPipe.stages[0].id, kind: 'open', name: 'x y' } });
  const empty = await call('/api/v1/journeys/segment-list', { ...M, method: 'POST', body: { pipelineId: pipe.id, from: T0.toISOString(), to: new Date(T0.getTime() + 7 * D).toISOString(), stageId: S.Negotiation, kind: 'open', name: 'x y' } });
  const rmList = await call('/api/v1/journeys/segment-list', { token: rm, workspace: VASTU, method: 'POST', body: { pipelineId: pipe.id, stageId: S.Contacted, kind: 'stuck', name: 'x y' } });
  const abcList = await call('/api/v1/journeys/segment-list', { token: abc, tenant: 'abc', method: 'POST', body: { pipelineId: pipe.id, stageId: S.Contacted, kind: 'stuck', name: 'x y' } });
  check('lead list: lost group works; a stage of another pipeline, an empty group, people without list rights and other organizations are refused',
    lostList.status === 201 && lostList.body.added === 1 && otherStage.body.code === 'STAGE_NOT_IN_PIPELINE' && empty.body.code === 'EMPTY' && rmList.status === 403 && abcList.status === 403,
    [lostList.status, otherStage.body.code, empty.body.code, rmList.status, abcList.status]);
  const audit = JSON.stringify((await call('/api/v1/audit-logs?limit=100', { token: admin })).body);
  check('audit: lists made from journeys are logged', audit.includes('"from":"journeys"') && audit.includes(`Stuck at Contacted ${stamp}`));
} catch (err) {
  console.error(err);
  failures++;
} finally {
  await db.$disconnect();
}
console.log(failures ? `\n${failures} check(s) failed` : '\nAll journey analytics checks passed');
process.exit(failures ? 1 : 0);
