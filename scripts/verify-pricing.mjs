// End-to-end checks for slice 5.17: volume / tier prices, bundles, customer-group price lists, discount limits per role with
// approval above the limit (routed to someone whose own limit covers it), and product suggestions on quotes.
// Usage: npm run verify:pricing   (API running; seeded). Safe to run again: names carry a stamp and settings are put back.

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 400)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body } = {}) {
  const h = { 'Content-Type': 'application/json' };
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  if (workspace) h['X-Workspace'] = workspace;
  const res = await fetch(API + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}
const login = async (identifier, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier, password: PASSWORD } })).body.accessToken;

const admin = await login('admin@mycompany.local');
const rm = await login('arjun');
const manager = await login('manager@mycompany.local');
const abc = await login('admin@abc.local', 'abc');
const me = (await call('/api/v1/auth/me', { token: admin })).body;
const WS = Object.fromEntries(me.workspaces.map((w) => [w.name, w.id]));
const VASTU = WS['Vastu Consultation / Audit'], COURSE = WS['Course / Software'];
const users = (await call('/api/v1/users', { token: admin })).body;
const ARJUN = users.find((u) => u.email === 'rm@mycompany.local').id;
const go = (token, path, method = 'GET', body, workspace = VASTU) => call(path, { token, workspace, method, body });
const S = String(Date.now()).slice(-6);

// ── Role limits ──
const roles = (await go(admin, '/api/v1/roles')).body;
const role = (n) => roles.find((r) => r.name === n);
const setLimit = (r, maxDiscountPct) => go(admin, `/api/v1/roles/${r.id}`, 'PUT', { name: r.name, grants: r.grants, maxDiscountPct });
check('a role gets its own discount limit', (await setLimit(role('RM'), 5)).status === 200 && (await setLimit(role('Manager'), 20)).status === 200);
check('a limit above 100% is refused', (await setLimit(role('RM'), 101)).status === 400);
check('only role managers can change limits', (await go(manager, `/api/v1/roles/${role('RM').id}`, 'PUT', { name: 'RM', grants: role('RM').grants, maxDiscountPct: 50 })).status === 403);
check('the roles list shows the limit', (await go(admin, '/api/v1/roles')).body.find((r) => r.name === 'RM').maxDiscountPct === 5);
check('a salesperson sees their own limit in the quote settings', (await go(rm, `/api/v1/workspaces/${VASTU}/quote-settings`)).body.myLimitPct === 5);
const adminQs = (await go(admin, `/api/v1/workspaces/${VASTU}/quote-settings`)).body;
check('a role without a limit uses the business line default', adminQs.myLimitPct === adminQs.quoteMaxDiscountPct, adminQs);

// ── Products with tier prices and suggestions ──
const product = (body) => go(admin, '/api/v1/products', 'POST', { gstRate: 18, ...body });
check('a tier price must be below the MRP', (await product({ name: `Bad tier ${S}`, mrpPaise: 1_000_000, priceTiers: [{ minQty: 5, pricePaise: 1_000_000 }] })).body.code === 'INVALID_TIERS');
check('a tier starts at 2 or more', (await product({ name: `Bad tier2 ${S}`, mrpPaise: 1_000_000, priceTiers: [{ minQty: 1, pricePaise: 900_000 }] })).body.code === 'INVALID_TIERS');
const D = (await product({ name: `Yantra ${S}`, mrpPaise: 200_000 })).body;
const A = (await product({ name: `Audit ${S}`, mrpPaise: 1_000_000, priceTiers: [{ minQty: 10, pricePaise: 800_000 }, { minQty: 5, pricePaise: 900_000 }], suggestIds: [D.id] })).body;
const B = (await product({ name: `Visit ${S}`, mrpPaise: 500_000 })).body;
const C = (await product({ name: `Kit ${S}`, mrpPaise: 300_000 })).body;
check('products save sorted tiers and suggestions', A.priceTiers?.[0]?.minQty === 5 && A.suggestIds?.[0] === D.id, A);
const otherWs = (await go(admin, '/api/v1/products', 'POST', { name: `Course ${S}`, mrpPaise: 100, gstRate: 18 }, COURSE)).body;
check('suggestions must be products of the same business line', (await go(admin, `/api/v1/products/${B.id}`, 'PATCH', { suggestIds: [otherWs.id] })).body.code === 'INVALID_PRODUCT');
check('lowering the MRP below a tier is refused', (await go(admin, `/api/v1/products/${A.id}`, 'PATCH', { mrpPaise: 850_000 })).body.code === 'INVALID_TIERS');

