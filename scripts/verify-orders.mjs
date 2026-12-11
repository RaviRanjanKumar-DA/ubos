// End-to-end checks for slice 6.11: sales orders and inventory. Locations, receiving, counts, transfers, the stock
// ledger, orders from products and from quotes, reservation on confirm (all or nothing, safe under parallel confirms),
// part dispatches with tracking, delivery, returns, cancel, invoice from order, low-stock alerts, data scope per
// person, other organizations, and CSV safety.
// Usage: npm run verify:orders   (API running, fresh seed)

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 500)}` : ''}`);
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
  return { status: res.status, body: json, headers: res.headers };
}
const login = async (identifier, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier, password: PASSWORD } })).body.accessToken;

const admin = await login('admin@mycompany.local');
const manager = await login('manager@mycompany.local');
const rm = await login('arjun');
const auditor = await login('auditor@mycompany.local');
const abc = await login('admin@abc.local', 'abc');
const me = (await call('/api/v1/auth/me', { token: admin })).body;
const WS = Object.fromEntries(me.workspaces.map((w) => [w.name, w.id]));
const VASTU = WS['Vastu Consultation / Audit'], COURSE = WS['Course / Software'];
const NEHA = (await call('/api/v1/auth/me', { token: manager })).body.user.id;
const go = (token, path, method = 'GET', body, workspace = VASTU) => call(path, { token, workspace, method, body });
const S = String(Date.now()).slice(-6);
const year = new Date().getFullYear();

