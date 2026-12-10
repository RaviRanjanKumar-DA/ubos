// End-to-end checks for slice 5.5 (contracts and e-signature): templates and merge fields, drafts, blanks block
// sending, signers and order, signing links by email, one-time codes, drawn and typed signatures, completion with
// certificate and fresh links, decline, void, link rotation, automation trigger, permissions, isolation, audit.
// Usage: npm run verify:contracts   (API running, freshly seeded, Mailpit on :8025)

import { createHash } from 'node:crypto';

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
  const res = await fetch(API + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}
const login = async (id, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier: id, password: PASSWORD } })).body.accessToken;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 10_000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await sleep(300); } };
const inbox = async () => (await (await fetch(`${MAILPIT}/api/v1/messages`)).json()).messages ?? [];
const text = async (id) => (await (await fetch(`${MAILPIT}/api/v1/message/${id}`)).json()).Text ?? '';
const mailTo = (to, subject) => until(async () => (await inbox()).find((m) => m.To?.some((x) => x.Address === to) && subject.test(m.Subject)));
const linkIn = async (m) => (await text(m.ID)).match(/\/sign\/mycompany\/([A-Za-z0-9_-]+)/)?.[1];
const S = (token, path = '', opts = {}) => call(`/sign/v1/mycompany/${token}${path}`, { tenant: null, ...opts });
const PNG = `data:image/png;base64,${'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk'.padEnd(600, 'A')}`;

const admin = await login('admin@mycompany.local');
const manager = await login('manager@mycompany.local');
const rm = await login('arjun');
const abc = await login('admin@abc.local', 'abc');
const me = (await call('/api/v1/auth/me', { token: admin })).body;
const VASTU = Object.fromEntries(me.workspaces.map((w) => [w.name, w.id]))['Vastu Consultation / Audit'];
const M = { token: manager, workspace: VASTU };
const R = { token: rm, workspace: VASTU };
const stamp = Date.now();
const CUST = `sign.${stamp}@example.com`, BOSS = `boss.${stamp}@example.com`, WIT = `wit.${stamp}@example.com`;

