// End-to-end checks for slice 5.10 (AI assistant): settings with the organization's own Claude key (encrypted, never
// shown, test button, admins only), call summaries (provider transcript, later resend, pasted notes), message writing
// per channel/language, refusals and bad keys, the monthly limit, the usage page, win chance and next best action,
// permissions, isolation, audit. Claude is a local stand-in; no real AI request is made.
// Usage: npm run verify:ai   (API with AI_BASE_URL=http://localhost:4597/anthropic, freshly seeded)

import { createServer } from 'node:http';

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
const KEY = 'sk-ant-test-0000000000000000000000-good1234';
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
  const res = await fetch(path.startsWith('http') ? path : API + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}
const login = async (id, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier: id, password: PASSWORD } })).body.accessToken;

// ── Claude stand-in ──
const seen = [];
const server = createServer(async (req, res) => {
  let raw = ''; for await (const c of req) raw += c;
  if (req.url !== '/anthropic/v1/messages') { res.writeHead(404); return res.end(); }
  const body = JSON.parse(raw); const key = req.headers['x-api-key'] ?? String(req.headers.authorization ?? '').replace(/^Bearer /, '');
  seen.push({ key, beta: req.headers['anthropic-beta'] ?? null, body });
  const send = (code, v, extra = {}) => { res.writeHead(code, { 'Content-Type': 'application/json', ...extra }); res.end(JSON.stringify(v)); };
  if (/bad/.test(key)) return send(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } });
  const msg = (text, stop = 'end_turn') => send(200, { id: `msg_${seen.length}`, type: 'message', role: 'assistant', model: body.model, content: stop === 'refusal' ? [] : [{ type: 'text', text }], stop_reason: stop, stop_sequence: null, usage: { input_tokens: 120, output_tokens: 60 } });
  if (/refuse/.test(key)) return msg('', 'refusal');
  if (/summarize sales calls/.test(body.system)) return msg(JSON.stringify({ summary: 'Customer wants a Vastu audit for a new 3BHK flat in Pune; asked for the price and a site visit next week.', sentiment: 'positive', customerIntent: 'Vastu audit for new flat', nextSteps: ['Send the audit price list', 'Book the site visit for next Tuesday'], followUpInDays: 2 }));
  if (/messages that a salesperson/.test(body.system)) return msg(JSON.stringify({ subject: /Email/.test(body.system) ? 'Your Vastu audit' : null, body: 'Namaste! As discussed, here is the next step for your Vastu audit. — Arjun' }));
  return msg(JSON.stringify({ ok: true }));
});
await new Promise((r) => server.listen(4597, r));

const admin = await login('admin@mycompany.local');
const rm = await login('arjun');
const simran = await login('rm2@mycompany.local');
const abc = await login('admin@abc.local', 'abc');
const me = (await call('/api/v1/auth/me', { token: admin })).body;
const VASTU = me.workspaces.find((w) => w.name.startsWith('Vastu')).id;
const A = { token: admin };
const R = { token: rm, workspace: VASTU };
const users = (await call('/api/v1/users', A)).body;
const ARJUN = users.find((u) => u.email === 'rm@mycompany.local').id;
const lead = (await call('/api/v1/leads', { ...A, workspace: VASTU })).body.find((l) => l.ownerId === ARJUN);
const mobile = (await call(`/api/v1/leads/${lead.id}`, { ...A, workspace: VASTU })).body.mobile;
const base = { model: 'claude-opus-5-5', isEnabled: true, monthlyLimit: 500 };
const TRANSCRIPT = 'Agent: Namaste, this is Arjun from the Vastu team. Customer: Hi, I bought a 3BHK in Pune and want an audit. What is the price? Can you visit next week?';

