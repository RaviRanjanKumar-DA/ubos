// End-to-end checks for slice 6.9 key rotation. Starts two extra API processes (ports 4011 / 4012) with a changed
// ENCRYPTION_KEY: the old key still decrypts, the platform re-encryption run moves every value and file to the new
// key, and a run back restores the original so the main API keeps working.
// Usage: yarn verify:keys   (main API running on 4000 from apps/api/dist, seeded; reads ENCRYPTION_KEY from .env)
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

const MAIN = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 400)}` : ''}`);
  if (!cond) failures++;
}
const env = Object.fromEntries(readFileSync('.env', 'utf8').split('\n').filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^"|"$/g, '')]));
const K0 = process.env.ENCRYPTION_KEY ?? env.ENCRYPTION_KEY;
const K1 = randomBytes(32).toString('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(base, path, { tenant = 'mycompany', token, method = 'GET', body, raw } = {}) {
  const h = raw ? { 'Content-Type': 'application/octet-stream' } : { 'Content-Type': 'application/json' };
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  const res = await fetch(base + path, { method, headers: h, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  const buf = Buffer.from(await res.arrayBuffer());
  let json; try { json = JSON.parse(buf.toString()); } catch { json = buf; }
  return { status: res.status, body: json };
}
const procs = [];
async function startApi(port, extra) {
  const out = [];
  const p = spawn(process.execPath, ['apps/api/dist/main.js'], { env: { ...env, ...process.env, API_PORT: String(port), ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
  p.stdout.on('data', (d) => out.push(String(d))); p.stderr.on('data', (d) => out.push(String(d)));
  procs.push(p);
  const exited = new Promise((r) => p.on('exit', (code) => r({ code })));
  for (let i = 0; i < 60; i++) {
    const done = await Promise.race([exited, sleep(500).then(() => null)]);
    if (done) return { exited: true, code: done.code, log: out.join('') };
    try { if ((await fetch(`http://localhost:${port}/health`)).ok) return { exited: false, base: `http://localhost:${port}`, proc: p }; } catch { /* starting */ }
  }
  return { exited: true, code: null, log: out.join('') };
}
async function rotate(base) {
  const owner = (await call(base, '/platform/v1/auth/login', { tenant: null, method: 'POST', body: { email: 'owner@ubos.local', password: PASSWORD } })).body.accessToken;
  const before = (await call(base, '/platform/v1/keys', { tenant: null, token: owner })).body;
  const start = await call(base, '/platform/v1/keys/reencrypt', { tenant: null, token: owner, method: 'POST' });
  let run = null;
  for (let i = 0; i < 120 && start.status === 202; i++) {
    await sleep(500);
    run = (await call(base, '/platform/v1/keys', { tenant: null, token: owner })).body.runs.find((r) => r.id === start.body.id);
    if (run?.status !== 'running') break;
  }
  const after = (await call(base, '/platform/v1/keys', { tenant: null, token: owner })).body;
  return { owner, before, start, run, after };
}

try {
  const admin = (await call(MAIN, '/api/v1/auth/login', { method: 'POST', body: { identifier: 'admin@mycompany.local', password: PASSWORD } })).body.accessToken;
  // Something encrypted in the database, and an encrypted file, written with the original key.
  await call(MAIN, '/api/v1/chat-apps', { token: admin, method: 'POST', body: { provider: 'slack', name: `Key test ${Date.now()}`, secret: randomBytes(16).toString('hex') } });
  // A table whose key column is not called id: it was once left behind on the old key.
  const console0 = (await call(MAIN, '/platform/v1/auth/login', { tenant: null, method: 'POST', body: { email: 'owner@ubos.local', password: PASSWORD } })).body.accessToken;
  await call(MAIN, '/platform/v1/payments/gateways/cashfree', { tenant: null, token: console0, method: 'PUT', body: { mode: 'test', keyId: 'TESTKEYID123', secret: 'test-secret-for-rotation' } });
  const pdf = Buffer.from(`%PDF-1.4\nkey rotation ${Date.now()}\n%%EOF`);
  const ev = (await call(MAIN, `/api/v1/compliance/evidence/file?title=Key%20test&fileName=k.pdf`, { token: admin, method: 'POST', raw: pdf })).body;
  check('evidence stored with the original key', !!ev.id, ev);
  check('a salesperson token cannot reach key rotation', (await call(MAIN, '/platform/v1/keys', { tenant: null, token: admin })).status === 401);

  // An old key without a fixed lookup key would break every unsubscribe link already sent: refuse to start.
  const bad = await startApi(4013, { ENCRYPTION_KEY: K1, ENCRYPTION_KEYS_OLD: K0, LOOKUP_HASH_KEY: '' });
  check('the API refuses an old key without LOOKUP_HASH_KEY', bad.exited && /LOOKUP_HASH_KEY/.test(bad.log), bad.log?.slice(-300));

  // New key K1, old key K0 kept for reading.
  const b = await startApi(4011, { ENCRYPTION_KEY: K1, ENCRYPTION_KEYS_OLD: K0, LOOKUP_HASH_KEY: K0 });
  check('the API starts with a new key and the old one kept', !b.exited, b.log?.slice(-300));
  const adminB = (await call(b.base, '/api/v1/auth/login', { method: 'POST', body: { identifier: 'admin@mycompany.local', password: PASSWORD } })).body.accessToken;
  const f1 = await call(b.base, `/api/v1/compliance/evidence/${ev.id}/file`, { token: adminB });
  check('files written with the old key still open', f1.status === 200 && Buffer.compare(f1.body, pdf) === 0, f1.status);
  const r1 = await rotate(b.base);
  check('values on the old key are counted before the run', r1.before.pending > 0 && r1.before.oldKeys === 1 && r1.before.lookupKeySet === true, r1.before);
  check('payment gateway keys are among them', r1.before.where.some((w) => w.column === 'PlatformGateway.secretEnc'), r1.before.where);
  check('the re-encryption run finishes', r1.run?.status === 'done' && r1.run.values >= r1.before.pending && r1.run.files >= 1, r1.run);
  check('…nothing could not be read', r1.run?.skipped === 0, r1.run);
  check('…and nothing is left on the old key', r1.after.pending === 0, r1.after.where);
  check('a second run at once is refused while one is going (or finds nothing to do)', [202, 409].includes((await call(b.base, '/platform/v1/keys/reencrypt', { tenant: null, token: r1.owner, method: 'POST' })).status));
  await sleep(1500);
  const f2 = await call(b.base, `/api/v1/compliance/evidence/${ev.id}/file`, { token: adminB });
  check('the file opens after re-encryption', f2.status === 200 && Buffer.compare(f2.body, pdf) === 0);
  const f3 = await call(MAIN, `/api/v1/compliance/evidence/${ev.id}/file`, { token: admin });
  check('a server with only the old key can no longer open it (it really moved)', f3.status >= 500, f3.status);
  const c1 = await call(b.base, '/api/v1/chat-apps', { token: adminB });
  check('decrypted settings still work on the new key', c1.status === 200, c1.status);
  b.proc.kill();

  // Back to K0 so the main API (and other checks) keep working.
  const c = await startApi(4012, { ENCRYPTION_KEY: K0, ENCRYPTION_KEYS_OLD: K1, LOOKUP_HASH_KEY: K0 });
  const r2 = await rotate(c.base);
  check('rotating back works the same way', r2.run?.status === 'done' && r2.run.skipped === 0 && r2.after.pending === 0, r2.run);
  c.proc.kill();
  const f4 = await call(MAIN, `/api/v1/compliance/evidence/${ev.id}/file`, { token: admin });
  check('the main API opens the file again', f4.status === 200 && Buffer.compare(f4.body, pdf) === 0, f4.status);
  await call(MAIN, `/api/v1/compliance/evidence/${ev.id}`, { token: admin, method: 'DELETE' });
  await call(MAIN, '/platform/v1/payments/gateways/cashfree', { tenant: null, token: console0, method: 'DELETE' });
} catch (e) {
  console.error(e);
  failures++;
} finally {
  for (const p of procs) try { p.kill(); } catch { /* gone */ }
}
console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll key rotation checks passed');
process.exit(failures ? 1 : 0);
