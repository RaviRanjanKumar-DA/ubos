// End-to-end checks for slice 7.6 (predictive dialer): provider settings (admins only, key never returned, https rules),
// predictive campaign rules (hours 9–9, pacing and abandon limits), Start/Pause and who may take calls, lines placed per
// waiting caller, leads only within the callers' reach, consent, signed provider events (bad / old / foreign signatures),
// connect to the longest-waiting caller, abandoned calls when nobody is free (and the pacing falling back to one line),
// the outcome on the usual campaign screen with the call counted once, provider failures, stale screens paused, the
// managers' live view, isolation between organizations and audit. The provider is a local stand-in on :4592.
// Usage: yarn verify:dialer   (API with DIALER_TICK_MS=1000, DIALER_ANY_HOUR=true; fresh seed; DATABASE_URL set)

import { createServer } from 'node:http';
import { createHmac } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
const KEY = 'dialer-test-key-000000000000-7c6';
const db = new PrismaClient();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 500)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body, headers = {}, raw } = {}) {
  const h = { 'Content-Type': 'application/json', ...headers };
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  if (workspace) h['X-Workspace'] = workspace;
  const res = await fetch(path.startsWith('http') ? path : API + path, { method, headers: h, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}
const login = async (id, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier: id, password: PASSWORD } })).body.accessToken;
const sign = (key, body, t = Math.floor(Date.now() / 1000)) => `t=${t},v1=${createHmac('sha256', key).update(`${t}.${body}`).digest('hex')}`;
const sigOk = (key, body, header) => { const m = /^t=(\d+),v1=([0-9a-f]+)$/.exec(header ?? ''); return !!m && createHmac('sha256', key).update(`${m[1]}.${body}`).digest('hex') === m[2]; };
async function until(fn, ms = 8000) { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(250); } return v; }

// ── Provider stand-in ──
const rung = [];
let failMode = false;
const server = createServer(async (req, res) => {
  let raw = ''; for await (const c of req) raw += c;
  if (req.url !== '/calls') { res.writeHead(404); return res.end(); }
  rung.push({ auth: req.headers.authorization, sig: req.headers['x-ubos-signature'], raw, json: JSON.parse(raw) });
  if (failMode) { res.writeHead(503); return res.end('down'); }
  res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ id: `prov-${rung.length}` }));
});
await new Promise((r) => server.listen(4592, r));
const event = (to, payload, { key = KEY, t } = {}) => {
  const raw = JSON.stringify(payload);
  return call(to, { tenant: null, method: 'POST', raw, headers: { 'X-UBOS-Signature': sign(key, raw, t) } });
};
const eventUrl = (r) => r.json.eventUrl.replace(/^https?:\/\/[^/]+/, '');

const admin = await login('admin@mycompany.local');
const manager = await login('manager@mycompany.local');
const rm = await login('arjun');
const abc = await login('admin@abc.local', 'abc');
const me = (await call('/api/v1/auth/me', { token: admin })).body;
const VASTU = Object.fromEntries(me.workspaces.map((w) => [w.name, w.id]))['Vastu Consultation / Audit'];
const users = (await call('/api/v1/users', { token: admin })).body;
const ARJUN = users.find((u) => u.email === 'rm@mycompany.local').id;
const NEHA = users.find((u) => u.email === 'manager@mycompany.local').id;
const post = (path, token, body, method = 'POST') => call(path, { token, workspace: VASTU, method, body: body ?? {} });
const get = (path, token) => call(path, { token, workspace: VASTU });
const dialerMe = async (token) => (await get('/api/v1/dialer/me', token)).body;

