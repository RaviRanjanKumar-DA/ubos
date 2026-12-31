// End-to-end checks for AI calling (8.38): the voice account, AI callers (voice, language, tone, people to hand over to),
// incoming calls answered by the AI with the customer lookup, handing over, unsolved calls as tasks, bulk calls by AI
// (class update), people who said no to calls, retries, an empty balance, made-up reports, the licence switch and
// isolation. The voice provider (Bolna) is a local stand-in on :4599.
// Usage: yarn verify:aicalling   (API with BOLNA_STANDIN_URL=http://localhost:4599, AI_CALL_TICK_MS=1000,
//        DIALER_ANY_HOUR=true; fresh seed; DATABASE_URL set; seed again afterwards)
import { createServer } from 'node:http';
import { PrismaClient } from '@prisma/client';

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
const KEY = 'bn-test-key-0000000000001234', OTHER = '11111111-1111-4111-8111-111111111111';
const db = new PrismaClient();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 600)}` : ''}`);
  if (!cond) failures++;
}
async function until(fn, ms = 12_000) { for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) { const v = await fn(); if (v) return v; } return null; }
async function call(path, { tenant, token, workspace, method = 'GET', body, headers: more = {} } = {}) {
  const headers = { 'Content-Type': 'application/json', 'X-UBOS-CSRF': '1', ...more };
  if (tenant) headers['X-Tenant'] = tenant;
  if (token) headers.Authorization = `Bearer ${token}`;
  if (workspace) headers['X-Workspace'] = workspace;
  const res = await fetch(path.startsWith('http') ? path : API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  try { return { status: res.status, body: JSON.parse(text) }; } catch { return { status: res.status, body: text }; }
}
const login = async (identifier, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier, password: PASSWORD } })).body.accessToken;

// ── Bolna stand-in ──
const agents = new Map(), calls = [], runs = new Map(), inbound = [];
let n = 0, broke = false;
const uid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const server = createServer(async (req, res) => {
  let raw = ''; for await (const c of req) raw += c;
  const body = raw ? JSON.parse(raw) : null, path = req.url;
  const send = (s, o) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (req.headers.authorization !== `Bearer ${KEY}`) return send(401, { message: 'Invalid token' });
  if (path === '/user/me') return send(200, { id: 'u1' });
  if (path === '/phone-numbers/all') return send(200, [{ id: 'num1', phone_number: '+918035739999', telephony_provider: 'plivo' }, { id: 'num2', phone_number: '+918035738888', telephony_provider: 'whatsapp' }]);
  if (path === '/v2/agent' && req.method === 'POST') { const id = uid(); agents.set(id, body); return send(201, { agent_id: id, state: 'created' }); }
  const one = /^\/v2\/agent\/(.+)$/.exec(path);
  if (one) { if (!agents.has(one[1])) return send(404, { message: 'not found' }); if (req.method === 'DELETE') agents.delete(one[1]); else agents.set(one[1], body); return send(200, { state: 'updated' }); }
  if (path === '/inbound/setup') { inbound.push(body); return send(200, { id: body.phone_number_id }); }
  if (path === '/call') { if (broke) return send(402, { message: 'Wallet balance is too low' }); const id = uid(); calls.push({ id, ...body }); runs.set(id, { id, agent_id: body.agent_id, status: 'ringing' }); return send(200, { status: 'queued', execution_id: id }); }
  const ex = /^\/executions\/(.+)$/.exec(path);
  if (ex) return runs.has(ex[1]) ? send(200, runs.get(ex[1])) : send(404, { message: 'not found' });
  send(404, {});
});
await new Promise((r) => server.listen(Number(process.env.VERIFY_BOLNA_PORT ?? 4599), r));

