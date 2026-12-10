// End-to-end checks for slice 5.9 (IVR and call routing): IVR numbers (validation, archive), the routing address the
// provider calls (menu, wrong key, closed hours, holiday, owner first, round robin, ring all, people paused, a named
// person, voicemail, nobody free, Exotel shape), the IVR report, missed-call and voicemail call-back tasks from the
// CallerDesk webhook, voicemail drop through the provider address, permissions, isolation, audit.
// Usage: npm run verify:ivr   (API freshly seeded; port 4597 free for the provider stand-in)

import { createServer } from 'node:http';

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
  const res = await fetch(path.startsWith('http') ? path : API + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}
const login = async (id, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier: id, password: PASSWORD } })).body.accessToken;

// ── Provider stand-in (voicemail drop) ──
const drops = [];
const server = createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/vm') { drops.push(Object.fromEntries(u.searchParams)); res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end('{"type":"success"}'); }
  res.writeHead(404); res.end();
});
await new Promise((r) => server.listen(4597, r));
const LOCAL = 'http://localhost:4597';

const admin = await login('admin@mycompany.local');
const rm = await login('arjun');
const abc = await login('admin@abc.local', 'abc');
const me = (await call('/api/v1/auth/me', { token: admin })).body;
const ws = Object.fromEntries(me.workspaces.map((w) => [w.name, w.id]));
const VASTU = ws['Vastu Consultation / Audit'];
const A = { token: admin };
const users = (await call('/api/v1/users', A)).body;
const id = (email) => users.find((u) => u.email === email).id;
const ADMIN = id('admin@mycompany.local'), ARJUN = id('rm@mycompany.local'), NEHA = id('manager@mycompany.local'), SIMRAN = id('rm2@mycompany.local');
const vastuLeads = (await call('/api/v1/leads', { ...A, workspace: VASTU })).body;
const arjunLead = vastuLeads.find((l) => l.ownerId === ARJUN);
const arjunMobile = (await call(`/api/v1/leads/${arjunLead.id}`, { ...A, workspace: VASTU })).body.mobile;

// India-time today, for closed-hours and holiday checks.
const ist = new Date(Date.now() + 330 * 60_000);
const TODAY = ist.toISOString().slice(0, 10), DOW = ist.getUTCDay();
const base = { name: 'Main number', number: '08047180000', provider: 'callerdesk', workspaceId: VASTU, greeting: 'Press 1 for sales', afterHoursText: 'We are closed', hours: [], holidays: [], menu: [], strategy: 'owner_first', ringSeconds: 20, afterHoursAction: 'voicemail', isActive: true };

