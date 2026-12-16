// End-to-end checks for slice 7.1 (A/B tests and heatmaps): email A/B tests (versions, random split, held-back
// people, automatic and hand-picked winner, stop), landing page A/B tests (shares, sticky version per visitor, views
// and enquiries per version, stop with winner), click heatmaps and scroll depth (signed view tokens, limits), plus
// security: permissions, validation, forged / cross-page tokens, other organizations, audit.
// Usage: npm run verify:abtests   (API running with CAMPAIGN_TICK_MS=1500, fresh seed, Mailpit on :8025, DATABASE_URL set)
// The automatic winner is tested by moving the decision time into the past straight in the database (owner role).

import { PrismaClient } from '@prisma/client';

const API = process.env.API_URL ?? 'http://localhost:4000';
const MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 500)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body, raw } = {}) {
  const h = { 'Content-Type': raw ? 'text/plain' : 'application/json' };
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  if (workspace) h['X-Workspace'] = workspace;
  const res = await fetch(path.startsWith('http') ? path : API + path, { method, headers: h, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)), redirect: 'manual' });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json, headers: res.headers };
}
const login = async (id, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier: id, password: PASSWORD } })).body.accessToken;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 25_000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await sleep(500); } };
const inbox = async () => (await (await fetch(`${MAILPIT}/api/v1/messages?limit=500`)).json()).messages ?? [];
const msg = async (id) => (await fetch(`${MAILPIT}/api/v1/message/${id}`)).json();

const db = new PrismaClient();
const admin = await login('admin@mycompany.local');
const manager = await login('manager@mycompany.local');
const rm = await login('arjun');
const abc = await login('admin@abc.local', 'abc');
const me = (await call('/api/v1/auth/me', { token: admin })).body;
const VASTU = Object.fromEntries(me.workspaces.map((w) => [w.name, w.id]))['Vastu Consultation / Audit'];
const M = { token: manager, workspace: VASTU };
const R = { token: rm, workspace: VASTU };
const stamp = Date.now();
const E = (k) => `${k}.${stamp}@example.com`;
let n = 0;
const mkLead = async (name, email) => (await call('/api/v1/leads', { ...M, method: 'POST', body: { name, mobile: `92${String(stamp).slice(-6)}${String(++n).padStart(2, '0')}`, email, customFields: { property_type: 'Home' } } })).body;
const camp = (id) => call(`/api/v1/email-campaigns/${id}`, M).then((r) => r.body);
const mailsFor = async (subjectRe) => (await inbox()).filter((m) => subjectRe.test(m.Subject));