// Leads for the list: Arjun's own, plus Neha's (Arjun may not work those).
const mine = [];
for (let i = 0; i < 6; i++) mine.push((await post('/api/v1/leads', admin, { name: `Dialer Lead ${i + 1}`, mobile: `9831${String(100000 + i)}`, ownerId: ARJUN, customFields: { property_type: 'Home' } })).body.id);
const nehas = [];
for (let i = 0; i < 2; i++) nehas.push((await post('/api/v1/leads', admin, { name: `Dialer Neha ${i + 1}`, mobile: `9832${String(100000 + i)}`, ownerId: NEHA, customFields: { property_type: 'Home' } })).body.id);
// One of Arjun's leads said no to calls.
const noCall = await db.lead.findUnique({ where: { id: mine[5] }, select: { customerId: true } });
const consent = await post(`/api/v1/privacy/customers/${noCall.customerId}/consents`, admin, { channel: 'call', granted: false });
check('a customer can withdraw consent to calls', consent.status === 201 || consent.status === 200, consent.body);

// ── Provider settings ──
check('callers and managers cannot see the dialer provider', (await get('/api/v1/dialer/settings', rm)).status === 403 && (await get('/api/v1/dialer/settings', manager)).status === 403);
const shortKey = await post('/api/v1/dialer/settings', admin, { url: 'http://localhost:4592/calls', key: 'short', isEnabled: true }, 'PUT');
const badUrl = await post('/api/v1/dialer/settings', admin, { url: 'not a url', key: KEY, isEnabled: true }, 'PUT');
const extra = await post('/api/v1/dialer/settings', admin, { url: 'http://localhost:4592/calls', key: KEY, isEnabled: true, tenantId: 'x' }, 'PUT');
check('a short key, a bad URL and unknown fields are refused', shortKey.status === 400 && badUrl.status === 400 && extra.status === 400, [shortKey.status, badUrl.status, extra.status]);
const saved = await post('/api/v1/dialer/settings', admin, { url: 'http://localhost:4592/calls', key: KEY, fromNumber: '+918000000000', isEnabled: true }, 'PUT');
check('an admin saves the provider; the key is never sent back', saved.status === 200 && saved.body.hasKey === true && !JSON.stringify(saved.body).includes(KEY), saved.body);
const stored = await db.dialerSetting.findFirst({ where: { tenantId: (await db.tenant.findUnique({ where: { slug: 'mycompany' } })).id } });
check('the key is stored encrypted', stored && stored.keyEnc && !stored.keyEnc.includes(KEY));
const abcSet = (await call('/api/v1/dialer/settings', { tenant: 'abc', token: abc })).body;
check('another organization does not see this provider', abcSet.url === null && abcSet.hasKey === false, abcSet);

// ── Predictive campaigns ──
const mk = (extra) => post('/api/v1/call-campaigns', manager, { name: `Predictive ${Date.now().toString(36)}`, filter: { owners: [ARJUN, NEHA] }, agentIds: [ARJUN, NEHA], maxAttempts: 3, retryAfterMin: 60, mode: 'predictive', ...extra });
const early = await mk({ callFrom: 7, callTo: 12 });
const late = await mk({ callFrom: 10, callTo: 23 });
const fast = await mk({ pacing: 5 });
const loose = await mk({ maxAbandonPct: 20 });
check('calling hours outside 9 AM–9 PM, pacing above 3 and a loose abandon limit are refused', [early, late, fast, loose].every((r) => r.status === 400), [early.status, late.status, fast.status, loose.status]);
const created = await mk({ pacing: 2, callFrom: 9, callTo: 21 });
const C = created.body.id;
check('a manager creates a predictive campaign', created.status === 201 && created.body.leads >= 8, created.body);
const preview = (await post('/api/v1/call-campaigns', manager, { name: 'Preview list', filter: { owners: [ARJUN] }, agentIds: [ARJUN] })).body.id;
const listed = (await get('/api/v1/call-campaigns', rm)).body.find((c) => c.id === C);
check('the list shows the mode and calling hours', listed?.mode === 'predictive' && listed.callFrom === 9 && listed.callTo === 21 && listed.pacing === 2, listed);
const nx = (await post(`/api/v1/call-campaigns/${C}/next`, rm)).body;
check('a predictive campaign hands out no lead to pick: callers wait for answered calls', nx.item === null && nx.reason === 'predictive', nx);
check('hours can be changed only inside 9 AM–9 PM', (await post(`/api/v1/call-campaigns/${C}`, manager, { callTo: 22 }, 'PATCH')).status === 400);

