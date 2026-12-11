// End-to-end checks for slice 6.8: AI assistants over MCP. OAuth (metadata, registration, PKCE, approval, code and
// refresh-token reuse, audience binding, revocation), the MCP endpoint (both protocol eras, header checks), and tools
// that act with the approving person's own permissions and scopes.
// Usage: npm run verify:mcp   (API running, fresh seed)
import { createHash, randomBytes } from 'node:crypto';

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 500)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body, headers = {}, form, redirect = 'follow' } = {}) {
  const h = { ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : { 'Content-Type': 'application/json' }), ...headers };
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  if (workspace) h['X-Workspace'] = workspace;
  const res = await fetch(API + path, { method, headers: h, redirect, body: form ? new URLSearchParams(form).toString() : body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json, headers: res.headers };
}
const login = async (id, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier: id, password: PASSWORD } })).body.accessToken;
const b64url = (b) => b.toString('base64url');
const pkce = () => { const verifier = b64url(randomBytes(32)); return { verifier, challenge: b64url(createHash('sha256').update(verifier).digest()) }; };

const admin = await login('admin@mycompany.local');
const manager = await login('manager@mycompany.local');
const rm = await login('arjun');
const abc = await login('admin@abc.local', 'abc');
const me = (await call('/api/v1/auth/me', { token: admin })).body;
const VASTU = me.workspaces.find((w) => w.name === 'Vastu Consultation / Audit').id;
const NEHA = (await call('/api/v1/auth/me', { token: manager })).body.user.id;
const S = String(Date.now()).slice(-6);
const RES = `${API}/mcp/mycompany`;
const REDIRECT = 'http://localhost:4595/callback';
const A = { token: admin };

// Fixtures: Arjun's own lead, and Neha's lead he must not see.
const mine = (await call('/api/v1/leads', { token: rm, workspace: VASTU, method: 'POST', body: { name: `Mcp Own ${S}`, mobile: `98403${S.slice(-5)}`, source: 'website', customFields: { property_type: 'Home' } } })).body;
const hers = (await call('/api/v1/leads', { token: manager, workspace: VASTU, method: 'POST', body: { name: `Mcp Hidden ${S}`, mobile: `98402${S.slice(-5)}`, source: 'website', ownerId: NEHA, customFields: { property_type: 'Home' } } })).body;

