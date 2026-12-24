// End-to-end checks for push notifications on the phone app: only the owner sets the Firebase project; a new
// notification or a "Call" click on the web wakes exactly the right phone, once, without any customer data in the push;
// the phone reads its own list; dead addresses are forgotten; a refusal by Google is shown to the owner and retried.
// Google (sign-in and FCM) is simulated by a local server.
// Usage: yarn verify:push   (API running with PUSH_TICK_MS=1000, freshly seeded, no Firebase saved yet; run `yarn db:seed` afterwards)
import { createServer } from 'node:http';
import { createVerify, generateKeyPairSync } from 'node:crypto';

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
const PORT = Number(process.env.VERIFY_PUSH_PORT ?? 4599);
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 400)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant, token, device, workspace, method = 'GET', body } = {}) {
  const headers = { 'Content-Type': 'application/json', 'X-UBOS-CSRF': '1' };
  if (tenant) headers['X-Tenant'] = tenant;
  if (token) headers.Authorization = `Bearer ${token}`;
  if (device) headers.Authorization = `Device ${device}`;
  if (workspace) headers['X-Workspace'] = workspace;
  const res = await fetch(API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  try { return { status: res.status, body: JSON.parse(text) }; } catch { return { status: res.status, body: text }; }
}
const until = async (fn, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 150)); } return false; };
const quiet = () => new Promise((r) => setTimeout(r, 2500)); // longer than one round of the sender (PUSH_TICK_MS=1000)

// ── Google stand-in ──
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const other = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const pushes = [];
const answers = {}; // phone address → [status, errorCode]
const server = createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    const say = (status, j) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(j)); };
    if (req.url === '/token') {
      const [h, p, s] = (new URLSearchParams(raw).get('assertion') ?? '..').split('.');
      const ok = createVerify('RSA-SHA256').update(`${h}.${p}`).verify(publicKey, s, 'base64url');
      const claims = JSON.parse(Buffer.from(p, 'base64url').toString());
      return ok && claims.iss === 'push@ubos-test.iam.gserviceaccount.com' && claims.aud === 'https://oauth2.googleapis.com/token' && claims.scope.endsWith('firebase.messaging')
        ? say(200, { access_token: 'google-access', expires_in: 3600 }) : say(400, { error: 'invalid_grant', error_description: 'Invalid JWT Signature.' });
    }
    const m = JSON.parse(raw).message;
    pushes.push({ url: req.url, auth: req.headers.authorization, ...m });
    const a = answers[m.token];
    return a ? say(a[0], { error: { status: 'X', message: 'refused', details: [{ errorCode: a[1] }] } }) : say(200, { name: 'projects/ubos-test/messages/1' });
  });
});
await new Promise((r) => server.listen(PORT, r));

const appConfig = (pkg = 'app.ubos.mobile', project = 'ubos-test') => JSON.stringify({ project_info: { project_id: project, project_number: '123456789' }, client: [{ client_info: { mobilesdk_app_id: '1:123456789:android:abc', android_client_info: { package_name: pkg } }, api_key: [{ current_key: 'AIza-public-key' }] }] });
const serviceAccount = (key = privateKey, project = 'ubos-test') => JSON.stringify({ type: 'service_account', project_id: project, client_email: 'push@ubos-test.iam.gserviceaccount.com', private_key: key });