// ── Start ──
check('someone not on the campaign cannot start', (await post(`/api/v1/call-campaigns/${C}/dialer/start`, admin)).body.code === 'NOT_ON_CAMPAIGN');
check('Start is only for predictive campaigns', (await post(`/api/v1/call-campaigns/${preview}/dialer/start`, rm)).body.code === 'NOT_PREDICTIVE');
check('another organization cannot start this campaign', (await call(`/api/v1/call-campaigns/${C}/dialer/start`, { tenant: 'abc', token: abc, method: 'POST', body: {} })).status === 404);
const nehaStart = await post(`/api/v1/call-campaigns/${C}/dialer/start`, manager);
check('a caller with no mobile number cannot start (answered calls ring that number)', nehaStart.body.code === 'NO_MOBILE', nehaStart.body);
const started = await post(`/api/v1/call-campaigns/${C}/dialer/start`, rm);
check('a caller presses Start and waits', started.status === 200 && started.body.status === 'ready', started.body);
const started2 = await post(`/api/v1/call-campaigns/${C}/dialer/start`, rm);
check('pressing Start again is harmless', started2.status === 200);

// ── Lines placed ──
const first = await until(() => rung.length >= 2 && rung);
await sleep(2500);
check('pacing 2 rings two lines for one waiting caller, no more', rung.length === 2, rung.length);
check('each call is signed with the organization key', rung.every((r) => r.auth === `Bearer ${KEY}` && sigOk(KEY, r.raw, r.sig)), rung.map((r) => r.sig));
const ringLeads = await db.dialerAttempt.findMany({ where: { id: { in: rung.map((r) => r.json.attemptId) } }, select: { leadId: true, phone: true, providerCallId: true } });
check('only leads the waiting caller may work on are rung', ringLeads.every((a) => mine.includes(a.leadId)), ringLeads);
check('the customer number, caller ID and ring time go to the provider', rung.every((r) => /^\+?\d{10,13}$/.test(r.json.to) && r.json.from === '+918000000000' && r.json.ringSec === 25), rung.map((r) => r.json));
check('the provider call id is stored', ringLeads.every((a) => a.providerCallId?.startsWith('prov-')));
check('the consent-withdrawn lead is never rung', !ringLeads.some((a) => a.leadId === mine[5]));
const [r1, r2] = first;

// ── Event security ──
const raw = JSON.stringify({ event: 'answered' });
check('an unsigned event is refused', (await call(eventUrl(r1), { tenant: null, method: 'POST', raw })).status === 401);
check('an event signed with another key is refused', (await event(eventUrl(r1), { event: 'answered' }, { key: 'wrong-key-wrong-key-wrong' })).status === 401);
check('an old (replayed) event is refused', (await event(eventUrl(r1), { event: 'answered' }, { t: Math.floor(Date.now() / 1000) - 600 })).status === 401);
check('a tampered body is refused', (await call(eventUrl(r1), { tenant: null, method: 'POST', raw: JSON.stringify({ event: 'ended', status: 'busy' }), headers: { 'X-UBOS-Signature': sign(KEY, raw) } })).status === 401);
check('another organization cannot report on this call', (await event(eventUrl(r1).replace('/mycompany/', '/abc/'), { event: 'answered' })).status === 404);
check('an unknown call is not found', (await event('/public/dialer/mycompany/00000000-0000-4000-8000-000000000000', { event: 'answered' })).status === 404);
check('a malformed event is refused', (await event(eventUrl(r1), { event: 'transfer' })).status === 400);

