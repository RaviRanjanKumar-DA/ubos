// End-to-end checks for the owner panel in the Platform Console: my profile, password, two-factor sign-in and devices;
// UBOS's company profile on invoices; customer company profiles (owner-only notes); licences, reminders and the sales dashboard.
// Usage: yarn verify:owner   (API running, freshly seeded, Mailpit on :8025; takes about a minute for the 2FA codes).
import { execFileSync } from 'node:child_process';
import { authenticator } from 'otplib';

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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mails = async () => (await (await fetch(`${MAILPIT}/api/v1/messages?limit=200`)).json()).messages ?? [];
const mailTo = async (email, re) => { for (let i = 0; i < 20; i++) { const m = (await mails()).find((x) => x.To?.some((t) => t.Address === email) && re.test(x.Subject)); if (m) return m; await sleep(250); } return null; };
/** A code from a 30-second step no earlier code came from (each code can be used once). */
let lastStep = 0;
async function freshCode(secret) {
  for (;;) { const step = Math.floor(Date.now() / 30_000); if (step > lastStep) { lastStep = step; return authenticator.generate(secret); } await sleep(1000); }
}
await fetch(`${MAILPIT}/api/v1/messages`, { method: 'DELETE' });

const OWNER = 'owner@ubos.local';
const ownerLogin = async (email = OWNER, password = PASSWORD, code) => call('/platform/v1/auth/login', { method: 'POST', body: { email, password, ...(code ? { code } : {}) } });
let owner = (await ownerLogin()).body.accessToken;
const plat = (path, method = 'GET', body, token = owner) => call(`/platform/v1${path}`, { token, method, body });
const tenantTok = (await call('/api/v1/auth/login', { tenant: 'abc', method: 'POST', body: { identifier: 'admin@abc.local', password: PASSWORD } })).body.accessToken;
const T = (path, method = 'GET', body) => call(path, { tenant: 'abc', token: tenantTok, method, body });

// ---- Access ----
check('the owner signs in', !!owner && !!tenantTok);
for (const path of ['/me', '/dashboard', '/licences', '/me/sessions']) {
  check(`an organization user cannot open ${path}`, [401, 403].includes((await call(`/platform/v1${path}`, { token: tenantTok })).status));
  check(`no one signed out can open ${path}`, (await call(`/platform/v1${path}`)).status === 401);
}

// ---- My profile ----
const me = (await plat('/me')).body;
check('my profile shows name, email and 2FA state', me.email === OWNER && me.totpEnabled === false && !('passwordHash' in me) && !('totpSecret' in me), me);
check('the name can change', (await plat('/me', 'PATCH', { name: 'Ravi Owner', email: OWNER })).body.name === 'Ravi Owner');
check('changing the email needs the password', (await plat('/me', 'PATCH', { name: 'Ravi Owner', email: 'boss@ubos.local' })).body.code === 'WRONG_PASSWORD');
check('a wrong password is refused', (await plat('/me', 'PATCH', { name: 'Ravi Owner', email: 'boss@ubos.local', currentPassword: 'nope' })).body.code === 'WRONG_PASSWORD');
const moved = await plat('/me', 'PATCH', { name: 'Ravi Owner', email: 'Boss@UBOS.local', currentPassword: PASSWORD });
check('the email changes with the password (stored lower-case)', moved.body.email === 'boss@ubos.local', moved.body);
check('the old address is told about the change', !!(await mailTo(OWNER, /email was changed/)));
check('signing in uses the new email', (await ownerLogin('boss@ubos.local')).status === 200 && (await ownerLogin(OWNER)).status === 401);
check('the email changes back', (await plat('/me', 'PATCH', { name: 'Platform Owner', email: OWNER, currentPassword: PASSWORD })).body.email === OWNER);

// ---- Devices ----
const second = (await ownerLogin()).body.accessToken;
let devices = (await plat('/me/sessions')).body;
check('my devices are listed, this one marked', Array.isArray(devices) && devices.length >= 2 && devices.filter((d) => d.current).length === 1 && !('refreshHash' in devices[0]), devices);
const current = devices.find((d) => d.current);
check('this device cannot be signed out from the list', (await plat(`/me/sessions/${current.id}/revoke`, 'POST')).body.code === 'CURRENT_SESSION');
check('another person\'s or unknown session is not found', (await plat('/me/sessions/00000000-0000-0000-0000-000000000000/revoke', 'POST')).status === 404);
const out = await plat('/me/sessions/revoke-others', 'POST');
check('other devices can be signed out', out.status === 200 && out.body.signedOut >= 1, out.body);
check('a signed-out device loses access', (await plat('/me', 'GET', undefined, second)).status === 401);

