// End-to-end checks for slice 6.4 (website visitor tracking and company enrichment): tracking sites, the script,
// page views (domain and origin checks, clean addresses, visits), linking a visitor to the lead made by a form or a
// chat, the lead's website journey, "back on the website" alerts, reports, isolation; company from a business email,
// GSTIN checks and the GST lookup (a stand-in provider on :4598).
// Usage: npm run verify:tracking   (API running with TRACK_VISIT_GAP_MS=3000, GST_LOOKUP_URL=http://localhost:4598/gstin, GST_LOOKUP_KEY=test-gst-key)
import http from 'node:http';

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 500)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body, headers = {}, text } = {}) {
  const h = { ...(text === undefined ? { 'Content-Type': 'application/json' } : { 'Content-Type': 'text/plain;charset=UTF-8' }), ...headers };
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  if (workspace) h['X-Workspace'] = workspace;
  const res = await fetch(API + path, { method, headers: h, body: text !== undefined ? text : body === undefined ? undefined : JSON.stringify(body) });
  const raw = await res.text();
  let json; try { json = JSON.parse(raw); } catch { json = raw; }
  return { status: res.status, body: json, headers: res.headers };
}
const login = async (id, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier: id, password: PASSWORD } })).body.accessToken;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Stand-in GST lookup provider: GST portal style answers; 27AAPFU0939F1ZV is known, anything else is not found.
const lookups = [];
const gst = http.createServer((req, res) => {
  lookups.push({ url: req.url, auth: req.headers.authorization });
  const id = decodeURIComponent(req.url.split('/').pop());
  if (req.headers.authorization !== 'Bearer test-gst-key' || id !== '27AAPFU0939F1ZV') { res.writeHead(404, { 'Content-Type': 'application/json' }); return res.end('{"error":"not found"}'); }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ data: { gstin: id, lgnm: 'SHARMA TRADING COMPANY LLP', tradeNam: 'SHARMA TRADERS', sts: 'Active', pradr: { adr: '12, MG Road, Pune, Maharashtra, 411001' } } }));
});
await new Promise((r) => gst.listen(4598, r));

const admin = await login('admin@mycompany.local');
const manager = await login('manager@mycompany.local');
const rm = await login('arjun');
const auditor = await login('auditor@mycompany.local');
const abc = await login('admin@abc.local', 'abc');
const me = (await call('/api/v1/auth/me', { token: admin })).body;
const ws = Object.fromEntries(me.workspaces.map((w) => [w.name, w.id]));
const VASTU = ws['Vastu Consultation / Audit'];
const M = { token: manager, workspace: VASTU };
const stamp = String(Date.now()).slice(-6);
const DOMAIN = `acme${stamp}.in`;
const findLead = async (q) => { const b = (await call(`/api/v1/leads?q=${q}`, M)).body; return (b.items ?? b)[0]; };
const vid = (n) => `test-visitor-${stamp}-${n}-0000`;

