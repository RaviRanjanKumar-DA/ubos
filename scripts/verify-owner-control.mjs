// End-to-end checks for 8.45: the owner enters connection keys and the website's own texts in the Platform Console.
// Usage: yarn verify:ownercontrol   (API running, freshly seeded; DATABASE_URL set).
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:net';

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 400)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { token, tenant, method = 'GET', body } = {}) {
  const headers = { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(tenant ? { 'X-Tenant': tenant } : {}) };
  const res = await fetch(API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}
const sql = (q) => execFileSync('psql', [process.env.DATABASE_URL, '-tAc', q], { encoding: 'utf8' }).trim();
const token = (await call('/platform/v1/auth/login', { method: 'POST', body: { email: 'owner@ubos.local', password: PASSWORD } })).body.accessToken;
const admin = (await call('/api/v1/auth/login', { method: 'POST', tenant: 'abc', body: { identifier: 'admin@abc.local', password: PASSWORD } })).body.accessToken;
const no = [401, 403];

// ── Connection keys ──
const keep = JSON.parse(sql(`SELECT coalesce(json_agg(t), '[]') FROM (SELECT "id", "valueEnc" FROM "PlatformServerSetting") t`));
sql('DELETE FROM "PlatformServerSetting"');
const put = (key, values, currentPassword = PASSWORD, t = token) => call(`/platform/v1/connections/${key}`, { method: 'PUT', token: t, body: { values, currentPassword } });
const field = (r, key, name) => r.body.items.find((c) => c.key === key).fields.find((f) => f.name === name).from;
const zoho = { ZOHO_CLIENT_ID: '1000.TESTID', ZOHO_CLIENT_SECRET: 'verify-secret-value' };
check('only the owner’s console changes keys', no.includes((await put('zoho', zoho, PASSWORD, null)).status) && no.includes((await put('zoho', zoho, PASSWORD, admin)).status));
check('the own password is needed', (await put('zoho', zoho, 'wrong')).body.code === 'WRONG_PASSWORD' && sql('SELECT count(*) FROM "PlatformServerSetting"') === '0');
const saved = await put('zoho', zoho);
check('keys saved in the console work at once', saved.status === 200 && field(saved, 'zoho', 'ZOHO_CLIENT_ID') === 'console' && saved.body.items.find((c) => c.key === 'zoho').state === 'on', saved);
const stored = sql(`SELECT "valueEnc" FROM "PlatformServerSetting" WHERE "id" = 'ZOHO_CLIENT_SECRET'`);
const log = sql(`SELECT "newValue" FROM "AuditLog" WHERE "action" = 'platform.connection_saved' ORDER BY "id" DESC LIMIT 1`);
check('the value is encrypted, never sent back and not in the audit log', stored.startsWith('v2.') && !JSON.stringify(saved.body).includes('verify-secret') && log.includes('ZOHO_CLIENT_SECRET') && !log.includes('verify-secret'), log);
check('customers’ part of the server cannot read the table', sql(`SELECT has_table_privilege('ubos_app', '"PlatformServerSetting"', 'SELECT')`) === 'f');
const bad = await Promise.all([put('zoho', { ZOHO_CLIENT_ID: 'a b' }), put('zoho', { JWT_ACCESS_SECRET: 'x'.repeat(40) }), put('zoho', { GOOGLE_CLIENT_ID: 'abc' }), put('zoho', {})]);
check('wrong values and other settings are refused', bad.every((r) => r.status === 400), bad.map((r) => r.body.code));
check('protective settings are no connection', (await put('database', { DATABASE_URL: 'x' })).status === 404 && (await put('constructor', { x: 'y' })).status === 404);
const out = await put('zoho', { ZOHO_CLIENT_ID: null, ZOHO_CLIENT_SECRET: null });
check('taken out, the server’s own value is back', field(out, 'zoho', 'ZOHO_CLIENT_ID') !== 'console', out);

const mail = createServer((s) => { s.write('220 test\r\n'); s.on('data', (d) => { for (const l of d.toString().split('\r\n').filter(Boolean)) s.write(/^EHLO/i.test(l) ? '250-test\r\n250 OK\r\n' : /^QUIT/i.test(l) ? '221 bye\r\n' : '250 OK\r\n'); }); s.on('error', () => {}); });
await new Promise((r) => mail.listen(2525, '127.0.0.1', r));
const works = await put('email', { SMTP_HOST: '127.0.0.1', SMTP_PORT: '2525', SMTP_SECURE: 'false', MAIL_FROM: 'UBOS <no-reply@example.com>' });
check('a mail server that answers is saved', works.status === 200 && field(works, 'email', 'SMTP_PORT') === 'console', works);
await put('email', { SMTP_PASS: 'only-for-this-server' });
const moved = await put('email', { SMTP_HOST: 'localhost' });
check('the saved mail password never goes to another mail server', moved.status === 400 && moved.body?.code === 'MAIL_PASSWORD_NEEDED', moved);
const dead = await put('email', { SMTP_PORT: '465' });
check('one that does not answer is refused, and the old one stays', dead.body.code === 'MAIL_REFUSED' && sql(`SELECT count(*) FROM "PlatformServerSetting"`) === '5', dead);
check('no line can be slipped into the sender', (await put('email', { MAIL_FROM: 'A <a@example.com>\r\nBcc: b@example.com' })).status === 400);
await put('email', { SMTP_HOST: null, SMTP_PASS: null, SMTP_PORT: null, SMTP_SECURE: null, MAIL_FROM: null }).then((r) => r.status === 200 || sql('DELETE FROM "PlatformServerSetting"'));
mail.close();
sql('DELETE FROM "PlatformServerSetting"');
for (const r of keep) sql(`INSERT INTO "PlatformServerSetting" ("id", "valueEnc") VALUES ('${r.id}', '${r.valueEnc}')`);

// ── The website's own texts ──
const before = sql(`SELECT "siteTexts" FROM "PlatformSetting" WHERE "id" = 'default'`);
sql(`UPDATE "PlatformSetting" SET "siteTexts" = NULL WHERE "id" = 'default'`);
const site = async () => (await call('/public/v1/site/texts')).body.texts;
const write = (body, t = token) => call('/platform/v1/site-texts', { method: 'PUT', token: t, body });
check('without own words the website is told so', (await site()).headline === '' && (await site()).faqs === null);
check('only the owner’s console writes them', no.includes((await write({ headline: 'x' }, null)).status) && no.includes((await write({ headline: 'x' }, admin)).status));
await Promise.all([write({ headline: 'Our headline' }), write({ hidden: ['travel'] }), write({ feature: { id: 'courses', title: 'Classes', text: '' } }), write({ faqs: [{ q: 'Is it <b>good</b>?', a: 'Yes.' }] })]);
const t = await site();
check('parts saved at the same moment all stay', t.headline === 'Our headline' && t.hidden[0] === 'travel' && t.features.courses?.title === 'Classes' && t.faqs?.length === 1, t);
const wrong = await Promise.all([write({ demoUrl: 'javascript:alert(1)' }), write({ noticeUrl: '//evil.example' }), write({ hidden: ['nope'] }), write({ feature: { id: 'nope', title: 'x', text: '' } }), write({ headline: 'x'.repeat(200) }), write({ siteLegal: {} }), write({})]);
check('unsafe links, unknown names and long texts are refused', wrong.every((r) => r.status === 400), wrong.map((r) => r.status));
await write({ faqs: null, feature: { id: 'courses', title: '', text: '' } });
const back = await site();
check('empty brings the original back', back.faqs === null && !back.features.courses, back);
sql(`UPDATE "PlatformSetting" SET "siteTexts" = ${before ? `'${before.replaceAll("'", "''")}'` : 'NULL'} WHERE "id" = 'default'`);

console.log(failures ? `\n${failures} check(s) failed` : '\nAll owner control checks passed');
process.exit(failures ? 1 : 0);
