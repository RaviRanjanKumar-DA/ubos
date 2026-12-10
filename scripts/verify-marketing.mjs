// End-to-end checks for slice 5.6 (email campaigns and landing pages): builder validation, audience from a list
// (opt-outs, missing emails, repeats skipped), test send, sending with tracking (open pixel, signed click redirect with
// UTM, one-click unsubscribe header and page), report, automation on click, schedule / cancel, best time, landing
// pages (publish rules, views, enquiries with attribution through the web form), permissions, isolation, audit.
// Usage: npm run verify:marketing   (API running with CAMPAIGN_TICK_MS=1500, freshly seeded, Mailpit on :8025)

const API = process.env.API_URL ?? 'http://localhost:4000';
const MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025';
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
  const res = await fetch(path.startsWith('http') ? path : API + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json, headers: res.headers };
}
const login = async (id, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier: id, password: PASSWORD } })).body.accessToken;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 20_000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await sleep(400); } };
const inbox = async () => (await (await fetch(`${MAILPIT}/api/v1/messages?limit=200`)).json()).messages ?? [];
const msg = async (id) => (await fetch(`${MAILPIT}/api/v1/message/${id}`)).json();
const headersOf = async (id) => (await fetch(`${MAILPIT}/api/v1/message/${id}/headers`)).json();
const mailTo = (to, subject) => until(async () => (await inbox()).find((m) => m.To?.some((x) => x.Address === to) && subject.test(m.Subject)));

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
const mkLead = async (name, email) => (await call('/api/v1/leads', { ...M, method: 'POST', body: { name, mobile: `91${String(stamp).slice(-6)}${String(++n).padStart(2, '0')}`, ...(email ? { email } : {}), customFields: { property_type: 'Home' } } })).body;