try {
  // ── Sites ──
  check('sites: a salesperson cannot set up tracking', (await call('/api/v1/tracking/sites', { token: rm, workspace: VASTU })).status === 403);
  const bad = await call('/api/v1/tracking/sites', { ...M, method: 'POST', body: { name: 'Bad', domains: ['not a domain'] } });
  check('sites: a wrong website address is refused', bad.status === 400, bad.body);
  const made = await call('/api/v1/tracking/sites', { ...M, method: 'POST', body: { name: `Main site ${stamp}`, domains: [`https://www.${DOMAIN}/home`] } });
  check('sites: a manager adds a website', made.status === 201 && !!made.body.id, made.body);
  const site = (await call('/api/v1/tracking/sites', M)).body.find((s) => s.id === made.body.id);
  check('sites: the address is stored as a plain domain', site?.domains?.[0] === DOMAIN, site);
  const key = /\/public\/track\/mycompany\/([^/]+)\/t\.js/.exec(site?.snippet ?? '')?.[1];
  check('sites: the snippet has the script address', !!key, site?.snippet);
  check('sites: another organization does not see it', !(await call('/api/v1/tracking/sites', { tenant: 'abc', token: abc, workspace: VASTU })).body?.some?.((s) => s.id === made.body.id));

  // ── Script ──
  const js = await call(`/public/track/mycompany/${key}/t.js`, { tenant: null });
  check('script: loads as JavaScript', js.status === 200 && js.headers.get('content-type').includes('javascript') && String(js.body).includes(`/public/track/mycompany/${key}/pv`));
  check('script: other websites may load it (cross-origin resource policy)', js.headers.get('cross-origin-resource-policy') === 'cross-origin');
  check('script: passes the visitor id to UBOS forms and chat', String(js.body).includes("'/f/'") && String(js.body).includes("'/chat/'") && String(js.body).includes('_vid'));
  check('script: a wrong key gives nothing to run', String((await call(`/public/track/mycompany/nope/t.js`, { tenant: null })).body).includes('switched off'));
  check('script: the API itself stays same-site', (await call('/api/v1/auth/me', { token: admin })).headers.get('cross-origin-resource-policy') === 'same-site');

  // ── Page views ──
  const PV = `/public/track/mycompany/${key}/pv`;
  const pv = (v, url, { origin = `https://www.${DOMAIN}`, ref = '', title = 'Page', tenantPath = PV, json = false } = {}) =>
    call(tenantPath, { tenant: null, method: 'POST', headers: origin ? { Origin: origin } : {}, ...(json ? { body: { vid: v, url, title, ref } } : { text: JSON.stringify({ vid: v, url, title, ref }) }) });
  const r1 = await pv(vid(1), `https://www.${DOMAIN}/pricing?utm_source=google&utm_campaign=vastu_dec&email=x@y.com#plans`, { ref: 'https://www.google.com/search?q=vastu+consultant', title: 'Pricing' });
  check('page view: accepted with 204', r1.status === 204, r1);
  await pv(vid(1), `https://shop.${DOMAIN}/offices`, { origin: `https://shop.${DOMAIN}`, ref: `https://www.${DOMAIN}/pricing`, title: 'Offices' });
  await pv(vid(1), `https://${DOMAIN}/contact`, { origin: `https://${DOMAIN}`, title: 'Contact', json: true });
  const foreign = await pv(vid(1), `https://www.${DOMAIN}/x`, { origin: 'https://evil.example' });
  await pv(vid(1), 'https://evil.example/page', { origin: 'https://evil.example' });
  await pv(vid(1), `https://${DOMAIN}.evil.example/page`, { origin: `https://${DOMAIN}.evil.example` });
  await pv('short', `https://${DOMAIN}/x`);
  const junk = await call(PV, { tenant: null, method: 'POST', text: 'not json' });
  check('page view: junk and foreign page views still answer quietly', foreign.status === 204 && junk.status === 204, [foreign.status, junk.status]);
  let list = (await call(`/api/v1/tracking/visitors?siteId=${made.body.id}`, M)).body;
  let v1 = list.find((v) => v.firstSeenAt && v.pageviews >= 1);
  check('page view: one visitor with 3 pages (foreign, look-alike and bad ids dropped)', list.length === 1 && v1.pageviews === 3 && v1.visits === 1, list);
  check('page view: first referrer and campaign tags kept', v1?.firstReferrer === 'www.google.com' && v1?.attribution?.utm_source === 'google' && v1?.attribution?.utm_campaign === 'vastu_dec', v1);
  const detail = (await call(`/api/v1/tracking/visitors/${v1.id}`, M)).body;
  check('page view: addresses lose personal query values and fragments', detail.pages?.[0]?.url === `https://www.${DOMAIN}/pricing?utm_source=google&utm_campaign=vastu_dec`, detail.pages?.[0]);
  check('page view: inside-site referrers are not counted as sources', detail.pages?.[1]?.referrer === null, detail.pages?.[1]);
  check('page view: the visitor list needs marketing rights', (await call(`/api/v1/tracking/visitors`, { token: rm, workspace: VASTU })).status === 403);
  const abcPv = await pv(vid(9), `https://www.${DOMAIN}/x`, { tenantPath: `/public/track/abc/${key}/pv` });
  check('page view: the key does not work under another organization', abcPv.status === 204 && (await call(`/api/v1/tracking/visitors?siteId=${made.body.id}`, M)).body.length === 1);

  // ── Form: the visitor becomes a lead ──
  const form = (await call('/api/v1/forms', { ...M, method: 'POST', body: { name: `Track form ${stamp}`, title: 'Contact us', source: 'website', fields: [{ target: 'name', label: 'Name', required: true }, { target: 'mobile', label: 'Mobile', required: true }, { target: 'email', label: 'Email', required: false }] } })).body;
  const mobile1 = `97${stamp}11`;
  const sub = await call(`/public/forms/mycompany/${form.slug}`, { tenant: null, method: 'POST', body: { name: `Visitor One ${stamp}`, mobile: mobile1, email: `ravi@sharma-traders${stamp}.co.in`, _vid: vid(1) } });
  check('form: the enquiry is accepted', sub.status === 200 && sub.body.ok, sub.body);
  const leads = (await call(`/api/v1/leads?q=${mobile1}`, M)).body;
  const lead = (leads.items ?? leads)[0];
  check('form: the lead exists', !!lead?.id, leads);
  const j = (await call(`/api/v1/tracking/lead/${lead.id}`, M)).body;
  check('journey: the lead shows the pages seen before the enquiry', j.summary?.pageviews === 3 && j.summary?.beforeEnquiry === 3 && j.pages?.length === 3, j);
  check('journey: and where the person first came from', j.summary?.firstReferrer === 'www.google.com' && j.summary?.attribution?.utm_campaign === 'vastu_dec', j.summary);
  const full = (await call(`/api/v1/leads/${lead.id}`, M)).body;
  const acts = full.activities ?? full.timeline ?? [];
  check('journey: the lead timeline says so', JSON.stringify(acts).includes('Website visitor before this enquiry'), acts.slice?.(0, 3));
  list = (await call(`/api/v1/tracking/visitors?known=1&siteId=${made.body.id}`, M)).body;
  check('visitors: the known visitor shows the customer', list.length === 1 && list[0].customer?.name === `Visitor One ${stamp}` && list[0].leadId === lead.id, list);
  check('visitors: unknown filter is empty now', (await call(`/api/v1/tracking/visitors?known=0&siteId=${made.body.id}`, M)).body.length === 0);
  check('journey: another organization cannot see it', [403, 404].includes((await call(`/api/v1/tracking/lead/${lead.id}`, { tenant: 'abc', token: abc, workspace: VASTU })).status));

  // ── Company from email ──
  const cust = (await call(`/api/v1/customers/${lead.customerId ?? full.customer?.id ?? full.customerId}`, M)).body;
  check('company: guessed from the business email', cust.company === `Sharma Traders${stamp}` && cust.companyDomain === `sharma-traders${stamp}.co.in`, { company: cust.company, domain: cust.companyDomain });

  // ── Coming back ──
  await wait(3500);
  await pv(vid(1), `https://www.${DOMAIN}/pricing`, { title: 'Pricing again' });
  await pv(vid(1), `https://www.${DOMAIN}/faq`, { title: 'FAQ' });
  const after = (await call(`/api/v1/tracking/lead/${lead.id}`, M)).body;
  check('return: a new visit after the quiet gap', after.summary?.visits === 2 && after.summary?.pageviews === 5 && after.pages.at(-1).visitNo === 2, after.summary);
  const full2 = (await call(`/api/v1/leads/${lead.id}`, M)).body;
  check('return: the lead timeline notes the return once', (JSON.stringify(full2.activities ?? full2.timeline ?? []).match(/Back on the website/g) ?? []).length === 1);
  const owner = full2.owner?.id ?? full2.ownerId;
  const ownerTok = owner === me.user?.id ? admin : null;
  const notes = [];
  for (const t of [admin, manager, rm]) notes.push(...((await call('/api/v1/notifications', { token: t, workspace: VASTU })).body.items ?? []));
  check('return: the lead owner is told the person is on the website again', notes.some((n) => n.title === `Visitor One ${stamp} is on your website again`), { owner, ownerTok: !!ownerTok });

  // ── Chat: another visitor ──
  const w = (await call('/api/v1/chat-widgets', { ...M, method: 'POST', body: { name: `Track chat ${stamp}`, greeting: 'Hi!' } })).body;
  check('chat: the chat button script may be loaded by websites', (await call(`/public/chat/mycompany/${w.publicKey}/widget.js`, { tenant: null })).headers.get('cross-origin-resource-policy') === 'cross-origin');
  await pv(vid(2), `https://www.${DOMAIN}/?gclid=abc123`, { ref: 'https://www.bing.com/', title: 'Home' });
  const mobile2 = `96${stamp}22`;
  const ch = await call(`/public/chat/mycompany/${w.publicKey}/start`, { tenant: null, method: 'POST', body: { name: `Chat Person ${stamp}`, mobile: mobile2, email: `cp${stamp}@gmail.com`, message: 'Hello', _vid: vid(2) } });
  check('chat: started', !!ch.body.token, ch.body);
  const lead2 = await findLead(mobile2);
  const j2 = (await call(`/api/v1/tracking/lead/${lead2?.id}`, M)).body;
  check('chat: the chat lead gets the visitor\'s pages', j2.summary?.pageviews === 1 && j2.summary?.attribution?.gclid === 'abc123', j2);
  const c2 = (await call(`/api/v1/customers/${lead2.customerId ?? (await call(`/api/v1/leads/${lead2.id}`, M)).body.customer?.id}`, M)).body;
  check('company: free email gives no company', !c2.company && !c2.companyDomain, c2.company);

  // ── A visitor stays with its first lead ──
  const mobile3 = `95${stamp}33`;
  await call(`/public/forms/mycompany/${form.slug}`, { tenant: null, method: 'POST', body: { name: `Someone Else ${stamp}`, mobile: mobile3, _vid: vid(1) } });
  const lead3 = await findLead(mobile3);
  check('link: a visitor already linked stays with the first lead', (await call(`/api/v1/tracking/lead/${lead3?.id}`, M)).body.summary === null && (await call(`/api/v1/tracking/lead/${lead.id}`, M)).body.summary?.pageviews === 5);

  // ── Report ──
  const rep = (await call(`/api/v1/tracking/sites/${made.body.id}/report?days=7`, M)).body;
  check('report: visitors, known and conversion', rep.visitors === 2 && rep.known === 2 && rep.conversionPct === 100 && rep.pageviews === 6, rep);
  check('report: top pages and sources', rep.topPages?.[0]?.url === `https://www.${DOMAIN}/pricing` && rep.topPages[0].views === 2 && rep.referrers?.some((x) => x.referrer === 'www.google.com'), rep);
  check('report: other business lines cannot open it', (await call(`/api/v1/tracking/sites/${made.body.id}/report`, { token: admin, workspace: ws['Logo Designing'] })).status === 404);

  // ── Switched off ──
  await call(`/api/v1/tracking/sites/${made.body.id}`, { ...M, method: 'PATCH', body: { isActive: false } });
  await pv(vid(3), `https://www.${DOMAIN}/x`);
  check('off: a switched-off site records nothing', (await call(`/api/v1/tracking/visitors?siteId=${made.body.id}`, M)).body.length === 2);
  check('off: and its script does nothing', String((await call(`/public/track/mycompany/${key}/t.js`, { tenant: null })).body).includes('switched off'));
  const upd = await call(`/api/v1/tracking/sites/${made.body.id}`, { ...M, method: 'PATCH', body: { isActive: true, domains: [DOMAIN, 'localhost'] } });
  check('sites: domains can be changed (localhost for testing)', upd.status === 200);

  // ── GSTIN and lookup ──
  const cid = cust.id;
  const badG = await call(`/api/v1/customers/${cid}`, { ...M, method: 'PATCH', body: { gstin: '27AAPFU0939F1ZX' } });
  check('gstin: a wrong check digit is refused', badG.status === 400, badG.body);
  const okG = await call(`/api/v1/customers/${cid}`, { ...M, method: 'PATCH', body: { gstin: '27aapfu0939f1zv' } });
  const cg = (await call(`/api/v1/customers/${cid}`, M)).body;
  check('gstin: saved upper case with its state', okG.status === 200 && cg.gstin === '27AAPFU0939F1ZV' && cg.stateCode === '27', { gstin: cg.gstin, state: cg.stateCode });
  check('enrich: auditors cannot run it', (await call(`/api/v1/customers/${cid}/enrich`, { token: auditor, workspace: VASTU, method: 'POST' })).status === 403);
  const en = await call(`/api/v1/customers/${cid}/enrich`, { ...M, method: 'POST' });
  check('enrich: the GST provider is asked with the key', en.status === 200 && en.body.lookup === 'done' && lookups.some((l) => l.url === '/gstin/27AAPFU0939F1ZV' && l.auth === 'Bearer test-gst-key'), { body: en.body, lookups });
  check('enrich: GSTIN facts come back', en.body.gst?.state === 'Maharashtra' && en.body.gst?.pan === 'AAPFU0939F' && en.body.gst?.holderType === 'Firm / LLP', en.body.gst);
  const ce = (await call(`/api/v1/customers/${cid}`, M)).body;
  check('enrich: legal name, trade name, status and address filled', ce.gstLegalName === 'SHARMA TRADING COMPANY LLP' && ce.gstTradeName === 'SHARMA TRADERS' && ce.gstStatus === 'Active' && ce.billingAddress?.includes('MG Road') && !!ce.enrichedAt, ce);
  check('enrich: a company name already there is kept', ce.company === `Sharma Traders${stamp}`, ce.company);
  check('enrich: the customer history records it', JSON.stringify(ce.timeline ?? []).includes('customer.enriched'));
  await call(`/api/v1/customers/${c2.id}`, { ...M, method: 'PATCH', body: { gstin: '07AAGFF2194N1Z1' } }).then(async (r) => {
    if (r.status !== 200) { check('enrich: second GSTIN saved', false, r.body); return; }
    const e2 = (await call(`/api/v1/customers/${c2.id}/enrich`, { ...M, method: 'POST' })).body;
    check('enrich: a GSTIN the provider does not know is reported, not an error', e2.lookup === 'failed' && e2.gst?.state === 'Delhi', e2);
    const c2b = (await call(`/api/v1/customers/${c2.id}`, M)).body;
    check('enrich: nothing made up when the lookup fails', !c2b.company && !c2b.gstLegalName, c2b);
  });
  const third = (await call(`/api/v1/customers/${lead3.customerId ?? (await call(`/api/v1/leads/${lead3.id}`, M)).body.customer?.id}/enrich`, { ...M, method: 'POST' })).body;
  check('enrich: without a GSTIN it says so', third.lookup === 'no_gstin', third);
  const clear = await call(`/api/v1/customers/${cid}`, { ...M, method: 'PATCH', body: { gstin: null, company: 'Sharma Traders Pvt Ltd' } });
  const cc = (await call(`/api/v1/customers/${cid}`, M)).body;
  check('gstin: removing it clears the looked-up names; company can be typed', clear.status === 200 && !cc.gstin && !cc.gstLegalName && cc.company === 'Sharma Traders Pvt Ltd', cc);
} finally {
  gst.close();
}

console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll tracking checks passed');
process.exit(failures ? 1 : 0);
