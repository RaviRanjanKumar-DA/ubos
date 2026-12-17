// End-to-end checks for the owner panel's Sales leads: website sign-ups become leads (even unfinished), paid / trial
// is worked out live, follow-up is saved, and only the Platform Owner can see the list.
// Usage: yarn verify:salesleads   (API running, freshly seeded, Mailpit on :8025; run `yarn db:seed` afterwards).

const API = process.env.API_URL ?? 'http://localhost:4000';
const MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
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
const inbox = async () => (await (await fetch(`${MAILPIT}/api/v1/messages?limit=200`)).json()).messages ?? [];
const codeFor = async (email) => {
  for (let i = 0; i < 40; i++) {
    const m = (await inbox()).find((x) => x.To?.[0]?.Address === email && /sign-up code/.test(x.Subject));
    if (m) return m.Subject.match(/\d{6}/)[0];
    await new Promise((r) => setTimeout(r, 250));
  }
  return null;
};
const owner = (await call('/platform/v1/auth/login', { method: 'POST', body: { email: 'owner@ubos.local', password: PASSWORD } })).body.accessToken;
const plat = (path, method = 'GET', body) => call(`/platform/v1${path}`, { token: owner, method, body });
const leads = async () => (await plat('/sales-leads')).body;
await fetch(`${MAILPIT}/api/v1/messages`, { method: 'DELETE' });

const stamp = Date.now().toString(36);
const QUIT = `window-${stamp}@example.com`, BUYER = `buyer-${stamp}@example.com`, SLUG = `buyer-${stamp}`;

// ---- Someone enters an email and leaves ----
const bad = await call('/public/v1/signup/code', { method: 'POST', body: { email: QUIT, phone: 'call me' } });
check('a wrong mobile number is refused', bad.status === 400, bad.body);
const visit = { utm_source: 'google', utm_campaign: 'Diwali<b>', gclid: 'abc123', referrer: 'https://www.google.com/search?q=crm&email=me@x.com', landing_page: 'https://ubos.in/pricing?ref=1', junk: 'x'.repeat(50) };
const sent = await call('/public/v1/signup/code', { method: 'POST', body: { email: QUIT, phone: '+91 98765 43210', firstVisit: visit } });
check('asking for a code still works with a phone and first visit', sent.status === 200, sent.body);
let L = (await leads()).find((l) => l.email === QUIT);
check('the person is a lead right away, marked as not finished', L?.stage === 'started' && L.phone === '+91 98765 43210' && L.followStatus === 'new', L);
check('where they came from is kept, cleaned', L?.source === 'Google Ads' && L.attribution.utm_campaign === 'Diwalib' && L.attribution.referrer === 'https://www.google.com/search' && L.attribution.landing_page === 'https://ubos.in/pricing' && !('junk' in L.attribution), L?.attribution);
await call('/public/v1/signup/code', { method: 'POST', body: { email: QUIT, phone: '+91 90000 00000', firstVisit: { utm_source: 'facebook' } } });
L = (await leads()).find((l) => l.email === QUIT);
check('a second code request keeps the first phone and first visit', L?.codeRequests === 2 && L.phone === '+91 98765 43210' && L.source === 'Google Ads', L);
check('nothing personal is in the stored addresses', !JSON.stringify(L?.attribution ?? {}).includes('me@x.com'));

// ---- Follow-up ----
const tomorrow = new Date(Date.now() + 330 * 60_000 + 86_400_000).toISOString().slice(0, 10);
const saved = await plat(`/sales-leads/${L.id}`, 'PATCH', { followStatus: 'contacted', note: 'Asked for a call back on Monday', nextFollowUpOn: tomorrow, name: 'Window Shopper', phone: '+91 98765 43210' });
check('the team saves a follow-up', saved.status === 200, saved.body);
L = (await leads()).find((l) => l.email === QUIT);
check('the follow-up shows on the lead', L.followStatus === 'contacted' && L.note === 'Asked for a call back on Monday' && L.name === 'Window Shopper' && L.nextFollowUpAt?.startsWith(tomorrow), L);
check('a bad follow-up status is refused', (await plat(`/sales-leads/${L.id}`, 'PATCH', { followStatus: 'hacked' })).status === 400);
check('an unknown lead is refused', (await plat('/sales-leads/00000000-0000-0000-0000-000000000000', 'PATCH', { followStatus: 'new' })).status === 404);