try {
  // ── Off until set up ──
  const st0 = await call('/api/v1/ai/status', R);
  const off = await call('/api/v1/ai/write', { ...R, method: 'POST', body: { leadId: lead.id, channel: 'whatsapp', purpose: 'Follow up' } });
  check('the assistant is off until an admin adds a key', st0.body.enabled === false && off.status === 400 && off.body.code === 'AI_OFF', [st0.body, off.body]);
  const rmSet = await call('/api/v1/ai/settings', R);
  const noKey = await call('/api/v1/ai/settings', { ...A, method: 'PUT', body: base });
  check('only org admins open AI settings; it cannot be switched on without a key', rmSet.status === 403 && noKey.status === 400 && noKey.body.code === 'AI_NO_KEY', [rmSet.status, noKey.body]);
  const bad = await call('/api/v1/ai/settings/test', { ...A, method: 'POST', body: { apiKey: 'sk-ant-bad-000000000000000000000000' } });
  const good = await call('/api/v1/ai/settings/test', { ...A, method: 'POST', body: { apiKey: KEY } });
  check('“Test the key”: a wrong key is reported, a good one answers (the key goes to Claude only in the auth header)', bad.status === 400 && bad.body.code === 'AI_KEY_INVALID' && good.status === 200 && good.body.ok === true && seen.at(-1).key === KEY && seen.at(-1).body.model === 'claude-opus-5-5', [bad.body, good.body]);
  const saved = await call('/api/v1/ai/settings', { ...A, method: 'PUT', body: { ...base, apiKey: KEY } });
  const view = await call('/api/v1/ai/settings', A);
  check('the key is saved encrypted and never shown again (only its last 4 characters)', saved.status === 200 && view.body.hasKey && view.body.keyHint === '1234' && !JSON.stringify(view.body).includes(KEY) && !JSON.stringify(saved.body).includes(KEY), view.body);
  check('everyone sees that the assistant is on', (await call('/api/v1/ai/status', R)).body.enabled === true, null);

  // ── Call summaries ──
  const hook = async (b) => {
    await call('/api/v1/integrations/callerdesk/setup', { ...A, method: 'PUT', body: { values: { apiKey: 'cd-1', callerId: '08069000000', businessLine: '' }, activate: true } });
    const url = (await call('/api/v1/integrations/callerdesk/setup', A)).body.webhookUrl;
    return call(url, { tenant: null, method: 'POST', body: b });
  };
  const c1 = { call_id: 'AI-1', customer_number: mobile, agent_number: '9876511111', call_type: 'outbound', talk_duration: '00:04:00', call_status: 'ANSWER', transcript: TRANSCRIPT };
  await hook(c1);
  await hook({ call_id: 'AI-2', customer_number: mobile, agent_number: '9876511111', call_type: 'outbound', talk_duration: '00:02:00', call_status: 'ANSWER' });
  await hook({ call_id: 'AI-2', customer_number: mobile, agent_number: '9876511111', call_type: 'outbound', talk_duration: '00:02:00', call_status: 'ANSWER', transcription: 'Customer: I will think about it. Agent: Sure, I will send details on WhatsApp and call on Friday.' });
  await hook({ call_id: 'AI-3', customer_number: mobile, agent_number: '9876511111', call_type: 'outbound', talk_duration: '00:01:00', call_status: 'ANSWER' });
  const calls = (await call(`/api/v1/calls?leadId=${lead.id}&channel=cloud`, R)).body;
  const ai1 = calls.find((c) => c.talkSec === 240), ai2 = calls.find((c) => c.talkSec === 120), ai3 = calls.find((c) => c.talkSec === 60);
  check('the provider’s call text is kept, also when it comes in a later resend of the same call', ai1?.hasTranscript === true && ai2?.hasTranscript === true && ai3?.hasTranscript === false, calls.map((c) => [c.talkSec, c.hasTranscript]));
  const s1 = await call(`/api/v1/calls/${ai1.id}/summary`, { ...R, method: 'POST', body: {} });
  const req1 = seen.at(-1);
  check('“Summarize”: summary, mood and next steps come back as structured output', s1.status === 200 && s1.body.sentiment === 'positive' && s1.body.nextSteps.length === 2 && s1.body.followUpInDays === 2 && req1.body.output_config?.format?.type === 'json_schema' && req1.body.messages[0].content.includes('3BHK in Pune'), [s1.body, req1.body.output_config]);
  check('Opus asks for Claude’s server-side fallback on a safety decline', /server-side-fallback-2026-07-01/.test(req1.beta ?? '') && req1.body.fallbacks === 'default', [req1.beta, req1.body.fallbacks]);
  const after = (await call(`/api/v1/calls?leadId=${lead.id}&channel=cloud`, R)).body.find((c) => c.id === ai1.id);
  const journey = JSON.stringify((await call(`/api/v1/leads/${lead.id}`, R)).body);
  check('the summary is on the call log and in the lead’s journey', after.aiSummary?.includes('Vastu audit') && after.aiSentiment === 'positive' && after.aiNextSteps.length === 2 && journey.includes('AI call summary (positive)'), after);
  const none = await call(`/api/v1/calls/${ai3.id}/summary`, { ...R, method: 'POST', body: {} });
  const pasted = await call(`/api/v1/calls/${ai3.id}/summary`, { ...R, method: 'POST', body: { transcript: 'Customer said the budget is approved and asked us to send the invoice today. Wants the visit on Monday morning.' } });
  check('a call without text asks for notes; pasted notes are summarized and kept', none.status === 400 && none.body.code === 'NO_TRANSCRIPT' && pasted.status === 200 && (await call(`/api/v1/calls?leadId=${lead.id}&channel=cloud`, R)).body.find((c) => c.id === ai3.id)?.hasTranscript === true, [none.body, pasted.status]);
  const other = await call(`/api/v1/calls/${ai1.id}/summary`, { token: simran, method: 'POST', body: {} });
  check('someone who cannot see the lead cannot summarize its calls', [403, 404].includes(other.status), other.status);

  // ── Writing ──
  const before = seen.length;
  const wa = await call('/api/v1/ai/write', { ...R, method: 'POST', body: { leadId: lead.id, channel: 'whatsapp', purpose: 'Send the audit price and confirm the visit', language: 'hinglish', tone: 'friendly' } });
  const wreq = seen.at(-1);
  const em = await call('/api/v1/ai/write', { ...R, method: 'POST', body: { leadId: lead.id, channel: 'email', purpose: 'Formal follow-up', tone: 'formal' } });
  check('“Write with AI”: WhatsApp has no subject, email has one; nothing is sent', wa.status === 200 && wa.body.subject === null && wa.body.body.includes('Vastu') && em.body.subject === 'Your Vastu audit' && seen.length === before + 2, [wa.body, em.body]);
  check('the draft uses the chosen language and the lead’s context (stage, last call summary)', /Hinglish/.test(wreq.body.system) && /Last call summary: Customer wants a Vastu audit/.test(wreq.body.messages[0].content) && /never invent prices/.test(wreq.body.system), wreq.body.messages[0].content.slice(0, 300));
  const wOther = await call('/api/v1/ai/write', { token: simran, method: 'POST', body: { leadId: lead.id, channel: 'sms', purpose: 'Hello there' } });
  check('writing for a lead you cannot see is refused', [403, 404].includes(wOther.status), wOther.status);

  // ── Refusals, bad key, model choice ──
  await call('/api/v1/ai/settings', { ...A, method: 'PUT', body: { ...base, apiKey: 'sk-ant-refuse-00000000000000000000000' } });
  const ref = await call('/api/v1/ai/write', { ...R, method: 'POST', body: { leadId: lead.id, channel: 'sms', purpose: 'Follow up' } });
  await call('/api/v1/ai/settings', { ...A, method: 'PUT', body: { ...base, apiKey: 'sk-ant-bad-00000000000000000000000000' } });
  const badUse = await call('/api/v1/ai/write', { ...R, method: 'POST', body: { leadId: lead.id, channel: 'sms', purpose: 'Follow up' } });
  check('a decline and a revoked key give clear messages', ref.status === 422 && ref.body.code === 'AI_REFUSED' && badUse.status === 400 && badUse.body.code === 'AI_KEY_INVALID', [ref.body, badUse.body]);
  await call('/api/v1/ai/settings', { ...A, method: 'PUT', body: { ...base, model: 'claude-haiku-5-5', apiKey: KEY } });
  await call('/api/v1/ai/write', { ...R, method: 'POST', body: { leadId: lead.id, channel: 'sms', purpose: 'Follow up' } });
  check('the chosen model is used (Haiku without the fallback option)', seen.at(-1).body.model === 'claude-haiku-5-5' && !seen.at(-1).body.fallbacks && !seen.at(-1).beta, [seen.at(-1).body.model, seen.at(-1).beta]);

  // ── Usage and the monthly limit ──
  const use = (await call('/api/v1/ai/settings', A)).body.usage;
  check('the usage page counts summaries, messages and failures (key tests not counted)', use.callSummaries === 2 && use.messages === 3 && use.failed === 2 && use.requests === 7 && use.inputTokens === 120 * 6, use);
  await call('/api/v1/ai/settings', { ...A, method: 'PUT', body: { ...base, monthlyLimit: 10 } });
  let lim;
  for (let i = 0; i < 4; i++) lim = await call('/api/v1/ai/write', { ...R, method: 'POST', body: { leadId: lead.id, channel: 'sms', purpose: 'Follow up' } });
  check('the monthly limit stops further requests with a clear message', lim.status === 429 && lim.body.code === 'AI_LIMIT', lim.body);

  // ── Win chance ──
  const aiCalls = seen.length;
  const win = await call(`/api/v1/leads/${lead.id}/win-chance`, R);
  check('win chance (0–100) with its reasons and the next best action — no AI request', win.status === 200 && win.body.percent >= 0 && win.body.percent <= 100 && ['High', 'Medium', 'Low'].includes(win.body.label) && win.body.factors.some((f) => /phone conversations/.test(f.text)) && typeof win.body.nextAction === 'string' && seen.length === aiCalls, win.body);
  const winOther = await call(`/api/v1/leads/${lead.id}/win-chance`, { token: simran });
  check('win chance follows lead visibility', [403, 404].includes(winOther.status), winOther.status);

  // ── Isolation, removing the key, audit ──
  const abcView = await call('/api/v1/ai/settings', { tenant: 'abc', token: abc });
  check('another organization has its own (empty) AI settings', abcView.status === 200 && abcView.body.hasKey === false && abcView.body.usage.requests === 0, abcView.body);
  await call('/api/v1/ai/settings', { ...A, method: 'PUT', body: { ...base, isEnabled: false, removeKey: true } });
  const gone = (await call('/api/v1/ai/settings', A)).body;
  check('removing the key switches the assistant off', gone.hasKey === false && gone.isEnabled === false && (await call('/api/v1/ai/status', R)).body.enabled === false, gone);
  const audit = JSON.stringify((await call('/api/v1/audit-logs', A)).body);
  check('settings changes are audited without the key', audit.includes('ai.settings_saved') && !audit.includes(KEY) && !audit.includes('sk-ant-'), null);
} finally {
  server.close();
}
console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll AI checks passed');
process.exit(failures ? 1 : 0);
