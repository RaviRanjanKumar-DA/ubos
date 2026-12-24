// End-to-end checks for slice 8.25 (WhatsApp shop): the product file for Meta, sending products, carts that become
// orders and bills, paying inside the chat (believed only after asking Meta), the link as the other way, rights, licence.
// A local server plays Meta and Razorpay. Usage: yarn verify:washop   (API running, freshly seeded)

import { createServer } from 'node:http';
import { createHmac } from 'node:crypto';

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
const PORT = Number(process.env.VERIFY_META_PORT ?? 4597);
const SECRET = 'meta-app-secret-for-tests';
let failures = 0;

function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 500)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body, headers = {}, raw } = {}) {
  const h = { 'Content-Type': 'application/json', ...headers };
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  if (workspace) h['X-Workspace'] = workspace;
  const res = await fetch(path.startsWith('http') ? path : API + path, { method, headers: h, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json, type: res.headers.get('content-type') };
}
const post = (path, o, body = {}) => call(path, { ...o, method: 'POST', body });
const login = async (identifier, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier, password: PASSWORD } })).body.accessToken;

// ── Stand-in for Meta's Graph API and Razorpay ──
const sent = [], money = new Map(), links = [];
let seq = 0, refusePay = false;
const server = createServer((req, res) => {
  let data = '';
  req.on('data', (c) => (data += c));
  req.on('end', () => {
    const b = data ? JSON.parse(data) : {};
    res.setHeader('Content-Type', 'application/json');
    const asked = req.url.match(/\/PN1\/payments\/([^/]+)\/([^/]+)$/);
    if (asked) { const m = money.get(asked[2]); res.statusCode = m ? 200 : 404; return res.end(JSON.stringify(m ?? { error: { message: 'Unknown' } })); }
    if (req.url === '/v1/payment_links') { links.push(b); return res.end(JSON.stringify({ id: `plink_${links.length}`, short_url: `https://rzp.io/i/shop${links.length}` })); }
    if (req.url.startsWith('/v1/')) return res.end('{}');
    if (refusePay && b.interactive?.type === 'order_details') { res.statusCode = 400; return res.end('{"error":{"message":"Payment configuration is not active"}}'); }
    sent.push(b);
    res.end(JSON.stringify({ messages: [{ id: `wamid.shop${++seq}` }] }));
  });
});
await new Promise((r) => server.listen(PORT, r));

const admin = await login('admin@mycompany.local'), arjun = await login('arjun'), auditor = await login('auditor@mycompany.local'), abc = await login('admin@abc.local', 'abc');
const me = (await call('/api/v1/auth/me', { token: admin })).body;
const VASTU = me.workspaces.find((w) => w.name === 'Vastu Consultation / Audit').id, COURSE = me.workspaces.find((w) => w.name === 'Course / Software').id;
const A = { token: admin, workspace: VASTU }, R = { token: arjun, workspace: VASTU };
const now = () => String(Math.floor(Date.now() / 1000));
const wrap = (value) => ({ object: 'whatsapp_business_account', entry: [{ id: 'WABA', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: 'PN1' }, ...value } }] }] });
const message = (from, id, m, name = 'Asha Rao') => wrap({ contacts: [{ wa_id: from, profile: { name } }], messages: [{ from, id, timestamp: now(), ...m }] });
const cart = (from, id, items, text) => message(from, id, { type: 'order', order: { catalog_id: '123456789', text, product_items: items } });
const paidNews = (ref, status = 'captured') => wrap({ statuses: [{ id: 'wamid.any', type: 'payment', status, timestamp: now(), payment: { reference_id: ref, amount: { value: 1, offset: 100 }, currency: 'INR' } }] });
const captured = (ref, value, id) => ({ reference_id: ref, status: 'captured', currency: 'INR', total_amount: { value, offset: 100 }, transactions: [{ id, type: 'razorpay', status: 'success', created_timestamp: Number(now()), updated_timestamp: Number(now()) }] });
const ASHA = '919811100777';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

