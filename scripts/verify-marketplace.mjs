// End-to-end checks for slice 7.4 (app marketplace): building an app, manifest rules, private vs listed apps,
// installing with consent and settings, the app's own key and signed webhook, setup / removal calls, lead-page tabs
// (signed context) and buttons, switching off, updates that need new consent, UBOS review (approve, ask for changes,
// suspend, restore), and security: permissions, other organizations, secrets never shown again, audit.
// Usage: npm run verify:marketplace   (API running in development mode, fresh seed)
// A stand-in app runs inside this script on port 4597.

import http from 'node:http';
import { createHmac } from 'node:crypto';

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
const PORT = 4597;
const APP = `http://localhost:${PORT}`;
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 500)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body, raw } = {}) {
  const h = { 'Content-Type': 'application/json' };
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  if (workspace) h['X-Workspace'] = workspace;
  const res = await fetch(API + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json, text: raw ? text : undefined };
}
const login = async (id, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier: id, password: PASSWORD } })).body.accessToken;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sigOk = (secret, body, header) => {
  const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header ?? '');
  return !!m && createHmac('sha256', secret).update(`${m[1]}.${body}`).digest('hex') === m[2];
};

// ── Stand-in app ──
const got = { install: [], uninstall: [], hook: [], action: [], settings: [] };
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const path = req.url.split('?')[0];
    const entry = { body, json: (() => { try { return JSON.parse(body); } catch { return null; } })(), sig: req.headers['x-ubos-signature'], event: req.headers['x-ubos-event'] };
    if (path === '/install') {
      if (entry.json?.type === 'settings') { got.settings.push(entry); res.writeHead(200).end('{}'); return; }
      got.install.push(entry);
      if (entry.json?.settings?.mode === 'fail') { res.writeHead(500).end('no'); return; }
      res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"ok":true}'); return;
    }
    if (path === '/uninstall') { got.uninstall.push(entry); res.writeHead(200).end('{}'); return; }
    if (path === '/hook') { got.hook.push(entry); res.writeHead(200).end('{}'); return; }
    if (path === '/action') { got.action.push(entry); res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ message: 'Sent to Books', link: 'https://books.example.com/x/1', extra: 'ignored' })); return; }
    if (path === '/tab') { res.writeHead(200, { 'Content-Type': 'text/html' }).end('<p>tab</p>'); return; }
    res.writeHead(404).end();
  });
});
await new Promise((r) => server.listen(PORT, r));

const manifest = (extra = {}) => ({
  scopes: ['leads:read', 'meta:read'], events: ['lead.created'], webhookUrl: `${APP}/hook`, installUrl: `${APP}/install`, uninstallUrl: `${APP}/uninstall`,
  settings: [{ key: 'token', label: 'Books token', type: 'secret', required: true }, { key: 'mode', label: 'Mode', type: 'select', options: ['ok', 'fail'] }, { key: 'sync', label: 'Sync', type: 'checkbox' }],
  leadTab: { label: 'Books', url: `${APP}/tab?x=1` }, leadActions: [{ key: 'push', label: 'Send to Books', url: `${APP}/action` }], ...extra,
});
const stamp = Date.now().toString(36);
const KEY = `books-${stamp}`;

