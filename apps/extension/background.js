/*
 * UBOS extension background worker: sign-in (OAuth 2.1 with PKCE through chrome.identity, no password ever touches
 * the extension), token refresh, and every call to the UBOS API. Tokens stay here and in chrome.storage.local; the
 * side panel only sends { type: 'api', path, method, body } messages.
 */
import { parseAddress } from './address.js';

const STORE = 'ubos';
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randomString = (n = 48) => b64url(crypto.getRandomValues(new Uint8Array(n)));

chrome.runtime.onInstalled.addListener(() => chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => undefined));
chrome.runtime.onStartup.addListener(() => chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => undefined));

async function load() { return (await chrome.storage.local.get(STORE))[STORE] ?? null; }
async function save(v) { if (v) await chrome.storage.local.set({ [STORE]: v }); else await chrome.storage.local.remove(STORE); }

async function getJson(url, init) {
  const res = await fetch(url, { ...init, credentials: 'omit', cache: 'no-store', redirect: 'error' });
  const data = await res.json().catch(() => ({}));
  return { res, data };
}

async function connect(rawAddress) {
  const a = parseAddress(rawAddress);
  if (!a) throw new Error('This is not a UBOS connection address. Copy it from UBOS → Browser extension.');
  if (!(await chrome.permissions.contains({ origins: [`${a.origin}/*`] }))) throw new Error('Allow the extension to reach your UBOS server first.');
  // Where to sign in: the address itself says (RFC 9728), and it must be the same server.
  const pr = await getJson(`${a.base}/.well-known/oauth-protected-resource/ext/${a.slug}`);
  if (!pr.res.ok || pr.data.resource !== a.address) throw new Error('UBOS did not recognise this address. Check it and try again.');
  const issuer = String(pr.data.authorization_servers?.[0] ?? '');
  if (new URL(issuer).origin !== a.origin) throw new Error('This address points to another sign-in server. Stopped for safety.');
  const md = (await getJson(`${issuer}/.well-known/oauth-authorization-server`)).data;
  if (md.issuer !== issuer || !md.code_challenge_methods_supported?.includes('S256')) throw new Error('This UBOS server is too old for the extension.');
  for (const k of ['authorization_endpoint', 'token_endpoint', 'registration_endpoint']) if (new URL(md[k]).origin !== a.origin) throw new Error('Unexpected sign-in address. Stopped for safety.');

  const redirectUri = chrome.identity.getRedirectURL();
  const old = await load();
  let clientId = old?.origin === a.origin && old?.redirectUri === redirectUri ? old.clientId : null;
  if (!clientId) {
    const reg = await getJson(md.registration_endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_name: `UBOS browser extension (${navigator.userAgent.includes('Edg/') ? 'Edge' : 'Chrome'})`, redirect_uris: [redirectUri], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'] }) });
    if (!reg.res.ok || !reg.data.client_id) throw new Error(reg.data.error_description ?? 'Could not register the extension with UBOS.');
    clientId = reg.data.client_id;
  }
  const verifier = randomString(48), state = randomString(16);
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const auth = new URL(md.authorization_endpoint);
  for (const [k, v] of Object.entries({ response_type: 'code', client_id: clientId, redirect_uri: redirectUri, code_challenge: challenge, code_challenge_method: 'S256', state, resource: a.address, scope: 'ubos.read ubos.write' })) auth.searchParams.set(k, v);
  const back = new URL(await chrome.identity.launchWebAuthFlow({ url: auth.toString(), interactive: true }));
  if (back.origin + back.pathname !== new URL(redirectUri).origin + new URL(redirectUri).pathname) throw new Error('Unexpected return address.');
  if (back.searchParams.get('state') !== state) throw new Error('The sign-in answer did not match. Try again.');
  if (back.searchParams.get('iss') && back.searchParams.get('iss') !== issuer) throw new Error('The sign-in answer came from another server.');
  if (back.searchParams.get('error')) throw new Error(back.searchParams.get('error') === 'access_denied' ? 'You cancelled the connection.' : back.searchParams.get('error_description') ?? 'Sign-in failed.');
  const code = back.searchParams.get('code');
  if (!code) throw new Error('Sign-in failed.');
  const tok = await getJson(md.token_endpoint, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: verifier, client_id: clientId, redirect_uri: redirectUri, resource: a.address }) });
  if (!tok.res.ok || !tok.data.access_token) throw new Error(tok.data.error_description ?? 'Sign-in failed.');
  await save({ ...a, clientId, redirectUri, tokenEndpoint: md.token_endpoint, revocationEndpoint: md.revocation_endpoint, access: tok.data.access_token, refresh: tok.data.refresh_token, expiresAt: Date.now() + (tok.data.expires_in - 60) * 1000 });
  return { ok: true };
}

