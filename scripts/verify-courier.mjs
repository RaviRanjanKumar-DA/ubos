// End-to-end checks for slice 8.24: courier prices, booking, label, tracking and cancelling through the customer's own Shiprocket account.
// Paying twice for one parcel, a booking that breaks off half way and another person's orders are the cases that must never slip through.
// Shiprocket is a local stand-in on :4597. Usage: yarn verify:courier   (API running with SHIPROCKET_STANDIN_URL=http://localhost:4597, freshly seeded, Mailpit running).

import { createServer } from 'http';

const API = process.env.API_URL ?? 'http://localhost:4000', MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 500)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body } = {}) {
  const h = { 'Content-Type': 'application/json', 'X-Tenant': tenant };
  if (token) h.Authorization = `Bearer ${token}`;
  if (workspace) h['X-Workspace'] = workspace;
  const res = await fetch(API + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}
const login = async (identifier, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier, password: PASSWORD } })).body.accessToken;

// ── Shiprocket stand-in ──
const sr = { logins: 0, orders: [], assigned: [], cancelled: [], tracks: {}, refuseAwb: false, slowAwb: 0, refusePickup: false, down: false, nextId: 5000, bad: 0 };
const server = createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c)).on('end', () => {
    const u = new URL(req.url, 'http://x'), body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null, path = u.pathname.replace('/v1/external', '');
    const out = (status, json) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(json)); };
    if (sr.down) return out(503, {});
    if (path === '/auth/login') { sr.logins++; if (body.password !== 'sr-pass-9271') { sr.bad++; return out(403, { message: 'Invalid email and password combination' }); } return out(200, { token: `tok-${sr.logins}` }); }
    if (req.headers.authorization !== `Bearer tok-${sr.logins}`) return out(401, { message: 'Token has expired' });
    if (path === '/settings/company/pickup') return out(200, { data: { shipping_address: [{ pickup_location: 'Godown', pin_code: '560001', city: 'Bengaluru' }, { pickup_location: 'No pin', pin_code: '' }] } });
    if (path === '/courier/serviceability/') {
      sr.asked = Object.fromEntries(u.searchParams);
      if (u.searchParams.get('delivery_postcode') === '799999') return out(200, { status: 404, message: 'No courier service available between the pincodes' });
      return out(200, { status: 200, data: { available_courier_companies: [{ courier_company_id: 10, courier_name: 'Fast Air', rate: 120.5, estimated_delivery_days: '2', etd: 'Dec 27, 2026', rating: 4.5, cod: 1 }, { courier_company_id: 11, courier_name: 'Slow Road', rate: 62, estimated_delivery_days: '5', cod: 0 }] } });
    }
    if (path === '/orders/create/adhoc') { if (body.pickup_location !== 'Godown') return out(200, { message: 'Wrong Pickup location entered', data: {} }); const id = ++sr.nextId; sr.orders.push({ ...body, id }); return out(200, { order_id: id, shipment_id: id + 100000, status: 'NEW' }); }
    if (path === '/courier/assign/awb') {
      if (sr.refuseAwb) return out(400, { awb_assign_status: 0, response: { data: { awb_assign_error: 'Please recharge your ShipRocket wallet' } } });
      sr.assigned.push(body); return setTimeout(() => out(200, { awb_assign_status: 1, response: { data: { awb_code: `AWB${body.shipment_id}`, courier_name: 'Fast Air' } } }), sr.slowAwb);
    }
    if (path === '/courier/generate/pickup') return sr.refusePickup ? out(400, { message: 'Pickup is closed on this day' }) : out(200, { pickup_status: 1 });
    if (path === '/courier/generate/label') return out(200, { label_created: 1, label_url: sr.badLabel ? 'javascript:alert(1)' : 'https://labels.example.com/a.pdf' });
    if (path === '/orders/cancel') { sr.cancelled.push(...body.ids); return out(200, { message: 'Order cancelled successfully.' }); }
    const awb = path.match(/^\/courier\/track\/awb\/(.+)$/)?.[1];
    if (awb) { sr.trackCalls = (sr.trackCalls ?? 0) + 1; const t = sr.tracks[awb]; return out(200, { tracking_data: t ? { shipment_track: [{ current_status: t[0], edd: '2026-12-28 00:00:00', delivered_date: t[1] ?? '' }], shipment_track_activities: [{ date: '2026-12-25 10:00:00', activity: `<b>${t[0]}</b>`, location: 'Pune Hub' }] } : { error: 'no activities found' } }); }
    out(404, { message: 'Not found' });
  });
}).listen(4597);