try {
  const admin = await login('admin@mycompany.local');
  const manager = await login('manager@mycompany.local');
  const abc = await login('admin@abc.local', 'abc');
  const A = (path, method = 'GET', body) => call(path, { token: admin, method, body });
  const B = (path, method = 'GET', body) => call(path, { tenant: 'abc', token: abc, method, body });
  const owner = (await call('/platform/v1/auth/login', { tenant: null, method: 'POST', body: { email: 'owner@ubos.local', password: PASSWORD } })).body.accessToken;
  const P = (path, method = 'GET', body) => call(`/platform/v1${path}`, { tenant: null, token: owner, method, body });
  const me = (await call('/api/v1/auth/me', { token: admin })).body;
  const W = me.workspaces.find((w) => w.name.startsWith('Vastu')).id;

  // ── Permissions ──
  check('manager cannot open the marketplace', (await call('/api/v1/apps', { token: manager })).status === 403);
  check('manager cannot build apps', (await call('/api/v1/app-builder', { token: manager, method: 'POST', body: {} })).status === 403);
  check('a company login cannot use the review console', [401, 403].includes((await call('/platform/v1/apps', { tenant: null, token: admin })).status));

  // ── Build: validation ──
  const base = { key: KEY, name: 'Books Sync', tagline: 'Send leads to your books', description: 'Keeps your books in step with UBOS leads.', publisher: 'Test Co', category: 'accounting', version: '1.0.0' };
  const bad1 = await A('/api/v1/app-builder', 'POST', { ...base, key: 'Bad Key', manifest: manifest() });
  check('bad app address refused', bad1.status === 400);
  const bad2 = await A('/api/v1/app-builder', 'POST', { ...base, manifest: { ...manifest(), scopes: ['admin:all'] } });
  check('unknown permission refused', bad2.status === 400);
  const bad3 = await A('/api/v1/app-builder', 'POST', { ...base, manifest: manifest({ webhookUrl: null }) });
  check('events without a webhook refused', bad3.status === 400 && bad3.body.code === 'INVALID_MANIFEST', bad3.body);
  const bad4 = await A('/api/v1/app-builder', 'POST', { ...base, manifest: manifest({ leadTab: { label: 'X', url: 'http://localhost:3030/app/leads' } }) });
  check('a tab on UBOS’s own address refused', bad4.status === 400 && bad4.body.code === 'INVALID_MANIFEST', bad4.body);
  const bad5 = await A('/api/v1/app-builder', 'POST', { ...base, manifest: { ...manifest(), scopes: [] } });
  check('lead tab without leads:read refused', bad5.status === 400);
  const bad6 = await A('/api/v1/app-builder', 'POST', { ...base, manifest: manifest(), ownerTenantId: 'x' });
  check('unknown fields refused', bad6.status === 400);

  // ── Build ──
  const made = await A('/api/v1/app-builder', 'POST', { ...base, manifest: manifest() });
  check('app made, private, with a signing secret', made.status === 201 && made.body.status === 'draft' && made.body.listed === false && /^appsec_/.test(made.body.signingSecret), made.body);
  const APPID = made.body.id;
  const SECRET = made.body.signingSecret;
  check('signing secret not shown in the list', !JSON.stringify((await A('/api/v1/app-builder')).body).includes(SECRET));
  check('same address taken', (await A('/api/v1/app-builder', 'POST', { ...base, manifest: manifest() })).body.code === 'KEY_TAKEN');
  check('own private app in our catalogue', (await A('/api/v1/apps')).body.apps.some((a) => a.id === APPID && a.own && !a.listed));
  check('another organization does not see a private app', !(await B('/api/v1/apps')).body.apps.some((a) => a.id === APPID));
  check('another organization cannot install it', (await B(`/api/v1/apps/${APPID}/install`, 'POST', { accept: true, settings: { token: 'x' } })).status === 404);
  check('another organization cannot edit it', (await B(`/api/v1/app-builder/${APPID}`, 'PUT', { name: base.name, tagline: base.tagline, description: base.description, publisher: base.publisher, category: base.category, version: '9.0.0', manifest: manifest() })).status === 404);

  // ── Install ──
  check('install needs consent', (await A(`/api/v1/apps/${APPID}/install`, 'POST', { settings: { token: 't' } })).status === 400);
  const noTok = await A(`/api/v1/apps/${APPID}/install`, 'POST', { accept: true, settings: {} });
  check('required setting checked', noTok.body.code === 'INVALID_SETTINGS', noTok.body);
  check('bad option refused', (await A(`/api/v1/apps/${APPID}/install`, 'POST', { accept: true, settings: { token: 't', mode: 'nope' } })).body.code === 'INVALID_SETTINGS');
  check('unknown business line refused', (await A(`/api/v1/apps/${APPID}/install`, 'POST', { accept: true, settings: { token: 't' }, workspaceId: '00000000-0000-4000-8000-000000000000' })).status === 400);
  const failed = await A(`/api/v1/apps/${APPID}/install`, 'POST', { accept: true, settings: { token: 'tok-1', mode: 'fail' } });
  check('a setup the app refuses installs nothing', failed.status === 502 && failed.body.code === 'APP_SETUP_FAILED' && (await A('/api/v1/apps/installed')).body.installs.length === 0, failed.body);
  const failedKey = got.install.at(-1)?.json?.apiKey;
  const SECRET_VALUE = `tok-${stamp}`;
  const ok = await A(`/api/v1/apps/${APPID}/install`, 'POST', { accept: true, settings: { token: SECRET_VALUE, mode: 'ok', sync: true } });
  check('installed; key goes to the app, not the screen', ok.status === 201 && ok.body.apiKey === null, ok.body);
  const INST = ok.body.id;
  const setup = got.install.at(-1);
  check('setup call is signed with the app secret', sigOk(SECRET, setup.body, setup.sig));
  check('setup carries key, webhook secret and settings', /^ubos_/.test(setup.json.apiKey) && /^whsec_/.test(setup.json.webhookSecret) && setup.json.settings.token === SECRET_VALUE && setup.json.organization.slug === 'mycompany' && setup.json.installId === INST, setup.json);
  const KEYRAW = setup.json.apiKey, WHSEC = setup.json.webhookSecret;
  check('key from the refused setup does not work', (await call('/public/v1/me', { tenant: null, token: failedKey })).status === 401);
  check('installing twice refused', (await A(`/api/v1/apps/${APPID}/install`, 'POST', { accept: true, settings: { token: 't' } })).status === 409);

  // ── The app's key ──
  const K = (path, method = 'GET', body) => call(`/public/v1${path}`, { tenant: null, token: KEYRAW, method, body });
  const kme = await K('/me');
  check('app key has only the agreed permissions', kme.status === 200 && kme.body.key.scopes.sort().join() === 'leads:read,meta:read', kme.body);
  check('app key can read leads', (await K('/leads')).status === 200);
  check('app key cannot create leads (not agreed)', (await K('/leads', 'POST', { name: 'X', mobile: '9000000001' })).body.code === 'SCOPE_MISSING');
  const installed = await A('/api/v1/apps/installed');
  const inst = installed.body.installs[0];
  check('installed list shows settings but never the secret', inst.settings.mode === 'ok' && inst.secretsSet.includes('token') && !installed.text?.includes?.(SECRET_VALUE) && !JSON.stringify(installed.body).includes(SECRET_VALUE));
  const hooks = (await A('/api/v1/webhooks')).body;
  const appHook = (Array.isArray(hooks) ? hooks : hooks.webhooks ?? hooks.items ?? []).find((h) => h.appInstallId === INST);
  check('app webhook cannot be changed on the developer page', appHook && (await A(`/api/v1/webhooks/${appHook.id}`, 'PATCH', { url: 'https://evil.example.com' })).body.code === 'APP_OWNED', appHook);

  // ── Webhook ──
  const lead = (await call('/api/v1/leads', { token: admin, workspace: W, method: 'POST', body: { name: `App Lead ${stamp}`, mobile: `98${String(Date.now()).slice(-8)}`, customFields: { property_type: 'Home' } } })).body;
  for (let i = 0; i < 20 && !got.hook.some((h) => h.json?.data?.lead?.id === lead.id || h.body.includes(lead.id)); i++) await sleep(500);
  const hook = got.hook.find((h) => h.body.includes(lead.id));
  check('app gets the lead.created event, signed with its webhook secret', hook && hook.event === 'lead.created' && sigOk(WHSEC, hook.body, hook.sig), got.hook.length);

  // ── Lead page ──
  const ext = await call(`/api/v1/apps/lead/${lead.id}`, { token: admin, workspace: W });
  const tab = ext.body.tabs?.[0];
  check('lead page shows the app tab and button', tab?.label === 'Books' && ext.body.actions?.[0]?.label === 'Send to Books', ext.body);
  const tok = new URL(tab.src).searchParams.get('ubos');
  const [payload, mac] = tok.split('.');
  const ctxData = JSON.parse(Buffer.from(payload, 'base64url').toString());
  check('tab context is signed by the app secret', createHmac('sha256', SECRET).update(payload).digest('hex') === mac);
  check('tab context has ids only and a short life', ctxData.leadId === lead.id && ctxData.installId === INST && !JSON.stringify(ctxData).includes('App Lead') && ctxData.exp - Date.now() / 1000 <= 600 && new URL(tab.src).searchParams.get('x') === '1', ctxData);
  const run = await call(`/api/v1/apps/lead/${lead.id}/action`, { token: admin, workspace: W, method: 'POST', body: { installId: INST, key: 'push' } });
  const act = got.action.at(-1);
  check('button calls the app, signed, and shows its answer', run.status === 200 && run.body.message === 'Sent to Books' && run.body.link === 'https://books.example.com/x/1' && sigOk(SECRET, act.body, act.sig) && act.json.leadId === lead.id, run.body);
  check('unknown button refused', (await call(`/api/v1/apps/lead/${lead.id}/action`, { token: admin, workspace: W, method: 'POST', body: { installId: INST, key: 'nope' } })).status === 404);
  const abcLead = (await call('/api/v1/leads?limit=1', { tenant: 'abc', token: abc })).body;
  const abcId = (Array.isArray(abcLead) ? abcLead : abcLead.items ?? [])[0]?.id;
  if (abcId) check('another organization’s lead is not found', (await call(`/api/v1/apps/lead/${abcId}`, { token: admin, workspace: W })).status === 404);
  check('abc does not see our install on its leads', !abcId || !((await call(`/api/v1/apps/lead/${abcId}`, { tenant: 'abc', token: abc })).body.tabs ?? []).some((t) => t.installId === INST));

  // ── Settings, switch off ──
  const st = await A(`/api/v1/apps/installed/${INST}/settings`, 'PUT', { settings: { mode: 'ok', sync: false } });
  check('settings saved; empty secret keeps the old one', st.status === 200 && got.settings.at(-1)?.json?.settings?.token === SECRET_VALUE, got.settings.at(-1)?.json);
  await A(`/api/v1/apps/installed/${INST}/disable`, 'POST');
  check('switched-off app key refused', (await K('/me')).body.code === 'APP_DISABLED');
  check('switched-off app leaves the lead page', ((await call(`/api/v1/apps/lead/${lead.id}`, { token: admin, workspace: W })).body.tabs ?? []).length === 0);
  await A(`/api/v1/apps/installed/${INST}/enable`, 'POST');
  check('switched on again', (await K('/me')).status === 200);

  // ── Versions ──
  const edit = (version, m, more = {}) => A(`/api/v1/app-builder/${APPID}`, 'PUT', { name: base.name, tagline: base.tagline, description: base.description, publisher: base.publisher, category: base.category, version, manifest: m, ...more });
  check('changed manifest needs a higher version', (await edit('1.0.0', manifest({ leadActions: [] }))).body.code === 'VERSION_NOT_HIGHER');
  await edit('1.1.0', manifest({ leadActions: [{ key: 'push', label: 'Send to Books', url: `${APP}/action` }, { key: 'pull', label: 'Get balance', url: `${APP}/action` }] }));
  check('update with no new permissions rolls out by itself', (await A('/api/v1/apps/installed')).body.installs[0].version === '1.1.0');
  await edit('1.2.0', { ...manifest(), scopes: ['leads:read', 'meta:read', 'leads:write'] });
  const pending = (await A('/api/v1/apps/installed')).body.installs[0];
  check('update asking more waits for the admin', pending.version === '1.1.0' && pending.update?.scopes?.[0]?.key === 'leads:write', pending);
  check('until then the key keeps old permissions', (await K('/leads', 'POST', { name: 'X', mobile: '9000000002' })).body.code === 'SCOPE_MISSING');
  check('update needs consent', (await A(`/api/v1/apps/installed/${INST}/update`, 'POST', {})).status === 400);
  await A(`/api/v1/apps/installed/${INST}/update`, 'POST', { accept: true });
  check('after consent the key has the new permission', (await K('/me')).body.key.scopes.includes('leads:write'));

  // ── Public listing and review ──
  const sub = await A(`/api/v1/app-builder/${APPID}/submit`, 'POST');
  check('asked for a listing', sub.body.status === 'submitted');
  check('not visible to others before approval', !(await B('/api/v1/apps')).body.apps.some((a) => a.id === APPID));
  const queue = await P('/apps?status=submitted');
  check('review queue shows it with its permissions and addresses', queue.body.apps?.some((a) => a.id === APPID && a.scopes.length === 3 && a.urls.install === `${APP}/install`), queue.body);
  check('reject needs a note', (await P(`/apps/${APPID}/reject`, 'POST', {})).status === 400);
  const appr = await P(`/apps/${APPID}/approve`, 'POST');
  check('approved', appr.body.status === 'approved', appr.body);
  check('now listed for every organization', (await B('/api/v1/apps')).body.apps.some((a) => a.id === APPID && a.listed));
  const abcInst = await B(`/api/v1/apps/${APPID}/install`, 'POST', { accept: true, settings: { token: 'abc-token' } });
  check('another organization installs it', abcInst.status === 201 && got.install.at(-1).json.organization.slug === 'abc', abcInst.body);
  const ABCKEY = got.install.at(-1).json.apiKey;
  check('each organization’s key sees only its own data', (await call('/public/v1/me', { tenant: null, token: ABCKEY })).body.organization !== (await K('/me')).body.organization);

  await edit('1.3.0', manifest(), { tagline: 'Now with a scam link' });
  check('a listed app’s change is a draft; live stays', (await B('/api/v1/apps')).body.apps.find((a) => a.id === APPID).tagline === base.tagline);
  await A(`/api/v1/app-builder/${APPID}/submit`, 'POST');
  await P(`/apps/${APPID}/reject`, 'POST', { note: 'Remove the link from the summary' });
  const after = (await A('/api/v1/app-builder')).body.apps.find((a) => a.id === APPID);
  check('rejected update keeps the approved version listed', after.status === 'approved' && after.reviewNote.includes('Remove') && after.version === '1.2.0' && after.draft?.version === '1.3.0', after);

  // ── Suspend ──
  await P(`/apps/${APPID}/suspend`, 'POST', { note: 'Reported abuse' });
  check('suspended app key refused everywhere', (await K('/me')).body.code === 'APP_DISABLED' && (await call('/public/v1/me', { tenant: null, token: ABCKEY })).body.code === 'APP_DISABLED');
  check('suspended app hidden from the catalogue', !(await B('/api/v1/apps')).body.apps.some((a) => a.id === APPID));
  check('suspended shows on the installed list', (await A('/api/v1/apps/installed')).body.installs[0].status === 'suspended');
  await P(`/apps/${APPID}/restore`, 'POST');
  check('restored', (await K('/me')).status === 200);

  // ── Remove ──
  check('an installed app cannot be deleted', (await A(`/api/v1/app-builder/${APPID}`, 'DELETE')).body.code === 'APP_IN_USE');
  check('another organization cannot remove our install', (await B(`/api/v1/apps/installed/${INST}`, 'DELETE')).status === 404);
  const del = await A(`/api/v1/apps/installed/${INST}`, 'DELETE');
  await sleep(300);
  check('removed; the app is told, signed', del.status === 200 && got.uninstall.at(-1)?.json?.installId === INST && sigOk(SECRET, got.uninstall.at(-1).body, got.uninstall.at(-1).sig));
  check('removed app key stops working at once', (await K('/me')).status === 401);
  check('install count follows', (await B('/api/v1/apps')).body.apps.find((a) => a.id === APPID).installs === 1);
  const audit = (await A('/api/v1/audit-logs?limit=200')).body;
  const actions = (Array.isArray(audit) ? audit : audit.items ?? audit.logs ?? []).map((x) => x.action);
  check('audit has build, install, update and removal', ['app.created', 'app.installed', 'app.updated', 'app.uninstalled'].every((a) => actions.includes(a)), actions.filter((a) => a?.startsWith('app.')));
} catch (e) {
  console.error(e);
  failures++;
} finally {
  server.close();
}
console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll marketplace checks passed');
process.exit(failures ? 1 : 0);