// ── Bundles ──
const bundle = (token, body, ws) => go(token, '/api/v1/bundles', 'POST', body, ws);
check('a bundle needs two products', (await bundle(admin, { name: `One ${S}`, discountPct: 10, items: [{ packageId: A.id }] })).status === 400);
check('a bundle uses this business line\'s products only', (await bundle(admin, { name: `Cross ${S}`, discountPct: 10, items: [{ packageId: A.id }, { packageId: otherWs.id }] })).body.code === 'INVALID_PRODUCT');
check('salespeople cannot make bundles', (await bundle(rm, { name: `Mine ${S}`, discountPct: 10, items: [{ packageId: A.id }, { packageId: B.id }] })).status === 403);
const AB = (await bundle(admin, { name: `Audit + visit ${S}`, discountPct: 10, items: [{ packageId: A.id }, { packageId: B.id }] })).body;
check('an admin makes a bundle', !!AB.id && AB.discountPct === 10, AB);
check('everyone in the business line sees bundles', (await go(rm, '/api/v1/bundles')).body.some((b) => b.id === AB.id));
check('another organization sees none of them', !(await call('/api/v1/bundles', { tenant: 'abc', token: abc })).body.some?.((b) => b.id === AB.id));

// ── Pricing a quote ──
const leads = (await go(admin, '/api/v1/leads')).body;
const lead = leads.find((l) => l.ownerId === ARJUN);
const preview = (items, extra = {}, token = rm) => go(token, `/api/v1/leads/${lead.id}/quotes/preview`, 'POST', { items, ...extra });
const p1 = (await preview([{ packageId: A.id, qty: 5 }, { packageId: B.id }])).body;
check('5 units take the 5+ tier price and the bundle takes 10% off both', p1.items?.[0].rulePricePaise === 810_000 && p1.items[1].rulePricePaise === 450_000, p1.items);
check('the rule discount is shown apart and needs no approval', p1.totals.ruleDiscountPaise === 1_000_000 && p1.needsApproval === false && p1.ownDiscountPct === 0 && p1.limitPct === 5, p1);
check('the line says which rules applied', p1.items[0].ruleNote.includes('5+ price') && p1.items[0].ruleNote.includes('Audit + visit'), p1.items[0].ruleNote);
check('the bundle is listed as applied', p1.bundles?.[0]?.id === AB.id);
const p2 = (await preview([{ packageId: A.id, qty: 10 }])).body;
check('10 units take the 10+ tier; no bundle without its other product', p2.items[0].rulePricePaise === 800_000 && !p2.bundles.length, p2.items);
const p3 = (await preview([{ packageId: A.id, qty: 3 }])).body;
const kinds = p3.suggestions.map((x) => x.kind);
check('suggestions: the bundle one product away', p3.suggestions.some((x) => x.kind === 'bundle' && x.packageId === B.id && x.text.includes('Audit + visit')), p3.suggestions);
check('suggestions: the next volume price', p3.suggestions.some((x) => x.kind === 'tier' && x.packageId === A.id && x.qty === 5), p3.suggestions);
check('suggestions: products set to go with this one', p3.suggestions.some((x) => x.kind === 'suggested' && x.packageId === D.id), kinds);
check('nothing already on the quote is suggested again', !(await preview([{ packageId: A.id, qty: 3 }, { packageId: D.id }])).body.suggestions.some((x) => x.kind === 'suggested'));

