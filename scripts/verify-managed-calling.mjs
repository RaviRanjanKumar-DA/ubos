// End-to-end checks for UBOS Calling: the owner's CallerDesk account given to customers per licence. Only the owner
// sets it up; a customer calls only when switched on; every call report reaches exactly the right organization; limits
// hold; nothing of the owner's account leaks. Also CallerDesk's documented report format on a customer's own account.
// CallerDesk is simulated by a local server.
// Usage: yarn verify:managedcalling   (API running, freshly seeded; run `yarn db:seed` afterwards)
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
const PORT = Number(process.env.VERIFY_CALL_PORT ?? 4598);
const SECRET = 'partner-auth-code-777';
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 400)}` : ''}`);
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
const login = async (identifier, tenant) => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier, password: PASSWORD } })).body.accessToken;

const clicks = [];
let refuse = false, nextCamp = 7001;
const server = createServer((req, res) => {
  const q = new URL(req.url, 'http://x').searchParams;
  res.writeHead(200, { 'Content-Type': 'application/json' });
  if (refuse) return res.end(JSON.stringify({ type: 'error', message: `Low balance on account ${q.get('authcode')}` }));
  const campid = nextCamp++;
  clicks.push({ ...Object.fromEntries(q), campid });
  res.end(JSON.stringify({ type: 'success', message: 'Call initiated', campid }));
});
await new Promise((r) => server.listen(PORT, r));

const my = { tenant: 'mycompany', token: await login('admin@mycompany.local', 'mycompany') };
const rm = { tenant: 'mycompany', token: await login('arjun', 'mycompany') };
const abc = { tenant: 'abc', token: await login('admin@abc.local', 'abc') };
const owner = (await call('/platform/v1/auth/login', { method: 'POST', body: { email: 'owner@ubos.local', password: PASSWORD } })).body.accessToken;
const plat = (path, method = 'GET', body) => call(`/platform/v1${path}`, { token: owner, method, body });
const tenants = (await plat('/tenants')).body;
const idOf = (slug) => (tenants.items ?? tenants).find((t) => t.slug === slug).id;
const MY = idOf('mycompany'), ABC = idOf('abc');
const VASTU = (await call('/api/v1/auth/me', my)).body.workspaces.find((w) => w.name.startsWith('Vastu')).id;
rm.workspace = VASTU;
const ARJUN = (await call('/api/v1/users', my)).body.find((u) => u.email === 'rm@mycompany.local').id;
const lead = (await call('/api/v1/leads', { ...my, workspace: VASTU })).body.find((l) => l.ownerId === ARJUN);
const mobile = (await call(`/api/v1/leads/${lead.id}`, { ...my, workspace: VASTU })).body.mobile.replace(/^\+91/, '');
const dial = (body = {}) => call(`/api/v1/leads/${lead.id}/dial`, { ...rm, method: 'POST', body });
const cloudCalls = async () => (await call(`/api/v1/calls?leadId=${lead.id}&channel=cloud`, rm)).body;
const ist = (minAgo) => new Date(Date.now() - minAgo * 60_000 + 19_800_000).toISOString().slice(0, 19).replace('T', ' ');
const AGENT = '9876511111', DID = '01204567890', DID_ABC = '01244567891';

