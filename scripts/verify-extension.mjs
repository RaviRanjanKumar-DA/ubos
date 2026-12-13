// End-to-end checks for slice 6.10: the UBOS browser extension. Sign-in through the shared OAuth server with a
// chromiumapp.org return address, the extension API (lookup, save lead, note, follow-up) with the person's own
// permissions, token audience (extension vs AI assistant vs another organization), origin checks, the admin switch,
// sign-out, rate limits, the packed zip and manifest, and the page readers (LinkedIn, Gmail, WhatsApp Web).
// Usage: npm run verify:extension   (API running, fresh seed)
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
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
const EXT = (org = 'mycompany') => `${API}/ext/${org}`;
const REDIRECT = 'https://abcdefghijklmnopabcdefghijklmnop.chromiumapp.org/';
const ORIGIN = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';
const A = { token: admin };

const mine = (await call('/api/v1/leads', { token: rm, workspace: VASTU, method: 'POST', body: { name: `Ext Own ${S}`, mobile: `98413${S.slice(-5)}`, email: `ext.own.${S}@example.com`, source: 'website', customFields: { property_type: 'Home' } } })).body;
const hers = (await call('/api/v1/leads', { token: manager, workspace: VASTU, method: 'POST', body: { name: `Ext Hidden ${S}`, mobile: `98412${S.slice(-5)}`, email: `ext.hidden.${S}@example.com`, source: 'website', ownerId: NEHA, customFields: { property_type: 'Home' } } })).body;

const ext = (token, path, { method = 'GET', body, org = 'mycompany', origin = ORIGIN } = {}) => fetch(`${API}/ext/v1/${org}${path}`, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(origin ? { Origin: origin } : {}) }, body: body ? JSON.stringify(body) : undefined })
  .then(async (r) => ({ status: r.status, headers: r.headers, body: await r.json().catch(() => null) }));

const clients = new Map(); // one registration per return address, as the extension does (registration is rate limited)
async function connect(who, { org = 'mycompany', tenant = 'mycompany', resource = EXT(org), scope = 'ubos.read ubos.write', redirect = REDIRECT } = {}) {
  const reg = clients.get(redirect) ?? await call('/oauth/register', { tenant: null, method: 'POST', body: { client_name: 'UBOS browser extension (Chrome)', redirect_uris: [redirect], token_endpoint_auth_method: 'none' } });
  clients.set(redirect, reg);
  const clientId = reg.body.client_id;
  const p = pkce();
  const q = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: redirect, code_challenge: p.challenge, code_challenge_method: 'S256', state: `st${S}`, scope, resource });
  const az = await call(`/oauth/authorize?${q}`, { tenant: null, redirect: 'manual' });
  const reqId = new URL(az.headers.get('location') ?? 'http://x/').searchParams.get('request');
  const shown = await call(`/api/v1/oauth/requests/${reqId}`, { token: who, tenant });
  const ap = await call(`/api/v1/oauth/requests/${reqId}/approve`, { token: who, tenant, method: 'POST', body: { scopes: ['ubos.read'] } });
  const back = ap.body.redirect ? new URL(ap.body.redirect) : null;
  const code = back?.searchParams.get('code');
  const tk = await call('/oauth/token', { tenant: null, method: 'POST', form: { grant_type: 'authorization_code', code, code_verifier: p.verifier, client_id: clientId, redirect_uri: redirect, resource } });
  return { reg, clientId, az, reqId, shown, ap, back, tk, access: tk.body.access_token, refresh: tk.body.refresh_token };
}