// ── Own discount against the role limit ──
const own = (pricePaise) => [{ packageId: A.id, qty: 5, pricePaise }, { packageId: B.id }];
const p4 = (await preview(own(790_000))).body;
check('a small own discount within the limit needs no approval', p4.needsApproval === false && p4.ownDiscountPct > 2 && p4.ownDiscountPct < 2.5, p4);
const p5 = (await preview(own(700_000))).body;
check('above the role limit it needs approval, and says why', p5.needsApproval === true && p5.reasons.some((r) => r.includes('above your 5% limit')), p5.reasons);
check('a manager\'s higher limit lets the same price through', (await go(manager, `/api/v1/leads/${lead.id}/quotes/preview`, 'POST', { items: own(700_000) })).body.needsApproval === false);

const q1 = (await go(rm, `/api/v1/leads/${lead.id}/quotes`, 'POST', { items: own(700_000) })).body;
check('the saved quote keeps rule prices, own discount and the limit used', q1.needsApproval === true && q1.limitPct === 5 && q1.ownDiscountPct > 12 && q1.items.find((i) => i.packageId === A.id).rulePricePaise === 810_000 && q1.ruleDiscountPaise === 1_000_000, q1);
const s1 = (await go(rm, `/api/v1/quotes/${q1.id}/send`, 'POST', {})).body;
check('sending asks for approval', s1.status === 'pending_approval', s1);
const aps = (await go(manager, '/api/v1/approvals')).body.items;
const ap1 = aps.find((a) => a.entityId === q1.id);
check('the approval shows the own discount and the limit', ap1?.details?.ownDiscountPct > 12 && ap1.details.limitPct === 5 && ap1.title.includes('own discount'), ap1);
check('the manager (limit 20%) can approve 12%', (await go(manager, `/api/v1/approvals/${ap1.id}/decide`, 'POST', { decision: 'approve' })).body.status === 'approved');

const q2 = (await go(rm, `/api/v1/leads/${lead.id}/quotes`, 'POST', { items: own(567_000) })).body;
await go(rm, `/api/v1/quotes/${q2.id}/send`, 'POST', {});
const ap2 = (await go(admin, '/api/v1/approvals')).body.items.find((a) => a.entityId === q2.id);
const nNeha = (await go(manager, '/api/v1/notifications')).body.items;
const nAdmin = (await go(admin, '/api/v1/notifications')).body.items;
check('a 27% discount is sent only to approvers whose limit covers it', !nNeha.some((n) => n.title.includes(q2.number)) && nAdmin.some((n) => n.title.includes(q2.number)), [nNeha.slice(0, 2), nAdmin.slice(0, 2)]);
const tooHigh = await go(manager, `/api/v1/approvals/${ap2.id}/decide`, 'POST', { decision: 'approve' });
check('the manager cannot approve above their own limit', tooHigh.status === 403 && tooHigh.body.code === 'ABOVE_YOUR_LIMIT', tooHigh.body);
check('an organization-wide approver can', (await go(admin, `/api/v1/approvals/${ap2.id}/decide`, 'POST', { decision: 'approve' })).body.status === 'approved');

