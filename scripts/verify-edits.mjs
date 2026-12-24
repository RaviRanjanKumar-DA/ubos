// Editing one field of a record must leave the others alone. Zod fills in default values even in partial schemas, so a
// small edit (publish, rename, archive) once reset prices, GST rates and lists; parsePatch in common/errors.ts prevents it.
// Usage: yarn verify:edits   (freshly seeded API)

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 500)}` : ''}`);
  if (!cond) failures++;
}
const base = { 'Content-Type': 'application/json', 'X-Tenant': 'mycompany' };
async function call(path, { method = 'GET', body } = {}) {
  const res = await fetch(API + path, { method, headers: base, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  try { return { status: res.status, body: JSON.parse(text) }; } catch { return { status: res.status, body: text }; }
}
base.Authorization = `Bearer ${(await call('/api/v1/auth/login', { method: 'POST', body: { identifier: 'admin@mycompany.local', password: PASSWORD } })).body.accessToken}`;
base['X-Workspace'] = (await call('/api/v1/auth/me')).body.workspaces.find((w) => w.name.startsWith('Vastu')).id;
const post = async (path, body) => { const r = await call(path, { method: 'POST', body }); if (r.status > 201) throw new Error(`${path} ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`); return r.body; };
const patch = (path, body) => call(path, { method: 'PATCH', body });
const inList = async (path, id) => { const b = (await call(path)).body; return (Array.isArray(b) ? b : b.rows ?? b.items ?? []).find((x) => x.id === id); };
const stamp = Date.now();
const later = (h) => new Date(Date.now() + h * 3_600_000).toISOString();

try {
  const p1 = await post('/api/v1/products', { name: `Course ${stamp}`, unit: 'seat', mrpPaise: 500_000, gstRate: 5, accessKind: 'course', validityDays: 90, renewBeforeDays: 10, remindCustomer: true });
  const p2 = await post('/api/v1/products', { name: `Book ${stamp}`, mrpPaise: 20_000 });
  const e1 = await patch(`/api/v1/products/${p1.id}`, { mrpPaise: 600_000 });
  const a = await inList('/api/v1/products', p1.id);
  check('changing a product price keeps its GST rate, unit, course access and reminders', e1.status === 200 && a.mrpPaise === 600_000 && Number(a.gstRate) === 5 && a.unit === 'seat' && a.accessKind === 'course' && a.renewBeforeDays === 10 && a.remindCustomer === true, a);

  const list = await post('/api/v1/price-lists', { name: `Dealers ${stamp}`, items: [{ packageId: p1.id, pricePaise: 400_000 }] });
  const e2 = await call(`/api/v1/price-lists/${list.id}`, { method: 'PUT', body: { name: `Dealer prices ${stamp}`, isDefault: true } });
  const l = await inList('/api/v1/price-lists', list.id);
  check('renaming a price list or making it the default keeps its prices', e2.status === 200 && l.name.startsWith('Dealer prices') && l.items?.length === 1 && l.items[0].pricePaise === 400_000, l);

  const bundle = await post('/api/v1/bundles', { name: `Set ${stamp}`, items: [{ packageId: p1.id, qty: 1 }, { packageId: p2.id, qty: 2 }], discountPct: 10, isActive: false });
  const e3 = await patch(`/api/v1/bundles/${bundle.id}`, { discountPct: 12 });
  const b = await inList('/api/v1/bundles', bundle.id);
  check('changing the discount of a switched off bundle does not switch it on', e3.status === 200 && Number(b.discountPct) === 12 && b.isActive === false, b);

  const ev = await post('/api/v1/events', { title: `Offline Class ${stamp}`, kind: 'webinar', mode: 'in_person', venue: 'Pune', startsAt: later(48), endsAt: later(50), pricePaise: 99_900 });
  await patch(`/api/v1/events/${ev.id}`, { title: `Offline Class two ${stamp}` });
  const e = (await call(`/api/v1/events/${ev.id}`)).body;
  check('renaming an event keeps its ticket price, kind and place', e.title?.includes('two') && e.pricePaise === 99_900 && e.kind === 'webinar' && e.mode === 'in_person', e);

  const flow = await post('/api/v1/chat-flows', { name: `Web bot ${stamp}`, channel: 'webchat', trigger: 'keyword', keywords: ['price'], steps: [{ id: 'a', type: 'message', text: 'Hello' }] });
  await patch(`/api/v1/chat-flows/${flow.id}`, { name: `Website bot ${stamp}` });
  const f = (await call('/api/v1/chat-flows')).body.flows?.find((x) => x.id === flow.id) ?? {};
  check('renaming a chatbot flow keeps its channel and keywords', f.name?.startsWith('Website') && f.channel === 'webchat' && f.trigger === 'keyword' && f.keywords?.[0] === 'price', f);
  const unknown = await patch(`/api/v1/products/${p1.id}`, { mrpPaise: -5 });
  check('a wrong value in a small edit is still refused', unknown.status === 400, unknown.body);
} catch (x) {
  check('the suite ran to the end', false, String(x?.stack ?? x));
}
console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
