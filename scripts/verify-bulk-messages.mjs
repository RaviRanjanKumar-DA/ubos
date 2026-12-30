// End-to-end checks for slice 8.40 (bulk messages): who may send, audiences, people left out, WhatsApp, SMS and email,
// blanks, plans, repeats, pause, errors from Meta, reports, unsubscribe, licence and separation between organizations.
// Needs Mailpit, BULK_TICK_MS=1000 and BULK_ANY_HOUR=true on the API. Usage: yarn verify:bulkmessages   (freshly seeded)
import { createRequire } from 'node:module';
import { API, call, check, connect, finish, incoming, login, standIn, status, until } from './meta-stand-in.mjs';

const { PrismaClient } = createRequire(new URL('../packages/database/package.json', import.meta.url))('@prisma/client');
const MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025';
const db = new PrismaClient();
const meta = await standIn(4597);
const [admin, manager, rm, abc] = await Promise.all([login('admin@mycompany.local'), login('manager@mycompany.local'), login('arjun'), login('admin@abc.local', 'abc')]);
const lines = (await call('/api/v1/auth/me', { token: admin })).body.workspaces;
const VASTU = lines.find((w) => w.name.startsWith('Vastu')).id, OTHER = lines.find((w) => w.id !== VASTU).id;
const M = { token: manager, workspace: VASTU }, A = { token: admin, workspace: VASTU };
const stamp = Date.now();
const num = (i) => `98${String(stamp).slice(-6)}${String(i).padStart(2, '0')}`;
const wa = (i) => `91${num(i)}`;
const mail = (i) => `bulk${i}.${stamp}@example.com`;
const api = (path, opts = {}) => call(`/api/v1/bulk-messages${path}`, { ...M, ...opts });
const post = (path, body, who = {}) => api(path, { method: 'POST', body, ...who });
const mails = async (to) => (await (await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`)).json()).messages ?? [];
const done = (id, s = 'sent') => until(async () => { const r = (await api(`/${id}`)).body; return r.status === s ? r : null; });
const to = (x) => meta.sent.filter((s) => s.to === x);

try {
  const hook = await connect(admin, VASTU, meta);
  await call('/api/v1/integrations/sms_dlt/setup', { ...A, method: 'PUT', body: { values: { provider: 'Other', apiKey: 'k', senderId: 'UBOSIN', entityId: '1201159000000000001', gatewayUrl: `${meta.url}/send?to={to}&message={text}&dlt={dlt}&key={key}` }, activate: true } });
  const lead = async (i, name, extra = {}) => { const r = await call('/api/v1/leads', { ...M, method: 'POST', body: { name, mobile: num(i), email: mail(i), city: 'Pune', customFields: { property_type: 'Home' }, ...extra } }); return (await call(`/api/v1/leads/${r.body.id}`, A)).body; };
  const people = []; for (const [i, name] of ['Asha Rao', 'Bharat Jain', 'Chitra Nair', 'Deepak Sen'].entries()) people.push(await lead(i, name));
  const ids = people.map((p) => p.id);
  const tpl = async (body, category = 'marketing', variables = ['name']) => (await call('/api/v1/message-templates', { ...M, method: 'POST', body: { name: `t_${stamp}_${Math.random().toString(36).slice(2, 8)}`, language: 'en', category, body, variables } })).body;
  const offer = await tpl('Hello {{1}}, our offer is on.'), remind = await tpl('Hello {{1}}, please remember: {{2}} today.', 'utility', ['name', 'text:your visit']);
  const base = { name: 'Diwali offer', purpose: 'marketing', channel: 'whatsapp', templateId: offer.id, audience: { kind: 'leads', leadIds: ids } };

  // ── Rights ──
  const none = [await post('', base, { token: rm }), await api('/options', { token: rm }), await api('', { token: rm })];
  const made = (await post('', base)).body.id;
  const others = [await api(`/${made}`, { token: admin, workspace: OTHER }), await api(`/${made}`, { token: rm }), await call(`/api/v1/bulk-messages/${made}`, { token: abc, tenant: 'abc' }), await call(`/api/v1/bulk-messages/${made}/start`, { token: abc, tenant: 'abc', method: 'POST', body: {} })];
  check('only people with the right may send; other lines and organizations see nothing', none[0].status === 403 && none[1].status === 403 && none[2].body.rows?.length === 0 && others.every((r) => [400, 403, 404].includes(r.status)), [none.map((r) => r.status), others.map((r) => r.status)]);
  const wrong = [await post('', { ...base, audience: { kind: 'leads', leadIds: ['x'] } }), await post('', { ...base, fill: ['name', 'city'] }), await post('', { ...base, fill: ['batch'] }), await post('', { ...base, channel: 'sms' }), await post('', { ...base, perMinute: 0 }), await post('', { ...base, name: '' })];
  check('wrong people, blanks, channel and speed are refused', wrong.every((r) => r.status === 400), wrong.map((r) => r.status));

  // ── Preview and sending ──
  await call(`/api/v1/customers/${people[3].customerId}/consent`, { ...A, method: 'POST', body: { channel: 'whatsapp', granted: false } });
  await db.customer.update({ where: { id: people[3].customerId }, data: { whatsappOptOut: true } });
  const pre = (await api(`/${made}/preview`)).body;
  check('the preview counts people, names who is left out, shows real words and the cost', pre.count === 3 && pre.left.opted_out === 1 && pre.sample.some((s) => s.values.name === 'Asha Rao') && pre.cost.category === 'marketing' && pre.cost.rupees > 2.9 && pre.cost.rupees < 3.2 && !pre.blocked, pre);
  const trial = await post(`/${made}/trial`, { to: '9700000001' });
  check('a trial goes to one number with made-up words and counts nowhere', trial.status === 201 && to('919700000001')[0]?.template.components[0].parameters[0].text !== 'Asha Rao' && (await api(`/${made}`)).body.counts.total === 0, trial.body);
  const go = await post(`/${made}/start`, {}), twice = await post(`/${made}/start`, {});
  const r1 = await done(made);
  check('everyone gets it once, with their own name', go.status === 201 && twice.status === 400 && r1?.counts.sent === 3 && [0, 1, 2].every((i) => to(wa(i)).length === 1) && to(wa(0))[0].template.components[0].parameters[0].text === 'Asha Rao' && !to(wa(3)).length, [go.body, r1?.counts, meta.sent.length]);
  const inbox = (await call('/api/v1/conversations', M)).body, found = (await call(`/api/v1/conversations?q=${num(0)}`, M)).body;
  check('chats that hold only a bulk message stay out of the inbox, but a search finds them', !inbox.some((c) => c.leadId === ids[0]) && found.some((c) => c.leadId === ids[0]), [inbox.length, found.length]);
  await hook(status(to(wa(0))[0].id, 'read', { pricing: { billable: true, category: 'marketing' } })); await hook(status(to(wa(1))[0].id, 'delivered'));
  await hook(status(to(wa(2))[0].id, 'failed', { errors: [{ code: 131026, title: 'Undeliverable' }] }));
  await hook(incoming(wa(0), 'Yes, tell me more', 'Asha Rao'));
  const r2 = (await api(`/${made}`)).body, rep = (await api(`/${made}/people?status=replied`)).body.rows;
  check('the report counts delivered, read, replied and failed with the reason', r2.counts.delivered === 2 && r2.counts.read === 1 && r2.counts.replied === 1 && r2.counts.failed === 1 && r2.reasons[0].text === 'Undeliverable' && rep.length === 1 && rep[0].status === 'read', [r2.counts, r2.reasons, rep]);
  check('an answer brings the chat into the inbox', (await call('/api/v1/conversations?filter=waiting', M)).body.some((c) => c.leadId === ids[0] && c.waitingSince), null);
  const again = await post(`/${made}/retry`, {}); const r3 = await until(async () => { const r = (await api(`/${made}`)).body; return r.status === 'sent' && r.counts.failed === 0 ? r : null; });
  check('“send again” reaches only the ones it failed for', again.body.people === 1 && to(wa(2)).length === 2 && to(wa(0)).length === 1 && r3?.counts.sent === 3, [again.body, r3?.counts]);
  const csvNo = await api(`/${made}/people.csv`, { token: rm }), csv = await api(`/${made}/people.csv`, { token: admin });
  check('the list can be downloaded with the export right only', csvNo.status !== 200 && csv.status === 200 && csv.body.includes('Asha Rao'), [csvNo.status, csv.status]);

  // ── Recently messaged, STOP ──
  const second = (await post('', { ...base, name: 'Again', skipDays: 7 })).body.id;
  check('people who just got marketing can be left out', (await api(`/${second}/preview`)).body.left.recent === 3, (await api(`/${second}/preview`)).body);
  await hook(incoming(wa(1), 'STOP promotions', 'Bharat Jain'));
  await hook({ user_preferences: [{ wa_id: wa(2), category: 'marketing_messages', value: 'stop' }] }, 'user_preferences');
  await api(`/${second}`, { method: 'PATCH', body: { skipDays: 0 } });
  const stopped = (await api(`/${second}/preview`)).body;
  const info = (await post('', { ...base, name: 'Info', purpose: 'information', templateId: remind.id })).body.id;
  check('STOP in the chat stops all, stop in WhatsApp’s settings stops marketing only', stopped.count === 1 && stopped.left.opted_out === 3 && (await api(`/${info}/preview`)).body.count === 2, stopped);
  check('a draft can be deleted, a sent message cannot', (await api(`/${second}`, { method: 'DELETE' })).status === 200 && (await api(`/${made}`, { method: 'DELETE' })).status === 400, null);

  // ── Pasted list ──
  const list = (await post('', { name: 'Fees', purpose: 'reminder', channel: 'whatsapp', templateId: remind.id, fill: ['name', 'col:due'], audience: { kind: 'numbers' } })).body.id;
  const up = await api(`/${list}/people`, { method: 'POST', raw: Buffer.from(`Name,Mobile,Due\nEsha,${num(20)},Rs 500\nFarid,${num(21)},Rs 700\nNo due,${num(22)},\nBharat,${num(1)},Rs 9\nBad,12,x\nEsha,${num(20)},Rs 1`) });
  const early = await post(`/${list}/start`, {});
  await api(`/${list}`, { method: 'PATCH', body: { audience: { kind: 'numbers', agreed: true } } });
  const p3 = (await api(`/${list}/preview`)).body;
  await post(`/${list}/start`, {}); const r4 = await done(list);
  check('a pasted list: columns fill the blanks, empty blanks, doubles, wrong numbers and STOP are left out, agreement is needed', up.body.people === 4 && up.body.invalid === 1 && up.body.twice === 1 && early.body.code === 'CONSENT_REQUIRED' && p3.count === 2 && p3.left.missing === 1 && p3.left.opted_out === 1 && r4?.counts.sent === 2 && to(wa(20))[0]?.template.components[0].parameters[1].text === 'Rs 500', [up.body, early.body, p3, r4?.counts]);
  const junk = await api(`/${list}/people`, { method: 'POST', raw: Buffer.from('9812345678') });
  check('the list of a sent message cannot be replaced', junk.status === 400, junk.body);

  // ── Customers, class ──
  const course = (await call('/api/v1/products', { ...A, method: 'POST', body: { name: `Vastu course ${stamp}`, mrpPaise: 100_000, gstRate: 18, accessKind: 'course', validityDays: 365 } })).body;
  await call('/api/v1/access', { ...M, method: 'POST', body: { customerId: people[0].customerId, packageId: course.id } });
  const cust = (await post('', { ...base, name: 'Buyers', purpose: 'information', templateId: remind.id, audience: { kind: 'customers', packageId: course.id } })).body.id;
  const pc = (await api(`/${cust}/preview`)).body;
  check('existing customers of one product', pc.count === 0 ? false : pc.count === 1 && pc.sample[0].name === 'Asha Rao', pc);
  const batch = (await call('/api/v1/batches', { ...M, method: 'POST', body: { packageId: course.id, name: 'Morning 10A', startsOn: '2026-01-01', days: [0, 1, 2, 3, 4, 5, 6], startTime: '07:00', endTime: '08:00' } })).body.id;
  const added = await call(`/api/v1/batches/${batch}/students`, { ...M, method: 'POST', body: { customerIds: [people[0].customerId] } });
  await db.studentParent.create({ data: { tenantId: (await db.customer.findUniqueOrThrow({ where: { id: people[0].customerId } })).tenantId, customerId: people[0].customerId, name: 'Mother Rao', mobile: `+91${num(30)}`, agreedAt: new Date(), agreedById: 'x' } });
  const klass = await tpl('Dear {{1}}, class of {{2}} is on {{3}} at {{4}}.', 'utility', ['name', 'text:x', 'text:x', 'text:x']);
  const cls = (await post('', { name: 'Class today', purpose: 'class', channel: 'whatsapp', templateId: klass.id, fill: ['name', 'batch', 'class_day', 'class_time'], audience: { kind: 'batch', batchIds: [batch], who: 'both' } })).body.id;
  await post(`/${cls}/start`, {}); const r5 = await done(cls);
  check('students and parents get the class with batch, day and time', r5?.counts.sent === 2 && /Morning 10A/.test(JSON.stringify(to(wa(30)))) && /7:00 am/.test(JSON.stringify(to(wa(30)))), [added.body, r5, to(wa(30))]);

  // ── SMS and email ──
  const smsT = (await call('/api/v1/outreach/templates', { ...M, method: 'POST', body: { channel: 'sms', name: `sms_${stamp}`, body: 'Dear {#var#}, visit us.', variables: ['name'], dltTemplateId: '1207161234567890123' } })).body;
  const sms = (await post('', { name: 'SMS', purpose: 'reminder', channel: 'sms', templateId: smsT.id, audience: { kind: 'leads', leadIds: ids } })).body.id;
  await post(`/${sms}/start`, {}); const r6 = await done(sms);
  check('SMS goes through the DLT gateway', r6?.counts.sent === 4 && meta.sms.some((s) => s.to === wa(0) && s.message === 'Dear Asha Rao, visit us.' && s.dlt === '1207161234567890123'), [r6?.counts, meta.sms.slice(0, 2)]);
  const em = (await post('', { name: 'Mail', purpose: 'information', channel: 'email', subject: 'Hello {{first_name}}', body: 'Dear {{name}},\n\nOur office moved. <script>alert(1)</script>', audience: { kind: 'leads', leadIds: ids } })).body.id;
  await post(`/${em}/start`, {}); const r7 = await done(em);
  const got = await until(async () => (await mails(mail(0)))[0]);
  const full = await (await fetch(`${MAILPIT}/api/v1/message/${got.ID}`)).json(), head = await (await fetch(`${MAILPIT}/api/v1/message/${got.ID}/headers`)).json();
  check('email: own words with blanks, safe HTML, one-click unsubscribe', r7?.counts.sent === 4 && got.Subject === 'Hello Asha' && full.HTML.includes('Dear Asha Rao') && !full.HTML.includes('<script>') && /One-Click/.test(head['List-Unsubscribe-Post']?.[0] ?? ''), [r7?.counts, got.Subject]);
  const link = head['List-Unsubscribe'][0].slice(1, -1), off = await call(link, { tenant: null, method: 'POST' }), forged = await call(`${link.slice(0, -3)}abc`, { tenant: null, method: 'POST' });
  const em2 = (await post(`/${em}/copy`, {})).body.id, pe = (await api(`/${em2}/preview`)).body;
  check('the unsubscribe link works once pressed, a changed link does not', off.status === 201 && forged.status === 404 && pe.left.opted_out === 1 && link.startsWith(API), [off.status, forged.status, pe.left]);

  // ── Errors from Meta ──
  const many = async (name, from, count, more = {}) => { const id = (await post('', { name, purpose: 'information', channel: 'whatsapp', templateId: remind.id, audience: { kind: 'numbers', agreed: true }, ...more })).body.id; await api(`/${id}/people`, { method: 'POST', raw: Buffer.from(Array.from({ length: count }, (_, i) => `P${i},${num(from + i)}`).join('\n')) }); await post(`/${id}/start`, {}); return id; };
  meta.refuse['*'] = { code: 131042, message: 'Payment issue' };
  const pay = await many('Payment', 40, 12), r8 = await done(pay, 'paused');
  delete meta.refuse['*'];
  const before = meta.sent.length; await post(`/${pay}/resume`, {}); const r9 = await done(pay);
  check('a payment problem at Meta stops the whole message, and Continue sends to everybody once', /payment/i.test(r8?.note ?? '') && r8.counts.waiting === 12 && r9?.counts.sent === 12 && meta.sent.length === before + 12, [r8?.note, r8?.counts, r9?.counts]);
  meta.refuse[wa(60)] = { code: 131026 }; meta.refuse[wa(61)] = { code: 131050 };
  const some = await many('Some', 60, 4), r10 = await done(some);
  check('a number that is not on WhatsApp fails alone, one that stopped marketing is remembered', r10?.counts.sent === 2 && r10.counts.failed === 1 && r10.counts.skipped === 1 && !!(await db.messageOptOut.findFirst({ where: { channel: 'whatsapp_marketing', address: wa(61) } })), r10?.counts);
  await hook(status(to(wa(62))[0].id, 'failed', { errors: [{ code: 131048, title: 'Spam' }] }));
  check('news of trouble that comes later does not reopen a finished message', (await api(`/${some}`)).body.status === 'sent', null);

  // ── Pause, cancel, plan, repeat ──
  meta.delay = 700; const sofar = meta.sent.length;
  const slow = await many('Slow', 70, 20, { perMinute: 120 });
  await until(() => meta.sent.length > sofar); await post(`/${slow}/pause`, {}); meta.delay = 0;
  const held = await until(async () => { const r = (await api(`/${slow}`)).body; return r.status === 'paused' && r.counts.waiting > 0 ? r : null; }), cancelled = await post(`/${slow}/cancel`, {}), r11 = await until(async () => { const r = (await api(`/${slow}`)).body; return r.counts.waiting === 0 ? r : null; });
  check('pause stops within a few people, cancel ends it', held?.counts.waiting > 0 && cancelled.status === 201 && r11?.status === 'cancelled' && r11.counts.skipped > 0, [held?.counts, r11?.counts]);
  const later = (await post('', { ...base, name: 'Later', purpose: 'reminder', templateId: remind.id })).body.id, inFuture = new Date(Date.now() + 3 * 86_400_000);
  const planned = await post(`/${later}/start`, { sendAt: inFuture.toISOString() });
  const edit = await api(`/${later}`, { method: 'PATCH', body: { name: 'New name' } });
  check('a plan waits for its time and cannot be changed behind its back', planned.status === 201 && (await api(`/${later}`)).body.status === 'scheduled' && edit.status === 400, [planned.body, edit.body]);
  const weekly = (await post('', { ...base, name: 'Weekly', purpose: 'reminder', templateId: remind.id })).body.id;
  await post(`/${weekly}/start`, { repeat: 'weekly' });
  const child = await until(async () => { const r = (await api(`?parent=${weekly}`)).body.rows; return r[0]?.status === 'sent' ? r[0] : null; }), parent = (await api(`/${weekly}`)).body;
  const gap = (new Date(parent.sendAt) - Date.now()) / 86_400_000;
  check('a weekly message sends today, makes its own report, and plans next week', child?.counts.sent >= 1 && parent.status === 'repeating' && gap > 6.9 && gap <= 7, [child, parent.sendAt]);

  // ── Licence, removed right, audit ──
  const tid = (await db.tenant.findUniqueOrThrow({ where: { slug: 'mycompany' } })).id;
  await db.tenantEntitlement.upsert({ where: { tenantId_featureKey: { tenantId: tid, featureKey: 'svc.bulk_messages' } }, create: { tenantId: tid, featureKey: 'svc.bulk_messages', enabled: false }, update: { enabled: false } });
  await db.bulkMessage.update({ where: { id: later }, data: { sendAt: new Date() } });
  const closed = await api(''); await new Promise((r) => setTimeout(r, 2500));
  const still = (await db.bulkMessage.findUniqueOrThrow({ where: { id: later } })).status;
  await db.tenantEntitlement.update({ where: { tenantId_featureKey: { tenantId: tid, featureKey: 'svc.bulk_messages' } }, data: { enabled: true } });
  check('without the licence nothing opens and nothing is sent', closed.status === 403 && still === 'scheduled', [closed.status, still]);
  const logs = await db.auditLog.findMany({ where: { tenantId: tid, entity: 'bulk_message' }, select: { action: true } });
  check('starting, stopping and downloading are in the audit log', ['started', 'paused', 'cancelled', 'retried', 'exported'].every((a) => logs.some((l) => l.action === `bulk_message.${a}`)), logs.length);
  // ── A remembered stop ends when the person agrees again ──
  const templated = () => call(`/api/v1/leads/${ids[1]}/whatsapp/template`, { ...M, method: 'POST', body: { templateId: remind.id } });
  await db.customer.update({ where: { id: people[1].customerId }, data: { whatsappOptOut: false } });
  const refused = await templated();
  const agreed = await call(`/api/v1/privacy/customers/${people[1].customerId}/consents`, { token: admin, workspace: VASTU, method: 'POST', body: { channel: 'whatsapp', granted: true } });
  const fine = await templated();
  check('a stop counts by number too, until the person agrees again', refused.body.code === 'OPTED_OUT' && agreed.status === 201 && fine.status === 201, [refused.status, refused.body, agreed.status, fine.status, fine.body]);
} finally { meta.close(); await db.$disconnect(); }
finish('bulk message');