try {
  // ── Only the owner ──
  const denied = await Promise.all([call('/platform/v1/calling', { token: my.token }), call('/platform/v1/calling', { token: my.token, method: 'PUT', body: { authCode: 'x'.repeat(10), isActive: true } }), call(`/platform/v1/tenants/${MY}/calling`, { token: my.token, method: 'PUT', body: { isEnabled: true, monthlyMinutes: null, numbers: [DID] } }), call('/platform/v1/calling')]);
  check('a customer admin or a stranger cannot read or change the calling account', denied.every((r) => r.status === 401), denied.map((r) => r.status));
  if (process.env.APP_DATABASE_URL) {
    const blocked = ['PlatformCallingAccount', 'ManagedCalling', 'ManagedCallNumber'].every((t) => { try { execFileSync('psql', [process.env.APP_DATABASE_URL, '-c', `SELECT count(*) FROM "${t}"`], { stdio: 'pipe' }); return false; } catch (e) { return /permission denied/.test(String(e.stderr)); } });
    check('the customer side’s database role cannot touch the owner’s calling tables', blocked);
  }

  // ── Set-up ──
  const noCode = await plat('/calling', 'PUT', { isActive: true });
  const saved = await plat('/calling', 'PUT', { authCode: SECRET, isActive: true, apiBase: `http://localhost:${PORT}/api` });
  const hook = saved.body.webhookUrl;
  check('the owner saves the account; the auth code is never returned', noCode.status === 400 && saved.status === 200 && saved.body.configured && /\/public\/v1\/calling\/webhook\/[A-Za-z0-9]{30,}$/.test(hook) && !JSON.stringify(saved.body).includes(SECRET), [noCode.body, saved.body]);
  const off = await dial();
  check('a customer without the switch cannot call through it', off.status === 400 && off.body.code === 'NO_CALLING' && (await call('/api/v1/calls/managed', rm)).body.on === false && clicks.length === 0, off.body);
  const noNumber = await plat(`/tenants/${MY}/calling`, 'PUT', { isEnabled: true, monthlyMinutes: null, numbers: [] });
  const badNumber = await plat(`/tenants/${MY}/calling`, 'PUT', { isEnabled: true, monthlyMinutes: null, numbers: ['12345678&authcode=1'] });
  const on = await plat(`/tenants/${MY}/calling`, 'PUT', { isEnabled: true, monthlyMinutes: 5, numbers: [DID] });
  check('switching on needs a real number', noNumber.status === 400 && badNumber.status === 400 && on.status === 200 && on.body.isEnabled && on.body.numbers[0] === DID, [noNumber.body, badNumber.body, on.body]);
  const taken = await plat(`/tenants/${ABC}/calling`, 'PUT', { isEnabled: true, monthlyMinutes: null, numbers: ['+91 120 456 7890'] });
  check('one number cannot go to two customers, however it is written', taken.status === 409, taken.body);
  await plat(`/tenants/${ABC}/calling`, 'PUT', { isEnabled: true, monthlyMinutes: null, numbers: [DID_ABC] });

  // ── A call from a lead ──
  const d1 = await dial();
  const c1 = clicks[0];
  check('the Call button rings the agent, then the customer, from this customer’s own number', d1.status === 201 && d1.body.provider === 'ubos_calling' && c1?.calling_party_a === AGENT && c1.calling_party_b === mobile && c1.deskphone === DID && c1.authcode === SECRET && !JSON.stringify(d1.body).includes(SECRET), [d1.body, c1]);
  const report = { SourceNumber: AGENT, DestinationNumber: DID, DialWhomNumber: mobile, CallDuration: '150', TalkDuration: '125', Status: 'ANSWER', StartTime: ist(10), EndTime: ist(7), CallSid: '1766.1', Direction: 'WEBOBD', campid: String(c1?.campid) };
  const wrong = await call(hook.slice(0, -1) + (hook.endsWith('a') ? 'b' : 'a'), { method: 'POST', body: report });
  const live = await call(hook, { method: 'POST', body: { SourceNumber: AGENT, DestinationNumber: DID, DialWhomNumber: mobile, Status: 'ANSWER', StartTime: ist(10), CallSid: '1766.1', Direction: 'WEBOBD', campid: report.campid } });
  const before = await cloudCalls();
  check('a wrong webhook address is refused; a “live call” notice is not stored as a call', wrong.status === 404 && live.status === 200 && live.body.stored === 0 && before.length === 0, [wrong.status, live.body, before.length]);
  const r1 = await call(hook, { method: 'POST', body: report });
  const r1b = await call(`${hook}?${new URLSearchParams(report)}`);
  const row = (await cloudCalls())[0];
  check('the call report lands on the lead: outgoing, right person, India time, talk time', r1.body.stored === 1 && row?.direction === 'outbound' && row.userId === ARJUN && row.talkSec === 125 && row.answered && Math.abs(Date.now() - 10 * 60_000 - new Date(row.startedAt).getTime()) < 5000, [r1.body, row]);
  check('the same report again (also as GET) is not a second call', r1b.status === 200 && (await cloudCalls()).length === 1, r1b.body);
  check('the webhook’s answer says nothing about customers', JSON.stringify(Object.keys(r1.body).sort()) === '["ok","received","stored"]', r1.body);

  // ── Without CallerDesk's id ──
  await dial();
  const r2 = await call(hook, { method: 'POST', body: { ...report, CallSid: '1766.2', campid: undefined, TalkDuration: '30' } });
  check('a report without the id is found by the two numbers', r2.body.stored === 1 && (await cloudCalls()).length === 2, r2.body);

  // ── Incoming: by number, never across organizations ──
  const inc = (did, sid, from = '9811100077') => ({ SourceNumber: from, DestinationNumber: did, DialWhomNumber: '', CallDuration: '12', TalkDuration: '0', Status: 'NOANSWER', StartTime: ist(3), EndTime: ist(2), CallSid: sid, Direction: 'IVR' });
  await call(hook, { method: 'POST', body: inc(DID_ABC, '1766.3', mobile) });
  const abcCalls = (await call('/api/v1/calls?view=unmatched&channel=cloud', abc)).body.concat((await call('/api/v1/calls?channel=cloud', abc)).body);
  check('a call to ABC’s number goes to ABC only, even from another company’s customer', abcCalls.some((c) => c.phone?.endsWith(mobile)) && (await cloudCalls()).length === 2, abcCalls);
  const stray = await call(hook, { method: 'POST', body: inc('01140000000', '1766.4') });
  const spoof = await call(hook, { method: 'POST', body: inc('01140000000', '1766.6', DID_ABC) });
  const acc = (await plat('/calling')).body;
  check('a call to a number nobody has is not stored (even when the caller shows a customer’s number), only counted for the owner', stray.body.stored === 0 && spoof.body.stored === 0 && acc.unroutedCount === 2 && acc.lastUnroutedNumber === '01140000000', [stray.body, acc]);

  // ── Minutes ──
  const st = (await call('/api/v1/calls/managed', rm)).body;
  check('the customer sees its numbers and used minutes (3 + 1 started minutes)', st.on && st.usedMinutes === 4 && st.monthlyMinutes === 5 && acc.customers.find((c) => c.tenantId === MY)?.usedMinutes === 4 && !JSON.stringify(st).includes(SECRET), [st, acc.customers]);
  await call(hook, { method: 'POST', body: { ...report, CallSid: '1766.5', TalkDuration: '55' } });
  const n = clicks.length;
  const over = await dial();
  check('at the limit outgoing calls stop before CallerDesk is asked', over.status === 400 && over.body.code === 'MINUTES_USED_UP' && clicks.length === n, over.body);
  await plat(`/tenants/${MY}/calling`, 'PUT', { isEnabled: true, monthlyMinutes: null, numbers: [DID] });

  // ── Refusals do not leak ──
  refuse = true;
  const ref = await dial();
  refuse = false;
  const acc2 = (await plat('/calling')).body;
  check('CallerDesk’s refusal is shown to the owner without the code, and to the customer only in general words', ref.status === 502 && !/balance|partner-auth/i.test(JSON.stringify(ref.body)) && /Low balance/.test(acc2.lastError) && !acc2.lastError.includes(SECRET), [ref.body, acc2.lastError]);

  // ── The customer's own account comes first, with CallerDesk's documented report ──
  await call('/api/v1/integrations/callerdesk/setup', { ...my, method: 'PUT', body: { values: { apiKey: 'own-code-1', callerId: '08069000000', apiBase: `http://localhost:${PORT}/api`, businessLine: '' }, activate: true } });
  const own = await dial();
  const c2 = clicks.at(-1);
  check('a customer’s own CallerDesk account is used before UBOS Calling', own.status === 201 && own.body.provider === 'callerdesk' && c2.authcode === 'own-code-1' && c2.deskphone === '08069000000', [own.body, c2]);
  const ownHook = (await call('/api/v1/integrations/callerdesk/setup', my)).body.webhookUrl;
  const o1 = await call(ownHook, { method: 'POST', body: { ...report, DestinationNumber: '08069000000', CallSid: '1766.9', campid: String(c2.campid), CallRecordingUrl: 'https://callrecords.callerdesk.io/none.mp3' } });
  const o2 = await call(`${ownHook}?${new URLSearchParams({ ...report, DestinationNumber: '08069000000', CallSid: '1766.10', campid: '', TalkDuration: '20' })}`);
  const ownRows = (await cloudCalls()).filter((c) => c.provider === 'callerdesk');
  check('its reports (POST or GET) are outgoing calls on the lead, with the recording', o1.status === 200 && o2.status === 200 && ownRows.length === 2 && ownRows.every((c) => c.direction === 'outbound' && c.userId === ARJUN) && ownRows.some((c) => c.recording === 'link'), [o1.body, o2.body, ownRows]);
  await call('/api/v1/integrations/callerdesk/deactivate', { ...my, method: 'POST' });

  // ── Off again ──
  await plat(`/tenants/${ABC}/calling`, 'PUT', { isEnabled: false, monthlyMinutes: null, numbers: [DID_ABC] });
  const offCall = await call(hook, { method: 'POST', body: inc(DID_ABC, '1766.11') });
  check('switched off, new calls to its number are no longer stored', offCall.body.stored === 0, offCall.body);
  await plat(`/tenants/${MY}/modules`, 'PUT', { modules: ['sales', 'hr'] });
  const noModule = await dial();
  check('without the calling module the switch gives nothing', noModule.status === 403, noModule.body);
  await plat(`/tenants/${MY}/modules`, 'PUT', { modules: null });
  const renewed = await plat('/calling/new-webhook', 'POST');
  check('a new webhook address stops the old one', renewed.body.webhookUrl !== hook && (await call(hook, { method: 'POST', body: report })).status === 404, renewed.status);
  await plat('/calling', 'PUT', { isActive: false });
  check('with the account off nobody is offered UBOS Calling', (await call('/api/v1/calls/managed', rm)).body.on === false);
} finally { server.close(); }
console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll managed calling checks passed');
process.exit(failures ? 1 : 0);
