// End-to-end checks: the platform owner sells a licence with only some modules. Switched-off modules are refused by
// the server (APIs and public pages), switched-on ones work, the price per user follows the module price list, and
// only the owner can change any of it.
// Usage: yarn verify:modules   (API running, freshly seeded; run `yarn db:seed` afterwards to reset)

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;

function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 260)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant, token, method = 'GET', body } = {}) {
  const headers = { 'Content-Type': 'application/json', 'X-UBOS-CSRF': '1' };
  if (tenant) headers['X-Tenant'] = tenant;
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(API + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}
const login = async (identifier, tenant) => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier, password: PASSWORD } })).body.accessToken;

const admin = await login('admin@abc.local', 'abc');
const abc = (path, opts = {}) => call(path, { tenant: 'abc', token: admin, ...opts });
const owner = (await call('/platform/v1/auth/login', { method: 'POST', body: { email: 'owner@ubos.local', password: PASSWORD } })).body.accessToken;
const plat = (path, method = 'GET', body) => call(`/platform/v1${path}`, { token: owner, method, body });
const tenants = (await plat('/tenants')).body;
const abcId = (tenants.items ?? tenants).find((t) => t.slug === 'abc').id;

// ── Before: ABC (Growth plan) has calling and marketing, no HR ──
const me0 = (await abc('/api/v1/auth/me')).body;
check('the migration/seed keeps the split-out modules on existing plans', me0.features.includes('module.followups') && me0.features.includes('module.marketing') && me0.features.includes('module.ai'), me0.features);
check('calls work before', (await abc('/api/v1/calls')).status === 200);
check('HR is refused before (not in the Growth plan)', (await abc('/api/v1/hr/employees')).status === 403);
const help0 = await call('/public/help/abc');
const partner0 = await call('/partner/v1/abc');
const m0 = await plat(`/tenants/${abcId}/modules`);
check('the owner sees the plan modules, not custom', m0.status === 200 && m0.body.custom === false && m0.body.modules.includes('followups') && !m0.body.modules.includes('hr') && m0.body.fullMonthlyPaise === 79_900, m0.body);

// ── Only the owner can change prices or modules ──
check('a customer admin cannot read or change module prices', (await call('/platform/v1/module-prices', { token: admin })).status === 401
  && (await call('/platform/v1/module-prices', { token: admin, method: 'PUT', body: { prices: { sales: 1 } } })).status === 401);
check('a customer admin cannot change its own modules', (await call(`/platform/v1/tenants/${abcId}/modules`, { token: admin, method: 'PUT', body: { modules: ['hr', 'finance'] } })).status === 401);
check('nobody signed out can', (await call(`/platform/v1/tenants/${abcId}/modules`, { method: 'PUT', body: { modules: null } })).status === 401);

// ── Price list ──
const bad = await plat('/module-prices', 'PUT', { prices: { sales: -5 } });
const unknown = await plat('/module-prices', 'PUT', { prices: { hacking: 100 } });
check('negative or unknown module prices are refused', bad.status === 400 && unknown.status === 400, [bad.body, unknown.body]);
const setP = await plat('/module-prices', 'PUT', { prices: { sales: 40_000, followups: 20_000, hr: 15_000, finance: 25_000 } });
check('the owner saves module prices', setP.status === 200 && setP.body.prices.sales === 40_000, setP.body);

// ── Owner gives ABC only Leads & Sales + HR ──
const badMods = await plat(`/tenants/${abcId}/modules`, 'PUT', { modules: ['hr', 'root'] });
check('an unknown module key is refused', badMods.status === 400, badMods.body);
const set = await plat(`/tenants/${abcId}/modules`, 'PUT', { modules: ['hr'] });
check('the owner picks modules for ABC; the base module stays on', set.status === 200 && set.body.custom === true && JSON.stringify(set.body.modules) === '["sales","hr"]', set.body);
check('the price per user is the total of the chosen modules', set.body.monthlyPaise === 55_000, set.body);

const me1 = (await abc('/api/v1/auth/me')).body;
check('the customer’s features follow the owner’s choice', me1.features.includes('module.hrms') && !me1.features.includes('module.followups') && !me1.features.includes('module.marketing'), me1.features);
check('leads still work', (await abc('/api/v1/leads')).status === 200);
check('HR now works', (await abc('/api/v1/hr/employees')).status === 200);
const calls = await abc('/api/v1/calls');
check('calls are refused by the server (module off)', calls.status === 403 && calls.body.code === 'PLAN_UPGRADE_REQUIRED', calls.body);
check('email campaigns are refused (marketing off)', (await abc('/api/v1/email-campaigns')).status === 403);
check('tickets are refused (help desk off)', (await abc('/api/v1/tickets')).status === 403);
check('workflows are refused (automation off)', (await abc('/api/v1/automation/flows')).status === 403);
{
  // The live-update stream never ends: only its status is read.
  const ac = new AbortController();
  const res = await fetch(`${API}/api/v1/stream?tenant=abc`, { headers: { 'X-Tenant': 'abc', Authorization: `Bearer ${admin}` }, signal: ac.signal });
  check('live updates keep working for the base module', res.status === 200, res.status);
  ac.abort();
}
const help1 = await call('/public/help/abc');
check('the public help centre answers like an unknown organization when help desk is off', help1.status === 404 && help1.body.code === 'NOT_FOUND' && help0.body.code !== 'NOT_FOUND', [help0.body, help1.body]);
const partner1 = await call('/partner/v1/abc');
check('the public partner portal is closed too', partner0.status === 200 && partner1.status === 404, [partner0.status, partner1.status]);

