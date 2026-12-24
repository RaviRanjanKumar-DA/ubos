// End-to-end checks for slice 8.8 (brand kit): name and logo ideas from Claude, saving, the logo file, the customer portal,
// the visiting card QR, permissions and isolation. Claude is a local stand-in on :4593.
// Usage: yarn verify:brandkit   (API with AI_BASE_URL=http://localhost:4593/anthropic, freshly seeded)
import { createServer } from 'node:http';

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 400)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, method = 'GET', body, raw } = {}) {
  const h = { 'Content-Type': raw ? 'application/octet-stream' : 'application/json', 'X-Tenant': tenant };
  if (token) h.Authorization = `Bearer ${token}`;
  const res = await fetch(API + path, { method, headers: h, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  const buf = Buffer.from(await res.arrayBuffer());
  let json; try { json = JSON.parse(buf.toString()); } catch { json = null; }
  return { status: res.status, body: json, buf, headers: res.headers };
}
const login = async (id, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier: id, password: PASSWORD } })).body.accessToken;

// ── Claude stand-in ──
const asked = [];
const NAMES = [{ name: 'Mithas', meaning: 'Sweetness', tagline: 'Ghar jaisa swaad' }, { name: 'mithas', meaning: 'Same again', tagline: '' }, { name: '<b>Rasoi</b>', meaning: 'Kitchen', tagline: 'x'.repeat(200) }, { name: '', meaning: '', tagline: '' }];
const LOGO = { icon: 'food', shape: 'circle', font: 'poppins', layout: 'side', palette: 'maroon', why: 'A plate for a food business.' };
const LOGOS = [LOGO, { ...LOGO, icon: '<script>alert(1)</script>' }, { ...LOGO, palette: 'constructor' }, { ...LOGO, icon: 'letters', font: 'yatra-one' }];
const server = createServer(async (req, res) => {
  let text = ''; for await (const c of req) text += c;
  const body = JSON.parse(text); asked.push(body);
  const ideas = /logo designer/.test(JSON.stringify(body.system)) ? LOGOS : NAMES;
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text: JSON.stringify({ ideas }) }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 } }));
});
await new Promise((r) => server.listen(4593, r));

const [admin, rm, abc] = [await login('admin@mycompany.local'), await login('arjun'), await login('admin@abc.local', 'abc')];
const kit = (path = '', opts = {}) => call(`/api/v1/brand-kit${path}`, { token: admin, ...opts });
const post = (path, body, who = {}) => kit(path, { method: 'POST', body, ...who });
const save = (body, who = {}) => kit('', { method: 'PUT', body, ...who });
const ABC = { token: abc, tenant: 'abc' };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const PNG2 = Buffer.concat([PNG, Buffer.from('second')]);
const SPEC = { name: 'Mithas', tagline: 'Ghar jaisa swaad', icon: 'food', shape: 'circle', font: 'poppins', layout: 'side', color: '#7a1f2b', accent: '#c79a3b' };

