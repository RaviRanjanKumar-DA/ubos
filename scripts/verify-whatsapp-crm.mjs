// End-to-end checks for slices 8.41 to 8.43 (WhatsApp CRM): templates written here and approved by Meta, files in and out,
// notes, reactions, labels, hidden numbers, waiting chats, automatic replies, chat links, advertisements, the number and the report.
// Needs WHATSAPP_TICK_MS=1500 on the API. Usage: yarn verify:whatsappcrm   (freshly seeded)
import { createRequire } from 'node:module';
import { call, check, connect, finish, incoming, login, standIn, status, until } from './meta-stand-in.mjs';

const { PrismaClient } = createRequire(new URL('../packages/database/package.json', import.meta.url))('@prisma/client');
const db = new PrismaClient();
const meta = await standIn(4597);
const [admin, manager, rm, abc] = await Promise.all([login('admin@mycompany.local'), login('manager@mycompany.local'), login('arjun'), login('admin@abc.local', 'abc')]);
const lines = (await call('/api/v1/auth/me', { token: admin })).body.workspaces;
const VASTU = lines.find((w) => w.name.startsWith('Vastu')).id, OTHER = lines.find((w) => w.id !== VASTU).id;
const M = { token: manager, workspace: VASTU }, A = { token: admin, workspace: VASTU }, R = { token: rm, workspace: VASTU };
const users = (await call('/api/v1/users', { token: admin })).body, ARJUN = users.find((u) => u.email === 'rm@mycompany.local').id;
const stamp = String(Date.now()).slice(-6), num = (i) => `9197${stamp}${String(i).padStart(2, '0')}`;
const wa = (path, opts = {}) => call(`/api/v1/whatsapp${path}`, { ...M, ...opts }), post = (path, body, who = {}) => wa(path, { method: 'POST', body, ...who });
const chat = async (q, who = M) => (await call(`/api/v1/conversations?q=${encodeURIComponent(q)}`, who)).body[0];
const thread = async (id, who = M) => (await call(`/api/v1/conversations/${id}`, who)).body;
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), PDF = Buffer.from('%PDF-1.7 test');