// ── Answered: connect ──
const ans = await event(eventUrl(r1), { event: 'answered' });
check('an answered call is connected to the waiting caller', ans.status === 200 && ans.body.action === 'connect' && ans.body.to === '+919876511111' && ans.body.agentName?.startsWith('Arjun'), ans.body);
const dup = await event(eventUrl(r1), { event: 'answered' });
check('a repeated answered event connects nobody twice', dup.body.action === 'hangup' && !dup.body.message, dup.body);
check('the caller is now on the call', (await dialerMe(rm)).status === 'on_call');
const a1 = await db.dialerAttempt.findUnique({ where: { id: r1.json.attemptId } });
const open1 = (await post(`/api/v1/call-campaigns/${C}/next`, rm)).body;
check('the answered lead opens for the caller with the outcome form', open1.item?.leadId === a1.leadId && open1.item.dialed === true && open1.dispositions?.length > 0, open1);
const otherCamp = await post(`/api/v1/call-campaigns/${preview}/next`, rm);
check('the caller cannot jump to another list before saving the outcome', otherCamp.body.code === 'OUTCOME_REQUIRED', otherCamp.body);

// ── Answered with nobody free: abandoned ──
const ans2 = await event(eventUrl(r2), { event: 'answered' });
check('an answer with no caller free is hung up politely', ans2.body.action === 'hangup' && /busy/.test(ans2.body.message ?? ''), ans2.body);
const a2 = await db.dialerAttempt.findUnique({ where: { id: r2.json.attemptId } });
const i2 = await db.callCampaignItem.findUnique({ where: { id: a2.itemId } });
check('it counts as abandoned and the lead comes back within 30 minutes without losing a try', a2.status === 'abandoned' && i2.status === 'pending' && i2.attempts === 0 && i2.nextAt.getTime() - Date.now() <= 30 * 60_000 + 5000, [a2.status, i2.status, i2.attempts]);

// ── Manager live view ──
const live = await get(`/api/v1/call-campaigns/${C}/dialer`, manager);
check('the manager sees the live dialer with the abandon rate', live.status === 200 && live.body.today.answered === 2 && live.body.today.abandoned === 1 && live.body.today.abandonPct === 50 && live.body.agents.some((a) => a.status === 'on_call'), live.body);
check('over the abandon limit the dialer drops to one line per caller', live.body.safe === false && live.body.linesPerCaller === 1, live.body);
check('a caller cannot open the live view', (await get(`/api/v1/call-campaigns/${C}/dialer`, rm)).status === 403);
check('another organization cannot open the live view', (await call(`/api/v1/call-campaigns/${C}/dialer`, { tenant: 'abc', token: abc })).status === 404);
const modeSwap = await post(`/api/v1/call-campaigns/${C}`, manager, { mode: 'preview' }, 'PATCH');
check('the mode cannot change while a call is open', modeSwap.body.code === 'CALLS_OPEN', modeSwap.body);

// ── Ended + outcome ──
const end1 = await event(eventUrl(r1), { event: 'ended', status: 'completed', talkSec: 95 });
check('the provider reports the end of the call', end1.status === 200 && end1.body.ok === true, end1.body);
check('the caller moves to saving the outcome', (await dialerMe(rm)).status === 'wrap');
const saved1 = await post(`/api/v1/call-campaigns/items/${open1.item.id}/outcome`, rm, { disposition: open1.dispositions.find((d) => d.connected)?.value ?? open1.dispositions[0].value, remark: 'Interested', durationSec: 95 });
check('the outcome is saved on the usual campaign screen', saved1.status === 201 || saved1.status === 200, saved1.body);
const calls = await db.call.findMany({ where: { leadId: a1.leadId } });
check('the dialer call is counted once, with talk time and the outcome', calls.length === 1 && calls[0].talkSec === 95 && calls[0].provider === 'dialer' && !!calls[0].disposition, calls.map((c) => [c.provider, c.talkSec, c.disposition]));
const back = await dialerMe(rm);
check('after the outcome the caller waits for the next call', back.status === 'ready', back);

// ── More results ──
const third = await until(() => rung.length >= 3 && rung[2]);
check('with the abandon limit reached only one line rings', rung.length === 3, rung.length);
const end3 = await event(eventUrl(third), { event: 'ended', status: 'no_answer' });
const a3 = await db.dialerAttempt.findUnique({ where: { id: third.json.attemptId } });
const i3 = await db.callCampaignItem.findUnique({ where: { id: a3.itemId } });
check('no answer uses a try and schedules the retry', end3.status === 200 && a3.status === 'no_answer' && i3.status === 'pending' && i3.attempts === 1 && i3.nextAt > new Date(Date.now() + 50 * 60_000), [a3.status, i3.status, i3.attempts]);
const repeat = await event(eventUrl(third), { event: 'ended', status: 'busy' });
check('a repeated end is ignored', repeat.body.duplicate === true && (await db.callCampaignItem.findUnique({ where: { id: a3.itemId } })).attempts === 1);