try {
  check('without sign-in nothing is shown', (await call('/api/v1/orders')).status === 401);

  // ── Locations ──
  check('a salesperson cannot add a stock location', (await go(rm, '/api/v1/inventory/locations', 'POST', { name: `Main ${S}` })).status === 403);
  const MAIN = (await go(manager, '/api/v1/inventory/locations', 'POST', { name: `Main ${S}`, code: 'WH1', isDefault: true })).body;
  const SHOP = (await go(manager, '/api/v1/inventory/locations', 'POST', { name: `Shop ${S}` })).body;
  check('a manager adds locations; the default is marked', !!MAIN.id && MAIN.isDefault === true && SHOP.isDefault === false, MAIN);
  check('two locations cannot share a name', (await go(manager, '/api/v1/inventory/locations', 'POST', { name: `Main ${S}` })).body.code === 'DUPLICATE');
  check('a location code is plain letters and digits', (await go(manager, '/api/v1/inventory/locations', 'POST', { name: `X ${S}`, code: '<b>' })).status === 400);
  const OTHER = (await go(admin, '/api/v1/inventory/locations', 'POST', { name: `Course store ${S}` }, COURSE)).body;
  check('the salesperson can list locations (needed for orders)', (await go(rm, '/api/v1/inventory/locations')).body.some((l) => l.id === MAIN.id));

  // ── Products ──
  const product = async (body, ws = VASTU) => (await go(admin, '/api/v1/products', 'POST', { gstRate: 18, ...body }, ws)).body;
  const P1 = await product({ name: `Pyramid ${S}`, mrpPaise: 100_000 });
  const P2 = await product({ name: `Visit ${S}`, mrpPaise: 50_000 });
  const PX = await product({ name: `Course ${S}`, mrpPaise: 10_000 }, COURSE);
  const EVIL = await product({ name: `=HYPERLINK("http://evil")${S}`, mrpPaise: 1_000 });
  check('a salesperson cannot switch on stock counting', (await go(rm, `/api/v1/inventory/products/${P1.id}`, 'PUT', { trackStock: true })).status === 403);
  check('a manager switches on stock counting with a reorder level', (await go(manager, `/api/v1/inventory/products/${P1.id}`, 'PUT', { trackStock: true, reorderLevel: 3 })).body.trackStock === true);
  await go(manager, `/api/v1/inventory/products/${EVIL.id}`, 'PUT', { trackStock: true });
  check('a product of another business line is not found', (await go(manager, `/api/v1/inventory/products/${PX.id}`, 'PUT', { trackStock: true })).body.code === 'PRODUCT_NOT_FOUND');

  // ── Receive ──
  check('a salesperson cannot receive stock', (await go(rm, '/api/v1/inventory/receive', 'POST', { locationId: MAIN.id, items: [{ packageId: P1.id, qty: 10 }] })).status === 403);
  check('stock of an uncounted product cannot be received', (await go(manager, '/api/v1/inventory/receive', 'POST', { locationId: MAIN.id, items: [{ packageId: P2.id, qty: 1 }] })).body.code === 'NOT_TRACKED');
  check('a location of another business line is refused', (await go(manager, '/api/v1/inventory/receive', 'POST', { locationId: OTHER.id, items: [{ packageId: P1.id, qty: 1 }] })).body.code === 'LOCATION_NOT_FOUND');
  check('a negative quantity is refused', (await go(manager, '/api/v1/inventory/receive', 'POST', { locationId: MAIN.id, items: [{ packageId: P1.id, qty: -5 }] })).status === 400);
  const rc = await go(manager, '/api/v1/inventory/receive', 'POST', { locationId: MAIN.id, items: [{ packageId: P1.id, qty: 10 }], reference: 'GRN-1' });
  check('a manager receives 10', rc.status === 201 && rc.body.levels[0].onHand === 10, rc.body);
  const level = async (p = P1, loc = MAIN) => { const r = (await go(manager, `/api/v1/inventory/stock?locationId=${loc.id}`)).body.rows.find((x) => x.id === p.id); return r?.locations[0] ?? { onHand: 0, reserved: 0, available: 0 }; };

  // ── Orders from products ──
  const lead = (await go(rm, '/api/v1/leads', 'POST', { name: `Order Lead ${S}`, mobile: `98431${S.slice(-5)}`, customFields: { property_type: 'Home' } })).body;
  const hers = (await go(manager, '/api/v1/leads', 'POST', { name: `Order Hidden ${S}`, mobile: `98432${S.slice(-5)}`, ownerId: NEHA, customFields: { property_type: 'Home' } })).body;
  check('an order needs products of the lead’s business line', (await go(rm, '/api/v1/orders', 'POST', { leadId: lead.id, items: [{ packageId: PX.id, qty: 1 }] })).body.code === 'PRODUCT_NOT_FOUND');
  check('a salesperson cannot set prices on an order (no price field)', (await go(rm, '/api/v1/orders', 'POST', { leadId: lead.id, items: [{ packageId: P1.id, qty: 1, pricePaise: 1 }] })).status === 400);
  check('no order on a lead outside the salesperson’s scope', (await go(rm, '/api/v1/orders', 'POST', { leadId: hers.id, items: [{ packageId: P1.id, qty: 1 }] })).body.code === 'LEAD_NOT_FOUND');
  const o1 = (await go(rm, '/api/v1/orders', 'POST', { leadId: lead.id, items: [{ packageId: P1.id, qty: 4 }, { packageId: P2.id, qty: 1 }], shipTo: 'Pune' })).body;
  check('an order is numbered SO-year and priced from the products', new RegExp(`^SO-${year}-\\d{4}$`).test(o1.number) && o1.status === 'draft' && o1.subtotalPaise === 450_000 && o1.taxPaise === 81_000 && o1.locationId === MAIN.id, o1);
  const herOrder = (await go(manager, '/api/v1/orders', 'POST', { leadId: hers.id, items: [{ packageId: P2.id, qty: 1 }] })).body;
  check('the salesperson cannot open someone else’s order', (await go(rm, `/api/v1/orders/${herOrder.id}`)).status === 404);
  check('…nor see it in the list', !(await go(rm, '/api/v1/orders')).body.some((o) => o.id === herOrder.id));
  check('another organization cannot open the order', (await call(`/api/v1/orders/${o1.id}`, { tenant: 'abc', token: abc })).status === 404);
  check('an auditor sees the order but cannot confirm it', (await go(auditor, `/api/v1/orders/${o1.id}`)).status === 200 && (await go(auditor, `/api/v1/orders/${o1.id}/confirm`, 'POST')).status === 403);

  // ── Confirm reserves stock ──
  const c1 = await go(rm, `/api/v1/orders/${o1.id}/confirm`, 'POST');
  check('confirming reserves the counted product only', c1.status === 200 && c1.body.status === 'confirmed' && c1.body.items.find((i) => i.packageId === P1.id).reservedQty === 4 && c1.body.items.find((i) => i.packageId === P2.id).reservedQty === 0, c1.body);
  let l = await level();
  check('stock: 10 on hand, 4 reserved, 6 available', l.onHand === 10 && l.reserved === 4 && l.available === 6, l);
  check('confirming twice is refused', (await go(rm, `/api/v1/orders/${o1.id}/confirm`, 'POST')).body.code === 'NOT_DRAFT');
  const big = (await go(rm, '/api/v1/orders', 'POST', { leadId: lead.id, items: [{ packageId: P1.id, qty: 7 }] })).body;
  const nb = await go(rm, `/api/v1/orders/${big.id}/confirm`, 'POST');
  check('more than available cannot be confirmed, and nothing is held', nb.body.code === 'INSUFFICIENT_STOCK' && (await level()).reserved === 4, nb.body);
  check('…the order stays a draft', (await go(rm, `/api/v1/orders/${big.id}`)).body.status === 'draft');
  const a = (await go(rm, '/api/v1/orders', 'POST', { leadId: lead.id, items: [{ packageId: P1.id, qty: 4 }] })).body;
  const b = (await go(rm, '/api/v1/orders', 'POST', { leadId: lead.id, items: [{ packageId: P1.id, qty: 4 }] })).body;
  const both = await Promise.all([go(rm, `/api/v1/orders/${a.id}/confirm`, 'POST'), go(rm, `/api/v1/orders/${b.id}/confirm`, 'POST')]);
  check('two confirms at the same moment cannot both take the last 6', both.filter((r) => r.status === 200).length === 1 && both.filter((r) => r.body.code === 'INSUFFICIENT_STOCK').length === 1, both.map((r) => r.body.code ?? r.status));
  l = await level();
  check('stock: 8 reserved, 2 available', l.reserved === 8 && l.available === 2, l);
  const notes = (await go(manager, '/api/v1/notifications')).body;
  check('the stock manager is told stock is low (at or under 3)', (notes.items ?? notes).some((n) => n.type === 'low_stock' && n.title.includes(`Pyramid ${S}`)), (notes.items ?? notes).slice(0, 2));
  check('the low list shows it', (await go(manager, '/api/v1/inventory/stock?low=1')).body.rows.some((r) => r.id === P1.id));

  // ── Dispatch ──
  const items = c1.body.items;
  const L1 = items.find((i) => i.packageId === P1.id).id, L2 = items.find((i) => i.packageId === P2.id).id;
  check('a salesperson cannot dispatch', (await go(rm, `/api/v1/orders/${o1.id}/dispatches`, 'POST', { items: [{ itemId: L1, qty: 1 }] })).status === 403);
  check('a draft order cannot be dispatched', (await go(manager, `/api/v1/orders/${big.id}/dispatches`, 'POST', { items: [{ itemId: big.id, qty: 1 }] })).body.code === 'NOT_DISPATCHABLE');
  check('a script tracking link is refused', (await go(manager, `/api/v1/orders/${o1.id}/dispatches`, 'POST', { items: [{ itemId: L1, qty: 1 }], trackingUrl: 'javascript:alert(1)' })).status === 400);
  check('more than ordered cannot be sent', (await go(manager, `/api/v1/orders/${o1.id}/dispatches`, 'POST', { items: [{ itemId: L1, qty: 5 }] })).status === 400);
  check('an item of another order cannot be sent', (await go(manager, `/api/v1/orders/${o1.id}/dispatches`, 'POST', { items: [{ itemId: herOrder.id, qty: 1 }] })).status === 400);
  const d1 = await go(manager, `/api/v1/orders/${o1.id}/dispatches`, 'POST', { items: [{ itemId: L1, qty: 2 }, { itemId: L2, qty: 1 }], carrier: 'Delhivery', trackingNo: 'DL123', trackingUrl: 'https://track.example.com/DL123' });
  check('a part dispatch with tracking (DN number)', d1.status === 201 && new RegExp(`^DN-${year}-\\d{4}$`).test(d1.body.number), d1.body);
  let od = (await go(rm, `/api/v1/orders/${o1.id}`)).body;
  check('the order is part dispatched', od.status === 'partially_dispatched' && od.dispatches.length === 1 && od.dispatches[0].trackingUrl === 'https://track.example.com/DL123', od.status);
  l = await level();
  check('stock: 8 on hand, 6 reserved', l.onHand === 8 && l.reserved === 6, l);
  const d2 = await go(manager, `/api/v1/orders/${o1.id}/dispatches`, 'POST', { items: [{ itemId: L1, qty: 2 }] });
  check('the rest is sent; the order is dispatched', d2.status === 201 && (await go(rm, `/api/v1/orders/${o1.id}`)).body.status === 'dispatched');
  check('nothing is left to send', (await go(manager, `/api/v1/orders/${o1.id}/dispatches`, 'POST', { items: [{ itemId: L1, qty: 1 }] })).body.code === 'NOT_DISPATCHABLE');
  await go(manager, `/api/v1/dispatches/${d1.body.id}/delivered`, 'POST');
  check('a delivery cannot be marked twice', (await go(manager, `/api/v1/dispatches/${d1.body.id}/delivered`, 'POST')).body.code === 'NOT_SHIPPED');
  await go(manager, `/api/v1/dispatches/${d2.body.id}/delivered`, 'POST');
  od = (await go(rm, `/api/v1/orders/${o1.id}`)).body;
  check('all delivered: the order is delivered', od.status === 'delivered' && !!od.deliveredAt, od.status);
  check('a salesperson cannot mark a dispatch returned', (await go(rm, `/api/v1/dispatches/${d2.body.id}/returned`, 'POST', { reason: 'Damaged' })).status === 403);
  const ret = await go(manager, `/api/v1/dispatches/${d2.body.id}/returned`, 'POST', { reason: 'Damaged box' });
  od = (await go(rm, `/api/v1/orders/${o1.id}`)).body;
  l = await level();
  check('a return puts the goods back, held for the order', ret.status === 200 && od.status === 'partially_dispatched' && l.onHand === 8 && l.reserved === 6, { status: od.status, l });
  check('an order with goods out cannot be cancelled', (await go(rm, `/api/v1/orders/${o1.id}/cancel`, 'POST', { reason: 'Changed mind' })).body.code === 'HAS_DISPATCHES');
  const winner = both.find((r) => r.status === 200).body;
  check('cancel needs a reason', (await go(rm, `/api/v1/orders/${winner.id}/cancel`, 'POST', {})).status === 400);
  check('cancelling a confirmed order frees its stock', (await go(rm, `/api/v1/orders/${winner.id}/cancel`, 'POST', { reason: 'Customer postponed' })).status === 200 && (await level()).reserved === 2);

  // ── Counts and transfers ──
  check('a count below what orders hold is refused', (await go(manager, '/api/v1/inventory/adjust', 'POST', { locationId: MAIN.id, packageId: P1.id, countedQty: 1, reason: 'Count' })).body.code === 'BELOW_RESERVED');
  check('a count needs a reason', (await go(manager, '/api/v1/inventory/adjust', 'POST', { locationId: MAIN.id, packageId: P1.id, countedQty: 5 })).status === 400);
  const adj = await go(manager, '/api/v1/inventory/adjust', 'POST', { locationId: MAIN.id, packageId: P1.id, countedQty: 5, reason: 'Monthly count: three broken' });
  check('a count sets the number and records the difference', adj.body.changed === -3 && adj.body.onHand === 5, adj.body);
  check('a transfer needs two locations', (await go(manager, '/api/v1/inventory/transfer', 'POST', { fromLocationId: MAIN.id, toLocationId: MAIN.id, packageId: P1.id, qty: 1 })).status === 400);
  check('held stock cannot be transferred away', (await go(manager, '/api/v1/inventory/transfer', 'POST', { fromLocationId: MAIN.id, toLocationId: SHOP.id, packageId: P1.id, qty: 4 })).body.code === 'INSUFFICIENT_STOCK');
  check('free stock is transferred', (await go(manager, '/api/v1/inventory/transfer', 'POST', { fromLocationId: MAIN.id, toLocationId: SHOP.id, packageId: P1.id, qty: 2 })).status === 201 && (await level(P1, SHOP)).onHand === 2);
  const moves = (await go(manager, `/api/v1/inventory/moves?packageId=${P1.id}`)).body;
  const kinds = new Set(moves.map((m) => m.kind));
  check('the ledger has every change with who and the balance after', ['receive', 'reserve', 'release', 'dispatch', 'return', 'adjust', 'transfer_out', 'transfer_in'].every((k) => kinds.has(k)) && moves.every((m) => m.user && typeof m.onHandAfter === 'number'), [...kinds]);
  check('a salesperson can see stock but not change it', (await go(rm, '/api/v1/inventory/stock')).status === 200 && (await go(rm, '/api/v1/inventory/adjust', 'POST', { locationId: MAIN.id, packageId: P1.id, countedQty: 50, reason: 'x x x' })).status === 403);
  check('a location with stock cannot be archived', (await go(manager, `/api/v1/inventory/locations/${SHOP.id}`, 'PUT', { isArchived: true })).body.code === 'HAS_STOCK');
  check('counting cannot be switched off while stock is held', (await go(manager, `/api/v1/inventory/products/${P1.id}`, 'PUT', { trackStock: false })).body.code === 'HAS_STOCK');
  const csv = await call('/api/v1/inventory/stock.csv', { token: manager, workspace: VASTU });
  check('stock CSV downloads and cannot run formulas', csv.status === 200 && String(csv.body).includes(`'=HYPERLINK`) && !/\n=HYPERLINK/.test(String(csv.body)), String(csv.body).slice(0, 200));

  // ── From a quote, and invoices ──
  const q = (await go(rm, `/api/v1/leads/${lead.id}/quotes`, 'POST', { items: [{ packageId: P1.id, qty: 1 }] })).body;
  check('a draft quote cannot become an order', (await go(rm, `/api/v1/orders/from-quote/${q.id}`, 'POST', {})).body.code === 'QUOTE_NOT_READY');
  await go(rm, `/api/v1/quotes/${q.id}/send`, 'POST', {});
  const oq = await go(rm, `/api/v1/orders/from-quote/${q.id}`, 'POST', { locationId: MAIN.id });
  check('a sent quote becomes an order with the quote’s prices', oq.status === 201 && oq.body.quoteId === q.id && oq.body.totalPaise === (await go(rm, `/api/v1/quotes/${q.id}`)).body.totalPaise, oq.body);
  check('a quote becomes one order only', (await go(rm, `/api/v1/orders/from-quote/${q.id}`, 'POST', {})).body.code === 'ALREADY_ORDERED');
  check('items of a quote order cannot be edited', (await go(rm, `/api/v1/orders/${oq.body.id}`, 'PUT', { items: [{ packageId: P1.id, qty: 9 }] })).body.code === 'FROM_QUOTE');
  check('the salesperson cannot make an order from someone else’s quote', (await go(rm, `/api/v1/orders/from-quote/${herOrder.id}`, 'POST', {})).status === 404);
  await go(rm, `/api/v1/orders/${oq.body.id}/confirm`, 'POST');
  check('an invoice needs billing details first', (await go(rm, `/api/v1/orders/${oq.body.id}/invoice`, 'POST')).body.code === 'NO_BILLING_PROFILE');
  await go(admin, '/api/v1/billing-profile', 'PUT', { legalName: 'Batraa Vastu Pvt Ltd', gstin: '27AAPFU0939F1ZV', stateCode: '27', address: '12 MG Road, Pune', invoicePrefix: 'VA' });
  check('a draft order cannot be invoiced', (await go(rm, `/api/v1/orders/${big.id}/invoice`, 'POST')).body.code === 'NOT_CONFIRMED');
  const inv = await go(rm, `/api/v1/orders/${oq.body.id}/invoice`, 'POST');
  check('a confirmed order becomes a draft GST invoice', inv.status === 201 && inv.body.status === 'draft' && inv.body.quoteId === q.id && inv.body.notes?.includes(oq.body.number), inv.body);
  check('an order is invoiced once', (await go(rm, `/api/v1/orders/${oq.body.id}/invoice`, 'POST')).body.code === 'ALREADY_INVOICED');
  check('…and its quote cannot be invoiced again from Invoices', (await go(rm, `/api/v1/invoices/from-quote/${q.id}`, 'POST')).body.code === 'ALREADY_INVOICED');
  check('the order shows its invoice', (await go(rm, `/api/v1/orders/${oq.body.id}`)).body.invoice?.id === inv.body.id);
  check('the lead lists its orders', (await go(rm, `/api/v1/leads/${lead.id}/orders`)).body.length >= 4);
  const audit = (await go(admin, '/api/v1/audit-logs?limit=200')).body;
  const acts = new Set((audit.items ?? audit.rows ?? audit).map((x) => x.action));
  check('orders and stock changes are audited', ['order.created', 'order.confirmed', 'order.dispatched', 'order.returned', 'order.cancelled', 'inventory.received', 'inventory.adjusted', 'inventory.transferred'].every((k) => acts.has(k)), [...acts].filter((k) => /order|inventory/.test(k)));
} catch (e) {
  console.error(e);
  failures++;
}
console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll orders and inventory checks passed');
process.exit(failures ? 1 : 0);
