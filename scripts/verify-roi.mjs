// End-to-end checks for slice 5.7 (attribution and source ROI): touches kept on every enquiry (web form, landing
// page referrer, repeat enquiry, added by hand), channel rules, ad spend (manual, CSV with Indian dates, re-import
// replaces, errors, future dates, archive), ROI by channel and campaign with first/last touch, permissions, isolation.
// Usage: npm run verify:roi   (API running, freshly seeded)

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
const login = async (id, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier: id, password: PASSWORD } })).body.accessToken;
const istDay = (o = 0) => new Date(Date.now() + o * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

const admin = await login('admin@mycompany.local');
const manager = await login('manager@mycompany.local');
const rm = await login('arjun');
const abc = await login('admin@abc.local', 'abc');
const me = (await call('/api/v1/auth/me', { token: admin })).body;
const VASTU = Object.fromEntries(me.workspaces.map((w) => [w.name, w.id]))['Vastu Consultation / Audit'];
const M = { token: manager, workspace: VASTU };
const R = { token: rm, workspace: VASTU };
const stamp = Date.now();
let n = 0;
const mob = () => `97${String(stamp).slice(-6)}${String(++n).padStart(2, '0')}`;
const roi = (q = '') => call(`/api/v1/roi?${q}`, M);
const rowOf = (r, ch, camp) => r.body.rows.find((x) => x.channel === ch && (camp === undefined || (x.campaign ?? '').toLowerCase() === camp));

try {
  // Setup: a web form, billing profile, open stages without required fields.
  const form = (await call('/api/v1/forms', { ...M, method: 'POST', body: { name: `ROI form ${stamp}`, title: 'Enquire', source: 'website_form', fields: [{ target: 'name', label: 'Name', required: true }, { target: 'mobile', label: 'Mobile', required: true }, { target: 'cf:property_type', label: 'Property', required: true }] } })).body;
  await call('/api/v1/billing-profile', { ...M, method: 'PUT', body: { legalName: 'Batraa Vastu Pvt Ltd', gstin: '27AAPFU0939F1ZV', stateCode: '27', address: '12 MG Road, Pune', invoicePrefix: 'RO' } });
  const settings = (await call(`/api/v1/workspaces/${VASTU}/settings`, { token: admin, workspace: VASTU })).body;
  const pipe = settings.pipelines[0];
  await call(`/api/v1/pipelines/${pipe.id}/stages`, { token: admin, workspace: VASTU, method: 'PUT', body: { stages: pipe.stages.map((s) => ({ id: s.id, name: s.name, isWon: s.isWon, isLost: s.isLost, color: s.color, slaDays: s.slaDays, requiredFieldKeys: [], setStatus: s.setStatus, followUpDays: s.followUpDays, winProbability: s.winProbability })) } });
  const won = pipe.stages.find((s) => s.isWon).id;
  const before = (await roi()).body;
  const enquire = (name, mobile, extra) => call(`/public/forms/mycompany/${form.slug}`, { tenant: null, method: 'POST', body: { name, mobile, 'cf:property_type': 'Home', ...extra } });
  const find = async (m) => (await call(`/api/v1/leads?q=${m}`, M)).body[0];

  // ── Touches ──
  const fb = [mob(), mob(), mob()];
  for (const [i, m] of fb.entries()) await enquire(`FB Lead ${i}`, m, { utm_source: 'facebook', utm_medium: 'paid', utm_campaign: 'Diwali', utm_content: 'Video 1', fbclid: `fb${i}` });
  const gg = [mob(), mob()];
  for (const [i, m] of gg.entries()) await enquire(`Google Lead ${i}`, m, { gclid: `g${i}`, utm_campaign: 'Search Brand' });
  const seo = mob();
  await enquire('Search Visitor', seo, { referrer: 'https://www.google.co.in/', landing_page: 'http://x/lp/a' });
  const manual = (await call('/api/v1/leads', { ...M, method: 'POST', body: { name: 'Walk In Person', mobile: mob(), source: 'walk_in', customFields: { property_type: 'Home' } } })).body;
  await enquire('FB Lead 0', fb[0], { gclid: 'g-repeat', utm_campaign: 'Search Brand' }); // repeat enquiry from Google
  const fb0 = await find(fb[0]);
  const t0 = (await call(`/api/v1/leads/${fb0.id}/touches`, M)).body;
  check('touches: the first enquiry (Facebook, with campaign and ad) and the repeat (Google) are both kept', t0.touches.length === 2 && t0.first.channel === 'facebook' && t0.first.utmCampaign === 'Diwali' && t0.first.utmContent === 'Video 1' && t0.first.fbclid === 'fb0' && t0.last.channel === 'google' && t0.last.kind === 'repeat' && t0.last.gclid === 'g-repeat', t0);
  const tSeo = (await call(`/api/v1/leads/${(await find(seo)).id}/touches`, M)).body;
  const tMan = (await call(`/api/v1/leads/${manual.id}/touches`, M)).body;
  check('touches: a Google search visit counts as search (free); a lead added by hand counts as walk-in', tSeo.first?.channel === 'seo' && tSeo.first.referrer?.includes('google') && tSeo.first.landingPage === 'http://x/lp/a' && tMan.first?.channel === 'walk_in' && tMan.first.via === 'added by hand', [tSeo.first, tMan.first]);

  // Sales and money received
  const sell = async (leadId, paise) => {
    await call(`/api/v1/leads/${leadId}/stage`, { ...M, method: 'PATCH', body: { stageId: won } });
    const d = (await call('/api/v1/invoices', { ...M, method: 'POST', body: { leadId, items: [{ description: 'Audit', qty: 1, unitPaise: paise, gstBp: 0 }], placeOfSupply: '27' } })).body;
    await call(`/api/v1/invoices/${d.id}/issue`, { ...M, method: 'POST', body: {} });
    await call(`/api/v1/invoices/${d.id}/payments`, { ...M, method: 'POST', body: { amountPaise: paise, mode: 'upi' } });
  };
  await sell((await find(fb[1])).id, 3_000_000);
  await sell((await find(gg[0])).id, 1_000_000);

  // ── Ad spend ──
  const rmSpend = await call('/api/v1/ad-spend', { ...R, method: 'POST', body: { day: istDay(), channel: 'facebook', amountPaise: 100 } });
  const future = await call('/api/v1/ad-spend', { ...M, method: 'POST', body: { day: istDay(2), channel: 'facebook', amountPaise: 100 } });
  const add = await call('/api/v1/ad-spend', { ...M, method: 'POST', body: { day: istDay(), channel: 'Instagram', campaign: 'Diwali', amountPaise: 1_000_000, clicks: 400 } });
  check('spend: marketing managers enter spend; future days refused; Instagram is counted as Facebook', rmSpend.status === 403 && future.body.code === 'FUTURE_DAY' && add.status === 201 && add.body.channel === 'facebook', [rmSpend.status, future.body, add.body?.channel]);
  const [y, m, d] = istDay().split('-');
  const csv = [{ Date: `${d}/${m}/${y}`, Channel: 'Google', Campaign: 'Search Brand', Amount: '₹3,000', Clicks: '120' }, { Date: istDay(), Channel: 'google ads', Campaign: 'Search Brand', Amount: '2000' }];
  const badCsv = await call('/api/v1/ad-spend/import', { ...M, method: 'POST', body: { rows: [{ Date: 'soon', Channel: '', Amount: 'x' }] } });
  const dry = await call('/api/v1/ad-spend/import', { ...M, method: 'POST', body: { rows: csv, dryRun: true } });
  const imp1 = await call('/api/v1/ad-spend/import', { ...M, method: 'POST', body: { rows: [csv[0]] } });
  const imp2 = await call('/api/v1/ad-spend/import', { ...M, method: 'POST', body: { rows: [{ ...csv[0], Amount: '5,000' }] } });
  check('CSV: problems are listed by line; a check run saves nothing; importing the same line again replaces it', badCsv.body.ok === false && badCsv.body.errors[0].line === 2 && dry.body.ok && dry.body.totalPaise === 500_000 && imp1.body.added === 1 && imp2.body.updated === 1 && imp2.body.added === 0, [badCsv.body, dry.body, imp1.body, imp2.body]);
  const list = (await call('/api/v1/ad-spend', M)).body;
  check('spend list: the month’s lines with the total (₹10,000 + ₹5,000)', list.rows.length === 2 && list.totalPaise === 1_500_000, list);

  // ── ROI ──
  const r1 = await roi();
  const b0 = (ch) => before.rows.find((x) => x.channel === ch) ?? { leads: 0, won: 0, revenuePaise: 0 };
  const f1 = rowOf(r1, 'facebook'), g1 = rowOf(r1, 'google');
  const fbBase = b0('facebook'), ggBase = b0('google');
  check('ROI (first touch, by channel): Facebook +3 leads, +1 sale, ₹30,000 received for ₹10,000 → ROI 200%', f1.leads - fbBase.leads === 3 && f1.won - fbBase.won === 1 && f1.revenuePaise - fbBase.revenuePaise === 3_000_000 && f1.spendPaise === 1_000_000 && f1.cplPaise === Math.round(1_000_000 / f1.leads) && f1.roi === Math.round(((f1.revenuePaise - 1_000_000) / 1_000_000) * 1000) / 10, [f1, fbBase]);
  check('ROI: Google +2 leads, +1 sale, ₹10,000 received for ₹5,000; search and walk-in counted without spend', g1.leads - ggBase.leads === 2 && g1.won - ggBase.won === 1 && g1.revenuePaise - ggBase.revenuePaise === 1_000_000 && rowOf(r1, 'seo')?.leads >= 1 && rowOf(r1, 'walk_in')?.leads >= 1 && rowOf(r1, 'seo').roi === null, [g1, rowOf(r1, 'seo')]);
  check('ROI totals add up', r1.body.totals.spendPaise === before.totals.spendPaise + 1_500_000 && r1.body.totals.leads === before.totals.leads + 7 && r1.body.totals.won === before.totals.won + 2, r1.body.totals);
  const r2 = await roi('model=last');
  check('last touch: the lead that came back through Google moves from Facebook to Google', rowOf(r2, 'facebook').leads === f1.leads - 1 && rowOf(r2, 'google').leads === g1.leads + 1, [rowOf(r2, 'facebook').leads, rowOf(r2, 'google').leads]);
  const r3 = await roi('groupBy=campaign');
  const dw = rowOf(r3, 'facebook', 'diwali'), sb = rowOf(r3, 'google', 'search brand');
  check('by campaign: spend matched to leads of the same campaign', dw?.leads === 3 && dw.spendPaise === 1_000_000 && sb?.leads === 2 && sb.spendPaise === 500_000, [dw, sb]);
  const old = await roi(`from=${istDay(-400)}&to=${istDay(-370)}`);
  check('a period with nothing shows nothing', old.status === 200 && old.body.rows.every((x) => !x.leads || x.spendPaise === 0) && old.body.totals.spendPaise === 0, old.body.totals);
  await call(`/api/v1/ad-spend/${add.body.id}/archive`, { ...M, method: 'POST' });
  const r4 = await roi();
  check('archived spend stops counting (and is kept)', rowOf(r4, 'facebook').spendPaise === 0 && rowOf(r4, 'facebook').roi === null, rowOf(r4, 'facebook'));

  // ── Permissions, isolation, audit ──
  const rmRoi = await call('/api/v1/roi', R);
  const abcRoi = await call('/api/v1/roi', { token: abc, tenant: 'abc' });
  check('permissions and isolation: salespeople cannot see ROI; another organization sees none of this', rmRoi.status === 403 && (abcRoi.status !== 200 || !abcRoi.body.rows.some((x) => x.spendPaise === 500_000)), [rmRoi.status, abcRoi.status]);
  const audit = JSON.stringify((await call('/api/v1/audit-logs', { token: admin })).body);
  check('audit: spend added, imported and archived are logged', ['ad_spend.added', 'ad_spend.imported', 'ad_spend.archived'].every((x) => audit.includes(x)));
} catch (err) {
  console.error(err);
  failures++;
}
console.log(failures ? `\n${failures} check(s) failed` : '\nAll ROI checks passed');
process.exit(failures ? 1 : 0);