const mcpPost = (token, msg, { org = 'mycompany', headers = {} } = {}) => fetch(`${API}/mcp/${org}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, body: JSON.stringify(msg) })
  .then(async (r) => ({ status: r.status, headers: r.headers, body: await r.json().catch(() => null) }));
let rpcId = 0;
const legacy = (token, method, params = {}, opts) => mcpPost(token, { jsonrpc: '2.0', id: ++rpcId, method, params }, { ...opts, headers: { 'MCP-Protocol-Version': '2025-06-18', ...(opts?.headers ?? {}) } });
const META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 'verify', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} };
const modern = (token, method, params = {}, extraHeaders = {}) => mcpPost(token, { jsonrpc: '2.0', id: ++rpcId, method, params: { ...params, _meta: META } }, { headers: { 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': method, ...(params.name ? { 'Mcp-Name': params.name } : {}), ...extraHeaders } });
const tool = async (token, name, args) => { const r = await legacy(token, 'tools/call', { name, arguments: args }); return r.body?.result ?? r; };

// One full sign-in: register, authorize, approve as `who`, exchange the code.
async function connect(who, scopes = ['ubos.read', 'ubos.write'], { client } = {}) {
  const clientId = client ?? (await call('/oauth/register', { tenant: null, method: 'POST', body: { client_name: 'Verify Assistant', redirect_uris: [REDIRECT] } })).body.client_id;
  const p = pkce();
  const q = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, code_challenge: p.challenge, code_challenge_method: 'S256', state: `st${S}`, scope: 'ubos.read ubos.write', resource: RES });
  const az = await call(`/oauth/authorize?${q}`, { tenant: null, redirect: 'manual' });
  const reqId = new URL(az.headers.get('location') ?? 'http://x/').searchParams.get('request');
  const ap = await call(`/api/v1/oauth/requests/${reqId}/approve`, { token: who, method: 'POST', body: { scopes } });
  const code = ap.body.redirect ? new URL(ap.body.redirect).searchParams.get('code') : null;
  const tk = await call('/oauth/token', { tenant: null, method: 'POST', form: { grant_type: 'authorization_code', code, code_verifier: p.verifier, client_id: clientId, redirect_uri: REDIRECT, resource: RES } });
  return { clientId, p, az, reqId, ap, code, tk, access: tk.body.access_token, refresh: tk.body.refresh_token };
}

try {
  // ── Discovery ──
  const unauth = await legacy(null, 'tools/list');
  const wa = unauth.headers.get('www-authenticate') ?? '';
  check('without a token the MCP address asks for sign-in', unauth.status === 401 && wa.includes('resource_metadata=') && wa.includes('/.well-known/oauth-protected-resource/mcp/mycompany'), wa);
  const prm = (await call('/.well-known/oauth-protected-resource/mcp/mycompany', { tenant: null })).body;
  check('protected resource metadata names this address and the sign-in server', prm.resource === RES && prm.authorization_servers?.[0] === API, prm);
  check('an unknown organization has no metadata', (await call('/.well-known/oauth-protected-resource/mcp/nope-org', { tenant: null })).status === 404);
  const asm = (await call('/.well-known/oauth-authorization-server', { tenant: null })).body;
  check('sign-in server metadata: PKCE S256 only, public clients, iss in responses', asm.issuer === API && asm.code_challenge_methods_supported.join() === 'S256' && asm.token_endpoint_auth_methods_supported.join() === 'none' && asm.authorization_response_iss_parameter_supported === true && asm.client_id_metadata_document_supported === true, asm);

  // ── Registration ──
  check('registration refuses an http address on the internet', (await call('/oauth/register', { tenant: null, method: 'POST', body: { redirect_uris: ['http://evil.example.com/cb'] } })).body.error === 'invalid_redirect_uri');
  check('registration refuses a script address', (await call('/oauth/register', { tenant: null, method: 'POST', body: { redirect_uris: ['javascript:alert(1)'] } })).body.error === 'invalid_redirect_uri');
  check('registration refuses confidential clients', (await call('/oauth/register', { tenant: null, method: 'POST', body: { redirect_uris: [REDIRECT], token_endpoint_auth_method: 'client_secret_basic' } })).body.error === 'invalid_client_metadata');
  const reg = await call('/oauth/register', { tenant: null, method: 'POST', body: { client_name: 'Verify <b>Assistant</b>', redirect_uris: [REDIRECT] } });
  check('an assistant registers', reg.status === 201 && /^ubos_/.test(reg.body.client_id) && reg.body.token_endpoint_auth_method === 'none', reg.body);
  check('names cannot carry HTML', !reg.body.client_name.includes('<'), reg.body.client_name);
  const CID = reg.body.client_id;

  // ── Authorize checks ──
  const p0 = pkce();
  const base = { response_type: 'code', client_id: CID, redirect_uri: REDIRECT, code_challenge: p0.challenge, code_challenge_method: 'S256', state: 's1', resource: RES };
  const bad1 = await call(`/oauth/authorize?${new URLSearchParams({ ...base, client_id: 'ubos_unknown' })}`, { tenant: null, redirect: 'manual' });
  check('an unknown assistant gets an error page, no redirect', bad1.status === 400 && !bad1.headers.get('location'));
  const bad2 = await call(`/oauth/authorize?${new URLSearchParams({ ...base, redirect_uri: 'https://evil.example.com/cb' })}`, { tenant: null, redirect: 'manual' });
  check('a return address not registered gets an error page, no redirect', bad2.status === 400 && !bad2.headers.get('location'));
  const bad3 = await call(`/oauth/authorize?${new URLSearchParams({ ...base, code_challenge_method: 'plain' })}`, { tenant: null, redirect: 'manual' });
  check('PKCE plain is refused (back to the assistant with an error and iss)', bad3.status === 302 && bad3.headers.get('location').includes('error=invalid_request') && bad3.headers.get('location').includes('iss='));
  const bad4 = await call(`/oauth/authorize?${new URLSearchParams({ ...base, resource: 'https://evil.example.com/mcp/x' })}`, { tenant: null, redirect: 'manual' });
  check('a foreign resource is refused', bad4.headers.get('location')?.includes('error=invalid_target'));
  const good = await call(`/oauth/authorize?${new URLSearchParams(base)}`, { tenant: null, redirect: 'manual' });
  const consentUrl = new URL(good.headers.get('location') ?? 'http://x/');
  check('a good request goes to the UBOS approval page', good.status === 302 && consentUrl.pathname === '/oauth/consent' && consentUrl.searchParams.get('org') === 'mycompany');
  const rid = consentUrl.searchParams.get('request');

  // ── Approval ──
  check('another organization cannot approve it', (await call(`/api/v1/oauth/requests/${rid}`, { token: abc, tenant: 'abc' })).body.code === 'WRONG_ORGANIZATION');
  const shown = (await call(`/api/v1/oauth/requests/${rid}`, { token: rm })).body;
  check('the approval page shows the assistant, the site and the access', shown.client?.name && shown.client.site === 'localhost:4595' && shown.enabled === false, shown);
  check('nothing can be approved while assistants are switched off', (await call(`/api/v1/oauth/requests/${rid}/approve`, { token: rm, method: 'POST', body: {} })).body.code === 'MCP_DISABLED');
  check('a salesperson cannot switch assistants on', (await call('/api/v1/ai-connections/settings', { token: rm, method: 'PUT', body: { mcpEnabled: true } })).status === 403);
  check('an admin switches assistants on', (await call('/api/v1/ai-connections/settings', { ...A, method: 'PUT', body: { mcpEnabled: true, mcpAllowWrite: true } })).status === 200);
  const appr = await call(`/api/v1/oauth/requests/${rid}/approve`, { token: rm, method: 'POST', body: { scopes: ['ubos.read', 'ubos.write'] } });
  const back = new URL(appr.body.redirect ?? 'http://x/');
  check('approving sends the code back with state and iss', back.origin + back.pathname === REDIRECT && back.searchParams.get('state') === 's1' && back.searchParams.get('iss') === API && !!back.searchParams.get('code'), appr.body);
  check('a request can be approved only once', (await call(`/api/v1/oauth/requests/${rid}/approve`, { token: rm, method: 'POST', body: {} })).body.code === 'REQUEST_EXPIRED');
  const code = back.searchParams.get('code');

  // ── Token ──
  const tok = (form) => call('/oauth/token', { tenant: null, method: 'POST', form });
  check('a wrong PKCE verifier is refused', (await tok({ grant_type: 'authorization_code', code, code_verifier: pkce().verifier, client_id: CID, redirect_uri: REDIRECT })).body.error === 'invalid_grant');
  const t1 = await tok({ grant_type: 'authorization_code', code, code_verifier: p0.verifier, client_id: CID, redirect_uri: REDIRECT, resource: RES });
  check('the code becomes tokens', t1.status === 200 && t1.body.token_type === 'Bearer' && /^ubos_at_/.test(t1.body.access_token) && /^ubos_rt_/.test(t1.body.refresh_token) && t1.headers.get('cache-control') === 'no-store', t1.body);
  const AT = t1.body.access_token;

  // ── MCP, earlier protocol (initialize) ──
  const init = await legacy(AT, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'verify', version: '1' } });
  check('initialize answers with the asked version and tools', init.status === 200 && init.body.result.protocolVersion === '2025-06-18' && init.body.result.capabilities.tools && !init.headers.get('mcp-session-id'), init.body);
  check('a notification gets 202', (await mcpPost(AT, { jsonrpc: '2.0', method: 'notifications/initialized' }, { headers: { 'MCP-Protocol-Version': '2025-06-18' } })).status === 202);
  const list = await legacy(AT, 'tools/list');
  const names = list.body.result.tools.map((x) => x.name);
  check('tools are listed with schemas and hints', names.includes('search_leads') && names.includes('add_lead_note') && list.body.result.tools.every((x) => x.inputSchema?.type === 'object' && typeof x.annotations?.readOnlyHint === 'boolean'), names);
  const found = await tool(AT, 'search_leads', { query: `Mcp Own ${S}` });
  check('Arjun finds his own lead', found.structuredContent?.leads?.some((l) => l.id === mine.id), found);
  const hidden = await tool(AT, 'search_leads', { query: `Mcp Hidden ${S}` });
  check('…but not a colleague’s lead', !hidden.structuredContent?.leads?.some((l) => l.id === hers.id) && !JSON.stringify(hidden).includes('Mcp Hidden'), hidden);
  const peek = await tool(AT, 'get_lead', { leadId: hers.id });
  check('…not even by its id', peek.isError === true && /not found/i.test(peek.content[0].text), peek);
  const one = await tool(AT, 'get_lead', { leadId: mine.id });
  check('get_lead shows details and a link', one.structuredContent?.name === `Mcp Own ${S}` && one.structuredContent.url.includes(`/app/leads/${mine.id}`), one);
  const badArgs = await tool(AT, 'get_lead', { leadId: 'not-an-id' });
  check('bad arguments come back as a tool error', badArgs.isError === true && /Invalid arguments/.test(badArgs.content[0].text));
  const extra = await tool(AT, 'search_leads', { query: 'x', sql: 'DROP TABLE' });
  check('unknown arguments are refused', extra.isError === true);
  check('an unknown tool is an error', (await legacy(AT, 'tools/call', { name: 'delete_everything', arguments: {} })).body.error?.code === -32602);

  // ── MCP, modern protocol ──
  const disc = await modern(AT, 'server/discover');
  check('server/discover lists versions (both eras)', disc.status === 200 && disc.body.result.supportedVersions.includes('2026-07-28') && disc.body.result.supportedVersions.includes('2025-06-18') && disc.body.result.resultType === 'complete', disc.body);
  const mlist = await modern(AT, 'tools/list');
  check('modern tools/list works', mlist.status === 200 && mlist.body.result.tools.length >= 8);
  check('a header that does not match the body is refused', (await modern(AT, 'tools/list', {}, { 'Mcp-Method': 'tools/call' })).body?.error?.code === -32020);
  check('a missing version header is refused', (await mcpPost(AT, { jsonrpc: '2.0', id: 99, method: 'tools/list', params: { _meta: META } }, { headers: { 'Mcp-Method': 'tools/list' } })).body?.error?.code === -32020);
  const unsup = await mcpPost(AT, { jsonrpc: '2.0', id: 98, method: 'tools/list', params: { _meta: { ...META, 'io.modelcontextprotocol/protocolVersion': '1900-01-01' } } }, { headers: { 'MCP-Protocol-Version': '1900-01-01', 'Mcp-Method': 'tools/list' } });
  check('an unknown version gets the supported list', unsup.status === 400 && unsup.body.error.code === -32022 && unsup.body.error.data.supported.includes('2026-07-28'), unsup.body);
  check('a tool name header must match', (await modern(AT, 'tools/call', { name: 'search_leads', arguments: {} }, { 'Mcp-Name': 'get_lead' })).body?.error?.code === -32020);
  const mcall = await modern(AT, 'tools/call', { name: 'my_tasks', arguments: {} });
  check('modern tools/call works', mcall.status === 200 && Array.isArray(mcall.body.result.structuredContent?.tasks), mcall.body);
  check('an unknown method is 404', (await modern(AT, 'resources/list')).status === 404);
  check('GET on the MCP address is not allowed', (await fetch(`${API}/mcp/mycompany`, { headers: { Authorization: `Bearer ${AT}` } })).status === 405);
  check('a foreign web page (Origin) is refused', (await legacy(AT, 'tools/list', {}, { headers: { Origin: 'https://evil.example.com' } })).status === 403);
  check('the token does not work for another organization', (await legacy(AT, 'tools/list', {}, { org: 'abc' })).status === 401);
  check('a made-up token is refused', (await legacy(`ubos_at_${b64url(randomBytes(32))}`, 'tools/list')).status === 401);

  // ── Changes, as Arjun ──
  const note = await tool(AT, 'add_lead_note', { leadId: mine.id, note: `Called from Claude ${S}` });
  check('add a note to his lead', note.structuredContent?.ok === true, note);
  check('…not to a colleague’s lead', (await tool(AT, 'add_lead_note', { leadId: hers.id, note: 'x' })).isError === true);
  const fu = await tool(AT, 'schedule_follow_up', { leadId: mine.id, dueAt: new Date(Date.now() + 86_400_000).toISOString(), note: 'Call back' });
  check('schedule a follow-up', fu.structuredContent?.ok === true, fu);
  check('a follow-up in the past is refused', (await tool(AT, 'schedule_follow_up', { leadId: mine.id, dueAt: '2020-01-01T10:00:00+05:30' })).isError === true);
  const mv = await tool(AT, 'move_lead_stage', { leadId: mine.id, stage: 'Contacted' });
  check('move the lead to a stage by name', mv.structuredContent?.stage === 'Contacted', mv);
  check('an unknown stage is explained', /No stage/.test((await tool(AT, 'move_lead_stage', { leadId: mine.id, stage: 'Moon' })).content?.[0]?.text ?? ''));
  const nl = await tool(AT, 'create_lead', { businessLineId: VASTU, name: `Mcp New ${S}`, mobile: `98401${S.slice(-5)}`, remark: 'From an AI assistant' });
  check('add a lead', !!nl.structuredContent?.leadId, nl);
  const tk = await tool(AT, 'create_task', { title: `Mcp task ${S}`, dueAt: new Date(Date.now() + 3_600_000).toISOString(), leadId: mine.id });
  check('create a task on his lead', tk.structuredContent?.ok === true, tk);
  const lead = (await call(`/api/v1/leads/${mine.id}`, { token: rm, workspace: VASTU })).body;
  check('the note is on the lead, as Arjun', JSON.stringify(lead).includes(`Called from Claude ${S}`), JSON.stringify(lead).slice(0, 200));
  const audit = (await call('/api/v1/audit-logs?limit=100', A)).body;
  const acts = (audit.items ?? audit.rows ?? audit).filter((x) => String(x.action).includes('by_assistant'));
  check('changes are audited as Arjun via the assistant', acts.length >= 4 && acts.every((x) => (x.newValue?.via ?? x.new_value?.via ?? 'ai_assistant') === 'ai_assistant'), acts.slice(0, 2));

  // ── Code reuse cuts the connection ──
  check('the same code cannot be used twice', (await tok({ grant_type: 'authorization_code', code, code_verifier: p0.verifier, client_id: CID, redirect_uri: REDIRECT })).body.error === 'invalid_grant');
  check('…and the connection made with it is ended', (await legacy(AT, 'tools/list')).status === 401);

  // ── Read-only connection ──
  const ro = await connect(rm, ['ubos.read']);
  check('a read-only connection is made', !!ro.access && ro.tk.body.scope === 'ubos.read', ro.tk.body);
  const roNames = (await legacy(ro.access, 'tools/list')).body.result.tools.map((x) => x.name);
  check('read-only: change tools are not listed', !roNames.includes('add_lead_note') && roNames.includes('search_leads'));
  const roCall = await legacy(ro.access, 'tools/call', { name: 'add_lead_note', arguments: { leadId: mine.id, note: 'x' } });
  check('read-only: a change is refused with insufficient_scope', roCall.status === 403 && (roCall.headers.get('www-authenticate') ?? '').includes('insufficient_scope'), roCall.status);

  // ── Refresh tokens rotate; an old one ends the connection ──
  const rw = await connect(rm);
  const r1 = await tok({ grant_type: 'refresh_token', refresh_token: rw.refresh, client_id: rw.clientId });
  check('a refresh gives new tokens', r1.status === 200 && r1.body.refresh_token !== rw.refresh && r1.body.access_token !== rw.access, r1.body);
  check('the old access token stops working', (await legacy(rw.access, 'tools/list')).status === 401);
  check('a refresh for another client is refused', (await tok({ grant_type: 'refresh_token', refresh_token: r1.body.refresh_token, client_id: ro.clientId })).body.error === 'invalid_grant');
  check('asking for more access on refresh is refused', (await tok({ grant_type: 'refresh_token', refresh_token: r1.body.refresh_token, client_id: rw.clientId, scope: 'ubos.read ubos.write admin' })).body.error === 'invalid_scope');
  check('re-using an old refresh token is refused', (await tok({ grant_type: 'refresh_token', refresh_token: rw.refresh, client_id: rw.clientId })).body.error === 'invalid_grant');
  check('…and ends the connection', (await legacy(r1.body.access_token, 'tools/list')).status === 401);

  // ── Admin controls ──
  const c3 = await connect(rm);
  check('the person sees the connection', (await call('/api/v1/ai-connections/me', { token: rm })).body.connections.length >= 1);
  check('a salesperson cannot see everyone’s connections', (await call('/api/v1/ai-connections', { token: rm })).status === 403);
  await call('/api/v1/ai-connections/settings', { ...A, method: 'PUT', body: { mcpAllowWrite: false } });
  const noWrite = await tool(c3.access, 'add_lead_note', { leadId: mine.id, note: 'x' });
  check('read only for everyone: changes are refused', noWrite.isError === true || noWrite.status === 403, noWrite);
  check('…and change tools disappear', !(await legacy(c3.access, 'tools/list')).body.result.tools.some((x) => x.name === 'create_lead'));
  await call('/api/v1/ai-connections/settings', { ...A, method: 'PUT', body: { mcpAllowWrite: true } });
  const myConn = (await call('/api/v1/ai-connections/me', { token: rm })).body.connections[0];
  check('nobody else can end Arjun’s connection from “my connections”', (await call(`/api/v1/ai-connections/me/${myConn.id}`, { token: manager, method: 'DELETE' })).status === 404);
  await call(`/api/v1/ai-connections/me/${myConn.id}`, { token: rm, method: 'DELETE' });
  const c4 = await connect(rm);
  const rv = await call('/oauth/revoke', { tenant: null, method: 'POST', form: { token: c4.refresh, client_id: c4.clientId } });
  check('revoking a token (RFC 7009) ends the connection', rv.status === 200 && (await legacy(c4.access, 'tools/list')).status === 401);
  const c5 = await connect(rm);
  const off = await call('/api/v1/ai-connections/settings', { ...A, method: 'PUT', body: { mcpEnabled: false } });
  check('switching assistants off ends every connection', off.body.ended >= 1 && (await legacy(c5.access, 'tools/list')).status === 401, off.body);
  const auditAll = (await call('/api/v1/audit-logs?limit=200', A)).body;
  const actions = (auditAll.items ?? auditAll.rows ?? auditAll).map((x) => x.action);
  check('approvals, revocations and settings are audited', ['mcp.authorized', 'mcp.revoked', 'mcp.settings_changed'].every((x) => actions.includes(x)), [...new Set(actions)].slice(0, 20));
} finally {
  await call('/api/v1/ai-connections/settings', { ...A, method: 'PUT', body: { mcpEnabled: false } });
}
console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll AI assistant (MCP) checks passed');
process.exit(failures ? 1 : 0);