try {
  await fetch(`${MAILPIT}/api/v1/messages`, { method: 'DELETE' });
  // ── Audience setup ──
  const a = await mkLead('Asha Rao', E('asha')), b = await mkLead('Bhavesh Shah', E('bhavesh')), c = await mkLead('Chitra Iyer', E('chitra'));
  const d = await mkLead('Dev Optout', E('dev')), e = await mkLead('Esha Nomail', null), f = await mkLead('Asha Again', E('asha').toUpperCase());
  await call(`/api/v1/leads/${d.id}/outreach/opt-out`, { ...M, method: 'POST', body: { channel: 'email', optedOut: true } });
  const list = (await call('/api/v1/lists', { ...M, method: 'POST', body: { name: `Diwali ${stamp}`, kind: 'static', workspaceId: VASTU } })).body;
  await call(`/api/v1/lists/${list.id}/add`, { ...M, method: 'POST', body: { leadIds: [a.id, b.id, c.id, d.id, e.id, f.id] } });

  // ── Builder ──
  const rmMake = await call('/api/v1/email-campaigns', { ...R, method: 'POST', body: { name: 'x', subject: 'x y' } });
  const made = await call('/api/v1/email-campaigns', { ...M, method: 'POST', body: { name: `Diwali offer ${stamp}`, subject: 'Diwali offer for you, {{first_name}}' } });
  const bad = await call(`/api/v1/email-campaigns/${made.body.id}`, { ...M, method: 'PATCH', body: { blocks: [{ type: 'button', label: 'Go', url: 'javascript:alert(1)' }] } });
  const blocks = [{ type: 'heading', text: 'Namaste {{first_name}}!' }, { type: 'text', text: 'Book your **Vastu audit** this Diwali. [See offer](https://batraa.example/offer)' }, { type: 'button', label: 'Book now', url: 'https://batraa.example/book' }];
  const upd = await call(`/api/v1/email-campaigns/${made.body.id}`, { ...M, method: 'PATCH', body: { blocks, listId: list.id, preheader: 'Flat 20% off' } });
  check('builder: marketing managers only; unsafe links refused; blocks and list saved', rmMake.status === 403 && made.status === 201 && bad.body.code === 'INVALID_BLOCKS' && upd.status === 200, [rmMake.status, bad.body, upd.status]);
  const view = (await call(`/api/v1/email-campaigns/${made.body.id}`, M)).body;
  check('builder: the preview is rendered safe HTML with the first name filled', /Namaste Neha/.test(view.preview) && /<strong>Vastu audit<\/strong>/.test(view.preview) && !/javascript:/.test(view.preview), view.preview?.slice(0, 120));
  const aud = (await call(`/api/v1/email-campaigns/${made.body.id}/audience`, { ...M, method: 'POST' })).body;
  check('audience: from the list, skipping opted-out, missing emails and repeats (3 of 6)', aud.recipients === 3 && aud.skipped === 3, aud);
  const test = await call(`/api/v1/email-campaigns/${made.body.id}/test`, { ...M, method: 'POST', body: {} });
  const tm = await mailTo('manager@mycompany.local', /^\[TEST\]/);
  check('test send: a copy to the person, without tracking', test.status === 200 && !!tm && !(await msg(tm.ID)).HTML.includes('/t/v1/'), [test.body, tm?.Subject]);

  // ── Send with tracking ──
  const rule = await call('/api/v1/automation/rules', { ...M, method: 'POST', body: { name: 'Clicked', trigger: 'email.clicked', actions: [{ type: 'add_remark', text: 'Hot: clicked the Diwali email' }] } });
  const badTime = await call(`/api/v1/email-campaigns/${made.body.id}/send`, { ...M, method: 'POST', body: { mode: 'scheduled', scheduledAt: new Date(Date.now() - 60_000).toISOString() } });
  const sent = await call(`/api/v1/email-campaigns/${made.body.id}/send`, { ...M, method: 'POST', body: { mode: 'now' } });
  check('send: a past time is refused; "send now" queues one email per person', badTime.body.code === 'BAD_TIME' && sent.status === 200 && sent.body.recipients === 3, [badTime.body, sent.body]);
  const ma = await mailTo(E('asha'), /Diwali offer for you, Asha/);
  const mb = await mailTo(E('bhavesh'), /Diwali offer/);
  const mc = await mailTo(E('chitra'), /Diwali offer/);
  const none = (await inbox()).filter((m) => m.To?.some((x) => [E('dev'), E('asha').toUpperCase()].includes(x.Address)));
  check('send: each person gets their own email (subject personalised); opted-out and repeats get none', !!ma && !!mb && !!mc && none.length === 0, [!!ma, !!mb, !!mc, none.length]);
  const html = (await msg(ma.ID)).HTML;
  const hdr = await headersOf(ma.ID);
  const pixel = html.match(/src="([^"]+\/t\/v1\/mycompany\/o\/[^"]+)"/)?.[1]?.replace(/&amp;/g, '&');
  const clicks = [...html.matchAll(/href="([^"]+\/t\/v1\/mycompany\/c\/[^"]+)"/g)].map((x) => x[1].replace(/&amp;/g, '&'));
  const unsub = html.match(/href="([^"]+\/t\/v1\/mycompany\/u\/[^"]+)"/)?.[1];
  check('tracking: open pixel, tracked links and an unsubscribe link and header are in the email', !!pixel && clicks.length === 2 && !!unsub && JSON.stringify(hdr['List-Unsubscribe'] ?? hdr['list-unsubscribe']).includes('/t/v1/mycompany/u/') && JSON.stringify(hdr).includes('One-Click'), [!!pixel, clicks.length, !!unsub, Object.keys(hdr).slice(0, 20)]);
  const done = await until(async () => (await call(`/api/v1/email-campaigns/${made.body.id}`, M)).body.status === 'sent');
  check('send: the campaign finishes as Sent', !!done, done);

  const px1 = await call(pixel, { tenant: null }), px2 = await call(pixel, { tenant: null });
  const s1 = (await call(`/api/v1/email-campaigns/${made.body.id}`, M)).body.stats;
  check('opens: the pixel is an image; opening twice counts one person', px1.status === 200 && /image\/gif/.test(px1.headers.get('content-type')) && px2.status === 200 && s1.opened === 1 && s1.openRate === Math.round((1 / 3) * 1000) / 10, s1);
  const bookLink = clicks.find((u) => decodeURIComponent(u).includes('/book'));
  const ck = await call(bookLink, { tenant: null });
  const loc = ck.headers.get('location') ?? '';
  const tampered = await call(bookLink.replace(/u=[^&]+/, `u=${encodeURIComponent('https://evil.example/')}`), { tenant: null });
  check('clicks: redirect to the real page with UTM tags; a changed link is refused (no open redirect)', ck.status === 302 && loc.startsWith('https://batraa.example/book') && /utm_medium=email/.test(loc) && /utm_source=ubos/.test(loc) && tampered.status === 400, [ck.status, loc, tampered.status]);
  const rep = (await call(`/api/v1/email-campaigns/${made.body.id}`, M)).body;
  check('report: clicks per person and per link', rep.stats.clicked === 1 && rep.links.some((l) => l.url.includes('/book') && l.clicks === 1) && rep.recipients.find((r) => r.email === E('asha'))?.clickCount === 1, [rep.stats, rep.links]);
  const ashaLead = rep.recipients.find((r) => r.email === E('asha'))?.leadId; // the newest lead with that email got it
  const remark = await until(async () => (await call(`/api/v1/leads/${ashaLead}`, M)).body.activities?.some((x) => x.remark === 'Hot: clicked the Diwali email'));
  const act = (await call(`/api/v1/leads/${ashaLead}`, M)).body.activities?.some((x) => /Clicked a link in the email/.test(x.remark ?? ''));
  check('automation and journey: "clicked" fires rules and goes on the lead', rule.status === 201 && remark && act, { remark, act });

  const ask = await call(unsub, { tenant: null });
  const one = await call(unsub, { tenant: null, method: 'POST' });
  const s2 = (await call(`/api/v1/email-campaigns/${made.body.id}`, M)).body.stats;
  check('unsubscribe: opening only asks; the button (or one-click) opts out', ask.status === 200 && /Unsubscribe<\/button>/.test(ask.body) && one.status === 200 && /unsubscribed/i.test(one.body) && s2.unsubscribed === 1, [ask.status, one.status, s2.unsubscribed]);
  const editSent = await call(`/api/v1/email-campaigns/${made.body.id}`, { ...M, method: 'PATCH', body: { subject: 'changed' } });
  check('a sent campaign cannot be changed', editSent.body.code === 'NOT_DRAFT', editSent.body);

  // ── Schedule, cancel, best time ──
  const dup = await call(`/api/v1/email-campaigns/${made.body.id}/duplicate`, { ...M, method: 'POST' });
  const aud2 = (await call(`/api/v1/email-campaigns/${dup.body.id}/audience`, { ...M, method: 'POST' })).body;
  check('duplicate: the copy is a draft, and the person who unsubscribed is now left out', dup.status === 201 && aud2.recipients === 2, aud2);
  const at = new Date(Date.now() + 3 * 3600_000).toISOString();
  const sch = await call(`/api/v1/email-campaigns/${dup.body.id}/send`, { ...M, method: 'POST', body: { mode: 'scheduled', scheduledAt: at } });
  await sleep(3500);
  const schV = (await call(`/api/v1/email-campaigns/${dup.body.id}`, M)).body;
  check('schedule: queued for the chosen time and not sent early', sch.body.recipients === 2 && schV.status === 'scheduled' && schV.stats.queued === 2 && schV.stats.sent === 0, [sch.body, schV.status, schV.stats]);
  const stop = await call(`/api/v1/email-campaigns/${dup.body.id}/cancel`, { ...M, method: 'POST' });
  check('stop: the waiting emails are not sent', stop.body.notSent === 2 && (await call(`/api/v1/email-campaigns/${dup.body.id}`, M)).body.status === 'cancelled', stop.body);
  const dup2 = await call(`/api/v1/email-campaigns/${made.body.id}/duplicate`, { ...M, method: 'POST' });
  await call(`/api/v1/email-campaigns/${dup2.body.id}/send`, { ...M, method: 'POST', body: { mode: 'best_time' } });
  const bt = (await call(`/api/v1/email-campaigns/${dup2.body.id}`, M)).body;
  const istH = (iso) => new Date(new Date(iso).getTime() + 330 * 60_000).getUTCHours();
  const okTimes = bt.recipients.every((r) => new Date(r.sendAt).getTime() - Date.now() <= 24 * 3600_000 + 60_000 && istH(r.sendAt) >= 8 && istH(r.sendAt) <= 21);
  check('best time: each person is queued within 24 hours at a daytime hour (8 am – 9 pm India time)', bt.sendMode === 'best_time' && bt.recipients.length === 2 && okTimes, bt.recipients.map((r) => r.sendAt));
  await call(`/api/v1/email-campaigns/${dup2.body.id}/cancel`, { ...M, method: 'POST' });

  // ── Landing pages ──
  const form = (await call('/api/v1/forms', { ...M, method: 'POST', body: { name: `LP form ${stamp}`, title: 'Book a Vastu audit', source: 'landing_page', fields: [{ target: 'name', label: 'Your name', required: true }, { target: 'mobile', label: 'Mobile', required: true }, { target: 'cf:property_type', label: 'Property', required: true }] } })).body;
  const rmLp = await call('/api/v1/landing-pages', { ...R, method: 'POST', body: { title: 'x x' } });
  const lp = await call('/api/v1/landing-pages', { ...M, method: 'POST', body: { title: `Diwali Vastu Audit ${stamp}` } });
  const lpView = (await call(`/api/v1/landing-pages/${lp.body.id}`, M)).body;
  check('landing page: managers make pages; the starter has a headline, points and the form', rmLp.status === 403 && lp.status === 201 && lpView.blocks.some((x) => x.type === 'hero') && lpView.blocks.some((x) => x.type === 'form'), [rmLp.status, lpView.blocks?.map((x) => x.type)]);
  const unpub = await call(`/public/lp/mycompany/${lp.body.slug}`, { tenant: null });
  const noAction = await call(`/api/v1/landing-pages/${lp.body.id}`, { ...M, method: 'PATCH', body: { blocks: [{ type: 'hero', headline: 'Only a headline' }], isPublished: true } });
  const badImg = await call(`/api/v1/landing-pages/${lp.body.id}`, { ...M, method: 'PATCH', body: { blocks: [{ type: 'image', url: 'javascript:x' }] } });
  check('landing page: drafts are not public; publishing needs a form or button; unsafe links refused', unpub.status === 404 && noAction.body.code === 'NO_ACTION' && badImg.body.code === 'INVALID_BLOCKS', [unpub.status, noAction.body, badImg.body]);
  const pub = await call(`/api/v1/landing-pages/${lp.body.id}`, { ...M, method: 'PATCH', body: { blocks: [{ type: 'hero', headline: 'Diwali Vastu audit', sub: '20% off this week', button: 'Book now' }, { type: 'bullets', items: ['Certified consultants', 'Report in 48 hours'] }, { type: 'testimonial', quote: 'Very helpful', author: 'Ritu, Pune' }, { type: 'form', formSlug: form.slug }], seoTitle: 'Diwali Vastu Audit Offer', customDomain: 'offers.batraa.in', isPublished: true } });
  const pv1 = await call(`/public/lp/mycompany/${lp.body.slug}`, { tenant: null });
  check('landing page: published with blocks, SEO title and custom domain saved', pub.status === 200 && pub.body.isPublished && pub.body.customDomain === 'offers.batraa.in' && pv1.status === 200 && pv1.body.seoTitle === 'Diwali Vastu Audit Offer' && pv1.body.blocks.length === 4, [pub.body?.isPublished, pv1.status]);
  const other = await call('/api/v1/landing-pages', { ...M, method: 'POST', body: { title: 'Another' } });
  const taken = await call(`/api/v1/landing-pages/${other.body.id}`, { ...M, method: 'PATCH', body: { slug: lp.body.slug } });
  check('landing page: each address is used once', taken.body.code === 'SLUG_TAKEN', taken.body);
  const mob = `98${String(stamp).slice(-8)}`;
  const sub = await call(`/public/forms/mycompany/${form.slug}`, { tenant: null, method: 'POST', body: { name: 'Lata Desai', mobile: mob, 'cf:property_type': 'Shop', utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'diwali', gclid: 'Cj0KCQ-test', referrer: 'https://www.google.com/', landing_page: `http://localhost:3030/lp/mycompany/${lp.body.slug}`, _lp: lp.body.slug } });
  const found = (await call(`/api/v1/leads?q=${mob}`, M)).body[0];
  const ld = found && (await call(`/api/v1/leads/${found.id}`, M)).body;
  const remarkText = JSON.stringify(ld?.activities ?? []);
  check('enquiry: becomes a lead with where it came from (UTM, Google click id, referrer, page)', sub.status === 200 && !!found && /utm_source=google/.test(remarkText) && /gclid=Cj0KCQ-test/.test(remarkText) && /landing_page=/.test(remarkText) && found.source === 'landing_page', [sub.status, found?.source]);
  const lpAfter = (await call('/api/v1/landing-pages', M)).body.find((x) => x.id === lp.body.id);
  check('landing page: views and enquiries are counted, with the conversion rate', lpAfter.views >= 1 && lpAfter.submissions === 1 && lpAfter.conversion > 0, lpAfter);
  const fake = await call(`/public/forms/mycompany/${form.slug}`, { tenant: null, method: 'POST', body: { name: 'Bot', mobile: `97${String(stamp).slice(-8)}`, 'cf:property_type': 'Shop', _lp: 'some-other-page' } });
  const lpAfter2 = (await call('/api/v1/landing-pages', M)).body.find((x) => x.id === lp.body.id);
  check('landing page: an enquiry claiming another page is not counted here', fake.status === 200 && lpAfter2.submissions === 1, lpAfter2.submissions);

  // ── Isolation, audit ──
  const abcLp = await call(`/public/lp/abc/${lp.body.slug}`, { tenant: null });
  const abcCamp = await call(`/api/v1/email-campaigns/${made.body.id}`, { token: abc, tenant: 'abc' });
  check('isolation: another organization sees neither the page nor the campaign', abcLp.status === 404 && abcCamp.status !== 200, [abcLp.status, abcCamp.status]);
  const audit = JSON.stringify((await call('/api/v1/audit-logs', { token: admin })).body);
  check('audit: campaigns sent and stopped, pages made and published are logged', ['email_campaign.created', 'email_campaign.sent', 'email_campaign.cancelled', 'landing_page.created', 'landing_page.published', 'customer.opt_out_changed'].every((x) => audit.includes(x)));
} catch (err) {
  console.error(err);
  failures++;
}
console.log(failures ? `\n${failures} check(s) failed` : '\nAll marketing checks passed');
process.exit(failures ? 1 : 0);