try {
  // ── Discovery ──
  const prm = await call('/.well-known/oauth-protected-resource/ext/mycompany', { tenant: null });
  check('extension metadata names the extension address and the sign-in server', prm.status === 200 && prm.body.resource === EXT() && prm.body.authorization_servers?.[0] === API, prm.body);
  check('an unknown organization has no extension metadata', (await call('/.well-known/oauth-protected-resource/ext/nope-org', { tenant: null })).status === 404);
  const un = await ext(null, '/me');
  check('without a token the extension API asks for sign-in (points to its own metadata)', un.status === 401 && (un.headers.get('www-authenticate') ?? '').includes('/.well-known/oauth-protected-resource/ext/mycompany'), un);

  // ── Sign-in ──
  const evil = await connect(rm, { redirect: 'https://evil.example.com/cb' });
  check('a website cannot ask for an extension sign-in (phishing link)', (evil.az.headers.get('location') ?? '').includes('error=invalid_request') && !evil.reqId, evil.az.headers.get('location'));
  const fake = await connect(rm, { redirect: 'https://abcdefghijklmnop.chromiumapp.org.evil.example.com/' });
  check('a look-alike chromiumapp.org address is refused', (fake.az.headers.get('location') ?? '').includes('error=invalid_request'), fake.az.headers.get('location'));
  const c = await connect(rm);
  check('the extension registers with its chromiumapp.org return address', c.reg.status === 201, c.reg.body);
  check('the approval page knows it is the browser extension and that it is allowed by default', c.shown.body.kind === 'ext' && c.shown.body.enabled === true, c.shown.body);
  check('approval returns the code to the extension with state and iss', c.back?.origin === new URL(REDIRECT).origin && c.back.searchParams.get('state') === `st${S}` && c.back.searchParams.get('iss') === API, c.ap.body);
  check('the extension gets tokens (it may save leads even if only read was ticked; UBOS permissions still apply)', c.tk.status === 200 && c.tk.body.scope === 'ubos.read ubos.write', c.tk.body);
  const AT = c.access;

  // ── Who am I ──
  const m1 = await ext(AT, '/me');
  check('me: Arjun, his organization and business lines', m1.status === 200 && m1.body.user && m1.body.businessLines.some((b) => b.id === VASTU && b.canCreateLeads), m1.body);
  check('responses are not cached', m1.headers.get('cache-control') === 'no-store');
  check('a web page origin is refused even with a valid token', (await ext(AT, '/me', { origin: 'https://evil.example.com' })).status === 403);
  check('a look-alike extension origin is refused', (await ext(AT, '/me', { origin: 'chrome-extension://x' })).status === 403);
  check('a call with no Origin (background worker) is allowed', (await ext(AT, '/me', { origin: null })).status === 200);

  // ── Lookup ──
  const l1 = await ext(AT, `/lookup?mobile=${encodeURIComponent(`+91 98413${S.slice(-5)}`)}`);
  check('lookup by mobile finds his lead and shows it', l1.status === 200 && l1.body.lead?.id === mine.id && l1.body.matches[0]?.match === 'mobile', l1.body);
  const l2 = await ext(AT, `/lookup?email=EXT.OWN.${S}@example.com`);
  check('lookup by email (any case) finds it', l2.body.lead?.id === mine.id && l2.body.matches[0]?.match === 'email', l2.body);
  const l3 = await ext(AT, `/lookup?mobile=98412${S.slice(-5)}&email=ext.hidden.${S}@example.com&name=${encodeURIComponent(`Ext Hidden ${S}`)}`);
  check('a lead he may not see is never found (mobile, email or name)', l3.status === 200 && !l3.body.lead && !l3.body.matches.some((x) => x.id === hers.id), l3.body);
  const l4 = await ext(AT, `/lookup?name=${encodeURIComponent(`Ext Own ${S}`)}`);
  check('a name alone gives a possible match only (no record opened)', l4.body.matches.some((x) => x.id === mine.id && x.match === 'name') && !l4.body.lead, l4.body);
  check('a bad email is refused', (await ext(AT, '/lookup?email=not-an-email')).status === 400);
  check('unknown lookup fields are refused', (await ext(AT, '/lookup?where=1')).status === 400);
  check('another person’s lead cannot be opened by id', (await ext(AT, `/leads/${hers.id}`)).status === 400);

  // ── Save ──
  const n1 = await ext(AT, '/leads', { method: 'POST', body: { businessLineId: VASTU, name: `Ext Saved ${S}`, mobile: `98414${S.slice(-5)}`, title: 'Founder', company: 'Acme Infra', source: 'linkedin', pageUrl: 'https://www.linkedin.com/in/test-person/' } });
  check('save a lead from LinkedIn', n1.status === 201 && !!n1.body.leadId, n1.body);
  const saved = (await call(`/api/v1/leads/${n1.body.leadId}`, { token: admin, workspace: VASTU })).body; // assignment rules pick the owner
  check('the lead keeps the source, and the remark has the job and page', saved.source === 'linkedin' && JSON.stringify(saved).includes('Founder at Acme Infra') && JSON.stringify(saved).includes('Saved from https://www.linkedin.com/in/test-person/'), JSON.stringify(saved).slice(0, 300));
  check('a javascript: page address is refused', (await ext(AT, '/leads', { method: 'POST', body: { businessLineId: VASTU, name: 'X Y', mobile: '9876500000', pageUrl: 'javascript:alert(1)' } })).status === 400);
  check('an unknown source is refused', (await ext(AT, '/leads', { method: 'POST', body: { businessLineId: VASTU, name: 'X Y', mobile: '9876500000', source: 'admin' } })).status === 400);
  check('extra fields (ownerId…) are refused', (await ext(AT, '/leads', { method: 'POST', body: { businessLineId: VASTU, name: 'X Y', mobile: '9876500000', ownerId: NEHA } })).status === 400);
  check('a lead without mobile or email is refused', (await ext(AT, '/leads', { method: 'POST', body: { businessLineId: VASTU, name: 'X Y' } })).status === 400);
  check('a business line that is not his is refused', (await ext(AT, '/leads', { method: 'POST', body: { businessLineId: '00000000-0000-4000-8000-000000000000', name: 'X Y', mobile: '9876500000' } })).status === 400);
  check('a note on his lead', (await ext(AT, `/leads/${mine.id}/notes`, { method: 'POST', body: { note: `From Gmail ${S}` } })).status === 200);
  check('no note on a lead he may not change', (await ext(AT, `/leads/${hers.id}/notes`, { method: 'POST', body: { note: 'x' } })).status === 400);
  check('a follow-up on his lead', (await ext(AT, `/leads/${mine.id}/follow-ups`, { method: 'POST', body: { dueAt: new Date(Date.now() + 86_400_000).toISOString(), note: 'Call back' } })).status === 200);
  check('a follow-up in the past is refused', (await ext(AT, `/leads/${mine.id}/follow-ups`, { method: 'POST', body: { dueAt: new Date(Date.now() - 86_400_000).toISOString() } })).status === 400);
  const audit = (await call('/api/v1/audit-logs?limit=100', A)).body;
  const acts = (audit.items ?? audit.rows ?? audit).filter((x) => String(x.action).endsWith('_by_extension'));
  check('changes are audited as made via the browser extension', acts.length >= 3 && acts.every((x) => (x.newValue ?? x.new_value)?.via === 'browser_extension'), acts.slice(0, 2));
  check('the connection is audited', (audit.items ?? audit.rows ?? audit).some((x) => x.action === 'extension.authorized'));

  // ── Audience ──
  await call('/api/v1/ai-connections/settings', { ...A, method: 'PUT', body: { mcpEnabled: true } });
  const asMcp = await connect(rm, { resource: `${API}/mcp/mycompany`, redirect: 'http://localhost:4595/callback' });
  check('(an AI assistant connection for comparison)', !!asMcp.access, asMcp.tk.body);
  check('an AI assistant token does not work on the extension API', (await ext(asMcp.access, '/me')).status === 401);
  const mcpCall = await fetch(`${API}/mcp/mycompany`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${AT}`, 'MCP-Protocol-Version': '2025-06-18' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
  check('an extension token does not work on the AI assistant address', mcpCall.status === 401);
  const other = await connect(abc, { org: 'abc', tenant: 'abc' });
  check('(another organization connects its own extension)', !!other.access, other.tk.body);
  check('a token of another organization does not work here', (await ext(other.access, '/me')).status === 401);
  check('a token for this organization does not work on another', (await ext(AT, '/me', { org: 'abc' })).status === 401);
  const mineList = (await call('/api/v1/extension/me', { token: rm })).body;
  check('My browsers lists the extension connection and the address', mineList.connections?.length >= 1 && mineList.address === EXT(), mineList);
  const aiList = (await call('/api/v1/ai-connections/me', { token: rm })).body;
  check('AI assistants does not list the extension', aiList.connections.every((x) => x.id !== mineList.connections[0].id) && aiList.connections.length >= 1, aiList);
  await call('/api/v1/ai-connections/settings', { ...A, method: 'PUT', body: { mcpEnabled: false } });
  check('switching AI assistants off does not sign out the extension', (await ext(AT, '/me')).status === 200);
  check('…but it ends the assistant', (await call('/oauth/token', { tenant: null, method: 'POST', form: { grant_type: 'refresh_token', refresh_token: asMcp.refresh, client_id: asMcp.clientId } })).body.error === 'invalid_grant');

  // ── Refresh ──
  const r1 = await call('/oauth/token', { tenant: null, method: 'POST', form: { grant_type: 'refresh_token', refresh_token: c.refresh, client_id: c.clientId, resource: EXT() } });
  check('the extension refreshes its sign-in', r1.status === 200 && !!r1.body.access_token, r1.body);
  const AT2 = r1.body.access_token;
  check('the new token works', (await ext(AT2, '/me')).status === 200);

  // ── Admin switch and sign-out ──
  check('a salesperson cannot switch the extension off', (await call('/api/v1/extension/settings', { token: rm, method: 'PUT', body: { extensionEnabled: false } })).status === 403);
  check('a salesperson cannot see everyone’s browsers', (await call('/api/v1/extension', { token: rm })).status === 403);
  check('another person cannot sign out Arjun’s browser from their own list', (await call(`/api/v1/extension/me/${mineList.connections[0].id}`, { token: manager, method: 'DELETE' })).status === 404);
  const off = await call('/api/v1/extension/settings', { ...A, method: 'PUT', body: { extensionEnabled: false } });
  check('an admin switches the extension off, which signs out every browser', off.status === 200 && off.body.ended >= 1, off.body);
  check('the extension API then refuses', (await ext(AT2, '/me')).status === 401);
  const c2 = await connect(rm);
  check('no new connection while switched off', c2.shown.body.enabled === false && c2.ap.body.code === 'EXTENSION_DISABLED', c2.ap.body);
  await call('/api/v1/extension/settings', { ...A, method: 'PUT', body: { extensionEnabled: true } });
  check('old tokens stay dead after switching back on', (await ext(AT2, '/me')).status === 401);
  const c3 = await connect(rm);
  check('a new connection works again', (await ext(c3.access, '/me')).status === 200);
  const own = (await call('/api/v1/extension/me', { token: rm })).body.connections[0];
  check('Arjun signs out his browser', (await call(`/api/v1/extension/me/${own.id}`, { token: rm, method: 'DELETE' })).status === 200);
  check('…and its token stops working', (await ext(c3.access, '/me')).status === 401);

  // ── Rate limit ──
  const c4 = await connect(rm);
  let limited = false;
  for (let i = 0; i < 32 && !limited; i++) limited = (await ext(c4.access, `/leads/${mine.id}/notes`, { method: 'POST', body: { note: `burst ${i}` } })).status === 429;
  check('changes are rate limited per browser (30 a minute)', limited);

  // ── Package ──
  execFileSync(process.execPath, [join(ROOT, 'scripts/build-extension.mjs')], { stdio: 'ignore' });
  const zipPath = join(ROOT, 'apps/web/public/downloads/ubos-extension.zip');
  const zip = existsSync(zipPath) ? readFileSync(zipPath) : Buffer.alloc(0);
  const entries = {};
  for (let i = 0; i + 30 < zip.length && zip.readUInt32LE(i) === 0x04034b50;) {
    const n = zip.readUInt16LE(26 + i), x = zip.readUInt16LE(28 + i), size = zip.readUInt32LE(18 + i);
    const name = zip.subarray(i + 30, i + 30 + n).toString();
    entries[name] = inflateRawSync(zip.subarray(i + 30 + n + x, i + 30 + n + x + size));
    i += 30 + n + x + size;
  }
  check('the zip holds the extension and it unpacks', ['manifest.json', 'background.js', 'sidepanel.js', 'extractors.js', 'icons/128.png'].every((f) => entries[f]?.length > 0), Object.keys(entries));
  const mf = JSON.parse(entries['manifest.json']?.toString() ?? '{}');
  const allPerms = [...(mf.permissions ?? []), ...(mf.host_permissions ?? [])];
  check('manifest: MV3, no broad or sensitive permissions (no <all_urls>, tabs, cookies, webRequest, history)', mf.manifest_version === 3 && !allPerms.some((p) => /<all_urls>|^\*:|^tabs$|cookies|webRequest|history|debugger|clipboardRead/.test(p)) && (mf.host_permissions ?? []).every((h) => /^https:\/\/(www\.linkedin\.com|mail\.google\.com|web\.whatsapp\.com)\/\*$/.test(h)), allPerms);
  const csp = mf.content_security_policy?.extension_pages ?? '';
  check('manifest: strict page policy (no eval, no inline, no remote scripts)', /script-src 'self'(;|$)/.test(csp) && !/unsafe/.test(csp) && /object-src 'none'/.test(csp), csp);
  const srcAll = ['background.js', 'sidepanel.js', 'address.js', 'extractors.js'].map((f) => entries[f]?.toString() ?? '').join('\n');
  check('extension code never writes HTML from data (no innerHTML / insertAdjacentHTML / eval)', !/innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/.test(srcAll));
  check('only its own pages may message the background worker', /sender\.id !== chrome\.runtime\.id \|\| !String\(sender\.url \?\? ''\)\.startsWith\(chrome\.runtime\.getURL\(''\)\)/.test(entries['background.js']?.toString() ?? ''));
  check('one refresh at a time (rotated refresh tokens are never sent twice)', /refreshing \?\?=/.test(entries['background.js']?.toString() ?? ''));

  // ── Page readers (needs Playwright; skipped where it is not installed) ──
  let pw = null;
  try { pw = createRequire(import.meta.url)('playwright'); } catch { console.log('SKIP  page readers (Playwright not installed)'); }
  if (pw) {
    const browser = await pw.chromium.launch();
    const page = await browser.newPage();
    const code = entries['extractors.js'].toString();
    const read = async (url, html) => {
      await page.route('**/*', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: html }));
      await page.goto(url);
      await page.unroute('**/*');
      return page.evaluate(code);
    };
    const li = await read('https://www.linkedin.com/in/priya-sharma-123/?trk=x', '<title>Priya Sharma | LinkedIn</title><main><h1>Priya Sharma</h1><div class="text-body-medium break-words">Head of Sales at Kiran Builders</div><span class="text-body-small inline t-black--light break-words">Pune, Maharashtra</span><a href="mailto:priya@kiran.in">priya@kiran.in</a></main>');
    check('LinkedIn: name, title, company, city, email and a clean profile address', li.site === 'linkedin' && li.name === 'Priya Sharma' && li.company === 'Kiran Builders' && li.city === 'Pune, Maharashtra' && li.email === 'priya@kiran.in' && li.pageUrl === 'https://www.linkedin.com/in/priya-sharma-123/', li);
    const li2 = await read('https://www.linkedin.com/feed/', '<main></main>');
    check('LinkedIn feed: asks to open a profile', li2.site === 'linkedin' && !li2.name && !!li2.hint, li2);
    const gm = await read('https://mail.google.com/mail/u/0/#inbox/FMfcg', '<title>Inbox - me@mycompany.in - Gmail</title><h2 class="hP">Site visit for 3BHK</h2><span class="gD" email="rahul.verma@tatarealty.com" name="Rahul Verma">Rahul Verma</span><span class="g2" email="me@mycompany.in" name="me">me</span>');
    check('Gmail: sender (not me), company from the domain, subject as a note, no private thread link', gm.site === 'gmail' && gm.email === 'rahul.verma@tatarealty.com' && gm.name === 'Rahul Verma' && gm.company === 'tatarealty' && gm.note === 'Email: Site visit for 3BHK' && gm.pageUrl === 'https://mail.google.com/', gm);
    const gm2 = await read('https://mail.google.com/mail/u/1/#inbox/x', '<title>Inbox - me@mycompany.in - Gmail</title><span class="gD" email="someone@gmail.com" name="">someone</span>');
    check('Gmail: no company for a free mail address', gm2.email === 'someone@gmail.com' && !gm2.company, gm2);
    const wa = await read('https://web.whatsapp.com/', '<div id="main"><header><span dir="auto" title="Anita Desai">Anita Desai</span></header><div data-id="false_919812345678@c.us_3EB0ABC"></div></div>');
    check('WhatsApp Web: name and number of the open chat', wa.site === 'whatsapp_web' && wa.name === 'Anita Desai' && wa.mobile === '+919812345678', wa);
    const wa2 = await read('https://web.whatsapp.com/', '<div id="main"><header><span dir="auto" title="Family">Family</span></header><div data-id="false_120363@g.us_3EB0ABC_919812345678@c.us"></div></div>');
    check('WhatsApp Web: group chats are skipped', !wa2.mobile && !!wa2.hint, wa2);
    const xss = await read('https://www.linkedin.com/in/x/', '<main><h1>&lt;img src=x onerror=alert(1)&gt;‮Evil\u0000</h1></main>');
    check('page text comes back as plain text (control and direction characters removed)', typeof xss.name === 'string' && !/[\u0000‮]/.test(xss.name), xss);
    const other = await read('https://example.com/', '<p>hi</p>');
    check('other sites are not read', other.site === null, other);
    await browser.close();
  }
} catch (e) {
  console.error(e);
  failures++;
}
console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll browser extension checks passed');
process.exit(failures ? 1 : 0);