try {
  // ── Before anything is saved ──
  const first = await kit();
  check('a new kit is filled from the organization’s name and invoice details', first.status === 200 && first.body.saved === false && !!first.body.kit.name && first.body.hasLogo === false && typeof first.body.kit.contact.legalName === 'string', first.body);
  check('without a Claude key the page says AI is off, and asking is refused', first.body.aiOn === false && (await post('/names', { about: 'Home-made sweets' })).body.code === 'AI_OFF' && asked.length === 0, asked.length);
  check('no logo yet: the picture and the portal copy answer “not found”', (await kit('/logo')).status === 404 && (await post('/portal')).status === 404);

  // ── Ideas ──
  await call('/api/v1/ai/settings', { token: admin, method: 'PUT', body: { model: 'claude-opus-5-5', isEnabled: true, monthlyLimit: 500, apiKey: 'sk-ant-test-0000000000000000001234' } });
  check('with a key, AI is on', (await kit()).body.aiOn === true);
  const names = await post('/names', { about: 'Home-made sweets in Pune', word: 'mithai', language: 'hindi', not: ['Sweet Hub'] });
  check('AI names: repeats and empty ones are dropped, tags removed, long taglines cut', names.status === 200 && names.body.ideas.length === 2 && names.body.ideas[0].name === 'Mithas' && !/[<>]/.test(JSON.stringify(names.body)) && names.body.ideas[1].tagline.length === 60, names.body);
  check('Claude is told what the business does and which names were already shown', /Home-made sweets in Pune/.test(JSON.stringify(asked[0].messages)) && /Sweet Hub/.test(JSON.stringify(asked[0].messages)));
  const logos = await post('/logo-ideas', { name: 'Mithas', tagline: '', about: 'sweets' });
  check('AI logos: only choices from our own lists are kept', logos.status === 200 && logos.body.ideas.length === 2 && logos.body.ideas[0].color === '#7a1f2b' && logos.body.ideas[1].icon === 'letters' && !/script/.test(JSON.stringify(logos.body)), logos.body);
  check('names need a few words about the business', (await post('/names', { about: 'x' })).status === 400);

  // ── Saving ──
  check('a kit is saved', (await save({ name: 'Mithas', tagline: 'Ghar jaisa swaad', color: SPEC.color, accent: SPEC.accent, spec: SPEC })).status === 200);
  await save({ cardStyle: 'dark' });
  await save({ contact: { legalName: 'Mithas Foods', address: 'FC Road, Pune', phone: '9822012345', email: 'hi@mithas.example', website: 'mithas.example', gstin: '', regNo: '' } });
  const after = (await kit()).body;
  check('a small change keeps everything else', after.saved && after.kit.cardStyle === 'dark' && after.kit.letterStyle === 'line' && after.kit.color === SPEC.color && after.kit.spec.icon === 'food' && after.kit.contact.website === 'mithas.example', after);
  const bads = [{ spec: { ...SPEC, icon: 'nope' } }, { spec: { ...SPEC, svg: '<svg/>' } }, { color: 'red;background:url(x)' }, { cardStyle: 'toString' }, { name: '' }, { logoKey: 'other/brand/logo' }];
  check('unknown pictures, extra fields, wrong colours and file names are refused', (await Promise.all(bads.map((b) => save(b)))).every((r) => r.status === 400));

  // ── The picture ──
  const svg = await kit('/logo', { method: 'POST', raw: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>') });
  const pdf = await kit('/logo', { method: 'POST', raw: Buffer.from('%PDF-1.4\nx') });
  const big = await kit('/logo', { method: 'POST', raw: Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024 + 1)]) });
  check('SVG, PDF and files over 2 MB are refused', svg.status === 400 && pdf.status === 400 && [400, 413].includes(big.status), [svg.status, pdf.status, big.status]);
  const up = await kit('/logo', { method: 'POST', raw: PNG });
  const file = await kit('/logo');
  check('the drawn logo is saved and read back exactly, as a private file', up.status === 200 && file.buf.equals(PNG) && file.headers.get('content-type')?.startsWith('image/png') && file.headers.get('x-content-type-options') === 'nosniff' && /no-store/.test(file.headers.get('cache-control')), [up.body, file.status]);
  check('the drawing choices stay with a drawn logo', (await kit()).body.kit.spec?.icon === 'food');

  // ── Customer portal ──
  await call('/api/v1/portal/settings', { token: admin, method: 'PUT', body: { isEnabled: true, title: 'Customer Desk', welcome: null, brandColor: '#0A7F5C', supportEmail: null, supportPhone: null, showInvoices: true, showTickets: true, showAccess: true, showDocuments: true, smsTemplateId: null, ticketWorkspaceId: null } });
  const toPortal = await post('/portal');
  const portal = await call('/portal/v1/mycompany/logo');
  check('one tap puts the logo on the customer portal', toPortal.status === 200 && portal.status === 200 && portal.buf.equals(PNG), [toPortal.body, portal.status]);
  await kit('/logo?own=1', { method: 'POST', raw: PNG2 });
  const own = (await kit()).body;
  check('the organization’s own picture takes the place of the drawing', own.kit.spec === null && own.hasLogo && (await kit('/logo')).buf.equals(PNG2), own.kit.spec);
  check('the portal keeps its copy until someone copies again', (await call('/portal/v1/mycompany/logo')).buf.equals(PNG));

  // ── Card ──
  const person = { name: 'Asha Rao', title: 'Founder', phone: '98220 12345', email: 'asha@mithas.example' };
  const qr = await post('/card-qr', person);
  check('the card’s QR code is made', qr.status === 200 && qr.body.svg.startsWith('<svg') && !/<script/i.test(qr.body.svg), qr.body);
  check('a card needs a name', (await post('/card-qr', { ...person, name: ' ' })).status === 400);

  // ── Who may do what ──
  const R = { token: rm };
  const tries = [await kit('', R), await kit('/logo', R), await save({ name: 'X' }, R), await post('/names', { about: 'something' }, R), await kit('/logo', { ...R, method: 'POST', raw: PNG }), await post('/portal', undefined, R), await post('/card-qr', person, R)];
  check('a relationship manager cannot see or change the kit', tries.every((t) => t.status === 403), tries.map((t) => t.status));
  check('nobody can without signing in', (await kit('', { token: undefined })).status === 401);
  const other = await kit('', ABC);
  check('another organization sees only its own kit and no logo of ours', other.status === 200 && other.body.saved === false && !JSON.stringify(other.body).includes('Mithas') && (await kit('/logo', ABC)).status === 404, other.body);
  check('our sign-in does not open another organization’s kit', [401, 403].includes((await kit('', { tenant: 'abc' })).status));
  const log = JSON.stringify((await call('/api/v1/audit-logs?pageSize=100', { token: admin })).body);
  check('changes are in the audit log', log.includes('brand.saved') && log.includes('brand.logo_changed'), log.slice(0, 200));
} catch (e) {
  check('the checks ran to the end', false, String(e?.stack ?? e));
} finally {
  await call('/api/v1/ai/settings', { token: admin, method: 'PUT', body: { model: 'claude-opus-5-5', isEnabled: false, monthlyLimit: 500 } });
  server.close();
}
console.log(failures ? `\n${failures} check(s) failed` : '\nAll brand kit checks passed');
process.exit(failures ? 1 : 0);