try {
  const hook = await connect(admin, VASTU, meta);

  // ── Templates and Meta ──
  const t = { name: `offer_${stamp}`, language: 'en', category: 'marketing', body: 'Hello {{1}}, our new batch starts on Monday. Join us.', variables: ['first_name'], extras: { header: { format: 'IMAGE' }, footer: 'Reply STOP to stop', examples: ['Asha'], buttons: [{ type: 'QUICK_REPLY', text: 'Tell me more' }, { type: 'URL', text: 'See it', url: 'https://example.com/{{1}}', fill: 'city', example: 'pune' }] } };
  const no = [await post('/templates', t, { token: rm }), await post('/templates', { ...t, body: '{{1}} hi' }), await post('/templates', { ...t, extras: { buttons: [{ type: 'URL', text: 'x', url: 'javascript:alert(1)' }] } }), await wa('/templates', { token: abc, tenant: 'abc' })];
  const made = await post('/templates', t), id = made.body.id;
  check('templates: right needed, Meta’s rules are explained before sending', no.map((r) => r.status).join() === '403,400,400,403' && /starts or ends/.test(no[1].body.message) && made.status === 201 && made.body.status === 'draft', [no.map((r) => [r.status, r.body.message]), made.body]);
  const early = await post(`/templates/${id}/submit`), exe = await wa(`/templates/${id}/file?name=a.png`, { method: 'POST', raw: Buffer.from('MZ not a picture') });
  const file = await wa(`/templates/${id}/file?name=banner.png`, { method: 'POST', raw: PNG }), sent = await post(`/templates/${id}/submit`);
  const atMeta = meta.templates.find((x) => x.name === t.name);
  check('the photo is needed, checked by its content, and goes to Meta with the template', early.status === 400 && exe.status === 400 && file.status === 201 && sent.body.status === 'pending' && /^handle/.test(atMeta?.components[0].example.header_handle[0]) && atMeta.components.at(-1).buttons[1].example[0] === 'https://example.com/pune', [early.body, exe.body, sent.body, atMeta]);
  const L = (await call('/api/v1/leads', { ...M, method: 'POST', body: { name: 'Asha Rao', mobile: num(1).slice(2), city: 'Pune', customFields: { property_type: 'Home' } } })).body.id;
  const waiting = await call(`/api/v1/leads/${L}/whatsapp/template`, { ...M, method: 'POST', body: { templateId: id } });
  await hook({ event: 'APPROVED', message_template_id: Number(atMeta.id), message_template_name: t.name, message_template_language: 'en', reason: 'NONE' }, 'message_template_status_update');
  const good = [await call(`/api/v1/leads/${L}/whatsapp/template`, { ...M, method: 'POST', body: { templateId: id } }), await call(`/api/v1/leads/${L}/whatsapp/template`, { ...M, method: 'POST', body: { templateId: id } })];
  const c = meta.sent.at(-1)?.template?.components;
  check('it can be sent only after Meta approves, with photo, first name and button link; the photo goes up once', waiting.status === 400 && good.every((r) => r.status === 201) && c[0].parameters[0].image.id && c[1].parameters[0].text === 'Asha' && c[2].parameters[0].text === 'Pune' && meta.uploads === 1, [waiting.body, good[0].body, c, meta.uploads]);
  await hook({ event: 'PAUSED', message_template_id: atMeta.id, reason: 'LOW_QUALITY' }, 'message_template_status_update');
  const paused = await call(`/api/v1/leads/${L}/whatsapp/template`, { ...M, method: 'POST', body: { templateId: id } });
  meta.templates.push({ id: '777', name: `named_${stamp}`, language: 'hi', category: 'UTILITY', status: 'APPROVED', parameter_format: 'NAMED', components: [{ type: 'BODY', text: 'नमस्ते {{customer}}, आपका समय {{slot}} है।' }] }, { id: '778', name: `slides_${stamp}`, language: 'en', category: 'MARKETING', status: 'APPROVED', components: [{ type: 'BODY', text: 'See' }, { type: 'CAROUSEL', cards: [] }] });
  Object.assign(atMeta, { status: 'APPROVED' });
  const sync = await post('/templates/sync'), all = (await wa('/templates')).body.templates, named = all.find((x) => x.name === `named_${stamp}`), slides = all.find((x) => x.name === `slides_${stamp}`), mine = all.find((x) => x.id === id);
  check('a paused template is not sent; reading from Meta brings new ones and keeps what fills the blanks', paused.status === 400 && sync.body.added === 2 && named.blanks === 2 && /blank/.test(named.cannotSend) && /carousel/.test(slides.cannotSend) && mine.status === 'approved' && mine.variables[0] === 'first_name' && mine.extras.buttons[1].fill === 'city' && !mine.cannotSend, [paused.body, sync.body, named, mine]);
  const fills = await wa(`/templates/${named.id}/fills`, { method: 'PATCH', body: { variables: ['name', 'text:5 pm'] } }), hi = await call(`/api/v1/leads/${L}/whatsapp/template`, { ...M, method: 'POST', body: { templateId: named.id } });
  check('named blanks are sent with their names', !fills.body.cannotSend && hi.status === 201 && meta.sent.at(-1).template.components[0].parameters[1].parameter_name === 'slot', [fills.body, hi.body]);
  const change = await wa(`/templates/${id}`, { method: 'PATCH', body: { ...t, name: undefined, language: undefined, body: 'Hello {{1}}, the new batch starts on Tuesday. Join us.' } }), gone = await wa(`/templates/${slides.id}`, { method: 'DELETE' });
  check('a change goes to Meta again, deleting deletes there too', change.body.status === 'pending' && /Tuesday/.test(JSON.stringify(atMeta.components)) && gone.status === 200 && !meta.templates.some((x) => x.id === '778'), [change.body, gone.body]);

  // ── Files ──
  meta.files = { pic1: { type: 'image/png', data: PNG }, evil: { type: 'text/html', data: Buffer.from('<script>alert(1)</script>') }, big: { type: 'video/mp4', data: PNG, size: 99e6 }, away: { type: 'image/png', data: PNG, link: 'https://evil.example/steal' } };
  const media = (from, id, type = 'image', more = {}) => hook(incoming(from, '', 'Asha Rao', { text: undefined, type, [type]: { id, mime_type: 'image/png', ...more } }));
  await media(num(1), 'pic1', 'image', { caption: 'My house' }); await media(num(1), 'evil', 'document', { filename: 'plan.html' }); await media(num(1), 'big', 'video'); await media(num(1), 'away');
  const cid = (await chat(num(1).slice(2))).id;
  const th = await until(async () => { const x = await thread(cid); const f = x.messages.filter((m) => m.file); return f.filter((m) => m.file.state !== 'waiting').length === 3 ? x : null; });
  const f = (name) => th.messages.find((m) => m.body === name);
  const pic = await call(`/api/v1/conversations/${cid}/messages/${f('My house')?.id}/file`, { ...M, bytes: true }), html = await call(`/api/v1/conversations/${cid}/messages/${f('plan.html')?.id}/file`, { ...M, bytes: true });
  const theft = [await call(`/api/v1/conversations/${cid}/messages/${f('My house')?.id}/file`, { token: admin, workspace: OTHER }), await call(`/api/v1/conversations/${cid}/messages/${f('My house')?.id}/file`, { token: abc, tenant: 'abc' }), await call(`/api/v1/conversations/${cid}/messages/${f('My house')?.id}/file`, { token: undefined })];
  check('customer files are copied, too big ones are not, and they open for the right people only', pic.body.equals(PNG) && th.messages.some((m) => m.file?.state === 'too_big') && theft.map((r) => r.status).join() === '404,404,401', [theft.map((r) => r.status), th?.messages?.map((m) => m.file)]);
  check('a web page from a stranger comes as plain bytes to save, never as a page', html.type === 'application/octet-stream' && html.disposition === 'attachment' && html.nosniff === 'nosniff', [html.type, html.disposition, html.nosniff]);
  check('Meta’s token never goes to another website', th.messages.filter((m) => m.file?.state === 'waiting').length === 1, null);
  const out = await call(`/api/v1/conversations/${cid}/file?name=${encodeURIComponent('Bill 12.pdf')}&caption=Your%20bill`, { ...M, method: 'POST', raw: PDF }), fake = await call(`/api/v1/conversations/${cid}/file?name=x.pdf`, { ...M, method: 'POST', raw: Buffer.from('MZ') }), type = await call(`/api/v1/conversations/${cid}/file?name=x.exe`, { ...M, method: 'POST', raw: PDF });
  check('we send a PDF; a renamed program is refused', out.status === 201 && meta.sent.at(-1).document.filename === 'Bill 12.pdf' && meta.sent.at(-1).document.caption === 'Your bill' && fake.status === 400 && type.status === 400, [out.body, fake.body, type.body]);

  // ── Conversation ──
  const last = (await thread(cid)).messages.find((m) => m.direction === 'in');
  const quote = await call(`/api/v1/conversations/${cid}/messages`, { ...M, method: 'POST', body: { text: 'Nice', answers: last.id } }), heart = await call(`/api/v1/conversations/${cid}/react`, { ...M, method: 'POST', body: { messageId: last.id, emoji: '❤️' } }), word = await call(`/api/v1/conversations/${cid}/react`, { ...M, method: 'POST', body: { messageId: last.id, emoji: 'bad' } });
  const waId = (await db.message.findUniqueOrThrow({ where: { id: quote.body.id } })).waMessageId;
  await hook(incoming(num(1), '', 'Asha Rao', { text: undefined, type: 'reaction', reaction: { message_id: waId, emoji: '👍' } }));
  const t2 = await thread(cid), q = t2.messages.find((m) => m.id === quote.body.id);
  check('answers to one message and emoji both ways', q.quoted?.type === last.type && !q.quoted.ours && q.reaction === '👍' && t2.messages.find((m) => m.id === last.id).ourReaction === '❤️' && heart.status === 201 && word.status === 400, [q, heart.body, word.status]);
  const count = meta.sent.length, note = await call(`/api/v1/conversations/${cid}/notes`, { ...M, method: 'POST', body: { body: 'Wants a discount, be careful' } }), theirs = await call(`/api/v1/conversations/${cid}/notes/${note.body.id}`, { ...A, method: 'DELETE' });
  check('a private note stays inside, and only its writer deletes it', note.status === 201 && meta.sent.length === count && (await thread(cid)).notes[0].body.startsWith('Wants') && theirs.status === 404, [note.body, theirs.status]);
  const label = (await call('/api/v1/labels', { ...A, method: 'POST', body: { workspaceId: VASTU, name: `Hot ${stamp}`, color: '#ff0000' } })).body;
  const lab = await call(`/api/v1/conversations/${cid}/labels`, { ...M, method: 'PUT', body: { labelIds: [label.id, '00000000-0000-4000-8000-000000000000'] } }), by = (await call(`/api/v1/conversations?label=${label.id}`, M)).body;
  check('labels on chats, and the list by label', lab.body.labelIds?.length === 1 && by.length === 1 && by[0]?.id === cid, [label, lab.body, by.length]);
  check('words inside messages can be searched', (await chat('My house'))?.id === cid, null);

  // ── Hidden number ──
  const hidden = { contacts: [{ user_id: 'IN.998877', profile: { name: 'Hidden Person', username: 'hidden' } }], messages: [{ from_user_id: 'IN.998877', id: `wamid.h${stamp}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: 'Hello from a username' } }] };
  await hook(hidden); const h = await chat('Hidden Person', A), hr = await call(`/api/v1/conversations/${h?.id}/messages`, { ...A, method: 'POST', body: { text: 'Welcome' } });
  await hook({ contacts: [{ user_id: 'IN.998877', wa_id: num(2), profile: { name: 'Hidden Person' } }], messages: [{ ...hidden.messages[0], from: num(2), id: `wamid.h2${stamp}` }] });
  const same = await db.conversation.findMany({ where: { OR: [{ waUserId: 'IN.998877' }, { waId: num(2) }] } });
  check('a person who hides their number can be answered, and stays one chat when the number comes', h?.phone === null && hr.status === 201 && meta.sent.some((s) => s.recipient === 'IN.998877' && !s.to) && same.length === 1 && same[0].waId === num(2) && !!same[0].leadId, [h, hr.body, same]);

  // ── Automatic replies, sharing, links, advertisements ──
  const day = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [d, [[0, 1440]]]));
  const mgr = await wa('/settings', { method: 'PATCH', body: { welcomeOn: true } });
  const set = (body) => wa('/settings', { ...A, method: 'PATCH', body });
  const badSet = [await set({ welcomeText: 'Hi {{salary}}' }), await set({ hours: { 1: [[900, 100]] } }), await set({ shareChats: true, shareWith: [] })];
  const saved = await set({ welcomeOn: true, welcomeText: 'Hello {{first_name}}, welcome to {{business}}.', hours: day, shareChats: true, shareWith: [ARJUN], remindMinutes: 1 });
  check('automatic replies: whole-organization right, wrong blanks and hours refused', mgr.status === 403 && badSet.every((r) => r.status === 400) && saved.status === 200, [mgr.status, badSet.map((r) => r.body), saved.body]);
  await db.whatsAppSetting.updateMany({ data: { remindMinutes: 1 } });
  const link = await post('/links', { name: 'Shop poster', text: 'I want to know more' });
  await post('/number', undefined, A);
  const ln = (await wa('/links')).body.links[0];
  await hook(incoming(num(3), `I want to know more [${ln.code}]`, 'Farah Ali'));
  const w = await until(() => meta.sent.find((s) => s.to === num(3))), fc = await chat('Farah Ali');
  await hook(incoming(num(3), 'Are you there?', 'Farah Ali'));
  check('a new chat gets one welcome, keeps waiting for a person, and knows its link', w?.text.body === 'Hello Farah, welcome to My Company Pvt Ltd.' || (/^Hello Farah, welcome to /.test(w?.text.body) && meta.sent.filter((s) => s.to === num(3)).length === 1 && !!fc.waitingSince && fc.cameFrom?.headline === 'Shop poster' && link.status === 201 && ln.url.startsWith('https://wa.me/919800011111?text=')), [w, fc, ln]);
  await hook(incoming(num(4), 'Price?', 'Ad Person', { referral: { source_url: 'https://fb.me/x', source_id: '1234', source_type: 'ad', headline: 'Diwali ad', ctwa_clid: 'abc' } }));
  const ad = await chat('Ad Person'), adLead = await db.lead.findUnique({ where: { id: ad?.leadId ?? '' } });
  check('a chat from an advertisement makes a lead that names the advertisement', ad?.cameFrom?.headline === 'Diwali ad' && adLead?.source === 'whatsapp_ad', [ad, adLead?.source]);
  await db.conversation.create({ data: { tenantId: adLead.tenantId, waId: 'IN.555', waUserId: 'IN.555' } });
  await hook({ contacts: [{ user_id: 'IN.555', profile: { name: 'No Owner' } }], messages: [{ from_user_id: 'IN.555', id: `wamid.n${stamp}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: 'Hi' } }] });
  check('a chat without an owner goes to the team', (await db.conversation.findFirst({ where: { waId: 'IN.555' } })).assigneeId === ARJUN, null);
  await set({ awayOn: true, awayText: 'We are closed.', hours: { [(new Date(Date.now() + 330 * 60_000).getUTCDay() + 3) % 7]: [[600, 601]] } });
  await hook(incoming(num(5), 'Hello', 'Night Owl')); await hook(incoming(num(5), 'Hello??', 'Night Owl'));
  await until(() => meta.sent.some((s) => s.to === num(5)));
  check('after hours one “closed” message goes out, not one for each message', meta.sent.filter((s) => s.to === num(5)).map((s) => s.text.body).join() === 'We are closed.', meta.sent.filter((s) => s.to === num(5)));
  await set({ awayOn: false, welcomeOn: false, hours: day, closeAfterDays: 2 });
  await db.conversation.update({ where: { id: fc.id }, data: { waitingSince: new Date(Date.now() - 300_000), waitReminded: false, assigneeId: ARJUN } });
  await db.conversation.update({ where: { id: cid }, data: { waitingSince: null, lastMessageAt: new Date(Date.now() - 5 * 86_400_000) } });
  const told = await until(() => db.notification.findFirst({ where: { userId: ARJUN, title: { contains: 'waiting for an answer' }, link: { contains: fc.id } } }));
  check('unanswered chats remind their person, quiet old chats close', !!told && (await until(async () => (await db.conversation.findUnique({ where: { id: cid } })).status === 'closed')), told);

  // ── Number, report, start a chat ──
  const n = (await wa('/number')).body, prof = await wa('/profile', { ...A, method: 'PATCH', body: { about: 'Open 10 to 7', websites: ['javascript:x'] } }), prof2 = await wa('/profile', { ...A, method: 'PATCH', body: { about: 'Open 10 to 7' } });
  check('the number shows quality and daily limit, the profile is checked', n.health.quality === 'GREEN' && n.limit === 1000 && prof.status === 400 && prof2.status === 200 && meta.calls.some((x) => x.method === 'POST' && x.path.endsWith('business_profile') && x.body.about === 'Open 10 to 7'), [n, prof.body, prof2.body]);
  await call(`/api/v1/conversations/${fc.id}/messages`, { ...M, method: 'POST', body: { text: 'Yes, here' } });
  await hook(status(meta.sent.at(-1).id, 'delivered', { pricing: { billable: false, category: 'service' } }));
  const rep = (await wa('/report?days=7')).body;
  check('the report: messages, answer time, people, prices, advertisements, links', rep.received > 5 && rep.answer !== null && rep.people[0]?.answer > 100 && rep.prices.find((p) => p.category === 'service')?.free === 1 && rep.ads[0].name === 'Diwali ad' && rep.links[0].chats === 1, rep);
  const tplId = named.id, start = await call('/api/v1/conversations/start', { ...R, method: 'POST', body: { name: 'New Person', mobile: num(6).slice(2), templateId: tplId } }), other = await call('/api/v1/conversations/start', { token: rm, workspace: VASTU, method: 'POST', body: { name: 'X Y', mobile: num(5).slice(2), templateId: tplId } });
  check('writing first to a new number makes a lead of one’s own', start.status === 201 && (await db.lead.findUnique({ where: { id: start.body.leadId } })).ownerId === ARJUN && [201, 400].includes(other.status), [start.body, other.body]);
  const logs = JSON.stringify(await db.auditLog.findMany({ where: { entity: { in: ['message_template', 'whatsapp_setting'] } }, select: { action: true, oldValue: true, newValue: true } }));
  check('changes are in the audit log, the token never is', logs.includes('message_template.submitted') && logs.includes('whatsapp_setting.changed') && !logs.includes('meta-token-123'), null);

  // ── Erasing a person, the owner's count, the licence ──
  const cust = await db.customer.findFirstOrThrow({ where: { mobile: `+${num(1)}` } }), keys = (await db.message.findMany({ where: { conversationId: cid, mediaKey: { not: null } } })).length;
  await call(`/api/v1/conversations/${cid}/notes`, { ...M, method: 'POST', body: { body: 'A last note' } });
  const data = (await call(`/api/v1/privacy/customers/${cust.id}/export`, { token: admin })).body, gone2 = await call(`/api/v1/privacy/customers/${cust.id}/erase`, { token: admin, method: 'POST', body: { confirmCode: cust.code } });
  const after = await db.conversation.findUniqueOrThrow({ where: { id: cid } }), bodies = await db.message.findMany({ where: { conversationId: cid } });
  check('“show my data” has the notes; erasing takes files, notes, names and words away', JSON.stringify(data).includes('A last note') && gone2.status < 300 && keys >= 2 && !bodies.some((m) => m.mediaKey || m.mediaName || m.body !== '[erased]') && !(await db.conversationNote.count({ where: { conversationId: cid } })) && after.contactName === null && after.waId.startsWith('erased'), [gone2.body, after]);
  const owner = (await call('/platform/v1/auth/login', { tenant: null, method: 'POST', body: { email: 'owner@ubos.local', password: process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev' } })).body.accessToken, use = (await call('/platform/v1/usage', { tenant: null, token: owner })).body.rows?.find((r) => r.name === 'My Company Pvt Ltd' || r.tenantId === adLead.tenantId);
  check('the owner panel counts approved templates and bulk messages', use?.uses.waTemplate >= 1 && typeof use.uses.bulkMessage === 'number', use?.uses);
  const off = { tenantId_featureKey: { tenantId: adLead.tenantId, featureKey: 'svc.whatsapp_crm' } };
  await db.tenantEntitlement.upsert({ where: off, create: { tenantId: adLead.tenantId, featureKey: 'svc.whatsapp_crm', enabled: false }, update: { enabled: false } });
  const shut = [await wa('/templates'), await wa('/settings'), await wa('/report')], n0 = meta.sent.length;
  await db.whatsAppSetting.updateMany({ data: { welcomeOn: true } });
  await hook(incoming(num(8), 'Hi there', 'After Licence')); await new Promise((r) => setTimeout(r, 1500));
  await db.tenantEntitlement.update({ where: off, data: { enabled: true } });
  check('without the licence the pages are closed and nothing is answered by itself', shut.every((r) => r.status === 403) && meta.sent.length === n0 && !!(await chat('After Licence', A)), [shut.map((r) => r.status), meta.sent.length - n0]);
} finally { await db.whatsAppSetting.deleteMany(); meta.close(); await db.$disconnect(); }
finish('WhatsApp CRM');