const login = async (identifier) => (await call('/api/v1/auth/login', { tenant: 'mycompany', method: 'POST', body: { identifier, password: PASSWORD } })).body.accessToken;
async function pairPhone(token, name) {
  const code = await call('/api/v1/devices/pair-code', { tenant: 'mycompany', token, method: 'POST' });
  return (await call('/mobile/v1/pair', { method: 'POST', body: { org: 'mycompany', code: code.body.code, deviceName: name, platform: 'android', appVersion: '0.4.0' } })).body.token;
}
const owner = (await call('/platform/v1/auth/login', { method: 'POST', body: { email: 'owner@ubos.local', password: PASSWORD } })).body.accessToken;
const admin = await login('admin@mycompany.local');
const rm = await login('arjun');
const web = { tenant: 'mycompany' };
const me = (await call('/api/v1/auth/me', { ...web, token: admin })).body;
const VASTU = me.workspaces.find((w) => w.name === 'Vastu Consultation / Audit').id;
const ARJUN = (await call('/api/v1/users', { ...web, token: admin })).body.find((u) => u.email === 'rm@mycompany.local').id;
const lead = (await call('/api/v1/leads', { ...web, token: admin, workspace: VASTU })).body.find((l) => l.ownerId === ARJUN);
const T = await pairPhone(rm, 'Arjun phone');
const A = await pairPhone(admin, 'Admin phone');
// After 9 AM the first scheduler round after a reseed sends everybody the daily summary; send it now, not in the middle of a check.
await call('/api/v1/automation/run-now', { ...web, token: admin, method: 'POST' });
const sync = async (device) => (await call('/mobile/v1/sync', { device })).body;
const setToken = (device, token) => call('/mobile/v1/push-token', { device, method: 'POST', body: { token } });
const tell = (title) => call('/api/v1/tasks', { ...web, token: admin, workspace: VASTU, method: 'POST', body: { type: 'task', title, dueAt: new Date(Date.now() + 86_400_000).toISOString(), assigneeId: ARJUN, leadId: lead.id } });
const save = (body, token = owner) => call('/platform/v1/push', { token, method: 'PUT', body: { isActive: true, apiBase: `http://localhost:${PORT}`, ...body } });

// ── Owner's settings ──
check('a customer’s admin cannot open the Firebase settings', [401, 403].includes((await call('/platform/v1/push', { ...web, token: admin })).status));
check('both files are needed the first time', (await save({ appConfig: appConfig() })).body.code === 'FILES_NEEDED');
check('a wrong file is refused', (await save({ appConfig: '{"a":1}', serviceAccount: serviceAccount() })).body.code === 'WRONG_FILE');
check('another app’s google-services.json is refused', (await save({ appConfig: appConfig('com.other'), serviceAccount: serviceAccount() })).body.code === 'WRONG_APP');
check('files of two different projects are refused', (await save({ appConfig: appConfig(), serviceAccount: serviceAccount(privateKey, 'else') })).body.code === 'DIFFERENT_PROJECTS');
const badKey = await save({ appConfig: appConfig(), serviceAccount: serviceAccount(other.privateKey) });
check('a key Google does not accept is refused on saving', badKey.status === 400 && badKey.body.code === 'GOOGLE_REFUSED', badKey);
check('without Firebase the phone gets no push settings, only its list', (await sync(T)).push === null && Array.isArray((await sync(T)).notices));
const ok = await save({ appConfig: appConfig(), serviceAccount: serviceAccount() });
check('the right files are saved; the private key is never returned', ok.status === 200 && ok.body.isActive && ok.body.projectId === 'ubos-test' && !JSON.stringify(ok.body).includes('PRIVATE'), ok);
const s = await sync(T);
check('the phone gets only the public Firebase settings', s.push?.appId === '1:123456789:android:abc' && s.push.senderId === '123456789' && Object.keys(s.push).length === 4, s.push);

// ── A notification wakes the right phone ──
const ARJUN_ADDR = 'arjun-phone-address-000001', ADMIN_ADDR = 'admin-phone-address-000001';
check('a phone registers its address', s.pushReady === false && (await setToken(T, ARJUN_ADDR)).status === 200 && (await setToken(A, ADMIN_ADDR)).status === 200 && (await sync(T)).pushReady === true);
check('an address without a device token is refused', (await call('/mobile/v1/push-token', { method: 'POST', body: { token: ARJUN_ADDR } })).status === 401);
await quiet(); pushes.length = 0;
const task = await tell('Send the Vastu plan');
check('a task given to Arjun wakes his phone within seconds', task.status < 300 && await until(() => pushes.some((p) => p.token === ARJUN_ADDR)), [task, pushes]);
await quiet();
check('it is sent once, only to him, at high priority', pushes.length === 1 && pushes[0].android.priority === 'HIGH' && pushes[0].auth === 'Bearer google-access' && pushes[0].url === '/v1/projects/ubos-test/messages:send', pushes);
check('the push carries no text, name or number', JSON.stringify(pushes[0]?.data) === '{"kind":"notice"}' && !('notification' in (pushes[0] ?? {})), pushes[0]);
const n = (await sync(T)).notices.find((x) => x.title.includes('Send the Vastu plan'));
check('the phone then reads the notification, with the lead to open', n?.leadId === lead.id && n.type === 'task', n);
check('nobody else’s phone gets it', !(await sync(A)).notices.some((x) => x.title.includes('Send the Vastu plan')));
await call('/mobile/v1/notices/read', { device: A, method: 'POST', body: { ids: [n.id] } });
check('a colleague cannot mark it read', (await sync(T)).notices.some((x) => x.id === n.id));
const read = await call('/mobile/v1/notices/read', { device: T, method: 'POST', body: { ids: [n.id] } });
const webList = (await call('/api/v1/notifications', { ...web, token: rm, workspace: VASTU })).body;
check('opened on the phone means read on the website', read.body.read === 1 && !!webList.items?.find((x) => x.id === n.id)?.readAt && !(await sync(T)).notices.some((x) => x.id === n.id), read);

