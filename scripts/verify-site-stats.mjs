// End-to-end checks for the owner panel's website visitor stats and "your own CRM" for website sign-ups: page views
// are counted without cookies or IPs, foreign / bot / do-not-track views are dropped, the Dashboard numbers add up,
// and sign-ups land as leads in the owner's chosen organization. Only the Platform Owner sees any of it.
// Usage: yarn verify:sitestats   (API running with WEB_ORIGIN incl. http://localhost:3030, freshly seeded; DATABASE_URL set).

import { execFileSync } from 'node:child_process';

const API = process.env.API_URL ?? 'http://localhost:4000';
const WEB = (process.env.WEB_ORIGIN ?? 'http://localhost:3030').split(',')[0].trim();
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
const DB = process.env.DATABASE_URL;
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 400)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = null, token, method = 'GET', body } = {}) {
  const h = { 'Content-Type': 'application/json' };
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  const res = await fetch(API + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}
/**
 * Asks for a sign-up code. The API allows 5 code requests a minute per address, and the scripts CI runs just before
 * this one (verify:salesleads …) use some from the same address, so a 429 means: wait for the minute to pass, try again.
 */
async function askCode(body) {
  let r = await call('/public/v1/signup/code', { method: 'POST', body });
  for (let i = 0; r.status === 429 && i < 2; i++) {
    await new Promise((ok) => setTimeout(ok, 61_000));
    r = await call('/public/v1/signup/code', { method: 'POST', body });
  }
  return r;
}
const sql = (q) => execFileSync('psql', [DB, '-tAc', q], { encoding: 'utf8' }).trim();
const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
/** A page view as the website sends it (text/plain beacon, no cookies). */
const hit = (body, { origin = WEB, ua = CHROME, headers = {} } = {}) => fetch(`${API}/public/track/site/hit`, {
  method: 'POST', headers: { 'Content-Type': 'text/plain', Origin: origin, 'User-Agent': ua, ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body),
});

const owner = (await call('/platform/v1/auth/login', { method: 'POST', body: { email: 'owner@ubos.local', password: PASSWORD } })).body.accessToken;
const plat = (path, method = 'GET', body) => call(`/platform/v1${path}`, { token: owner, method, body });
const before = Number(sql('SELECT COUNT(*) FROM "SiteHit"'));

// ---- Page views ----
const r1 = await hit({ p: '/', l: 1, r: 'https://www.google.com/search?q=crm+software&email=me@x.com', utm_source: 'google', utm_campaign: 'Winter', gclid: 'abc' });
check('a page view is accepted with 204 and no cookie is set', r1.status === 204 && !r1.headers.get('set-cookie'));
await hit({ p: '/pricing?email=me@x.com#top' });
await hit({ p: '/features' }, { ua: IPHONE });
await hit({ p: '/', l: 1, r: 'https://www.linkedin.com/feed/' }, { ua: IPHONE });
const kept = Number(sql('SELECT COUNT(*) FROM "SiteHit"')) - before;
check('our own page views are saved', kept === 4, kept);
const rows = sql(`SELECT "path"||'|'||"source"||'|'||COALESCE("referrer",'')||'|'||COALESCE("campaign",'')||'|'||"device" FROM "SiteHit" ORDER BY "at" DESC LIMIT 4`).split('\n');
check('only clean paths are stored (no query string)', rows.some((r) => r.startsWith('/pricing|Internal')) && !rows.join().includes('me@x.com'), rows);
check('the first page keeps its source and campaign', rows.some((r) => r === '/|Google Ads|google.com|Winter|desktop'), rows);
check('a referral from LinkedIn on a phone is told apart', rows.some((r) => r === '/|Social media|linkedin.com||mobile'), rows);
const cols = sql(`SELECT string_agg(column_name, ',') FROM information_schema.columns WHERE table_name = 'SiteHit'`);
check('no IP or browser string is stored', !/ip|agent|ua\b/i.test(cols), cols);
const ids = sql(`SELECT COUNT(DISTINCT "visitor") FROM "SiteHit" WHERE "id" IN (SELECT "id" FROM "SiteHit" ORDER BY "at" DESC LIMIT 4)`);
check('one browser is one visitor for the day, another browser another', ids === '2', ids);

const n0 = Number(sql('SELECT COUNT(*) FROM "SiteHit"'));
await hit({ p: '/' }, { origin: 'https://evil.example' });
await hit({ p: '/' }, { origin: '' });
await hit({ p: '/' }, { ua: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' });
await hit({ p: '/' }, { headers: { DNT: '1' } });
await hit({ p: '/' }, { headers: { 'Sec-GPC': '1' } });
await hit({ p: 'https://evil.example/' });
await hit({ p: '/<script>alert(1)</script>' });
const bad = await hit('{not json');
check('a broken page view still gets 204', bad.status === 204);
check('foreign, bot, do-not-track and malformed page views are dropped', Number(sql('SELECT COUNT(*) FROM "SiteHit"')) === n0, Number(sql('SELECT COUNT(*) FROM "SiteHit"')) - n0);
const salt = sql(`SELECT "siteSaltDay"||'|'||left("siteSaltEnc", 3) FROM "PlatformSetting" WHERE id = 'default'`);
// Empty when the API already made today's salt before the last re-seed (it keeps the day's salt in memory).
check('the day salt is stored encrypted', salt === '' || /^\d{4}-\d{2}-\d{2}\|v2\.$/.test(salt), salt);

// ---- Owner Dashboard ----
const st = await plat('/site-stats?days=7');
check('the stats load', st.status === 200 && st.body.series.length === 7, st.body);
const today = st.body.series.at(-1);
check('today counts visitors and page views', today.visitors >= 2 && today.views >= 4, today);
check('totals add up from the days', st.body.totals.visitors === st.body.series.reduce((s, d) => s + d.visitors, 0));
check('top pages, sources and devices are listed', st.body.pages.some((p) => p.path === '/pricing') && st.body.sources.some((s) => s.source === 'Google Ads') && st.body.devices.some((d) => d.device === 'mobile'), st.body);
check('the funnel starts with visitors', st.body.funnel[0].key === 'visitors' && st.body.funnel[0].count === st.body.totals.visitors && st.body.funnel.length === 4);
check('a bad range is refused', (await plat('/site-stats?days=0')).status === 400 && (await plat('/site-stats?days=abc')).status === 400);

// ---- Your own CRM ----
const inbox = await plat('/sales-inbox');
const own = inbox.body.tenants?.find((t) => t.slug === 'mycompany');
const other = inbox.body.tenants?.find((t) => t.slug === 'abc');
check('the setting lists organizations with business lines', inbox.status === 200 && !!own?.workspaces.length && inbox.body.tenantId === null, inbox.body);
check('a business line of another organization is refused', (await plat('/sales-inbox', 'PUT', { tenantId: own.id, workspaceId: other.workspaces[0].id })).status === 404);
check('half a choice is refused', (await plat('/sales-inbox', 'PUT', { tenantId: own.id, workspaceId: null })).status === 400);
const line = own.workspaces[0];
const saved = await plat('/sales-inbox', 'PUT', { tenantId: own.id, workspaceId: line.id });
check('the owner chooses the organization and business line', saved.status === 200 && saved.body.tenantId === own.id && saved.body.workspaceId === line.id, saved.body);

const stamp = Date.now().toString(36);
const EMAIL = `prospect-${stamp}@example.com`;
const code = await askCode({ email: EMAIL, phone: '+91 98111 22334', firstVisit: { utm_source: 'google', utm_campaign: 'Winter', landing_page: 'https://ubos.in/pricing' } });
check('asking for a sign-up code still works', code.status === 200, code.body);
const leadId = sql(`SELECT COALESCE("crmLeadId", '') FROM "SalesLead" WHERE "email" = '${EMAIL}'`);
check('the sign-up is linked to a lead in your CRM', !!leadId, leadId);
const lead = sql(`SELECT l."tenantId"||'|'||l."workspaceId"||'|'||c."email"||'|'||COALESCE(c."mobile",'') FROM "Lead" l JOIN "Customer" c ON c."id" = l."customerId" WHERE l."id" = '${leadId}'`);
check('the lead is in the chosen organization and business line', lead.startsWith(`${own.id}|${line.id}|${EMAIL}|`) && lead.includes('9811122334'), lead);
const touch = sql(`SELECT COUNT(*) FROM "LeadTouch" WHERE "leadId" = '${leadId}'`);
check('where they came from is on the lead', Number(touch) >= 1, touch);
const again = await askCode({ email: EMAIL });
check('asking again is accepted', again.status === 200, again.body);
const leads = sql(`SELECT COUNT(*) FROM "Lead" l JOIN "Customer" c ON c."id" = l."customerId" WHERE c."email" = '${EMAIL}'`);
const repeat = sql(`SELECT COUNT(*) FROM "LeadActivity" WHERE "leadId" = '${leadId}' AND "remark" LIKE 'Repeat enquiry%'`);
check('asking again adds a remark, not a second lead', leads === '1' && repeat === '1', { leads, repeat });
const list = await plat('/sales-leads');
check('the Sales leads list shows the CRM link', list.body.find((l) => l.email === EMAIL)?.crmLeadId === leadId);
check('the chosen organization now counts as your company', sql(`SELECT "isInternal" FROM "Tenant" WHERE "id" = '${own.id}'`) === 't');

// Older sign-ups: the sync button adds the ones not in the CRM yet.
const OLD = `older-${stamp}@example.com`;
sql(`INSERT INTO "SalesLead" ("id", "email", "phone", "updatedAt") VALUES (gen_random_uuid()::text, '${OLD}', '+919822233445', now())`);
const synced = await plat('/sales-inbox/sync', 'POST');
check('older sign-ups are added with the button', synced.status === 200 && synced.body.added >= 1 && !!sql(`SELECT COALESCE("crmLeadId", '') FROM "SalesLead" WHERE "email" = '${OLD}'`), synced.body);
const off = await plat('/sales-inbox', 'PUT', { tenantId: null, workspaceId: null });
check('it can be turned off', off.status === 200 && off.body.tenantId === null);
const OFFMAIL = `after-off-${stamp}@example.com`;
const offCode = await askCode({ email: OFFMAIL, phone: '+91 98333 44556' });
check('a sign-up code works while it is off', offCode.status === 200, offCode.body);
check('when off, a sign-up is only a sales lead', sql(`SELECT COALESCE("crmLeadId", 'none') FROM "SalesLead" WHERE "email" = '${OFFMAIL}'`) === 'none');
check('the audit log has the setting changes', Number(sql(`SELECT COUNT(*) FROM "AuditLog" WHERE "action" = 'platform.sales_inbox_saved'`)) >= 2);

// ---- Access ----
check('without signing in the stats are refused', (await call('/platform/v1/site-stats')).status === 401);
const staff = (await call('/api/v1/auth/login', { tenant: 'mycompany', method: 'POST', body: { identifier: 'admin@mycompany.local', password: PASSWORD } })).body.accessToken;
check('an organization admin cannot see the stats', [401, 403].includes((await call('/platform/v1/site-stats', { token: staff })).status));
check('an organization admin cannot change the CRM setting', [401, 403].includes((await call('/platform/v1/sales-inbox', { token: staff, method: 'PUT', body: { tenantId: null, workspaceId: null } })).status));
let appBlocked = false;
try { execFileSync('psql', [process.env.APP_DATABASE_URL, '-tAc', 'SELECT COUNT(*) FROM "SiteHit"'], { stdio: 'pipe' }); } catch { appBlocked = true; }
check('the tenant database role cannot read page views', appBlocked);

console.log(failures ? `\n${failures} check(s) failed` : '\nAll website stats checks passed');
process.exit(failures ? 1 : 0);
