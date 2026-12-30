// End-to-end checks for slice 8.1: start a business. Registrations from the business details, the document locker
// (file types, encryption at rest, numbers masked), filing dates, reminders, who may see it, and other organizations.
// Usage: yarn verify:business   (API running, fresh seed)

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 500)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body, raw } = {}) {
  const h = { 'Content-Type': raw ? 'application/octet-stream' : 'application/json', 'X-Tenant': tenant };
  if (token) h.Authorization = `Bearer ${token}`;
  if (workspace) h['X-Workspace'] = workspace;
  const res = await fetch(API + path, { method, headers: h, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  const buf = Buffer.from(await res.arrayBuffer());
  let json; try { json = JSON.parse(buf.toString()); } catch { json = buf.toString(); }
  return { status: res.status, body: json, buf, headers: res.headers };
}
const login = async (identifier, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier, password: PASSWORD } })).body.accessToken;
const admin = await login('admin@mycompany.local');
const manager = await login('manager@mycompany.local');
const rm = await login('arjun');
const abc = await login('admin@abc.local', 'abc');
const B = '/api/v1/business';
const go = (path, method, body) => call(B + path, { token: admin, method, body });
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const dayOff = (n) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const profile = { entity: 'private_limited', stateCode: '27', supply: 'goods', turnoverLakh: 60, employees: 12, interstate: true, marketplace: false, food: true, importExport: false, premises: true, gstScheme: 'monthly', deductsTds: true, taxAudit: false, startedOn: null };
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from('UBOS-LOCKER-TEST-CONTENT')]);
const upload = (q, raw, token = admin, tenant = 'mycompany') => call(`${B}/documents?${new URLSearchParams(q)}`, { token, tenant, method: 'POST', raw });