try {
  await fetch(`${MAILPIT}/api/v1/messages`, { method: 'DELETE' });
  const people = [];
  for (let i = 0; i < 10; i++) people.push(await mkLead(`Person ${i} Test`, E(`p${i}`)));
  const list = (await call('/api/v1/lists', { ...M, method: 'POST', body: { name: `AB ${stamp}`, kind: 'static', workspaceId: VASTU } })).body;
  await call(`/api/v1/lists/${list.id}/add`, { ...M, method: 'POST', body: { leadIds: people.map((p) => p.id) } });
  const small = (await call('/api/v1/lists', { ...M, method: 'POST', body: { name: `AB small ${stamp}`, kind: 'static', workspaceId: VASTU } })).body;
  await call(`/api/v1/lists/${small.id}/add`, { ...M, method: 'POST', body: { leadIds: people.slice(0, 3).map((p) => p.id) } });

  // ── Email A/B: settings and validation ──
  const c = (await call('/api/v1/email-campaigns', { ...M, method: 'POST', body: { name: `AB ${stamp}`, subject: `Offer A ${stamp}`, listId: list.id } })).body;
  const B = { key: 'B', subject: `Offer B ${stamp}`, preheader: 'Only for you', blocks: [{ type: 'heading', text: 'Version B for {{first_name}}' }, { type: 'button', label: 'Book', url: 'https://example.com/b' }] };
  const rmSet = await call(`/api/v1/email-campaigns/${c.id}`, { ...R, method: 'PATCH', body: { abVariants: [B] } });
  const wrongKey = await call(`/api/v1/email-campaigns/${c.id}`, { ...M, method: 'PATCH', body: { abVariants: [{ ...B, key: 'C' }] } });
  const badLink = await call(`/api/v1/email-campaigns/${c.id}`, { ...M, method: 'PATCH', body: { abVariants: [{ ...B, blocks: [{ type: 'button', label: 'x', url: 'javascript:alert(1)' }] }] } });
  const extra = await call(`/api/v1/email-campaigns/${c.id}`, { ...M, method: 'PATCH', body: { abVariants: [{ ...B, tenantId: 'x' }] } });
  const badPct = await call(`/api/v1/email-campaigns/${c.id}`, { ...M, method: 'PATCH', body: { abTestPct: 5 } });
  const badWait = await call(`/api/v1/email-campaigns/${c.id}`, { ...M, method: 'PATCH', body: { abWaitHours: 100 } });
  check('email A/B: only marketing managers; versions must be B, C, D in order; unsafe links, unknown keys, bad share or wait refused',
    rmSet.status === 403 && wrongKey.body.code === 'AB_KEYS' && badLink.body.code === 'INVALID_BLOCKS' && extra.status === 400 && badPct.status === 400 && badWait.status === 400,
    [rmSet.status, wrongKey.body.code, badLink.body.code, extra.status, badPct.status, badWait.status]);
  const ok = await call(`/api/v1/email-campaigns/${c.id}`, { ...M, method: 'PATCH', body: { abVariants: [B], abTestPct: 40, abMetric: 'open', abWaitHours: 2 } });
  const v1 = await camp(c.id);
  check('email A/B: version B saved with its own email; previews for each version', ok.status === 200 && v1.variants.length === 1 && v1.variants[0].subject === B.subject && /Version B for/.test(v1.variants[0].preview) && v1.abTestPct === 40, [ok.status, v1.variants?.length]);
  const bt = await call(`/api/v1/email-campaigns/${c.id}/send`, { ...M, method: 'POST', body: { mode: 'best_time' } });
  const tooSmall = await call('/api/v1/email-campaigns', { ...M, method: 'POST', body: { name: `AB small ${stamp}`, subject: 'Small A', listId: small.id, abVariants: [{ key: 'B', subject: 'Small B' }, { key: 'C', subject: 'Small C' }] } });
  const tooSmallSend = await call(`/api/v1/email-campaigns/${tooSmall.body.id}/send`, { ...M, method: 'POST', body: { mode: 'now' } });
  check('email A/B: no "best time" with a test; too few people for the versions is refused', bt.body.code === 'AB_BEST_TIME' && tooSmallSend.body.code === 'AB_TOO_SMALL', [bt.body.code, tooSmallSend.body]);

  // ── Send: test group now, the rest held ──
  const sent = await call(`/api/v1/email-campaigns/${c.id}/send`, { ...M, method: 'POST', body: { mode: 'now' } });
  check('email A/B: 40% (4 people) get a version now, 6 wait for the winner', sent.status === 200 && sent.body.inTest === 4 && sent.body.held === 6, sent.body);
  await until(async () => (await mailsFor(new RegExp(`Offer [AB] ${stamp}`))).length >= 4);
  await sleep(2000);
  const first = await mailsFor(new RegExp(`Offer [AB] ${stamp}`));
  const aMails = first.filter((m) => m.Subject === `Offer A ${stamp}`), bMails = first.filter((m) => m.Subject === `Offer B ${stamp}`);
  const bHtml = bMails[0] ? (await msg(bMails[0].ID)).HTML : '';
  check('email A/B: versions spread evenly (2 + 2), each with its own subject and email; nobody held gets one yet',
    first.length === 4 && aMails.length === 2 && bMails.length === 2 && /Version B for Person/.test(bHtml) && /\/t\/v1\/mycompany\/o\//.test(bHtml), [first.length, aMails.length, bMails.length]);
  const r1 = await camp(c.id);
  check('email A/B: report shows results per version and the 6 waiting; campaign still sending', r1.ab && r1.ab.held === 6 && r1.ab.rows.length === 2 && r1.ab.rows.every((x) => x.n === 2) && r1.status === 'sending' && r1.abStatus === 'testing' && r1.stats.held === 6, [r1.ab, r1.status]);

  // Both B people open; nobody opens A → B should win.
  for (const m of bMails) {
    const html = (await msg(m.ID)).HTML;
    const px = html.match(/src="([^"]+\/t\/v1\/mycompany\/o\/[^"]+)"/)?.[1]?.replace(/&amp;/g, '&');
    await call(px, { tenant: null });
  }
  const r2 = await camp(c.id);
  check('email A/B: opens counted per version; B leads', r2.ab.rows.find((x) => x.key === 'B').opened === 2 && r2.ab.winner === 'B', r2.ab);

  // ── Automatic winner when the wait is over ──
  await db.emailCampaign.update({ where: { id: c.id }, data: { abDecideAt: new Date(Date.now() - 1000) } });
  const decided = await until(async () => { const x = await camp(c.id); return x.abStatus === 'decided' && x.status === 'sent' ? x : null; });
  await until(async () => (await mailsFor(new RegExp(`Offer B ${stamp}`))).length >= 8);
  const all = await mailsFor(new RegExp(`Offer [AB] ${stamp}`));
  check('email A/B: after the wait the winner (B) goes to the 6 held people automatically; campaign finishes',
    decided?.abWinner === 'B' && decided?.abDecidedBy === 'auto' && all.length === 10 && all.filter((m) => m.Subject === `Offer B ${stamp}`).length === 8 && decided.stats.sent === 10 && decided.stats.held === 0,
    [decided?.abWinner, decided?.abDecidedBy, all.length, decided?.stats]);
  const tos = all.flatMap((m) => m.To.map((t) => t.Address));
  check('email A/B: each person got exactly one email', new Set(tos).size === 10 && tos.length === 10, tos.length);

  // ── Hand-picked winner, permissions, isolation ──
  const d2 = (await call(`/api/v1/email-campaigns/${c.id}/duplicate`, { ...M, method: 'POST' })).body;
  const d2v = await camp(d2.id);
  await call(`/api/v1/email-campaigns/${d2.id}`, { ...M, method: 'PATCH', body: { subject: `Second A ${stamp}`, abVariants: [{ key: 'B', subject: `Second B ${stamp}` }], abTestPct: 50 } });
  const s2 = await call(`/api/v1/email-campaigns/${d2.id}/send`, { ...M, method: 'POST', body: { mode: 'now' } });
  const rmPick = await call(`/api/v1/email-campaigns/${d2.id}/ab/winner`, { ...R, method: 'POST', body: { key: 'A' } });
  const abcPick = await call(`/api/v1/email-campaigns/${d2.id}/ab/winner`, { token: abc, tenant: 'abc', method: 'POST', body: { key: 'A' } });
  const noKey = await call(`/api/v1/email-campaigns/${d2.id}/ab/winner`, { ...M, method: 'POST', body: { key: 'D' } });
  const pick = await call(`/api/v1/email-campaigns/${d2.id}/ab/winner`, { ...M, method: 'POST', body: { key: 'A' } });
  const again = await call(`/api/v1/email-campaigns/${d2.id}/ab/winner`, { ...M, method: 'POST', body: { key: 'B' } });
  check('email A/B: the copy keeps the test settings; a person can pick the winner early (managers only, own organization, real version, once)',
    d2v.variants.length === 1 && s2.body.inTest === 5 && s2.body.held === 5 && rmPick.status === 403 && abcPick.status !== 200 && noKey.body.code === 'AB_KEY' && pick.status === 200 && pick.body.winner === 'A' && pick.body.released === 5 && again.body.code === 'AB_NOT_TESTING',
    [d2v.variants?.length, s2.body, rmPick.status, abcPick.status, noKey.body.code, pick.body, again.body.code]);
  await until(async () => (await camp(d2.id)).status === 'sent');
  const sec = await mailsFor(new RegExp(`Second [AB] ${stamp}`));
  const d2r = await camp(d2.id);
  check('email A/B: the hand-picked version goes to the rest', sec.length === 10 && sec.filter((m) => m.Subject === `Second A ${stamp}`).length >= 5 + 2 && d2r.abWinner === 'A' && d2r.abDecidedBy !== 'auto', [sec.length, d2r.abWinner, d2r.abDecidedBy]);

  const d3 = (await call(`/api/v1/email-campaigns/${c.id}/duplicate`, { ...M, method: 'POST' })).body;
  await call(`/api/v1/email-campaigns/${d3.id}/send`, { ...M, method: 'POST', body: { mode: 'scheduled', scheduledAt: new Date(Date.now() + 3600_000).toISOString() } });
  const stop = await call(`/api/v1/email-campaigns/${d3.id}/cancel`, { ...M, method: 'POST' });
  const d3r = await camp(d3.id);
  check('email A/B: stopping a test drops the held people too', stop.body.notSent === 10 && d3r.status === 'cancelled' && d3r.stats.held === 0 && d3r.abStatus === 'decided', [stop.body, d3r.stats]);

  // ── Landing page A/B ──
  const form = (await call('/api/v1/forms', { ...M, method: 'POST', body: { name: `AB form ${stamp}`, title: 'Enquire', source: 'landing_page', fields: [{ target: 'name', label: 'Name', required: true }, { target: 'mobile', label: 'Mobile', required: true }, { target: 'cf:property_type', label: 'Property', required: true }] } })).body;
  const lp = (await call('/api/v1/landing-pages', { ...M, method: 'POST', body: { title: `AB page ${stamp}` } })).body;
  const blocksA = [{ type: 'hero', headline: 'Headline A', button: 'Enquire' }, { type: 'text', text: 'About us' }, { type: 'form', formSlug: form.slug }];
  const blocksB = [{ type: 'hero', headline: 'Headline B', button: 'Enquire' }, { type: 'bullets', items: ['One', 'Two'] }, { type: 'form', formSlug: form.slug }];
  await call(`/api/v1/landing-pages/${lp.id}`, { ...M, method: 'PATCH', body: { blocks: blocksA } });
  const noStart = await call(`/api/v1/landing-pages/${lp.id}/ab/start`, { ...M, method: 'POST' });
  const w = await call(`/api/v1/landing-pages/${lp.id}`, { ...M, method: 'PATCH', body: { abVariants: [{ key: 'B', blocks: blocksB, weight: 60 }], abWeightA: 50 } });
  const xss = await call(`/api/v1/landing-pages/${lp.id}`, { ...M, method: 'PATCH', body: { abVariants: [{ key: 'B', blocks: [{ type: 'image', url: 'javascript:x' }, { type: 'button', label: 'x', url: 'https://example.com' }], weight: 50 }] } });
  const foreignForm = await call(`/api/v1/landing-pages/${lp.id}`, { ...M, method: 'PATCH', body: { abVariants: [{ key: 'B', blocks: [{ type: 'form', formSlug: 'not-a-form' }], weight: 50 }] } });
  const noAct = await call(`/api/v1/landing-pages/${lp.id}`, { ...M, method: 'PATCH', body: { abVariants: [{ key: 'B', blocks: [{ type: 'text', text: 'hi' }], weight: 50 }] } });
  const rmLp = await call(`/api/v1/landing-pages/${lp.id}`, { ...R, method: 'PATCH', body: { abVariants: [{ key: 'B', blocks: blocksB, weight: 50 }] } });
  check('landing A/B: shares must add to 100; unsafe blocks, forms from elsewhere, no action and staff without the permission refused',
    w.body.code === 'AB_WEIGHTS' && xss.body.code === 'INVALID_BLOCKS' && foreignForm.body.code === 'FORM_NOT_FOUND' && noAct.body.code === 'NO_ACTION' && rmLp.status === 403,
    [w.body.code, xss.body.code, foreignForm.body.code, noAct.body.code, rmLp.status]);
  const saved = await call(`/api/v1/landing-pages/${lp.id}`, { ...M, method: 'PATCH', body: { abVariants: [{ key: 'B', blocks: blocksB, weight: 50 }], abWeightA: 50 } });
  const unpub = await call(`/api/v1/landing-pages/${lp.id}/ab/start`, { ...M, method: 'POST' });
  await call(`/api/v1/landing-pages/${lp.id}`, { ...M, method: 'PATCH', body: { isPublished: true } });
  const start = await call(`/api/v1/landing-pages/${lp.id}/ab/start`, { ...M, method: 'POST' });
  const start2 = await call(`/api/v1/landing-pages/${lp.id}/ab/start`, { ...M, method: 'POST' });
  const changeRunning = await call(`/api/v1/landing-pages/${lp.id}`, { ...M, method: 'PATCH', body: { abWeightA: 70, abVariants: [{ key: 'B', blocks: blocksB, weight: 30 }] } });
  const sameRunning = await call(`/api/v1/landing-pages/${lp.id}`, { ...M, method: 'PATCH', body: { title: `AB page ${stamp}!`, abWeightA: 50, abVariants: [{ key: 'B', blocks: blocksB, weight: 50 }] } });
  check('landing A/B: needs a version and a published page; starts once; versions locked while running (other edits fine)',
    noStart.body.code === 'AB_NO_VERSIONS' && saved.status === 200 && unpub.body.code === 'NOT_PUBLISHED' && start.status === 200 && start2.body.code === 'AB_RUNNING' && changeRunning.body.code === 'AB_RUNNING' && sameRunning.status === 200,
    [noStart.body.code, saved.status, unpub.body.code, start.status, start2.body.code, changeRunning.body.code, sameRunning.status, sameRunning.body]);

  const seen = {};
  for (let i = 0; i < 30; i++) {
    const vid = `visitor${stamp}x${i}`;
    const p1 = (await call(`/public/lp/mycompany/${lp.slug}?v=${vid}`, { tenant: null })).body;
    seen[vid] = p1;
  }
  const sticky = await Promise.all(Object.keys(seen).slice(0, 5).map(async (vid) => (await call(`/public/lp/mycompany/${lp.slug}?v=${vid}`, { tenant: null })).body.variant === seen[vid].variant));
  const vs = Object.values(seen);
  const contentOk = vs.every((p) => (p.variant === 'A' ? p.blocks[0].headline === 'Headline A' : p.blocks[0].headline === 'Headline B'));
  check('landing A/B: visitors are split between A and B, each sees that version, and the same visitor keeps their version',
    vs.some((p) => p.variant === 'A') && vs.some((p) => p.variant === 'B') && contentOk && sticky.every(Boolean) && vs.every((p) => /^[AB]\.\d+\.[0-9a-f]{32}$/.test(p.vt)),
    [vs.filter((p) => p.variant === 'B').length, contentOk, sticky]);
  const bPage = vs.find((p) => p.variant === 'B'), aPage = vs.find((p) => p.variant === 'A');

  // Enquiries per version
  const mob = (k) => `93${String(stamp).slice(-6)}${k}`;
  const subB = await call(`/public/forms/mycompany/${form.slug}`, { tenant: null, method: 'POST', body: { name: 'Visitor Bee', mobile: mob('01'), 'cf:property_type': 'Shop', _lp: lp.slug, _lpv: 'B' } });
  const subA = await call(`/public/forms/mycompany/${form.slug}`, { tenant: null, method: 'POST', body: { name: 'Visitor Ay', mobile: mob('02'), 'cf:property_type': 'Shop', _lp: lp.slug, _lpv: 'A' } });
  const subJunk = await call(`/public/forms/mycompany/${form.slug}`, { tenant: null, method: 'POST', body: { name: 'Visitor Junk', mobile: mob('03'), 'cf:property_type': 'Shop', _lp: lp.slug, _lpv: '<script>' } });
  const ins = (await call(`/api/v1/landing-pages/${lp.id}/insights`, M)).body;
  const rA = ins.results.find((x) => x.key === 'A'), rB = ins.results.find((x) => x.key === 'B');
  check('landing A/B: views and enquiries are counted per version (a made-up version counts as A)',
    subB.status === 200 && subA.status === 200 && subJunk.status === 200 && rB.submissions === 1 && rA.submissions === 2 && rA.views + rB.views >= 1 && rA.views + rB.views <= 6,
    [ins.results]);

  // ── Heatmap beacons ──
  const beacon = (page, body, opts = {}) => call(`/public/lp/mycompany/${opts.slug ?? lp.slug}/beacon`, { tenant: null, method: 'POST', raw: JSON.stringify(body) });
  const b1 = await beacon(bPage, { vt: bPage.vt, mobile: false, clicks: [{ block: 0, rx: 500, ry: 500 }, { block: 0, rx: 510, ry: 520 }, { block: 2, rx: 100, ry: 900 }, { block: 9, rx: 1, ry: 1 }, { block: 0, rx: 5000, ry: 1 }], depth: 2 });
  const b2 = await beacon(bPage, { vt: bPage.vt, depth: 1 }); // a second depth for the same view is ignored
  const b3 = await beacon(aPage, { vt: aPage.vt, mobile: true, clicks: [{ block: 1, rx: 200, ry: 200 }], depth: 0 });
  const insB = (await call(`/api/v1/landing-pages/${lp.id}/insights?variant=B`, M)).body;
  const insAm = (await call(`/api/v1/landing-pages/${lp.id}/insights?variant=A&device=mobile`, M)).body;
  const insAd = (await call(`/api/v1/landing-pages/${lp.id}/insights?variant=A&device=desktop`, M)).body;
  check('heatmap: valid clicks are kept per block (out-of-range ones dropped), hottest cell = 1, blocks of that version returned',
    b1.status === 204 && insB.clicks === 3 && insB.heat[0].clicks === 2 && insB.heat[0].cells.some((x) => x.heat === 1) && insB.heat[2].clicks === 1 && insB.blocks[0].headline === 'Headline B', [b1.status, insB.clicks, insB.heat?.map((h) => h.clicks)]);
  check('heatmap: scroll depth counted once per view; reach per block; phones and computers kept apart',
    b2.status === 204 && b3.status === 204 && insB.visitors === 1 && insB.reach.join() === '100,100,100' && insAm.clicks === 1 && insAm.reach.join() === '100,0,0' && insAd.clicks === 0, [insB.visitors, insB.reach, insAm.reach, insAd.clicks]);
  const forged = await beacon(bPage, { vt: bPage.vt.replace(/^B/, 'A'), clicks: [{ block: 0, rx: 1, ry: 1 }] });
  const fakeSig = await beacon(bPage, { vt: `B.${Date.now()}.${'0'.repeat(32)}`, clicks: [{ block: 0, rx: 1, ry: 1 }] });
  const old = await beacon(bPage, { vt: `B.${Date.now() - 7 * 3600_000}.${'a'.repeat(32)}`, clicks: [] });
  const other = (await call('/api/v1/landing-pages', { ...M, method: 'POST', body: { title: `Other ${stamp}` } })).body;
  await call(`/api/v1/landing-pages/${other.id}`, { ...M, method: 'PATCH', body: { blocks: blocksA, isPublished: true } });
  const cross = await beacon(bPage, { vt: bPage.vt, clicks: [{ block: 0, rx: 1, ry: 1 }] }, { slug: other.slug });
  const tooMany = await beacon(bPage, { vt: bPage.vt, clicks: Array.from({ length: 26 }, () => ({ block: 0, rx: 1, ry: 1 })) });
  const junk = await call(`/public/lp/mycompany/${lp.slug}/beacon`, { tenant: null, method: 'POST', raw: 'not json' });
  const abcBeacon = await call(`/public/lp/abc/${lp.slug}/beacon`, { tenant: null, method: 'POST', raw: JSON.stringify({ vt: bPage.vt, clicks: [{ block: 0, rx: 1, ry: 1 }] }) });
  const after = (await call(`/api/v1/landing-pages/${lp.id}/insights?variant=B`, M)).body;
  check('heatmap security: a changed version, made-up or expired token, a token from another page, too many clicks, junk and another organization are refused; nothing extra stored',
    forged.status === 400 && fakeSig.status === 400 && old.status === 400 && cross.status === 400 && tooMany.status === 400 && junk.status === 400 && abcBeacon.status === 204 && after.clicks === 3,
    [forged.status, fakeSig.status, old.status, cross.status, tooMany.status, junk.status, abcBeacon.status, after.clicks]);
  await call(`/api/v1/landing-pages/${lp.id}`, { ...M, method: 'PATCH', body: { heatmapOn: false } });
  const offB = await beacon(bPage, { vt: bPage.vt, clicks: [{ block: 0, rx: 1, ry: 1 }] });
  const offIns = (await call(`/api/v1/landing-pages/${lp.id}/insights?variant=B`, M)).body;
  const pOff = (await call(`/public/lp/mycompany/${lp.slug}`, { tenant: null })).body;
  check('heatmap: switched off = the page does not record and clicks are ignored', offB.status === 204 && offIns.clicks === 3 && pOff.heatmap === false, [offB.status, offIns.clicks, pOff.heatmap]);
  const rmIns = await call(`/api/v1/landing-pages/${lp.id}/insights`, R);
  const abcIns = await call(`/api/v1/landing-pages/${lp.id}/insights`, { token: abc, tenant: 'abc' });
  const badQ = await call(`/api/v1/landing-pages/${lp.id}/insights?variant=Z&days=9999`, M);
  check('insights: managers of this organization only; bad filters refused', rmIns.status === 403 && abcIns.status !== 200 && badQ.status === 400, [rmIns.status, abcIns.status, badQ.status]);
  const t = await db.tenant.findUnique({ where: { slug: 'mycompany' } });
  const rows = await db.landingClick.findMany({ where: { pageId: lp.id } });
  check('heatmap: stored rows belong to this organization only and hold no personal data', rows.length === 4 && rows.every((r) => r.tenantId === t.id) && Object.keys(rows[0]).sort().join() === 'at,block,id,mobile,pageId,rx,ry,tenantId,variant', Object.keys(rows[0] ?? {}));

  // ── Stop with a winner ──
  const stopBad = await call(`/api/v1/landing-pages/${lp.id}/ab/stop`, { ...M, method: 'POST', body: { winner: 'C' } });
  const stopB = await call(`/api/v1/landing-pages/${lp.id}/ab/stop`, { ...M, method: 'POST', body: { winner: 'B' } });
  const live = await Promise.all([1, 2, 3].map((i) => call(`/public/lp/mycompany/${lp.slug}?v=after${stamp}${i}`, { tenant: null }).then((r) => r.body)));
  const page = (await call(`/api/v1/landing-pages/${lp.id}`, M)).body;
  const stopAgain = await call(`/api/v1/landing-pages/${lp.id}/ab/stop`, { ...M, method: 'POST', body: { winner: 'A' } });
  check('landing A/B: choosing B makes it the page for everyone and ends the test', stopBad.body.code === 'AB_KEY' && stopB.status === 200 && live.every((p) => p.variant === 'A' && p.blocks[0].headline === 'Headline B') && page.abActive === false && page.abWinner === 'B' && page.abVariants === null && stopAgain.body.code === 'AB_NOT_RUNNING',
    [stopBad.body.code, stopB.status, live.map((p) => p.blocks[0].headline), page.abActive, page.abWinner]);

  const audit = JSON.stringify((await call('/api/v1/audit-logs?limit=200', { token: admin })).body);
  check('audit: tests sent, winners (automatic and by hand), page tests started and stopped are logged', ['email_campaign.ab_winner', '"chosenBy":"auto"', '"chosenBy":"person"', 'landing_page.ab_started', 'landing_page.ab_stopped', '"abTest"'].every((x) => audit.includes(x)), ['email_campaign.ab_winner', '"chosenBy":"auto"', '"chosenBy":"person"', 'landing_page.ab_started', 'landing_page.ab_stopped', '"abTest"'].filter((x) => !audit.includes(x)));
} catch (err) {
  console.error(err);
  failures++;
} finally {
  await db.$disconnect();
}
console.log(failures ? `\n${failures} check(s) failed` : '\nAll A/B test and heatmap checks passed');
process.exit(failures ? 1 : 0);