failMode = true;
const fourth = await until(() => rung.length >= 4 && rung[3]);
await sleep(800);
const a4 = fourth && await db.dialerAttempt.findUnique({ where: { id: fourth.json.attemptId } });
const i4 = a4 && await db.callCampaignItem.findUnique({ where: { id: a4.itemId } });
check('when the provider fails, the attempt fails and the lead goes back in the queue', a4?.status === 'failed' && i4?.status === 'pending', [a4?.status, i4?.status]);
failMode = false;

// ── Pause, stale screens ──
const paused = await post('/api/v1/dialer/pause', rm);
check('a caller can pause', paused.body.paused === true && (await dialerMe(rm)).status === 'paused');
await sleep(1500); // a round that chose its lead just before the pause may still ring it; count only what comes after
await db.dialerAttempt.updateMany({ where: { campaignId: C, status: 'dialing' }, data: { status: 'failed', endedAt: new Date() } });
const before = rung.length;
await sleep(3000);
check('nothing rings while nobody is waiting', rung.length === before, rung.length - before);
await post(`/api/v1/call-campaigns/${C}/dialer/start`, rm);
await db.dialerAgent.updateMany({ where: { agentId: ARJUN }, data: { seenAt: new Date(Date.now() - 120_000) } });
const stale = await until(async () => (await db.dialerAgent.findFirst({ where: { agentId: ARJUN } })).status === 'paused', 5000);
check('a caller whose screen stopped checking in is paused', !!stale);

// ── Neha joins: longest-waiting caller first ──
await db.user.update({ where: { id: NEHA }, data: { mobile: '+919876522222' } });
const st1 = await post(`/api/v1/call-campaigns/${C}/dialer/start`, manager);
await sleep(300);
await post(`/api/v1/call-campaigns/${C}/dialer/start`, rm);
const fifth = await until(() => rung.slice(before).find((r) => r) ?? null);
const ans5 = fifth && await event(eventUrl(fifth), { event: 'answered' });
check('with two callers waiting the one waiting longest gets the call', st1.status === 200 && ans5?.body.action === 'connect' && ans5.body.agentName?.startsWith('Neha'), ans5?.body);
const a5 = await db.dialerAttempt.findUnique({ where: { id: fifth.json.attemptId } });
const leadsOk = await db.lead.findMany({ where: { id: { in: (await db.dialerAttempt.findMany({ where: { campaignId: C } })).map((a) => a.leadId) } }, select: { ownerId: true } });
check('leads rung while Neha waits stay within the callers’ reach', leadsOk.every((l) => l.ownerId === ARJUN || l.ownerId === NEHA) && !!a5);
await post('/api/v1/dialer/pause', rm);
await event(eventUrl(fifth), { event: 'ended', status: 'completed', talkSec: 10 });

// ── Audit ──
const audit = await db.auditLog.findMany({ where: { action: { in: ['dialer.settings_saved', 'dialer.started'] } } });
check('provider changes and starts are in the audit log, without the key', audit.some((a) => a.action === 'dialer.settings_saved') && audit.some((a) => a.action === 'dialer.started') && !JSON.stringify(audit, (k, v) => (typeof v === 'bigint' ? String(v) : v)).includes(KEY));

// Leave the dialer quiet for later scripts.
await db.dialerAgent.updateMany({ data: { status: 'paused' } });
await db.dialerSetting.updateMany({ data: { isEnabled: false } });
server.close();
await db.$disconnect();
console.log(failures ? `\n${failures} check(s) failed` : '\nAll dialer checks passed');
process.exit(failures ? 1 : 0);