try {
  // ── Who may see it ──
  check('without sign-in nothing is shown', (await call(B)).status === 401);
  for (const [who, t] of [['a salesperson', rm], ['a business-line manager', manager]]) {
    check(`${who} cannot open it`, (await call(B, { token: t })).status === 403 && (await call(`${B}/documents`, { token: t })).status === 403 && (await call(`${B}/dates`, { token: t })).status === 403);
    check(`${who} cannot add papers`, (await upload({ docType: 'pan', title: 'PAN', fileName: 'a.pdf' }, PDF, t)).status === 403);
  }

  // ── Business details and registrations ──
  check('it starts empty', (await go('')).body.profile === null);
  check('a step cannot be ticked before the details are filled', (await go('/steps/pan', 'PUT', { state: 'done' })).status === 404);
  check('an unknown state is refused', (await go('/profile', 'PUT', { ...profile, stateCode: '99' })).status === 400);
  check('an impossible start date is refused', (await go('/profile', 'PUT', { ...profile, startedOn: '2026-02-30' })).status === 400);
  check('extra fields are refused', (await go('/profile', 'PUT', { ...profile, tenantId: 'x' })).status === 400);
  check('the details are saved', (await go('/profile', 'PUT', profile)).status === 200);
  const o = (await go('')).body;
  const step = (k) => o.steps.find((s) => s.key === k);
  check('the list follows the details: company, GST, FSSAI, ESI, shop act', ['incorporation', 'commencement', 'fssai', 'esi', 'shop_act'].every((k) => step(k)?.level === 'must') && step('gst').level === 'must' && !step('epf') && !step('iec'), o.steps.map((s) => s.key));
  check('a step is marked done and counts', (await go('/steps/pan', 'PUT', { state: 'done', note: 'From SPICe+' })).status === 200);
  const o2 = (await go('')).body;
  check('progress counts compulsory steps', o2.progress.done === 1 && o2.progress.total === o2.steps.filter((s) => s.level === 'must').length && o2.steps.find((s) => s.key === 'pan').note === 'From SPICe+', o2.progress);
  check('a step that is not on this list is refused', (await go('/steps/iec', 'PUT', { state: 'done' })).status === 404);

  // ── Document locker ──
  check('a web page named .pdf is refused', (await upload({ docType: 'gst', title: 'GST', fileName: 'gst.pdf' }, Buffer.from('<html><script>alert(1)</script>'))).body.code === 'UNSUPPORTED_FILE');
  check('a program is refused', (await upload({ docType: 'gst', title: 'GST', fileName: 'gst.exe' }, Buffer.from('MZ'))).body.code === 'UNSUPPORTED_FILE');
  check('an empty file is refused', (await upload({ docType: 'gst', title: 'GST', fileName: 'gst.pdf' }, Buffer.alloc(0))).status === 400);
  const big = await upload({ docType: 'gst', title: 'GST', fileName: 'gst.pdf' }, Buffer.concat([PDF, Buffer.alloc(10 * 1024 * 1024)]));
  check('a file over 10 MB is refused with a clear message', big.body.code === 'FILE_TOO_LARGE', big.body);
  const added = await upload({ docType: 'fssai', title: 'FSSAI licence', fileName: '../../etc/fssai lic.pdf' }, PDF);
  check('a PDF is added', added.status === 201 && !!added.body.id, added.body);
  const id = added.body.id;
  check('its number and expiry are saved', (await go(`/documents/${id}`, 'PUT', { docType: 'fssai', title: 'FSSAI licence', number: '11223344556677', expiresOn: dayOff(5) })).status === 200);
  const listed = await go('/documents');
  const d = listed.body[0];
  check('the list shows the last 4 digits only, never the number or where the file is kept', d.numberLast4 === '6677' && d.daysLeft === 5 && !/11223344556677|fileKey|numberEnc/.test(JSON.stringify(listed.body)), d);
  check('the file name is made safe', !/[/]|\.\./.test(d.fileName) && d.fileName.endsWith('.pdf'), d.fileName);
  check('the full number opens on request', (await go(`/documents/${id}/number`)).body.number === '11223344556677');
  const f = await go(`/documents/${id}/file`);
  check('the file comes back unchanged, as a download that cannot run', f.buf.equals(PDF) && f.headers.get('content-disposition').startsWith('attachment') && f.headers.get('x-content-type-options') === 'nosniff' && /no-store/.test(f.headers.get('cache-control')));
  check('changing the title keeps the number', (await go(`/documents/${id}`, 'PUT', { docType: 'fssai', title: 'FSSAI' })).status === 200 && (await go(`/documents/${id}/number`)).body.number === '11223344556677' && (await go('/documents')).body[0].expiresOn === dayOff(5));
  const PDF2 = Buffer.from('%PDF-1.7 renewed');
  const rep = await call(`${B}/documents/${id}/file?fileName=new.pdf`, { token: admin, method: 'POST', raw: PDF2 });
  check('a renewed file replaces the old one', rep.status === 200 && (await go(`/documents/${id}/file`)).buf.equals(PDF2), rep.body);
  for (const [p, m, b] of [[`/documents/${id}/file`, 'GET'], [`/documents/${id}/number`, 'GET'], [`/documents/${id}`, 'PUT', { docType: 'pan', title: 'Mine now' }], [`/documents/${id}`, 'DELETE']]) {
    check(`another organization cannot reach it (${m} ${p.replace(id, ':id')})`, (await call(B + p, { tenant: 'abc', token: abc, method: m, body: b })).status === 404);
  }
  check('another organization sees none of it', (await call(`${B}/documents`, { tenant: 'abc', token: abc })).body.length === 0 && (await call(B, { tenant: 'abc', token: abc })).body.profile === null);

  // ── Filing dates ──
  const dates = (await go('/dates')).body;
  const legal = dates.dates.filter((x) => x.kind !== 'own');
  check('GST, TDS and ESI dates are listed', ['gstr1', 'gstr3b', 'tds_pay', 'esi'].every((k) => legal.some((x) => x.key.startsWith(`${k}:`))), legal.map((x) => x.key));
  check('dates from before today are not shown as missed', legal.every((x) => x.daysLeft >= 0));
  const g = legal.find((x) => x.key.startsWith('gstr3b:'));
  check('GSTR-3B is on the 20th', g.dueOn.endsWith('-20'), g);
  check('filing cannot be dated in the future', (await go('/filings', 'POST', { key: g.key, doneOn: dayOff(1) })).body.code === 'FUTURE_DATE');
  check('a made-up date cannot be marked', (await go('/filings', 'POST', { key: 'gstr3b:1999-01', doneOn: today })).status === 404);
  check('a date is marked as filed', (await go('/filings', 'POST', { key: g.key, doneOn: today, reference: 'ARN-1' })).status === 200);
  check('…and shows when and the reference', (await go('/dates')).body.dates.find((x) => x.key === g.key).done?.reference === 'ARN-1');
  check('…and can be undone', (await go('/filings/undo', 'POST', { key: g.key })).status === 200 && !(await go('/dates')).body.dates.find((x) => x.key === g.key).done);
  const own = await go('/dates', 'POST', { title: 'Shop rent', firstOn: today, repeat: 'monthly' });
  const late = await go('/dates', 'POST', { title: 'Fire licence', firstOn: dayOff(-2) });
  const far = await go('/dates', 'POST', { title: 'Far away', firstOn: dayOff(30) });
  const mine = (await go('/dates')).body.dates.filter((x) => x.kind === 'own');
  check('own dates repeat, and a missed one shows', mine.filter((x) => x.title === 'Shop rent').length >= 4 && mine.find((x) => x.title === 'Fire licence').daysLeft === -2, mine.map((x) => [x.title, x.dueOn]));
  check('another organization cannot remove an own date', (await call(`${B}/dates/${own.body.id}`, { tenant: 'abc', token: abc, method: 'DELETE' })).status === 404);

  // ── Reminders ──
  const line = (await call('/api/v1/auth/me', { token: rm })).body.workspaces[0].id;
  const bell = async (t) => { const r = (await call('/api/v1/notifications', { token: t, workspace: line })).body; return (r.items ?? r.rows ?? r).map((n) => n.title); };
  const runNow = () => call('/api/v1/automation/run-now', { token: admin, method: 'POST' });
  const ran = await runNow();
  check('the reminder job runs', ran.status < 300, ran);
  const titles = await bell(admin);
  // The API's own timer may have written the licence's reminder before its title was changed above: both titles are right.
  check('the admin is reminded of what is due today, missed, and expiring', [/^Shop rent is due today/, /^Fire licence was due on/, /^FSSAI( licence)? expires on/].every((x) => titles.some((t) => x.test(t))), titles);
  check('nothing about dates that are far away', !titles.some((t) => t.includes('Far away')));
  check('people without the permission are not told', !(await bell(rm)).some((t) => /Shop rent|FSSAI/.test(t)));
  await runNow();
  check('the same reminder is not sent twice', (await bell(admin)).filter((t) => t.startsWith('Shop rent')).length === 1);
  check('own dates are removed', (await Promise.all([own, late, far].map((x) => go(`/dates/${x.body.id}`, 'DELETE')))).every((r) => r.status === 200) && !(await go('/dates')).body.own.length);

  check('a paper is removed', (await go(`/documents/${id}`, 'DELETE')).status === 200 && (await go(`/documents/${id}/file`)).status === 404);
  const audit = (await call('/api/v1/audit-logs?limit=200', { token: admin })).body;
  const rows = audit.items ?? audit.rows ?? audit;
  const acts = new Set(rows.map((x) => x.action));
  check('every change, and opening a paper or its number, is audited', ['business.profile_saved', 'business.step_changed', 'business.document_added', 'business.document_opened', 'business.document_number_seen', 'business.document_replaced', 'business.document_removed', 'business.filed', 'business.filing_undone', 'business.date_added'].every((a) => acts.has(a)), [...acts].filter((a) => a.startsWith('business')));
  check('the number itself is never in the audit log', !JSON.stringify(rows).includes('11223344556677'));
} catch (e) {
  console.error(e);
  failures++;
}
console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll start-a-business checks passed');
process.exit(failures ? 1 : 0);