// ---- Someone signs up for a trial, then pays ----
await call('/public/v1/signup/code', { method: 'POST', body: { email: BUYER } });
const code = await codeFor(BUYER);
const made = await call('/public/v1/signup', { method: 'POST', body: { email: BUYER, code, orgName: 'Buyer Traders', slug: SLUG, name: 'Buyer Kumar', password: 'Trial@2026x', businessLines: [{ name: 'Real Estate', template: 'real_estate' }] } });
check('the trial organization is created', made.status === 201, { made: made.body, code });
let B = (await leads()).find((l) => l.email === BUYER);
check('the lead now shows the trial, unpaid', B?.stage === 'trial' && B.tenant?.slug === SLUG && B.name === 'Buyer Kumar' && B.company === 'Buyer Traders' && !!B.endsAt && B.paidPaise === 0, B);
const tok = (await call('/api/v1/auth/login', { tenant: SLUG, method: 'POST', body: { identifier: BUYER, password: 'Trial@2026x' } })).body.accessToken;
const T = (path, method = 'GET', body) => call(path, { tenant: SLUG, token: tok, method, body });
const cat = (await T('/api/v1/billing/catalog')).body;
const order = await T('/api/v1/billing/orders', 'POST', { cycle: 'annual', items: [{ productCode: cat.licences[0].code, quantity: 2 }] });
B = (await leads()).find((l) => l.email === BUYER);
check('an unpaid order does not count as paid', B?.stage === 'trial', B);
const paid = await plat(`/orders/${order.body.id}/mark-paid`, 'POST', { paymentRef: 'UTR-LEADS-1' });
B = (await leads()).find((l) => l.email === BUYER);
check('after payment the lead shows Paid with the amount', paid.status === 200 && B?.stage === 'paid' && B.paidPaise > 0, B);

// ---- Older sign-ups and access ----
const all = await leads();
check('the list is newest first', all.length >= 2 && new Date(all[0].lastSeenAt) >= new Date(all[all.length - 1].lastSeenAt));
check('seeded organizations onboarded by hand are not leads', !all.some((l) => l.tenant?.slug === 'mycompany' || l.tenant?.slug === 'abc'));
check('without signing in the list is refused', (await call('/platform/v1/sales-leads')).status === 401);
const staff = (await call('/api/v1/auth/login', { tenant: 'mycompany', method: 'POST', body: { identifier: 'admin@mycompany.local', password: PASSWORD } })).body.accessToken;
check('an organization admin cannot see it', [401, 403].includes((await call('/platform/v1/sales-leads', { token: staff })).status));
check('an organization admin cannot change it', [401, 403].includes((await call(`/platform/v1/sales-leads/${L.id}`, { token: staff, method: 'PATCH', body: { followStatus: 'new' } })).status));


// ---- Owner dashboard funnel ----
let F = (await plat('/dashboard')).body.funnel;
check('the dashboard shows the website funnel', F && F.last30.signups >= 2 && F.last30.trials >= 1 && F.last30.paid >= 1 && F.all.signups >= F.last30.signups, F);
check('without website tracking there is no visitor count', F.trackingOn === false && F.last30.visitors === null, F);
const meAdmin = (await call('/api/v1/auth/me', { tenant: 'mycompany', token: staff })).body;
const W = meAdmin.workspaces[0].id;
const site = await fetch(`${API}/api/v1/tracking/sites`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Tenant': 'mycompany', 'X-Workspace': W, Authorization: `Bearer ${staff}` }, body: JSON.stringify({ name: `Website ${stamp}`, domains: [`site-${stamp}.example.com`] }) }).then((r) => r.json());
const sites = await fetch(`${API}/api/v1/tracking/sites`, { headers: { 'X-Tenant': 'mycompany', 'X-Workspace': W, Authorization: `Bearer ${staff}` } }).then((r) => r.json());
const key = sites.find?.((x) => x.id === site.id)?.snippet?.match(/track\/mycompany\/([^/]+)\/t\.js/)?.[1];
for (const vid of [`vis-${stamp}-aaaaaaaaaa`, `vis-${stamp}-bbbbbbbbbb`]) {
  await fetch(`${API}/public/track/mycompany/${key}/pv`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ vid, url: `https://site-${stamp}.example.com/pricing`, title: 'Pricing', ref: '' }) });
}
F = (await plat('/dashboard')).body.funnel;
check('with tracking on, website visitors are counted', !!key && F.trackingOn === true && F.last30.visitors >= 2 && F.last30.signupPct !== null, { key, F });

console.log(failures ? `\n${failures} check(s) failed` : '\nAll sales lead checks passed');
process.exit(failures ? 1 : 0);