try {
  await call('/api/v1/integrations/whatsapp/setup', { token: admin, method: 'PUT', body: { values: { phoneNumberId: 'PN1', wabaId: 'WABA', accessToken: 'meta-token-123', appSecret: SECRET, apiBase: `http://localhost:${PORT}/v21.0`, businessLine: VASTU }, activate: true } });
  await call('/api/v1/integrations/razorpay/setup', { token: admin, method: 'PUT', body: { values: { keyId: 'rzp_test_ws', apiSecret: 'rzp-ws-secret', webhookSecret: 'rzp-ws-hook-secret', mode: 'test', apiBase: `http://localhost:${PORT}` }, activate: true } });
  const HOOK = (await call('/api/v1/integrations/whatsapp/setup', { token: admin })).body.webhookUrl;
  const meta = (b) => { const raw = JSON.stringify(b); return call(HOOK, { tenant: null, method: 'POST', raw, headers: { 'X-Hub-Signature-256': `sha256=${createHmac('sha256', SECRET).update(raw).digest('hex')}` } }); };
  await call('/api/v1/billing-profile', { ...A, method: 'PUT', body: { legalName: 'Batraa Vastu Pvt Ltd', gstin: '27AAPFU0939F1ZV', stateCode: '27', address: '12 MG Road, Pune 411001', invoicePrefix: 'WS' } });

  // ── Products and the file for Meta ──
  const product = async (name, offer, gst = 18) => (await post('/api/v1/products', A, { name, mrpPaise: 120000, gstRate: gst, offerPaise: offer })).body;
  const kit = await product('Pyramid "Kit", brass'), book = await product('Vastu book', undefined, 5), plain = await product('Without a photo'), secret = await product('Hidden thing');
  for (const p of [kit, book, plain]) await call(`/api/v1/gallery/items/${p.id}`, { ...A, method: 'PATCH', body: { showInGallery: true, ...(p === kit ? { offerPaise: 100000 } : {}) } });
  for (const p of [kit, book]) await call(`/api/v1/gallery/items/${p.id}/photo`, { ...A, method: 'POST', raw: png, headers: { 'Content-Type': 'image/png' } });
  const early = (await call('/api/v1/whatsapp-shop', A)).body;
  check('before the gallery is open the shop has no link for Meta', early.connected && !early.saved && !early.gallery?.isActive, early.gallery);
  const g = (await call('/api/v1/gallery', { ...A, method: 'PUT', body: { title: 'Vastu Store', intro: null, whatsappNumber: null, isActive: true } })).body;
  const s1 = (await call('/api/v1/whatsapp-shop', A)).body, gapOf = (p) => s1.products.find((x) => x.id === p.id)?.gap;
  check('the shop says which products are ready and what the others lack', gapOf(kit) === null && gapOf(book) === null && gapOf(plain) === 'no_photo' && gapOf(secret) === 'hidden' && s1.products.find((x) => x.id === kit.id).pricePaise === 118000, s1.products?.slice(0, 6));
  const csv = await call(s1.gallery.feedUrl, { tenant: null }), rows = String(csv.body).trim().split('\n');
  check('Meta reads the file without a sign-in: only ready products, price with GST', csv.status === 200 && /text\/csv/.test(csv.type) && rows.length === 3 && rows.some((r) => r.startsWith(`${kit.id},"Pyramid ""Kit"", brass"`) && r.includes('1180.00 INR')) && !csv.body.includes('Hidden thing'), rows);
  const photo = rows.find((r) => r.startsWith(book.id)).match(/http[^,]*\/photo\/[^,]*/)[0];
  check('the photo links in the file work', (await fetch(photo)).headers.get('content-type') === 'image/png', photo);
  check('an unknown gallery gives nothing', (await call(s1.gallery.feedUrl.replace('.csv', 'x.csv'), { tenant: null })).status === 404);

  const settings = { catalogId: '', payConfig: '', goods: 'india', autoReply: true };
  const bySales = await call('/api/v1/whatsapp-shop', { ...R, method: 'PUT', body: settings }), badId = await call('/api/v1/whatsapp-shop', { ...A, method: 'PUT', body: { ...settings, catalogId: 'abc' } });
  check('only product managers set up the shop, and a wrong catalogue ID is refused', bySales.status === 403 && badId.status === 400, [bySales.status, badId.status]);
  await call('/api/v1/whatsapp-shop', { ...A, method: 'PUT', body: settings });

  // ── Sending products ──
  await meta(message(ASHA, 'wamid.s1', { type: 'text', text: { body: 'What do you sell?' } }));
  const conv = (await call('/api/v1/conversations', A)).body.find((c) => c.name === 'Asha Rao'), CH = `/api/v1/conversations/${conv.id}`;
  await post(`${CH}/products`, A, { packageIds: [kit.id, plain.id], text: 'Our best' });
  const list = sent.at(-1);
  check('without a catalogue products go as a price list with the gallery link', list.type === 'text' && list.text.body.includes('Pyramid "Kit", brass: ₹1,180') && list.text.body.includes(g.url), list);
  await call('/api/v1/whatsapp-shop', { ...A, method: 'PUT', body: { ...settings, catalogId: '123456789' } });
  await post(`${CH}/products`, A, { packageIds: [kit.id] });
  const single = sent.at(-1).interactive;
  await post(`${CH}/products`, A, { packageIds: [kit.id, book.id] });
  const many = sent.at(-1).interactive;
  check('with a catalogue one product and many products go in Meta’s two ways', single.type === 'product' && single.action.product_retailer_id === kit.id && many.type === 'product_list' && many.header.text === 'Vastu Store' && many.action.catalog_id === '123456789' && many.action.sections[0].product_items.length === 2, [single, many]);
  const noPhoto = await post(`${CH}/products`, A, { packageIds: [plain.id] }), hidden = await post(`${CH}/products`, A, { packageIds: [secret.id] });
  check('a product that is not in the catalogue is refused with its name', noPhoto.status === 400 && /Without a photo/.test(noPhoto.body.error?.message ?? noPhoto.body.message ?? JSON.stringify(noPhoto.body)) && hidden.status === 400, [noPhoto.body, hidden.body]);

  // ── A cart ──
  const line = (p, quantity, item_price) => ({ product_retailer_id: p.id, quantity, item_price, currency: 'INR' });
  const count = sent.length;
  await meta(cart(ASHA, 'wamid.o1', [line(kit, 2, 1), line(book, 1, 1260), { product_retailer_id: 'gone', quantity: 1, item_price: 5 }], 'Please send by Friday'));
  await meta(cart(ASHA, 'wamid.o1', [line(kit, 2, 1)], 'again'));
  let shop = (await call(`${CH}/shop`, A)).body;
  const o1 = shop.orders[0];
  check('a cart is kept once, at our own price and not the price in the message', shop.orders.length === 1 && o1.totalPaise === 2 * 118000 + 126000 && o1.askedPaise === 200 + 126000 && o1.unknownLines === 1 && o1.note === 'Please send by Friday', shop.orders);
  check('the customer is thanked once, with the total', sent.length === count + 1 && /2 × Pyramid/.test(sent.at(-1).text.body) && /₹3,620/.test(sent.at(-1).text.body), sent.at(-1));
  const thread = (await call(CH, A)).body.messages.filter((m) => m.type === 'order');
  check('the chat shows the order as a message', thread.length === 1 && /Order from WhatsApp: 2 × Pyramid/.test(thread[0].body), thread);
  const both = await Promise.all([post(`/api/v1/whatsapp-orders/${o1.id}/bill`, A, { issue: true }), post(`/api/v1/whatsapp-orders/${o1.id}/bill`, A, { issue: true })]);
  const made = both.find((x) => x.status < 300)?.body;
  check('two people pressing at once make one bill', both.filter((x) => x.status < 300).length === 1 && both.some((x) => x.status === 409) && /^WS\//.test(made.number), both.map((x) => [x.status, x.body]));
  const inv = (await call(`/api/v1/invoices/${made.id}`, A)).body;
  check('the bill has the same goods, GST and total', (inv.invoice ?? inv).totalPaise === 362000 && (inv.items ?? inv.invoice.items).length === 2, inv);

  await meta(cart(ASHA, 'wamid.o2', [line(book, 3, 1260)]));
  shop = (await call(`${CH}/shop`, A)).body;
  const o2 = shop.orders.find((o) => o.status === 'new'), so = await post(`/api/v1/whatsapp-orders/${o2.id}/order`, A);
  const order = (await call(`/api/v1/orders/${so.body.id}`, A)).body;
  check('a cart becomes a sales order of the chat’s lead', so.status < 300 && order.items?.[0]?.qty === 3 && order.leadId === conv.leadId && /Order from WhatsApp/.test(order.notes), so.body);
  await meta(cart(ASHA, 'wamid.o3', [line(kit, 1, 1180)]));
  const o3 = (await call(`${CH}/shop`, A)).body.orders.find((o) => o.status === 'new');
  const closed = await post(`/api/v1/whatsapp-orders/${o3.id}/close`, A), after = await post(`/api/v1/whatsapp-orders/${o3.id}/bill`, A);
  check('a closed order cannot become a bill', closed.status < 300 && after.status === 409, [closed.status, after.status]);
  const odd = await meta(cart(ASHA, 'wamid.o4', 'nonsense'));
  check('a cart that makes no sense breaks nothing', odd.status === 200 && (await call(`${CH}/shop`, A)).body.orders.length === 3, odd.body);

  // ── Paying ──
  const byLink = await post(`${CH}/pay`, A, { invoiceId: made.id });
  check('without a payment configuration the customer gets a Razorpay link', byLink.body.how === 'link' && links.at(-1).amount === 362000 && /https:\/\/rzp\.io\/i\/shop1/.test(sent.at(-1).text.body), [byLink.body, sent.at(-1)]);
  await call('/api/v1/whatsapp-shop', { ...A, method: 'PUT', body: { ...settings, catalogId: '123456789', payConfig: 'ubos_razorpay' } });
  const noPin = await post(`${CH}/pay`, A, { invoiceId: made.id });
  check('goods without a delivery PIN code go with a link, and UBOS says why', noPin.body.how === 'link' && /PIN code/.test(noPin.body.note), noPin.body);
  await call('/api/v1/whatsapp-shop', { ...A, method: 'PUT', body: { ...settings, catalogId: '123456789', payConfig: 'ubos_razorpay', goods: 'service' } });
  refusePay = true;
  const no = await post(`${CH}/pay`, A, { invoiceId: made.id });
  refusePay = false;
  check('when Meta refuses, the customer still gets a link and the reason is shown', no.body.how === 'link' && /not active/.test(no.body.note), no.body);
  const first = await post(`${CH}/pay`, A, { invoiceId: made.id }), p1 = sent.at(-1).interactive?.action.parameters;
  check('the bill is sent to be paid in the chat, and adds up', first.body.how === 'chat' && p1.total_amount.value === 362000 && p1.order.subtotal.value + p1.order.tax.value === 362000 && p1.order.items.length === 2 && p1.payment_settings[0].payment_gateway.configuration_name === 'ubos_razorpay' && p1.type === 'digital-goods' && p1.reference_id.length <= 35, [first.body, p1]);
  const ref1 = p1.reference_id;
  await post(`${CH}/pay`, A, { invoiceId: made.id });
  const p2 = sent.at(-1).interactive.action.parameters, cancel = sent.at(-2).interactive;
  check('asking again first ends the earlier request', cancel.type === 'order_status' && cancel.action.parameters.reference_id === ref1 && cancel.action.parameters.order.status === 'canceled' && p2.reference_id !== ref1, cancel);
  const paid = async () => { const i = (await call(`/api/v1/invoices/${made.id}`, A)).body; return (i.invoice ?? i).paidPaise; };
  await meta(paidNews(p2.reference_id));
  check('news of a payment is not believed when Meta does not know it', (await paid()) === 0);
  money.set(p2.reference_id, captured(p2.reference_id, 100, 'pay_small'));
  await meta(paidNews(p2.reference_id));
  check('nor when the amount is another one', (await paid()) === 0);
  money.set(p2.reference_id, captured(p2.reference_id, 362000, 'pay_wa_1'));
  await Promise.all([meta(paidNews(p2.reference_id)), meta(paidNews(p2.reference_id)), meta(paidNews(p2.reference_id))]);
  shop = (await call(`${CH}/shop`, A)).body;
  check('a real payment is on the bill once, however often Meta tells it', (await paid()) === 362000 && shop.payments[0].status === 'paid' && !shop.bills.some((b) => b.id === made.id), [await paid(), shop.payments]);
  const thanks = sent.at(-1).interactive;
  check('the customer’s payment screen is updated', thanks?.type === 'order_status' && thanks.action.parameters.order.status === 'processing' && /₹3,620/.test(thanks.body.text), thanks);
  check('a paid bill cannot be asked for again', (await post(`${CH}/pay`, A, { invoiceId: made.id })).status === 400);

  // The webhook that never came
  await meta(cart(ASHA, 'wamid.o5', [line(kit, 1, 1180)]));
  const o5 = (await call(`${CH}/shop`, A)).body.orders.find((o) => o.status === 'new'), b5 = (await post(`/api/v1/whatsapp-orders/${o5.id}/bill`, A, { issue: true })).body;
  await post(`${CH}/pay`, A, { invoiceId: b5.id });
  const ref5 = sent.at(-1).interactive.action.parameters.reference_id;
  money.set(ref5, captured(ref5, 118000, 'pay_wa_5'));
  await post('/api/v1/automation/run-now', { token: admin });
  check('a payment is found even when Meta’s message never comes', (await call(`${CH}/shop`, A)).body.payments.find((p) => p.invoiceId === b5.id)?.status === 'paid');

  // ── Rights, other organizations, licence ──
  const other = await call(`${CH}/shop`, { token: abc, tenant: 'abc' }), theirs = await post(`/api/v1/whatsapp-orders/${o5.id}/close`, { token: abc, tenant: 'abc' });
  const simran = { token: await login('rm2@mycompany.local'), workspace: COURSE }, peek = await call(`${CH}/shop`, simran), grab = await post(`/api/v1/whatsapp-orders/${o5.id}/close`, simran);
  check('a colleague who may not open the chat sees and changes nothing either', peek.status === 404 && grab.status === 404, [peek.status, grab.status]);
  const noBill = await post(`${CH}/pay`, { token: auditor, workspace: VASTU }, { invoiceId: made.id }), looks = await post(`${CH}/products`, { token: auditor, workspace: VASTU }, { packageIds: [kit.id] });
  check('another organization sees and changes nothing', other.status >= 403 && theirs.status >= 403, [other.status, theirs.status]);
  check('an auditor asks for no money and sends nothing', noBill.status === 403 && looks.status === 403, [noBill.status, looks.status]);
  const elsewhere = (await call('/api/v1/invoices', A)).body;
  const foreign = (Array.isArray(elsewhere) ? elsewhere : elsewhere.rows ?? []).find((i) => i.customerId !== conv.customerId && i.id !== made.id && i.id !== b5.id);
  check('a bill of somebody else cannot be sent into this chat', (await post(`${CH}/pay`, A, { invoiceId: foreign?.id ?? '00000000-0000-4000-8000-000000000000' })).status === 404);
  const moved = await post('/api/v1/whatsapp-shop/move', { token: admin, workspace: COURSE }), now2 = (await call('/api/v1/whatsapp-shop', { token: admin, workspace: COURSE })).body;
  check('the shop can move to another business line, and UBOS warns when chats go elsewhere', moved.status < 300 && now2.line.id === COURSE && now2.elsewhere === true, now2.line);
  await post('/api/v1/whatsapp-shop/move', A);

  const owner = (await call('/platform/v1/auth/login', { tenant: null, method: 'POST', body: { email: 'owner@ubos.local', password: PASSWORD } })).body.accessToken;
  const O = { tenant: null, token: owner }, tid = (await call('/platform/v1/tenants', O)).body.find((x) => x.slug === 'mycompany').id;
  const usage = (await call('/platform/v1/usage', O)).body, uses = (usage.rows ?? usage.tenants ?? []).find((x) => x.tenantId === tid)?.uses;
  check('the owner panel counts the orders', uses?.waOrder === 4, uses);
  const off = await call(`/platform/v1/tenants/${tid}/modules`, { ...O, method: 'PUT', body: { modules: ['sales', 'followups', 'finance'], servicesOff: ['svc.whatsapp_shop'] } });
  const shut = [await call('/api/v1/whatsapp-shop', A), await call(s1.gallery.feedUrl, { tenant: null })];
  await meta(cart(ASHA, 'wamid.o9', [line(kit, 1, 1180)]));
  const still = (await call(CH, A)).body.messages.filter((m) => m.type === 'order').at(-1);
  check('with the service off: page and file closed, and the chat itself goes on', off.status < 300 && shut[0].status === 403 && shut[1].status === 404 && !still.body, [off.status, off.body.servicesOff, shut.map((x) => x.status), still]);
} finally {
  server.close();
}
console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