try {
  // Team members need mobiles to be rung.
  await call(`/api/v1/users/${ADMIN}`, { ...A, method: 'PATCH', body: { mobile: '+919876522222' } });
  await call(`/api/v1/users/${NEHA}`, { ...A, method: 'PATCH', body: { mobile: '+919876533333' } });

  // ── Settings ──
  const dup = await call('/api/v1/ivr', { ...A, method: 'POST', body: { ...base, menu: [{ digit: '1', label: 'Sales', action: 'queue', workspaceId: VASTU }, { digit: '1', label: 'Support', action: 'queue', workspaceId: VASTU }] } });
  const badHours = await call('/api/v1/ivr', { ...A, method: 'POST', body: { ...base, hours: [{ day: 1, open: '19:00', close: '09:00' }] } });
  const noMobile = await call('/api/v1/ivr', { ...A, method: 'POST', body: { ...base, menu: [{ digit: '1', label: 'Simran', action: 'person', userId: SIMRAN }] } });
  check('IVR checks: a key used twice, closing before opening, a person without a mobile', dup.status === 400 && /twice/.test(dup.body.message) && badHours.status === 400 && noMobile.status === 400 && /mobile/.test(noMobile.body.message), [dup.body, badHours.body, noMobile.body]);
  const created = await call('/api/v1/ivr', { ...A, method: 'POST', body: base });
  const ivr = created.body;
  const route = ivr.routingUrl;
  check('an IVR number is created with a private routing address', created.status === 201 && /\/ivr\/v1\/mycompany\/[A-Za-z0-9]{12,}$/.test(route ?? ''), created.body);
  const R = (q = {}, opts = {}) => call(`${route}?${new URLSearchParams(q)}`, { tenant: null, ...opts });
  const save = (patch) => call(`/api/v1/ivr/${ivr.id}`, { ...A, method: 'PATCH', body: { ...base, ...patch } });

  // ── Routing without a menu ──
  const own = await R({ From: arjunMobile, CallSid: 'S1' });
  check('a known caller rings their lead’s owner first, then up to two others', own.status === 200 && own.body.action === 'connect' && own.body.numbers[0] === '+919876511111' && own.body.numbers.length === 3 && own.body.ringSeconds === 20 && own.body.thenVoicemail === true, own.body);
  const post = await call(route, { tenant: null, method: 'POST', body: { CallFrom: arjunMobile, CallSid: 'S1b' } });
  check('the provider may also POST (CallFrom)', post.status === 200 && post.body.numbers?.[0] === '+919876511111', post.body);
  await save({ strategy: 'round_robin' });
  const r1 = await R({ From: '9800000001' }), r2 = await R({ From: '9800000002' }), r3 = await R({ From: '9800000003' });
  check('round robin starts with the next person on each call', [r1, r2, r3].every((r) => r.body.action === 'connect') && new Set([r1.body.numbers[0], r2.body.numbers[0], r3.body.numbers[0]]).size === 3, [r1.body.numbers, r2.body.numbers, r3.body.numbers]);
  await save({ strategy: 'ring_all' });
  const all = await R({ From: '9800000004' });
  check('ring all rings everyone free at once', all.body.ringAll === true && all.body.numbers.length === 3, all.body);
  await call(`/api/v1/users/${ARJUN}/accepting-leads`, { ...A, method: 'PUT', body: { accepting: false } });
  await save({ strategy: 'owner_first' });
  const paused = await R({ From: arjunMobile });
  check('someone who paused new leads is skipped (even as the owner)', paused.body.action === 'connect' && !paused.body.numbers.includes('+919876511111') && paused.body.numbers.length === 2, paused.body);
  await call(`/api/v1/users/${ADMIN}/accepting-leads`, { ...A, method: 'PUT', body: { accepting: false } });
  await call(`/api/v1/users/${NEHA}/accepting-leads`, { ...A, method: 'PUT', body: { accepting: false } });
  const none = await R({ From: '9800000005' });
  check('nobody free → take a voicemail', none.body.action === 'voicemail' && none.body.record === true, none.body);
  for (const u of [ARJUN, ADMIN, NEHA]) await call(`/api/v1/users/${u}/accepting-leads`, { ...A, method: 'PUT', body: { accepting: true } });

  // ── Menu ──
  const menu = [{ digit: '1', label: 'Sales', action: 'queue', workspaceId: VASTU }, { digit: '2', label: 'Neha', action: 'person', userId: NEHA }, { digit: '9', label: 'Leave a message', action: 'voicemail' }];
  await save({ menu });
  const m0 = await R({ From: '9800000006' });
  check('with a menu, the first ask plays the greeting and the options', m0.body.action === 'menu' && m0.body.say === 'Press 1 for sales' && m0.body.options.length === 3, m0.body);
  const m1 = await R({ From: arjunMobile, digits: '1' });
  const m2 = await R({ From: '9800000006', Digits: '"2"' });
  const m9 = await R({ From: '9800000006', digits: '9' });
  const m7 = await R({ From: '9800000006', digits: '7' });
  check('key 1 → the team (owner first), key 2 → only that person, key 9 → voicemail, a wrong key → the menu again', m1.body.numbers?.[0] === '+919876511111' && m2.body.action === 'connect' && m2.body.numbers.length === 1 && m2.body.numbers[0] === '+919876533333' && m9.body.action === 'voicemail' && m7.body.action === 'menu' && /not an option/.test(m7.body.say), [m1.body, m2.body, m9.body, m7.body]);
  const ex = await R({ From: '9800000006', digits: '2', format: 'exotel' });
  const exVm = await R({ From: '9800000006', digits: '9', format: 'exotel' });
  check('Exotel’s Connect applet gets its own shape', ex.body.destination?.numbers?.[0] === '+919876533333' && ex.body.max_ringing_duration === 20 && ex.body.record === true && Array.isArray(exVm.body.destination?.numbers) && exVm.body.destination.numbers.length === 0, [ex.body, exVm.body]);

  // ── Hours and holidays ──
  await save({ menu, hours: [{ day: (DOW + 1) % 7, open: '00:00', close: '23:59' }] });
  const closed = await R({ From: '9800000007' });
  await save({ menu, hours: [], holidays: [TODAY], afterHoursAction: 'hangup' });
  const holiday = await R({ From: '9800000007' });
  check('outside business hours → voicemail; on a holiday with “hang up” → message and hang up', closed.body.action === 'voicemail' && closed.body.say === 'We are closed' && holiday.body.action === 'hangup' && holiday.body.record === false, [closed.body, holiday.body]);
  await save({ menu, holidays: [] });

  // ── Report ──
  const rep = (await call('/api/v1/ivr/report?days=7', A)).body;
  const num = rep.numbers?.find((n) => n.id === ivr.id);
  check('the IVR report counts calls per option, after hours and to voicemail (menu prompts not counted)', num && num.calls === 15 && num.afterHours === 2 && num.toVoicemail === 4 && num.byOption.find((o) => o.label === 'Neha')?.count === 2, num);

  // ── Missed calls and voicemails from the provider ──
  await call('/api/v1/integrations/callerdesk/setup', { ...A, method: 'PUT', body: { values: { apiKey: 'cd-auth-1', callerId: '08069000000', apiBase: `${LOCAL}/api`, businessLine: '', voicemailDropUrl: `${LOCAL}/vm?to={to}&audio={audio}&from={callerid}&key={key}`, voicemailAudio: `${LOCAL}/sorry.mp3` }, activate: true } });
  const hook = (await call('/api/v1/integrations/callerdesk/setup', A)).body.webhookUrl;
  const miss = await call(hook, { tenant: null, method: 'POST', body: { call_id: 'IVR-1', customer_number: arjunMobile, agent_number: '9876511111', call_type: 'inbound', talk_duration: '0', call_status: 'NOANSWER' } });
  const vm = await call(hook, { tenant: null, method: 'POST', body: { call_id: 'IVR-2', customer_number: arjunMobile, call_type: 'inbound', talk_duration: '0', call_status: 'VOICEMAIL' } });
  const tasks = (await call(`/api/v1/tasks?leadId=${arjunLead.id}&status=open`, { token: rm, workspace: VASTU })).body.filter((t) => /^Call back/.test(t.title));
  const cloud = (await call(`/api/v1/calls?leadId=${arjunLead.id}&channel=cloud`, { token: rm, workspace: VASTU })).body;
  check('a missed call makes one call-back task for the owner (a voicemail right after does not add a second)', miss.body.results?.[0]?.status === 'created' && vm.body.results?.[0]?.status === 'created' && tasks.length === 1 && /missed call/.test(tasks[0].title) && tasks[0].assigneeId === ARJUN, [miss.body, vm.body, tasks]);
  check('the voicemail is marked on the call log', cloud.some((c) => c.isVoicemail === true) && cloud.filter((c) => c.isVoicemail).length === 1, cloud.map((c) => [c.direction, c.isVoicemail]));

  // ── Voicemail drop ──
  await call(hook, { tenant: null, method: 'POST', body: { call_id: 'IVR-3', customer_number: arjunMobile, agent_number: '9876511111', call_type: 'outbound', talk_duration: '0', call_status: 'NOANSWER' } });
  await call(hook, { tenant: null, method: 'POST', body: { call_id: 'IVR-4', customer_number: arjunMobile, agent_number: '9876511111', call_type: 'outbound', talk_duration: '00:01:00', call_status: 'ANSWER' } });
  const after = (await call(`/api/v1/calls?leadId=${arjunLead.id}&channel=cloud`, { token: rm, workspace: VASTU })).body;
  const unanswered = after.find((c) => c.direction === 'outbound' && !c.answered);
  const answered = after.find((c) => c.direction === 'outbound' && c.answered);
  const d1 = await call(`/api/v1/calls/${unanswered?.id}/voicemail-drop`, { token: rm, workspace: VASTU, method: 'POST' });
  const d2 = await call(`/api/v1/calls/${unanswered?.id}/voicemail-drop`, { token: rm, workspace: VASTU, method: 'POST' });
  const d3 = await call(`/api/v1/calls/${answered?.id}/voicemail-drop`, { token: rm, workspace: VASTU, method: 'POST' });
  const d4 = await call(`/api/v1/calls/${unanswered?.id}/voicemail-drop`, { token: await login('rm2@mycompany.local'), method: 'POST' });
  check('voicemail drop plays the message once on an unanswered outgoing call (provider address filled in)', d1.status === 201 && drops.length === 1 && drops[0].to === arjunMobile.replace(/^\+91/, '') && drops[0].audio === `${LOCAL}/sorry.mp3` && drops[0].key === 'cd-auth-1' && d2.status === 400 && d2.body.code === 'ALREADY_DROPPED', [d1.body, d2.body, drops]);
  check('…not on an answered call, and not by someone who cannot see the lead', d3.status === 400 && d3.body.code === 'NOT_UNANSWERED' && [403, 404].includes(d4.status) && drops.length === 1, [d3.body, d4.status]);
  const dropped = (await call(`/api/v1/calls?leadId=${arjunLead.id}&channel=cloud`, { token: rm, workspace: VASTU })).body.find((c) => c.id === unanswered?.id);
  check('the call log shows when the voicemail was left', !!dropped?.voicemailDroppedAt, dropped);

  // ── Permissions, isolation, archive, audit ──
  const rmList = await call('/api/v1/ivr', { token: rm, workspace: VASTU });
  const rmMake = await call('/api/v1/ivr', { token: rm, workspace: VASTU, method: 'POST', body: base });
  check('a sales rep cannot see or change IVR settings', rmList.status === 403 && rmMake.status === 403, [rmList.status, rmMake.status]);
  const abcList = await call('/api/v1/ivr', { tenant: 'abc', token: abc });
  const abcEdit = await call(`/api/v1/ivr/${ivr.id}`, { tenant: 'abc', token: abc, method: 'PATCH', body: base });
  const otherOrg = await call(route.replace('/mycompany/', '/abc/'), { tenant: null });
  check('another organization sees none of it, and the address works only for its own organization', (abcList.status === 403 || (abcList.status === 200 && !abcList.body.numbers.length)) && abcEdit.status === 404 && otherOrg.status === 404, [abcList.status, abcEdit.status, otherOrg.status]);
  const list = (await call('/api/v1/ivr', A)).body;
  check('the list gives the routing and Exotel addresses and who can be rung', list.numbers.length === 1 && list.numbers[0].exotelUrl.endsWith('?format=exotel') && list.people.find((p) => p.value === SIMRAN)?.hasMobile === false && list.strategies.length === 3, list);
  const arch = await call(`/api/v1/ivr/${ivr.id}/archive`, { ...A, method: 'POST' });
  const gone = await R({ From: '9800000008' });
  check('archiving keeps the record but the routing address stops working', arch.status === 200 && gone.status === 404 && (await call('/api/v1/ivr', A)).body.numbers.length === 0, [arch.status, gone.status]);
  const audit = JSON.stringify((await call('/api/v1/audit-logs', A)).body);
  check('IVR changes are in the audit log (no routing address in it)', ['ivr.created', 'ivr.changed', 'ivr.archived'].every((a) => audit.includes(a)) && !audit.includes(route.split('/').pop()), null);
} finally {
  server.close();
}
console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll IVR checks passed');
process.exit(failures ? 1 : 0);