// One refresh at a time: refresh tokens rotate, and sending an old one twice makes UBOS end the connection.
let refreshing = null;
function refresh(s) {
  refreshing ??= (async () => {
    try {
      const tok = await getJson(s.tokenEndpoint, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: s.refresh, client_id: s.clientId, resource: s.address }) });
      if (!tok.res.ok || !tok.data.access_token) {
        if (tok.res.status === 400 || tok.res.status === 401) await save({ ...s, access: null, refresh: null });
        return null;
      }
      const next = { ...s, access: tok.data.access_token, refresh: tok.data.refresh_token, expiresAt: Date.now() + (tok.data.expires_in - 60) * 1000 };
      await save(next);
      return next;
    } finally { refreshing = null; }
  })();
  return refreshing;
}

async function api(path, method = 'GET', body) {
  if (typeof path !== 'string' || !/^\/[a-z0-9/_?=&%.@+-]*$/i.test(path) || path.includes('..')) throw new Error('Bad request');
  let s = await load();
  if (!s?.refresh) return { status: 401, data: { code: 'EXTENSION_SIGN_IN', message: 'Connect the extension to UBOS.' } };
  if (!s.access || Date.now() > s.expiresAt) s = await refresh(s);
  const call = (tok) => getJson(`${s.base}/ext/v1/${s.slug}${path}`, { method, headers: { Authorization: `Bearer ${tok}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  if (!s) return { status: 401, data: { code: 'EXTENSION_SIGN_IN', message: 'Your UBOS sign-in has ended. Connect again.' } };
  let r = await call(s.access);
  if (r.res.status === 401) {
    s = await refresh(s);
    if (!s) return { status: 401, data: { code: 'EXTENSION_SIGN_IN', message: 'Your UBOS sign-in has ended. Connect again.' } };
    r = await call(s.access);
  }
  return { status: r.res.status, data: r.data };
}

async function disconnect() {
  const s = await load();
  if (s?.revocationEndpoint && s.refresh) await fetch(s.revocationEndpoint, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: s.refresh, client_id: s.clientId }) }).catch(() => undefined);
  await save(null);
  return { ok: true };
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  // Only this extension's own pages may ask (never a web page or another extension).
  // Pages read by extractors.js run as content scripts with the web page's address, so they never pass this.
  if (sender.id !== chrome.runtime.id || !String(sender.url ?? '').startsWith(chrome.runtime.getURL('')) || !msg || typeof msg !== 'object') return false;
  const run = async () => {
    if (msg.type === 'connect') return connect(msg.address);
    if (msg.type === 'disconnect') return disconnect();
    if (msg.type === 'status') { const s = await load(); return { connected: !!s?.refresh, address: s?.address ?? null }; }
    if (msg.type === 'api') return api(msg.path, msg.method, msg.body);
    throw new Error('Unknown request');
  };
  run().then((v) => reply({ ok: true, value: v }), (e) => reply({ ok: false, error: e instanceof Error ? e.message : String(e) }));
  return true;
});