try {
  await fetch(`${MAILPIT}/api/v1/messages`, { method: 'DELETE' });
  await call('/api/v1/billing-profile', { ...M, method: 'PUT', body: { legalName: 'Batraa Vastu Pvt Ltd', gstin: '27AAPFU0939F1ZV', stateCode: '27', address: '12 MG Road, Pune', invoicePrefix: 'BV' } });

  // ── Templates ──
  const t0 = (await call('/api/v1/contract-templates', M)).body;
  check('templates: ready-made starters and merge fields are offered', t0.starters.length === 3 && t0.fields.some((f) => f.value === 'customer.name') && t0.canManage === true, t0.starters);
  const rmTpl = await call('/api/v1/contract-templates', { ...R, method: 'POST', body: { name: 'RM tpl', body: 'Hello there {{customer.name}}' } });
  const orgTpl = await call('/api/v1/contract-templates', { ...M, method: 'POST', body: { name: 'Org tpl', body: 'Hello {{customer.name}} xx', workspaceId: null } });
  const tpl = await call('/api/v1/contract-templates', { ...M, method: 'POST', body: { name: `Audit agreement ${stamp}`, kind: 'agreement', body: '# Vastu Audit Agreement\n\nBetween **{{org.legal_name}}** and **{{customer.name}}** ({{customer.code}}).\n\nProperty: {{lead.property_type}}\n- Site visit\n- Report\n\nDate: {{today}}' } });
  check('templates: managers make business-line templates; salespeople and org-wide need more rights', rmTpl.status === 403 && orgTpl.status === 403 && tpl.status === 201, [rmTpl.status, orgTpl.status, tpl.status]);

  // ── Draft ──
  const lead = (await call('/api/v1/leads', { ...M, method: 'POST', body: { name: 'Sign Customer', mobile: `93${String(stamp).slice(-8)}`, email: CUST, customFields: { property_type: 'Office' } } })).body;
  const rmMake = await call('/api/v1/contracts', { ...R, method: 'POST', body: { leadId: lead.id, templateId: tpl.body.id } });
  const made = await call('/api/v1/contracts', { ...M, method: 'POST', body: { leadId: lead.id, templateId: tpl.body.id } });
  const c1 = (await call(`/api/v1/contracts/${made.body.id}`, M)).body;
  check('draft: made from the template with customer, lead and company details filled in', rmMake.status === 403 && made.status === 201 && /^C-\d{4}-\d{4}$/.test(made.body.number) && c1.body.includes('Batraa Vastu Pvt Ltd') && c1.body.includes('Sign Customer') && c1.body.includes('Property: Office') && !c1.body.includes('{{') && made.body.missing.length === 0, [made.body, c1.body?.slice(0, 160)]);
  check('draft: the customer is the first signer automatically', c1.signers.length === 1 && c1.signers[0].email === CUST && c1.status === 'draft', c1.signers);
  const starter = await call('/api/v1/contracts', { ...M, method: 'POST', body: { leadId: lead.id, starter: 'service' } });
  const gap = await call(`/api/v1/contracts/${starter.body.id}/send`, { ...M, method: 'POST' });
  check('draft: a starter with no quote shows blanks, and blanks block sending', starter.body.missing.includes('quote.number') && gap.body.code === 'GAPS_IN_TEXT', [starter.body.missing, gap.body]);
  const dup = await call(`/api/v1/contracts/${made.body.id}`, { ...M, method: 'PATCH', body: { signers: [{ name: 'Anil', email: CUST }, { name: 'Bina', email: CUST }] } });
  const upd = await call(`/api/v1/contracts/${made.body.id}`, { ...M, method: 'PATCH', body: { title: 'Vastu audit — signed copy', sequential: true, signers: [{ name: 'Sign Customer', email: CUST, role: 'customer' }, { name: 'Neha Boss', email: BOSS, role: 'company' }] } });
  check('draft: signers are validated (one email each) and saved in order', dup.body.code === 'DUPLICATE_SIGNER' && upd.status === 200, [dup.body, upd.status]);

  // ── Send and sign in order ──
  const sent = await call(`/api/v1/contracts/${made.body.id}/send`, { ...M, method: 'POST' });
  const c2 = (await call(`/api/v1/contracts/${made.body.id}`, M)).body;
  check('send: only the first signer is emailed; the text is frozen with its SHA-256; links never reach staff', sent.status === 200 && sent.body.sentTo.join() === CUST && !('links' in sent.body) && c2.status === 'sent' && c2.bodyHash === createHash('sha256').update(c2.body).digest('hex'), [sent.body, c2.status]);
  const editSent = await call(`/api/v1/contracts/${made.body.id}`, { ...M, method: 'PATCH', body: { title: 'changed' } });
  check('send: a sent contract cannot be edited', editSent.body.code === 'NOT_DRAFT', editSent.body);
  const inv1 = await mailTo(CUST, /Please sign/);
  const tok1 = inv1 && await linkIn(inv1);
  check('email: the customer gets the signing link; the company signer not yet', !!tok1 && !(await inbox()).some((m) => m.To?.some((x) => x.Address === BOSS)), inv1?.Subject);
  const v1 = await S(tok1);
  check('signing page: shows the document, the signers and that it is their turn', v1.status === 200 && v1.body.me.canSign && v1.body.body === c2.body && v1.body.signers.length === 2 && v1.body.me.email !== CUST && v1.body.me.email.endsWith('@example.com') && v1.body.me.email.includes('*'), v1.body.me);
  const noCode = await S(tok1, '/sign', { method: 'POST', body: { code: '123456', signatureType: 'drawn', image: PNG, agree: true } });
  check('signing: no code asked for yet → refused', noCode.status === 401, noCode.body);
  const code = await S(tok1, '/code', { method: 'POST' });
  const cm = await mailTo(CUST, /signing code/);
  const otp = cm?.Subject.match(/\d{6}/)?.[0];
  const wrong = await S(tok1, '/sign', { method: 'POST', body: { code: otp === '000000' ? '111111' : '000000', signatureType: 'drawn', image: PNG, agree: true } });
  const badImg = await S(tok1, '/sign', { method: 'POST', body: { code: otp, signatureType: 'drawn', image: 'data:image/svg+xml;base64,PHN2Zz4=', agree: true } });
  const noAgree = await S(tok1, '/sign', { method: 'POST', body: { code: otp, signatureType: 'drawn', image: PNG, agree: false } });
  check('signing: the code goes by email; a wrong code, a non-PNG signature or no agreement is refused', code.status === 200 && !!otp && wrong.status === 401 && badImg.body.code === 'NO_SIGNATURE' && noAgree.status === 400, [code.body, wrong.status, badImg.body, noAgree.status]);
  const s1 = await S(tok1, '/sign', { method: 'POST', body: { code: otp, signatureType: 'drawn', image: PNG, agree: true } });
  const again = await S(tok1, '/code', { method: 'POST' });
  check('signing: the customer signs; signing twice is refused', s1.status === 200 && s1.body.completed === false && again.body.code === 'ALREADY_DONE', [s1.body, again.body]);
  const inv2 = await mailTo(BOSS, /Please sign/);
  const tok2 = inv2 && await linkIn(inv2);
  const c3 = (await call(`/api/v1/contracts/${made.body.id}`, M)).body;
  check('order: the next signer is emailed only after the first signs; staff see the drawn signature', !!tok2 && c3.status === 'sent' && c3.signers[0].status === 'signed' && c3.signers[0].signatureImage === PNG && !!c3.signers[0].signedIp, c3.signers.map((s) => s.status));

  // Automation on contract.signed
  const rule = await call('/api/v1/automation/rules', { ...M, method: 'POST', body: { name: 'Signed!', trigger: 'contract.signed', actions: [{ type: 'add_remark', text: 'Contract signed — start the audit' }] } });
  await S(tok2, '/code', { method: 'POST' });
  const otp2 = (await mailTo(BOSS, /signing code/))?.Subject.match(/\d{6}/)?.[0];
  const s2 = await S(tok2, '/sign', { method: 'POST', body: { code: otp2, signatureType: 'typed', typedName: 'Neha Boss', agree: true } });
  const done = (await call(`/api/v1/contracts/${made.body.id}`, M)).body;
  check('complete: the last signature completes the contract', s2.body.completed === true && done.status === 'signed' && !!done.completedAt && done.signers[1].typedName === 'Neha Boss', [s2.body, done.status]);
  const kinds = done.events.map((e) => e.kind);
  check('certificate: created, sent, viewed, code sent, signed ×2 and completed are recorded with IPs', ['created', 'sent', 'viewed', 'code_sent', 'signed', 'completed'].every((k) => kinds.includes(k)) && kinds.filter((k) => k === 'signed').length === 2 && done.events.filter((e) => e.kind === 'signed').every((e) => e.ip), kinds);
  const lastStill = await S(tok2);
  check('complete: the last signer’s own link now shows the signed copy (no error after signing)', lastStill.status === 200 && lastStill.body.status === 'signed' && !!lastStill.body.certificate, lastStill.status);
  const copyMail = await mailTo(CUST, /^Signed:/);
  const tok3 = copyMail && await linkIn(copyMail);
  const old = await S(tok1);
  const copy = await S(tok3);
  check('complete: every signer gets a fresh link to the signed copy with certificate; old links stop working', !!tok3 && old.status === 404 && copy.status === 200 && copy.body.status === 'signed' && copy.body.certificate?.length >= 6 && copy.body.signers[0].signatureImage === PNG && copy.body.me.canSign === false, [old.status, copy.status]);
  const remark = await until(async () => (await call(`/api/v1/leads/${lead.id}`, M)).body.activities?.some((a) => a.remark === 'Contract signed — start the audit'));
  const journey = (await call(`/api/v1/leads/${lead.id}`, M)).body.activities?.filter((a) => a.type === 'contract').map((a) => a.remark);
  check('automation and journey: "contract signed" fires rules; each step is on the lead', rule.status === 201 && remark && journey.some((r) => /sent for signing/.test(r)) && journey.some((r) => /signed by everyone/.test(r)), journey);
  const voidSigned = await call(`/api/v1/contracts/${made.body.id}/void`, { ...M, method: 'POST', body: { reason: 'oops' } });
  check('a signed contract cannot be cancelled', voidSigned.body.code === 'CANNOT_VOID', voidSigned.body);

  // ── Any order, decline ──
  const m2 = await call('/api/v1/contracts', { ...M, method: 'POST', body: { leadId: lead.id, templateId: tpl.body.id } });
  await call(`/api/v1/contracts/${m2.body.id}`, { ...M, method: 'PATCH', body: { sequential: false, signers: [{ name: 'Sign Customer', email: CUST }, { name: 'Witness', email: WIT, role: 'witness' }] } });
  await fetch(`${MAILPIT}/api/v1/messages`, { method: 'DELETE' });
  const sent2 = await call(`/api/v1/contracts/${m2.body.id}/send`, { ...M, method: 'POST' });
  const tw = await linkIn(await mailTo(WIT, /Please sign/));
  const tc = await linkIn(await mailTo(CUST, /Please sign/));
  check('any order: everyone is emailed at once', sent2.body.sentTo.length === 2 && !!tw && !!tc, sent2.body);
  const dec = await S(tw, '/decline', { method: 'POST', body: { reason: 'Wrong address on page 1' } });
  const afterDec = await S(tc, '/code', { method: 'POST' });
  const c4 = (await call(`/api/v1/contracts/${m2.body.id}`, M)).body;
  check('decline: one signer declining closes the contract for everyone, with the reason', dec.body.declined && c4.status === 'declined' && c4.signers.find((s) => s.email === WIT).declinedReason === 'Wrong address on page 1' && afterDec.body.code === 'CLOSED', [c4.status, afterDec.body]);

  // ── Remind and void ──
  const m3 = await call('/api/v1/contracts', { ...M, method: 'POST', body: { leadId: lead.id, templateId: tpl.body.id } });
  await fetch(`${MAILPIT}/api/v1/messages`, { method: 'DELETE' });
  await call(`/api/v1/contracts/${m3.body.id}/send`, { ...M, method: 'POST' });
  const ta = await linkIn(await mailTo(CUST, /Please sign/));
  await fetch(`${MAILPIT}/api/v1/messages`, { method: 'DELETE' });
  const rem = await call(`/api/v1/contracts/${m3.body.id}/remind`, { ...M, method: 'POST' });
  const tb = await linkIn(await mailTo(CUST, /Please sign/));
  const oldA = await S(ta);
  check('remind: a fresh link is emailed and the old one stops working', rem.body.sentTo?.[0] === CUST && !!tb && tb !== ta && oldA.status === 404, [rem.body, oldA.status]);
  const vd = await call(`/api/v1/contracts/${m3.body.id}/void`, { ...M, method: 'POST', body: { reason: 'Price changed' } });
  const afterVoid = await S(tb);
  check('void: cancelling stops the links', vd.status === 200 && afterVoid.status === 404, [vd.status, afterVoid.status]);

  // ── Lists, isolation, audit ──
  const list = (await call(`/api/v1/contracts?leadId=${lead.id}`, M)).body;
  check('list: the lead’s contracts with their status', list.length === 4 && list.some((x) => x.status === 'signed') && list.some((x) => x.status === 'declined') && list.some((x) => x.status === 'voided'), list.map((x) => x.status));
  const otherOrg = await call(`/api/v1/contracts/${made.body.id}`, { token: abc, tenant: 'abc' });
  const otherSign = await call(`/sign/v1/abc/${tok3}`, { tenant: null });
  check('isolation: another organization cannot see the contract or use its links', otherOrg.status === 404 && otherSign.status === 404, [otherOrg.status, otherSign.status]);
  const audit = JSON.stringify((await call('/api/v1/audit-logs', { token: admin })).body);
  check('audit: contracts made, sent and cancelled are logged', ['contract.created', 'contract.sent', 'contract.voided', 'contract_template.created'].every((a) => audit.includes(a)));
} catch (err) {
  console.error(err);
  failures++;
}
console.log(failures ? `\n${failures} check(s) failed` : '\nAll contract checks passed');
process.exit(failures ? 1 : 0);