try {
  const org = await db.tenant.findUniqueOrThrow({ where: { slug: 'mycompany' } });
  const arjun = await db.user.findFirstOrThrow({ where: { tenantId: org.id, email: 'rm@mycompany.local' }, include: { roles: true } });
  const neha = await db.user.findFirstOrThrow({ where: { tenantId: org.id, email: 'manager@mycompany.local' } });
  const VASTU = arjun.roles[0].workspaceId;
  await db.user.update({ where: { id: arjun.id }, data: { mobile: '+919876500011' } });
  await db.user.update({ where: { id: neha.id }, data: { mobile: '+919876500012' } });
  const as = async (id) => ({ tenant: 'mycompany', token: await login(id), workspace: VASTU });
  const M = await as('manager@mycompany.local'), AD = await as('admin@mycompany.local'), A = await as('arjun');
  const go = (who, method, path, body) => call(`/api/v1${path}`, { ...who, method, body });
  const stamp = Date.now().toString().slice(-5);
  const open = await db.leadStage.findFirstOrThrow({ where: { pipeline: { workspaceId: VASTU }, isWon: false, isLost: false }, orderBy: { position: 'asc' } });
  let k = 0;
  const lead = async (name, ownerId) => { const c = await db.customer.create({ data: { tenantId: org.id, name, mobile: `+918${stamp}${1000 + k++}`, code: `AI${stamp}${k}` } }); return { c, l: await db.lead.create({ data: { tenantId: org.id, workspaceId: VASTU, pipelineId: open.pipelineId, stageId: open.id, customerId: c.id, source: 'website', ownerId } }) }; };

  // ── The account ──
  check('only the organization’s admins connect the voice account', (await go(M, 'PUT', '/ai-calling/account', { key: KEY })).status === 403);
  check('a wrong key is refused', (await go(AD, 'PUT', '/ai-calling/account', { key: 'wrong-key-000000000000' })).body.code === 'KEY_REFUSED');
  check('the right key connects', (await go(AD, 'PUT', '/ai-calling/account', { key: KEY })).status === 200);
  const first = (await go(M, 'GET', '/ai-calling')).body;
  check('the key never comes back, only its last digits', first.account.keyHint === '1234' && !JSON.stringify(first).includes(KEY), first.account);
  const row = await db.aiCallSetting.findFirst({ where: { tenantId: org.id } });
  check('…and it is encrypted in the database', !row.keyEnc.includes(KEY));
  check('WhatsApp numbers are not offered for phone calls', (await go(M, 'GET', '/ai-calling/numbers')).body.map((x) => x.id).join() === 'num1');

  // ── AI callers ──
  const base = { name: 'Priya', voice: 'priya', language: 'hinglish', extraLanguages: ['tamil', 'english'], tone: 'calm', knowledge: 'Vastu consultation costs 5000 rupees. Office hours are 10 to 7. {secret}', handoverIds: [neha.id, arjun.id], helpFrom: 0, helpTo: 24, answersCalls: true, phoneNumberId: 'num1', parallel: 8 };
  check('people who only work on leads cannot make one', (await go(A, 'POST', '/ai-calling/callers', base)).status === 403);
  check('answering needs something the AI may say', /Write what/.test((await go(M, 'POST', '/ai-calling/callers', { ...base, knowledge: '' })).body.message));
  check('a number outside the account is refused', (await go(M, 'POST', '/ai-calling/callers', { ...base, phoneNumberId: 'num9' })).body.code === 'BAD_NUMBER');
  const made = await go(M, 'POST', '/ai-calling/callers', base);
  check('an AI caller is made and ready', made.status === 201 && made.body.problem === null, made.body);
  const P = await db.aiCaller.findUniqueOrThrow({ where: { id: made.body.id } });
  const IN = agents.get(P.providerInId), OUT = agents.get(P.providerOutId);
  const tools = IN.agent_config.tasks[0].tools_config, prompt = IN.agent_prompts.task_1.system_prompt;
  check('voice, tone and languages reach the provider', tools.synthesizer.provider_config.voice_id === 'priya' && tools.synthesizer.provider_config.speed === 0.9 && Object.keys(tools.multilingual_config.languages).join() === 'hi,ta,en', tools);
  check('it says it is an AI in its first sentence', /AI/.test(IN.agent_config.agent_welcome_message) && /AI/.test(OUT.agent_config.agent_welcome_message), IN.agent_config.agent_welcome_message);
  check('one hand-over tool per person, with their own number', tools.api_tools.tools.length === 2 && JSON.parse(tools.api_tools.tools_params.transfer_call_2.param).call_transfer_number === '+919876500011', tools.api_tools);
  check('the facts are in the instructions, braces are not', prompt.includes('5000 rupees') && !prompt.includes('{secret}'));
  check('the number is answered by the incoming agent', inbound.at(-1).agent_id === P.providerInId && inbound.at(-1).phone_number_id === 'num1', inbound);
  check('two AI callers cannot answer the same number', (await go(M, 'POST', '/ai-calling/callers', { ...base, name: 'Amit' })).body.code === 'NUMBER_TAKEN');

  // ── An incoming call ──
  const lookup = IN.agent_config.ingest_source_config, hook = IN.agent_config.webhook_url;
  const ravi = await lead('Ravi Kumar', arjun.id);
  const ask = (phone, token = lookup.source_auth_token, agent = P.providerInId) => call(`${lookup.source_url}?contact_number=${encodeURIComponent(phone)}&agent_id=${agent}&execution_id=x`, { headers: { Authorization: `Bearer ${token}` } });
  const known = (await ask(ravi.c.mobile)).body;
  check('a known caller: first name and their own person, nothing else', known.customer_name === 'Ravi' && known.own_person === arjun.name && known.people_available === 'yes' && Object.keys(known).length === 3, known);
  check('an unknown caller gets the usual person', (await ask('+919123456780')).body.own_person === neha.name);
  check('the lookup needs its token', (await ask(ravi.c.mobile, 'nope')).status === 401 && (await ask(ravi.c.mobile, hook.split('/').pop())).status === 401);
  const report = (id, agent = P.providerInId, url = hook, more = {}) => call(url, { method: 'POST', body: { id, agent_id: agent, status: 'completed', ...more } });
  const ring = (o) => { const id = uid(); runs.set(id, { id, agent_id: P.providerInId, status: 'completed', conversation_duration: 65, transcript: 'assistant: namaste\nuser: fees kitni hai?', telephony_data: { from_number: ravi.c.mobile, to_number: '+918035739999', call_type: 'inbound' }, ...o }); return id; };
  const settled = (id) => until(async () => { const c = await db.aiCallerCall.findFirst({ where: { executionId: id } }); return c && c.status !== 'dialing' && (c.callRowId || c.status !== 'completed') ? c : null; });

  const solved = ring({ extracted_data: { summary: 'Asked the fee and got it', solved: 'yes', wants_person: 'no', do_not_call: 'no' } });
  await report(solved); await report(solved);
  const s1 = await settled(solved);
  check('a solved call is on the lead with summary and transcript', s1?.leadId === ravi.l.id && s1.solved === true && (await db.call.findUnique({ where: { id: s1.callRowId } })).transcript.includes('fees'), s1);
  check('…written down once, though reported twice', (await db.aiCallerCall.count({ where: { executionId: solved } })) === 1 && (await db.call.count({ where: { externalId: `ai:${s1.id}` } })) === 1);
  check('…and nobody has to call back', (await db.task.count({ where: { leadId: ravi.l.id } })) === 0);

  const handed = ring({ extracted_data: { solved: 'no', wants_person: 'yes', summary: 'Wanted a visit' }, transfer_call_data: { status: 'completed', duration: '40', to_number: '+919876500011' } });
  await report(handed); const s2 = await settled(handed);
  check('handed over to a person who answered: noted, no task', s2?.handedTo === arjun.id && s2.handedOk === true && (await db.task.count({ where: { leadId: ravi.l.id } })) === 0, s2);
  const missed = ring({ extracted_data: { solved: 'no', wants_person: 'yes', summary: 'Wants a site visit', best_time: 'after 5' }, transfer_call_data: { status: 'no-answer', to_number: '+919876500011' } });
  await report(missed); await settled(missed);
  const task = await until(() => db.task.findFirst({ where: { leadId: ravi.l.id, title: { startsWith: 'Call back' } } }));
  check('the person did not pick up: they get a call-back task', task?.assigneeId === arjun.id, task);
  const fresh = ring({ telephony_data: { from_number: '+917012345678', call_type: 'inbound' }, extracted_data: { solved: 'yes', caller_name: 'Meena' } });
  await report(fresh); const s4 = await settled(fresh);
  check('a new caller becomes a lead with the name they gave', !!s4?.leadId && (await db.customer.findUnique({ where: { id: s4.customerId } })).name === 'Meena', s4);

  // ── Made-up reports ──
  const before = await db.call.count();
  check('a report without the right token is refused', (await report(solved, P.providerInId, hook.replace(/.{6}$/, 'ffffff'))).status === 404);
  await report(OTHER, P.providerInId, hook, { transcript: 'fake', extracted_data: { do_not_call: 'yes' } });
  await report(ring({ agent_id: OTHER }), OTHER);
  const lie = ring({ agent_id: OTHER }); await report(lie);
  await until(async () => (await db.aiCallerCall.findFirst({ where: { executionId: lie } }))?.status === 'failed');
  check('what a report claims is never believed, only what the provider answers', (await db.call.count()) === before);

  // ── Bulk calls by AI ──
  const people = []; for (const [name, owner] of [['Asha Rao', arjun.id], ['Bala', neha.id], ['Chitra', neha.id], ['Dev', neha.id]]) people.push(await lead(name, owner));
  await db.customerConsent.create({ data: { tenantId: org.id, customerId: people[3].c.id, channel: 'call', granted: false, source: 'test' } });
  const src = `ai${stamp}`; await db.lead.updateMany({ where: { id: { in: people.map((p) => p.l.id) } }, data: { source: src } });
  const list = (await db.workspaceOption.create({ data: { tenantId: org.id, workspaceId: VASTU, kind: 'lead_source', value: src, label: src } })).value;
  const camp = { name: 'Class update', mode: 'ai', purpose: 'service', audience: 'new', filter: { sources: [list] }, aiCallerId: P.id, aiMessage: 'Hello {name}, the class tomorrow starts at 6 PM, not 5 PM. {hack}', maxAttempts: 2, retryAfterMin: 5, callFrom: 9, callTo: 21 };
  check('an AI campaign needs a message', (await go(M, 'POST', '/call-campaigns', { ...camp, aiMessage: null })).body.code === 'NO_MESSAGE');
  check('…and an AI caller of this business line', (await go(M, 'POST', '/call-campaigns', { ...camp, aiCallerId: OTHER })).body.code === 'NO_AI_CALLER');
  const C = (await go(M, 'POST', '/call-campaigns', camp)).body;
  check('it starts without human callers, people who refused calls left out', C.leads === 3, C);
  await until(() => calls.length >= 3);
  const asha = calls.find((x) => x.recipient_phone_number === people[0].c.mobile), bala = calls.find((x) => x.recipient_phone_number === people[1].c.mobile), chitra = calls.find((x) => x.recipient_phone_number === people[2].c.mobile);
  check('every customer is rung once, with their name in the message', calls.length === 3 && asha.user_data.message.startsWith('Hello Asha, the class tomorrow') && !asha.user_data.message.includes('{') && asha.from_phone_number === '+918035739999', calls);
  check('the outgoing agent is told whom to connect', asha.user_data.own_person === arjun.name && bala.user_data.own_person === neha.name && asha.agent_id === P.providerOutId, asha);
  const end = async (c, o) => { runs.set(c.id, { ...runs.get(c.id), ...o }); await report(c.id, P.providerOutId); };
  await end(asha, { status: 'completed', conversation_duration: 30, transcript: 'user: ok thank you', extracted_data: { solved: 'yes', summary: 'Knows the new time' } });
  await end(bala, { status: 'no-answer' });
  await end(chitra, { status: 'completed', conversation_duration: 12, transcript: 'assistant: hello\nuser: mujhe dobara call mat karna', extracted_data: null });
  await until(async () => (await db.callCampaignItem.count({ where: { campaignId: C.id, status: 'active' } })) === 0);
  const items = Object.fromEntries((await db.callCampaignItem.findMany({ where: { campaignId: C.id } })).map((i) => [i.leadId, i]));
  check('who talked is done, who did not pick up is tried again later', items[people[0].l.id].status === 'done' && items[people[1].l.id].status === 'pending' && items[people[1].l.id].nextAt > new Date() && items[people[1].l.id].attempts === 1, items);
  const no = await until(() => db.customerConsent.findFirst({ where: { customerId: people[2].c.id, channel: 'call', source: 'ai_call' } }));
  check('“do not call me again” is kept, also when only the transcript says it', no?.granted === false);
  const credit = await db.call.findFirst({ where: { campaignId: C.id, leadId: people[0].l.id } });
  check('AI calls are not counted as a person’s calls', credit.userId === null && credit.provider === 'ai_caller', credit);
  const rep = (await go(M, 'GET', `/call-campaigns/${C.id}/report`)).body;
  check('the campaign report counts them', rep.totals.calls === 3 && rep.totals.connected === 2 && rep.byAgent[0].name === 'AI caller', rep.totals);
  broke = true;
  await db.callCampaignItem.updateMany({ where: { campaignId: C.id, status: 'pending' }, data: { nextAt: new Date() } });
  const paused = await until(async () => (await db.callCampaign.findUnique({ where: { id: C.id } })).status === 'paused');
  check('an empty balance pauses the campaign, and the customer keeps the try', paused && (await db.callCampaignItem.findFirst({ where: { campaignId: C.id, leadId: people[1].l.id } })).attempts === 1);
  check('…and its maker is told', !!(await db.notification.findFirst({ where: { userId: neha.id, title: { contains: 'was paused' } } })));
  broke = false;
  check('an AI campaign cannot be turned into one with callers', (await go(M, 'PATCH', `/call-campaigns/${C.id}`, { mode: 'preview' })).body.code === 'MODE_FIXED');

  // ── Hearing it, the log, switching off ──
  const had = calls.length;
  const test = await go(M, 'POST', `/ai-calling/callers/${P.id}/test`, {});
  check('a test call goes to your own number only', test.status === 200 && calls.length === had + 1 && calls.at(-1).recipient_phone_number === '+919876500012', test.body);
  check('…and a number cannot be passed in', (await go(M, 'POST', `/ai-calling/callers/${P.id}/test`, { to: '+919999999999' })).status === 400);
  const log = (await go(M, 'GET', '/ai-calling/calls')).body.rows;
  check('the log shows who was called, the summary and the hand-over', log.some((r) => r.customer === 'Ravi Kumar' && r.handedTo === arjun.name) && log.some((r) => r.summary === 'Knows the new time') && log.every((r) => r.phone !== '+919876500012'), log.slice(0, 2));
  const gone = (await go(AD, 'POST', `/privacy/customers/${ravi.c.id}/erase`, { confirmCode: ravi.c.code }));
  if (gone.status < 300) check('erasing a customer removes what was said', !(await db.call.findFirst({ where: { customerId: ravi.c.id, transcript: { not: null } } })) && !(await db.aiCallerCall.findFirst({ where: { customerId: ravi.c.id, summary: { not: null } } })));
  else check('erasing a customer', false, gone.body);
  check('a used AI caller cannot be removed', (await go(M, 'DELETE', `/ai-calling/callers/${P.id}`)).body.code === 'IN_USE');
  await go(M, 'PUT', `/ai-calling/callers/${P.id}`, { ...base, isActive: false });
  check('switched off, it only says that the team calls back', !agents.get(P.providerInId).agent_prompts.task_1.system_prompt.includes('5000') && !agents.get(P.providerInId).agent_config.tasks[0].tools_config.api_tools);
  const abc = { tenant: 'abc', token: await login('admin@abc.local', 'abc') };
  abc.workspace = (await db.workspace.findFirstOrThrow({ where: { tenant: { slug: 'abc' } } })).id;
  const theirs = await Promise.all([go(abc, 'GET', '/ai-calling'), go(abc, 'PUT', `/ai-calling/callers/${P.id}`, { ...base, handoverIds: [], answersCalls: false, phoneNumberId: null })]);
  check('another organization sees none of it', (theirs[0].status === 403 || theirs[0].body.callers.length === 0) && [403, 404].includes(theirs[1].status), theirs.map((r) => r.status));
  check('…and the report address works for one organization only', [404].includes((await report(solved, P.providerInId, hook.replace('/mycompany/', '/abc/'))).status));
  await db.tenantEntitlement.upsert({ where: { tenantId_featureKey: { tenantId: org.id, featureKey: 'svc.ai_calls' } }, create: { tenantId: org.id, featureKey: 'svc.ai_calls', enabled: false }, update: { enabled: false } });
  const off = await Promise.all([go(M, 'GET', '/ai-calling'), report(solved), ask(ravi.c.mobile)]);
  check('switched off in the licence: closed, also for the provider', off[0].status === 403 && off[1].status === 404 && off[2].status === 404, off.map((r) => r.status));
} catch (e) {
  console.error(e); failures++;
} finally {
  await db.tenantEntitlement.deleteMany({ where: { featureKey: 'svc.ai_calls', enabled: false } });
  await db.callCampaign.deleteMany({ where: { mode: 'ai', items: { none: {} } } }).catch(() => undefined);
  await db.callCampaign.updateMany({ where: { mode: 'ai' }, data: { status: 'paused', isArchived: true } });
  await db.$disconnect();
  server.close();
}
console.log(failures ? `\n${failures} check(s) failed` : '\nAll AI calling checks passed');
process.exit(failures ? 1 : 0);