// ── Billing follows the module price ──
const quote = await abc('/api/v1/billing/quote', { method: 'POST', body: { cycle: 'quarterly', items: [{ productCode: 'core_crm', quantity: 2 }] } });
check('a quote charges the module price (₹550 × 3 months × 2 users)', quote.status === 200 && quote.body.lines[0].unitPaise === 165_000 && quote.body.grossPaise === 330_000 && /HR & Payroll/.test(quote.body.lines[0].name), quote.body);
const cat = (await abc('/api/v1/billing/catalog')).body;
check('the Billing page shows the module price and the modules', cat.licences.find((l) => l.code === 'core_crm')?.monthlyPaise === 55_000 && cat.customModules === true && cat.modules.some((m) => m.key === 'hr'), cat);
const visitor = await call('/public/v1/checkout/quote', { method: 'POST', body: { productCode: 'core_crm', users: 1, cycle: 'quarterly' } });
check('a new visitor on the website still sees the full price', visitor.status === 200 && visitor.body.lines?.[0]?.unitPaise === 239_700, visitor.body);

// ── Every module on = full system price ──
const all = await plat(`/tenants/${abcId}/modules`, 'PUT', { modules: ['sales', 'followups', 'marketing', 'support', 'finance', 'hr', 'projects', 'field', 'events', 'partners', 'automation', 'ai'] });
check('with every module the price is the full price', all.status === 200 && all.body.monthlyPaise === 79_900, all.body);
const capped = await plat(`/tenants/${abcId}/modules`, 'PUT', { modules: ['followups', 'hr', 'finance'] });
check('the module total never goes above the full price', capped.body.monthlyPaise === 79_900, capped.body);

// ── Combo discount for several modules ──
const badTier = await plat('/module-prices', 'PUT', { prices: { sales: 40_000 }, tiers: [{ minModules: 1, discountPct: 99 }] });
check('a combo step below 2 modules or above 90% is refused', badTier.status === 400, badTier.body);
const setT = await plat('/module-prices', 'PUT', { prices: { sales: 20_000, followups: 15_000, hr: 10_000, finance: 15_000 }, tiers: [{ minModules: 3, discountPct: 5 }, { minModules: 4, discountPct: 12 }] });
check('the owner saves combo steps', setT.status === 200 && setT.body.tiers.length === 2, setT.body);
const four = await plat(`/tenants/${abcId}/modules`, 'PUT', { modules: ['followups', 'hr', 'finance'] });
check('four modules (₹600) cost 12% less (₹528)', four.body.monthlyPaise === 52_800 && four.body.comboDiscountPct === 12, four.body);
const q4 = await abc('/api/v1/billing/quote', { method: 'POST', body: { cycle: 'quarterly', items: [{ productCode: 'core_crm', quantity: 1 }] } });
check('checkout charges the combo price', q4.status === 200 && q4.body.lines[0].unitPaise === 158_400, q4.body);
const two = await plat(`/tenants/${abcId}/modules`, 'PUT', { modules: ['hr'] });
check('two modules get no combo discount', two.body.monthlyPaise === 30_000 && two.body.comboDiscountPct === 0, two.body);

// ── Services inside a module ──
await plat('/module-prices', 'PUT', { prices: {}, tiers: [] });
const badSvc = await plat(`/tenants/${abcId}/modules`, 'PUT', { modules: ['hr'], servicesOff: ['svc.root'] });
check('an unknown service key is refused', badSvc.status === 400, badSvc.body);
const svcSet = await plat(`/tenants/${abcId}/modules`, 'PUT', { modules: ['hr', 'finance'], servicesOff: ['svc.hr_payroll', 'svc.hr_assets', 'svc.expenses'] });
check('the owner keeps HR on but switches payroll and assets off', svcSet.status === 200 && svcSet.body.modules.includes('hr')
  && ['svc.hr_payroll', 'svc.hr_assets', 'svc.expenses'].every((k) => svcSet.body.servicesOff.includes(k)), svcSet.body);
const me2 = (await abc('/api/v1/auth/me')).body;
check('the customer has attendance but not payroll', me2.features.includes('svc.hr_attendance') && !me2.features.includes('svc.hr_payroll') && !me2.permissions['payroll.view'], me2.features);
check('attendance API works', (await abc('/api/v1/hr/me')).status === 200);
check('employees API works', (await abc('/api/v1/hr/employees')).status === 200);
const pay = await abc('/api/v1/payroll/runs');
check('payroll API is refused', pay.status === 403, pay.body);
check('own payslips are refused too', (await abc('/api/v1/me/payslips')).status === 403);
check('invoices work, expenses are refused', (await abc('/api/v1/invoices')).status === 200 && (await abc('/api/v1/expenses')).status === 403);
const planSvc = await plat(`/tenants/${abcId}/modules`, 'PUT', { modules: null, servicesOff: ['module.whatsapp'] });
check('services can be switched off while keeping the plan modules, at the full price', planSvc.status === 200 && planSvc.body.servicesOff.includes('module.whatsapp')
  && JSON.stringify(planSvc.body.modules) === JSON.stringify(planSvc.body.planModules) && planSvc.body.monthlyPaise === planSvc.body.fullMonthlyPaise, planSvc.body);
check('WhatsApp is refused while calls still work', (await abc('/api/v1/calls')).status === 200 && (await abc('/api/v1/conversations')).status === 403);

// ── Reset to the plan ──
const reset = await plat(`/tenants/${abcId}/modules`, 'PUT', { modules: null });
check('reset goes back to the plan', reset.status === 200 && reset.body.custom === false && reset.body.modules.includes('followups') && !reset.body.modules.includes('hr'), reset.body);
check('calls work again after reset', (await abc('/api/v1/calls')).status === 200);
const audit = await plat(`/tenants/${abcId}`);
check('the owner can still open the organization', audit.status === 200);

console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll module licence checks passed');
process.exit(failures ? 1 : 0);