// ── “Call” on the web ──
pushes.length = 0;
const dial = await call(`/api/v1/leads/${lead.id}/dial`, { ...web, token: rm, workspace: VASTU, method: 'POST', body: { via: 'phone' } });
check('“Call” on the web wakes the phone to dial', dial.status < 300 && await until(() => pushes.some((p) => p.token === ARJUN_ADDR && p.data.kind === 'dial')), [dial, pushes]);
check('the phone then gets the number to dial, once', (await sync(T)).dial.length === 1 && (await sync(T)).dial.length === 0);

// ── Dead addresses and refusals ──
answers[ARJUN_ADDR] = [404, 'UNREGISTERED'];
await tell('After the app was removed');
check('a dead address is forgotten', await until(async () => (await call('/platform/v1/push', { token: owner })).body.phonesReady === 1), (await call('/platform/v1/push', { token: owner })).body);
answers.garbage_address_0000000001 = [400, 'INVALID_ARGUMENT'];
await setToken(T, 'garbage_address_0000000001'); await tell('To a made-up address');
await until(async () => (await call('/platform/v1/push', { token: owner })).body.phonesReady === 1);
const after = (await call('/platform/v1/push', { token: owner })).body;
check('a made-up address does not stop the others', after.phonesReady === 1 && !after.lastError, after);
const FRESH = 'arjun-phone-address-000002';
answers[FRESH] = [403, 'THIRD_PARTY_AUTH_ERROR'];
await setToken(T, FRESH); await tell('While Google refuses');
check('a refusal by Google is shown to the owner', await until(async () => !!(await call('/platform/v1/push', { token: owner })).body.lastError));
delete answers[FRESH]; pushes.length = 0;
const again = await save({}); // saving again tries at once
check('after the fix the waiting notification still goes out', again.status === 200 && await until(() => pushes.some((p) => p.token === FRESH)), [again, pushes]);
check('the error is cleared', await until(async () => !(await call('/platform/v1/push', { token: owner })).body.lastError));

// ── One phone, another person; signing out; switching off ──
await setToken(A, FRESH); pushes.length = 0;
await tell('Not for the new person on that phone');
await quiet();
check('a phone taken over by a colleague no longer gets the first person’s pushes', !pushes.length, pushes);
await setToken(T, ARJUN_ADDR); delete answers[ARJUN_ADDR];
await call('/mobile/v1/unpair', { device: T, method: 'POST', body: {} }); await quiet(); pushes.length = 0;
await tell('After logging out'); await quiet();
check('a signed-out phone is not woken', !pushes.length, pushes);
const T2 = await pairPhone(rm, 'Arjun phone'); await setToken(T2, ARJUN_ADDR); await quiet(); pushes.length = 0;
const off = await save({ isActive: false });
await tell('While switched off'); await quiet();
check('switched off: nothing is sent, the list still reaches the phone', off.body.isActive === false && !pushes.length && (await sync(T2)).push === null && (await sync(T2)).notices.some((x) => x.title.includes('While switched off')), pushes);

server.close();
console.log(failures ? `\n${failures} check(s) failed` : '\nAll push notification checks passed');
process.exit(failures ? 1 : 0);