const [admin, manager, rm, auditor, abc] = [await login('admin@mycompany.local'), await login('manager@mycompany.local'), await login('arjun'), await login('auditor@mycompany.local'), await login('admin@abc.local', 'abc')];
const VASTU = (await call('/api/v1/auth/me', { token: admin })).body.workspaces.find((w) => w.name === 'Vastu Consultation / Audit').id;
const go = (method) => (p, body, token = admin) => call(p, { token, workspace: token === abc ? undefined : VASTU, tenant: token === abc ? 'abc' : 'mycompany', method, body: method === 'GET' ? undefined : body ?? {} });
const get = (p, token) => go('GET')(p, undefined, token), post = go('POST'), put = go('PUT');
const must = (r, what) => { if (r.status >= 300) throw new Error(`${what}: ${JSON.stringify(r.body)}`); return r.body; };
const C = '/api/v1/shipments', O = '/api/v1/orders', S = String(Date.now()).slice(-5), BOX = { weightG: 800, lengthCm: 20, breadthCm: 15, heightCm: 10 };
const product = must(await post('/api/v1/products', { name: `Compass ${S}`, mrpPaise: 100_00, gstRate: 18 }), 'product');
const lead = must(await post('/api/v1/leads', { name: `Courier Lead ${S}`, mobile: `98442${S}`, email: `buyer${S}@example.com`, customFields: { property_type: 'Home' } }), 'lead');
const sent = async (qty = 2) => { const o = must(await post(O, { leadId: lead.id, items: [{ packageId: product.id, qty }], shipTo: '14 FC Road, Shivajinagar, Pune 411005' }), 'order'); must(await post(`${O}/${o.id}/confirm`), 'confirm'); const full = must(await get(`${O}/${o.id}`), 'order'); const d = must(await post(`${O}/${o.id}/dispatches`, { items: [{ itemId: full.items[0].id, qty }] }), 'dispatch'); return { o: o.id, number: full.number, d: d.id }; };
const to = { name: 'Asha Rao', phone: `+91 98442 ${S}`, email: `buyer${S}@example.com`, address: '14 FC Road, Shivajinagar', city: 'Pune', state: 'Maharashtra', pincode: '411005' };
const book = (d, more = {}, token = admin) => post(C, { dispatchId: d, pickup: 'Godown', courierId: 10, ratePaise: 12050, box: BOX, to, ...more }, token);
const one = async (o) => (await get(`${C}/order/${o}`)).body[0];
const order = async (o) => (await get(`${O}/${o}`)).body;