// ---- Two-factor sign-in ----
check('2FA setup needs the password', (await plat('/me/2fa/setup', 'POST', { currentPassword: 'wrong' })).body.code === 'WRONG_PASSWORD');
const setup = await plat('/me/2fa/setup', 'POST', { currentPassword: PASSWORD });
check('2FA setup returns a QR code and key', setup.status === 200 && /^data:image\/png;base64,/.test(setup.body.qrDataUrl) && /^otpauth:\/\/totp\//.test(setup.body.otpauthUrl), setup.body);
const secret = setup.body.secret;
check('a wrong code does not turn 2FA on', (await plat('/me/2fa/enable', 'POST', { code: '000000' === authenticator.generate(secret) ? '111111' : '000000' })).body.code === 'INVALID_CODE');
check('2FA is still off', (await plat('/me')).body.totpEnabled === false);
const c1 = await freshCode(secret);
check('the code from the app turns 2FA on', (await plat('/me/2fa/enable', 'POST', { code: c1 })).status === 200 && (await plat('/me')).body.totpEnabled === true);
check('setup cannot run again while 2FA is on', (await plat('/me/2fa/setup', 'POST', { currentPassword: PASSWORD })).body.code === 'MFA_ALREADY_ON');
check('signing in now asks for the code', (await ownerLogin()).body.mfaRequired === true);
check('a code already used cannot sign in (replay)', (await ownerLogin(OWNER, PASSWORD, c1)).status === 401);
console.log('      … waiting for the next authenticator code');
const c2 = await freshCode(secret);
const withCode = await ownerLogin(OWNER, PASSWORD, c2);
check('password + code signs in', withCode.status === 200 && !!withCode.body.accessToken, withCode.body);
check('the same code cannot sign in twice', (await ownerLogin(OWNER, PASSWORD, c2)).status === 401);
owner = withCode.body.accessToken;
check('turning 2FA off needs the password', (await plat('/me/2fa/disable', 'POST', { currentPassword: 'wrong', code: '123456' })).body.code === 'WRONG_PASSWORD');
console.log('      … waiting for the next authenticator code');
const c3 = await freshCode(secret);
check('turning 2FA off with password + code works', (await plat('/me/2fa/disable', 'POST', { currentPassword: PASSWORD, code: c3 })).status === 200 && (await plat('/me')).body.totpEnabled === false);
check('signing in no longer asks for a code', (await ownerLogin()).body.mfaRequired === false);

// ---- Password ----
const NEWPW = 'Owner@2026new';
const other = (await ownerLogin()).body.accessToken;
check('a wrong current password is refused', (await plat('/me/password', 'POST', { currentPassword: 'wrong', newPassword: NEWPW })).body.code === 'WRONG_PASSWORD');
check('a weak password is refused', (await plat('/me/password', 'POST', { currentPassword: PASSWORD, newPassword: 'short' })).status === 400);
check('the same password is refused', (await plat('/me/password', 'POST', { currentPassword: PASSWORD, newPassword: PASSWORD })).body.code === 'SAME_PASSWORD');
check('the password changes', (await plat('/me/password', 'POST', { currentPassword: PASSWORD, newPassword: NEWPW })).status === 200);
check('other devices are signed out after a password change', (await plat('/me', 'GET', undefined, other)).status === 401 && (await plat('/me')).status === 200);
check('the new password signs in, the old does not', (await ownerLogin(OWNER, NEWPW)).status === 200 && (await ownerLogin(OWNER, PASSWORD)).status === 401);
check('the password changes back', (await plat('/me/password', 'POST', { currentPassword: NEWPW, newPassword: PASSWORD })).status === 200);

// ---- Company profile ----
const company = {
  sellerName: 'Vyaptix Technologies Private Limited', sellerTradeName: 'UBOS', sellerGstin: '10AAACV1234F1Z4', sellerStateCode: '10', sellerAddress: 'Boring Road, Patna 800001', sellerEmail: 'billing@ubos.in',
  sellerPhone: '+91 98765 43210', sellerWebsite: 'https://ubos.in', sellerPan: 'AAACV1234F', sellerCin: 'U72900BR2026PTC012345', invoicePrefix: 'UB',
  bankName: 'HDFC Bank, Patna', bankAccountName: 'Vyaptix Technologies Pvt Ltd', bankAccountNumber: '50200012345678', bankIfsc: 'HDFC0001234', upiId: 'ubos@hdfcbank', invoiceTerms: 'Subject to Patna jurisdiction.',
};
check('a bad PAN is refused', (await plat('/settings/company', 'PUT', { ...company, sellerPan: 'ABC' })).status === 400);
check('a PAN that does not match the GSTIN is refused', (await plat('/settings/company', 'PUT', { ...company, sellerPan: 'ZZZZZ9999Z' })).body.code === 'GSTIN_PAN');
check('a bad IFSC is refused', (await plat('/settings/company', 'PUT', { ...company, bankIfsc: 'HDFC1234' })).status === 400);
check('a script in the website is refused', (await plat('/settings/company', 'PUT', { ...company, sellerWebsite: 'javascript:alert(1)' })).status === 400);
const saved = await plat('/settings/company', 'PUT', company);
check('the company profile saves', saved.status === 200 && saved.body.sellerPan === 'AAACV1234F' && saved.body.bankIfsc === 'HDFC0001234' && !('razorpaySecretEnc' in saved.body), saved.body);
check('an organization cannot change the company profile', [401, 403].includes((await call('/platform/v1/settings/company', { token: tenantTok, method: 'PUT', body: company })).status));
const det = (await T('/api/v1/billing/details')).body;
check('customers see where to pay by bank transfer / UPI', det.payTo?.accountNumber === '50200012345678' && det.payTo.upiId === 'ubos@hdfcbank', det);
// Payment gateway keys moved to their own screen (Settings → Online payment): verify:checkout covers them.
check('the old payment-keys address is gone', (await plat('/settings/payment', 'PUT', { razorpayKeyId: 'rzp_test_abcdef123', razorpaySecret: 's3cret' })).status === 404);
check('gateway keys save write-only', (await plat('/payments/gateways/razorpay', 'PUT', { mode: 'test', keyId: 'rzp_test_abcdef123', secret: 's3cret', webhookSecret: 'h00k' })).body.gateways?.[0]?.hasSecret === true);

// ---- Customer company profile ----
const abc = (await plat('/tenants')).body.find((t) => t.slug === 'abc');
const NOTE = `Owner-only note ${Date.now()}`;
const profile = { name: 'ABC Group', industry: 'real estate', gstin: '27AABCA1234B1ZH', billingName: 'ABC Group Pvt Ltd', billingAddress: 'Andheri East, Mumbai 400069', billingStateCode: '27', contactName: 'Asha Rao', contactEmail: 'asha@abc.example', contactPhone: '+91 90000 11111', notes: NOTE };
check('a bad GSTIN is refused', (await plat(`/tenants/${abc.id}/profile`, 'PATCH', { ...profile, gstin: '27XYZ' })).status === 400);
check('a GSTIN from another state is refused', (await plat(`/tenants/${abc.id}/profile`, 'PATCH', { ...profile, billingStateCode: '10' })).body.code === 'GSTIN_STATE');
check('a bad contact email is refused', (await plat(`/tenants/${abc.id}/profile`, 'PATCH', { ...profile, contactEmail: 'x' })).status === 400);
check('the customer profile saves', (await plat(`/tenants/${abc.id}/profile`, 'PATCH', profile)).status === 200);
const detail = (await plat(`/tenants/${abc.id}`)).body;
check('the customer profile shows billing details, contact and notes', detail.billingName === 'ABC Group Pvt Ltd' && detail.gstin === '27AABCA1234B1ZH' && detail.contactName === 'Asha Rao' && detail.notes === NOTE && Array.isArray(detail.admins), detail);
check('an unknown organization is not found', (await plat('/tenants/00000000-0000-0000-0000-000000000000')).status === 404);
const meT = JSON.stringify((await T('/api/v1/auth/me')).body) + JSON.stringify((await T('/api/v1/billing/details')).body);
check('the organization never sees the owner-only notes or contact', !meT.includes(NOTE) && !meT.includes('asha@abc.example'));
check('the organization sees its updated invoice details', (await T('/api/v1/billing/details')).body.billingName === 'ABC Group Pvt Ltd');
if (process.env.APP_DATABASE_URL) {
  let denied = false;
  try { execFileSync('psql', [process.env.APP_DATABASE_URL, '-c', 'SELECT count(*) FROM "TenantAccount"'], { stdio: 'pipe' }); } catch (e) { denied = /permission denied/.test(String(e.stderr)); }
  check('the app database role cannot read owner-only notes', denied);
}

// ---- Order → invoice with the company profile ----
const cat = (await T('/api/v1/billing/catalog')).body;
const order = await T('/api/v1/billing/orders', 'POST', { cycle: 'annual', items: [{ productCode: cat.licences[0].code, quantity: 4 }] });
const paid = await plat(`/orders/${order.body.id}/mark-paid`, 'POST', { paymentRef: 'UTR-OWNER-1' });
check('a paid order gets an invoice', paid.status === 200 && !!paid.body.invoiceNumber, paid.body);
const invList = (await plat('/invoices')).body;
const inv = (await plat(`/invoices/${invList.find((i) => i.number === paid.body.invoiceNumber).id}`)).body;
check('the invoice carries the company profile and bank details', inv.seller.pan === 'AAACV1234F' && inv.seller.tradeName === 'UBOS' && inv.seller.bank?.ifsc === 'HDFC0001234' && inv.seller.upiId === 'ubos@hdfcbank' && inv.seller.terms === 'Subject to Patna jurisdiction.', inv.seller);
check('the invoice uses the customer\'s billing details', inv.buyer.name === 'ABC Group Pvt Ltd' && inv.buyer.gstin === '27AABCA1234B1ZH' && inv.igstPaise > 0, inv.buyer);

// ---- Dashboard ----
const dash = (await plat('/dashboard')).body;
check('the dashboard counts this month\'s sale (before GST)', dash.revenue.monthPaise >= inv.taxablePaise && dash.licencesSold.month >= 4 && dash.series.length === 12, dash.revenue);
check('the dashboard leaves your own company out', !dash.topCustomers.some((c) => c.name === 'My Company') && dash.topCustomers.some((c) => c.tenantId === abc.id), dash.topCustomers);
check('the dashboard shows active licences and renewals', dash.active.paidOrgs >= 1 && dash.active.paidLicences >= 4 && typeof dash.renewals.due30.count === 'number' && typeof dash.pending.count === 'number', dash.active);

// ---- Licences and reminders ----
const lic = (await plat('/licences')).body;
const row = lic.find((r) => r.tenantId === abc.id);
check('the licence list shows plan, users, end date and bucket', !!row && row.licences >= 4 && !!row.endsAt && ['active', 'due30', 'due7'].includes(row.bucket) && row.renewalValuePaise > 0, row);
check('your own company is not in the licence list', !lic.some((r) => r.slug === 'mycompany'));
await fetch(`${MAILPIT}/api/v1/messages`, { method: 'DELETE' });
const rem = await plat(`/tenants/${abc.id}/remind`, 'POST');
check('a renewal reminder goes to the billing admins', rem.status === 200 && rem.body.sentTo >= 1 && !!(await mailTo('admin@abc.local', /UBOS subscription/)), rem.body);
check('only one manual reminder a day', (await plat(`/tenants/${abc.id}/remind`, 'POST')).body.code === 'ALREADY_REMINDED');
check('the licence list shows when it was last reminded', !!(await plat('/licences')).body.find((r) => r.tenantId === abc.id).lastReminderAt);
check('reminder settings are checked', (await plat('/settings/reminders', 'PUT', { ownerDigestEnabled: true, ownerDigestDays: 500 })).status === 400);
check('reminder settings save', (await plat('/settings/reminders', 'PUT', { ownerDigestEnabled: true, ownerDigestDays: 400 > 90 ? 60 : 30 })).body.ownerDigestDays === 60);
const soon = new Date(Date.now() + 330 * 60_000 + 10 * 86_400_000).toISOString().slice(0, 10);
check('a licence ending in 10 days is in the 30-day bucket', (await plat(`/tenants/${abc.id}/subscription`, 'PATCH', { endsOn: soon, reason: 'verify owner panel' })).status === 200 && (await plat('/licences')).body.find((r) => r.tenantId === abc.id).bucket === 'due30');
check('the dashboard counts it as a renewal due in 30 days', (await plat('/dashboard')).body.renewals.due30.count >= 1);
const dg = await plat('/reminders/digest', 'POST');
const digest = await mailTo(OWNER, /^UBOS: \d+ licence/);
check('the owner can email today\'s licence list to themself', dg.status === 200 && !!digest, dg.body);
if (digest) {
  const full = await (await fetch(`${MAILPIT}/api/v1/message/${digest.ID}`)).json();
  check('the list names the customers and leaves out your own company', /ABC Group/.test(full.Text) && !/My Company \(mycompany\)/.test(full.Text), full.Text?.slice(0, 300));
}

// ---- Guessing the password through a signed-in session stops after 5 wrong tries (last: it blocks these checks for 15 minutes) ----
for (let i = 0; i < 5; i++) await plat('/me/password', 'POST', { currentPassword: `guess-${i}`, newPassword: 'Guess@2026x' });
check('after 5 wrong passwords even the right one is held back', (await plat('/me/2fa/setup', 'POST', { currentPassword: PASSWORD })).status === 429);

console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll owner panel checks passed');
process.exit(failures ? 1 : 0);