// ── Customer-group price lists ──
const leadFull = (await go(admin, `/api/v1/leads/${lead.id}`)).body;
const CUST = leadFull.customerId ?? leadFull.customer?.id;
check('a salesperson cannot change a customer\'s price group', (await go(rm, `/api/v1/customers/${CUST}`, 'PATCH', { priceGroup: 'Dealer' })).status === 403);
check('a price manager can', (await go(admin, `/api/v1/customers/${CUST}`, 'PATCH', { priceGroup: `Dealer${S}` })).body.changed === true);
check('price-list tiers are checked too', (await go(admin, '/api/v1/price-lists', 'POST', { name: `Bad ${S}`, items: [{ packageId: A.id, pricePaise: 950_000, tiers: [{ minQty: 5, pricePaise: 960_000 }] }] })).body.code === 'INVALID_TIERS');
const dealer = (await go(admin, '/api/v1/price-lists', 'POST', { name: `Dealer list ${S}`, customerGroup: `dealer${S}`, items: [{ packageId: A.id, pricePaise: 950_000, minPricePaise: 800_000, tiers: [{ minQty: 5, pricePaise: 850_000 }] }] })).body;
check('a price list can be tied to a customer group', dealer.customerGroup === `dealer${S}` && dealer.items[0].tiers.length === 1, dealer);
const g1 = (await preview([{ packageId: A.id, qty: 5 }, { packageId: B.id }])).body;
check('the customer\'s group list is picked by itself (any case)', g1.priceListId === dealer.id && g1.items[0].listPricePaise === 950_000 && g1.items[0].rulePricePaise === 765_000, g1);
check('products not in the group list fall back to MRP', g1.items[1].listPricePaise === 500_000);
const std = (await go(admin, '/api/v1/price-lists')).body.find((l) => l.isDefault);
if (std) check('choosing a list by hand still wins', (await preview([{ packageId: A.id }], { priceListId: std.id })).body.priceListId === std.id);
const g2 = (await preview([{ packageId: A.id, qty: 1, pricePaise: 780_000 }])).body;
check('below the list\'s lowest price needs approval', g2.needsApproval && g2.reasons.some((r) => r.includes('lowest allowed price')), g2.reasons);
const g3 = (await preview([{ packageId: A.id, qty: 5, pricePaise: 765_000 }, { packageId: B.id }])).body;
check('a rule price under the lowest price is not held against the salesperson', !g3.reasons.some((r) => r.includes('lowest')), g3.reasons);

// ── Bought together (accepted quotes) ──
for (let i = 0; i < 2; i++) {
  const q = (await go(rm, `/api/v1/leads/${lead.id}/quotes`, 'POST', { items: [{ packageId: C.id }, { packageId: D.id }] })).body;
  await go(rm, `/api/v1/quotes/${q.id}/send`, 'POST', {});
  await go(rm, `/api/v1/quotes/${q.id}/accept`, 'POST', { markWon: false });
}
const t1 = (await preview([{ packageId: C.id }])).body;
check('products bought together in accepted quotes are suggested', t1.suggestions.some((x) => x.kind === 'together' && x.packageId === D.id && x.text.includes('2 accepted')), t1.suggestions);

// ── Turning a bundle off ──
await go(admin, `/api/v1/bundles/${AB.id}`, 'PATCH', { isActive: false });
check('a bundle turned off no longer applies', (await preview([{ packageId: A.id, qty: 5 }, { packageId: B.id }])).body.items[1].rulePricePaise === 500_000);
check('only price managers change bundles', (await go(rm, `/api/v1/bundles/${AB.id}`, 'PATCH', { isActive: true })).status === 403);
const expired = await go(admin, `/api/v1/bundles/${AB.id}`, 'PATCH', { validFrom: '2026-01-02', validTo: '2026-01-01' });
check('a bundle cannot end before it starts', expired.body.code === 'INVALID_DATES', expired.body);
const logs = (await call('/api/v1/audit-logs', { token: admin })).body;
check('bundle and role-limit changes are audited', logs.some((l) => l.action === 'bundle.updated' && l.entityId === AB.id) && logs.some((l) => l.action === 'role.updated'));

// ── Put things back ──
await go(admin, `/api/v1/bundles/${AB.id}`, 'PATCH', { isArchived: true });
await go(admin, `/api/v1/price-lists/${dealer.id}`, 'PUT', { isArchived: true });
await go(admin, `/api/v1/customers/${CUST}`, 'PATCH', { priceGroup: null });
await setLimit(role('RM'), null); await setLimit(role('Manager'), null);
for (const p of [A, B, C, D]) await go(admin, `/api/v1/products/${p.id}`, 'PATCH', { isArchived: true });
await go(admin, `/api/v1/products/${otherWs.id}`, 'PATCH', { isArchived: true }, COURSE);
check('limits are back to the business line default', (await go(rm, `/api/v1/workspaces/${VASTU}/quote-settings`)).body.myLimitPct === (await go(rm, `/api/v1/workspaces/${VASTU}/quote-settings`)).body.quoteMaxDiscountPct);

console.log(failures ? `\n${failures} check(s) failed` : '\nAll pricing checks passed');
process.exit(failures ? 1 : 0);