try {
  // Connecting
  const a = await sent();
  check('without an account the form says so and nothing can be booked', (await get(`${C}/start/${a.d}`)).body.connected === false && (await book(a.d)).body.code === 'COURIER_OFF');
  const setup = '/api/v1/integrations/shiprocket/setup';
  must(await put(setup, { values: { email: 'api@example.com', password: 'wrong' }, activate: true }), 'setup');
  const bad = [(await get(`${C}/start/${a.d}`)).body, (await get(`${C}/start/${a.d}`)).body];
  check('a wrong password is explained and not tried again and again', /did not accept/.test(bad[0].problem) && /did not accept/.test(bad[1].problem) && sr.bad === 1, [bad[0].problem, sr.bad]);
  must(await put(setup, { values: { email: 'api@example.com', password: 'sr-pass-9271' }, activate: true }), 'setup');
  const shown = (await get(setup)).body;
  check('the saved password is never shown', !JSON.stringify(shown).includes('sr-pass'), shown.values);

  // The form and prices
  const form = (await get(`${C}/start/${a.d}`)).body;
  check('the form starts with address, PIN, phone, value and pickup places', form.to.pincode === '411005' && form.to.phone === `98442${S}` && form.valuePaise === 236_00 && form.pickups.length === 1 && form.pickups[0].name === 'Godown', form);
  const prices = (extra, token) => post(`${C}/prices`, { dispatchId: a.d, fromPincode: '560001', pincode: '411005', box: BOX, ...extra }, token);
  const p = (await prices({})).body;
  check('prices of the couriers', p.length === 2 && p[0].ratePaise === 12050 && p[0].days === 2 && sr.asked.weight === '0.8' && sr.asked.cod === '0' && sr.asked.declared_value === '236', p);
  check('only those that take cash on delivery', (await prices({ cod: true })).body.map((x) => x.id).join() === '10');
  check('a place nobody serves gives an empty list', (await prices({ pincode: '799999' })).body.length === 0);
  check('a wrong PIN or weight is refused before Shiprocket is asked', (await prices({ pincode: '41100' })).status === 400 && (await prices({ box: { ...BOX, weightG: 0 } })).status === 400);
  sr.logins++; // the token ends early
  check('an ended sign-in is renewed by itself', (await prices({})).body.length === 2);

  // Booking
  check('a wrong pickup place is told in Shiprocket’s words', /Wrong Pickup/.test((await book(a.d, { pickup: 'Shop' })).body.message) && (await one(a.o)).status === 'new');
  sr.refuseAwb = true;
  const poor = await book(a.d);
  check('an empty wallet is told, the booking stays open', poor.body.code === 'COURIER_REFUSED' && /recharge/.test(poor.body.message) && (await one(a.o)).status === 'new' && !(await order(a.o)).dispatches[0].trackingNo, poor.body);
  sr.refuseAwb = false;
  const left = sr.orders.at(-1).id;
  const b1 = await book(a.d, { tell: true, cod: true });
  check('trying again gives the unfinished order back first', b1.status === 201 && sr.cancelled.join() === String(left) && sr.assigned.length === 1, [b1.body, sr.cancelled]);
  const made = sr.orders.at(-1);
  check('what Shiprocket gets: goods, value with GST, phone, cash on delivery', made.payment_method === 'COD' && made.sub_total === 236 && made.order_items[0].units === 2 && made.order_items[0].selling_price === 118 && made.billing_phone === `98442${S}` && made.billing_customer_name === 'Asha' && made.weight === 0.8, made);
  const d1 = (await order(a.o)).dispatches[0];
  check('the dispatch shows courier, number and link', d1.carrier === 'Fast Air' && d1.trackingNo === b1.body.awb && d1.trackingUrl === `https://shiprocket.co/tracking/${b1.body.awb}`, d1);
  await new Promise((r) => setTimeout(r, 500));
  const mails = (await (await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:buyer${S}@example.com`)}`)).json()).messages;
  check('the customer gets one email with the tracking link', mails.filter((m) => m.Subject.includes(a.number)).length === 1, mails.map((m) => m.Subject));
  check('a second booking for the same goods is refused', (await book(a.d)).body.code === 'ALREADY_BOOKED' && sr.assigned.length === 1);
  const b = await sent(); sr.slowAwb = 400;
  const two = await Promise.all([book(b.d), book(b.d), book(b.d)]); sr.slowAwb = 0;
  check('three clicks at once pay for one parcel', two.filter((r) => r.status === 201).length === 1 && two.filter((r) => r.status === 409).length === 2 && sr.assigned.length === 2, two.map((r) => [r.status, r.body.code]));
  const c = await sent(); sr.refusePickup = true;
  const late = await book(c.d); sr.refusePickup = false;
  check('booked although the pickup was refused, and it is told', late.status === 201 && /closed/.test(late.body.problem) && (await one(c.o)).pickupAsked === false && (await post(`${C}/${late.body.id}/pickup`)).status === 200 && (await one(c.o)).pickupAsked === true, late.body);
  check('phone, state and address are checked', (await book(c.d, { to: { ...to, phone: '+1 415 555 2671' } })).status === 400 && (await book(c.d, { to: { ...to, state: 'Goaa' } })).status === 400 && (await book(c.d, { to: { ...to, address: 'Pune' } })).status === 400);

  // Label
  check('the label opens', (await get(`${C}/${b1.body.id}/label`)).body.url === 'https://labels.example.com/a.pdf');
  sr.badLabel = true;
  check('a link that is not https is never handed out', (await get(`${C}/${b1.body.id}/label`)).status === 400);

  // Cancelling
  const before = sr.cancelled.length;
  check('cancelled before pickup: free for another booking', (await post(`${C}/${late.body.id}/cancel`)).status === 200 && sr.cancelled.length === before + 1 && !(await order(c.o)).dispatches[0].trackingNo && (await book(c.d)).status === 201 && (await get(`${C}/order/${c.o}`)).body.length === 2);

  // Tracking
  const news = async (token, text, when) => { sr.tracks[b1.body.awb] = [text, when]; return (await post(`${C}/${b1.body.id}/refresh`, {}, token)).body; };
  check('nothing yet at the courier leaves it as it is', (await post(`${C}/${b1.body.id}/refresh`)).body.status === 'booked');
  const way = await news(admin, 'In Transit');
  check('on its way, with the steps', way.status === 'moving' && way.expectedOn === '2026-12-28' && way.steps[0].place === 'Pune Hub' && way.steps[0].at === '2026-12-25T04:30:00.000Z', way);
  check('too late to cancel', (await post(`${C}/${b1.body.id}/cancel`)).body.code === 'TOO_LATE');
  await news(manager, 'Undelivered-1st Attempt');
  const bell = async (token) => { const r = (await get('/api/v1/notifications', token)).body; return (r.items ?? r.rows ?? r).filter((n) => n.title?.includes(a.number)); };
  const told = await bell(admin);
  check('a failed delivery is told, with what to do', told.some((n) => /delivery failed/.test(n.title) && /Call the customer/.test(n.body)), told);
  check('it stands under the parcels that need somebody', (await get(`${C}?view=problem`)).body.rows.some((r) => r.id === b1.body.id) && (await get(C)).body.codPaise === 236_00);
  sr.tracks[b1.body.awb] = ['Delivered', '2026-12-26 14:05:00'];
  must(await post('/api/v1/automation/run-now'), 'run now');
  const end = await order(a.o);
  check('delivered by itself: dispatch and order follow', (await one(a.o)).status === 'delivered' && end.dispatches[0].status === 'delivered' && end.status === 'delivered' && end.dispatches[0].deliveredAt === '2026-12-26T08:35:00.000Z', end.dispatches[0]);
  check('after the end nothing changes any more', (await news(admin, 'RTO Initiated')).status === 'delivered');
  const asked = sr.trackCalls;
  sr.tracks[(await one(b.o)).awb] = ['RTO Delivered'];
  must(await post('/api/v1/automation/run-now'), 'run now');
  check('ended parcels are not asked for again', sr.trackCalls === asked + 2, [asked, sr.trackCalls]);
  check('came back: a person checks the goods before they are stock again', (await one(b.o)).status === 'back' && (await order(b.o)).dispatches[0].status === 'shipped' && (await post(`/api/v1/dispatches/${b.d}/returned`, { reason: 'Refused by customer' })).status === 200);
  sr.down = true;
  check('Shiprocket does not answer: a clear message', /did not answer/.test((await post(`${C}/${(await one(c.o)).id}/refresh`)).body.message));
  sr.down = false;

  // The list, access, other organizations
  const list = (await get(`${C}?view=all&q=${encodeURIComponent('Fast')}`)).body;
  check('list with search and totals', list.rows.length === 4 && list.rows.every((r) => r.customer && r.order.number) && list.booked === 3 && list.spentPaise === 3 * 12050, [list.rows.length, list.booked, list.spentPaise]);
  const cid = (await one(c.o)).id;
  check('an auditor sees but cannot book, print or cancel', (await get(C, auditor)).status === 200 && (await book(c.d, {}, auditor)).status === 403 && (await get(`${C}/${cid}/label`, auditor)).status === 403 && (await post(`${C}/${cid}/cancel`, {}, auditor)).status === 403);
  const rmList = await get(`${C}?view=all`, rm);
  check('a salesperson sees only parcels of their own leads', (rmList.status === 200 && rmList.body.rows.length === 0 || rmList.status === 403) && [403, 404].includes((await book(c.d, {}, rm)).status) && [403, 404].includes((await post(`${C}/${cid}/refresh`, {}, rm)).status) && ((r) => r.status === 403 || r.body.length === 0)(await get(`${C}/order/${c.o}`, rm)), rmList.body);
  check('another organization finds nothing', (await get(`${C}/${cid}/label`, abc)).status >= 403 && (await post(`${C}/${cid}/cancel`, {}, abc)).status >= 403 && ((r) => r.status === 403 || r.body.length === 0)(await get(`${C}/order/${c.o}`, abc)));
  const owner = (await call('/platform/v1/auth/login', { method: 'POST', body: { email: 'owner@ubos.local', password: PASSWORD } })).body.accessToken;
  const plat = (path, method = 'GET', body) => call(`/platform/v1${path}`, { token: owner, method, body });
  const tenants = (await plat('/tenants')).body, all = tenants.items ?? tenants, abcId = all.find((x) => x.slug === 'abc').id, myId = all.find((x) => x.slug === 'mycompany').id;
  check('the owner sees the number of parcels', (await plat('/usage')).body.rows.find((x) => x.tenantId === myId).uses.parcel === 4);
  await plat(`/tenants/${abcId}/modules`, 'PUT', { modules: ['sales', 'finance'], servicesOff: ['svc.courier'] });
  check('switched off on the licence: courier is closed, orders still work', (await get(C, abc)).status === 403 && (await get(O, abc)).status === 200);
  await plat(`/tenants/${abcId}/modules`, 'PUT', { modules: ['sales', 'finance'] });
  check('switched on: open again', (await get(C, abc)).status === 200);
  await plat(`/tenants/${abcId}/modules`, 'PUT', { modules: null });
} catch (e) { failures++; console.log('FAIL ', e); }
server.close();
console.log(failures ? `\n${failures} check(s) failed` : '\nAll courier checks passed');
process.exit(failures ? 1 : 0);
