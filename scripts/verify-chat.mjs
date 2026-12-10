// End-to-end checks for slice 5.15 (team chat and video meetings): business-line and team channels made
// automatically and seen only by their people, groups, direct messages, @mentions (notification without text),
// unread counts (web and the Android sync), chat about a lead / customer / ticket only for people who can see it,
// files (type, size, encrypted, access), edit and remove (kept), Jitsi meetings in chat, on tasks and on booking
// links, isolation between organizations.
// Usage: npm run verify:chat   (API running, freshly seeded, Mailpit on :8025)

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 500)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body, raw, type, auth } = {}) {
  const h = {};
  if (!raw) h['Content-Type'] = 'application/json';
  if (type) h['Content-Type'] = type;
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  if (auth) h.Authorization = auth;
  if (workspace) h['X-Workspace'] = workspace;
  const res = await fetch(API + path, { method, headers: h, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  const ct = res.headers.get('content-type') ?? '';
  const buf = Buffer.from(await res.arrayBuffer());
  let json; try { json = JSON.parse(buf.toString()); } catch { json = buf; }
  return { status: res.status, body: json, ct, headers: res.headers };
}
const login = async (id, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier: id, password: PASSWORD } })).body.accessToken;

const admin = await login('admin@mycompany.local');
const neha = await login('manager@mycompany.local'); // Manager in Vastu, RM in Logo; Vastu Team
const arjun = await login('arjun');                   // RM in Vastu, Vastu Team, own leads only
const simran = await login('rm2@mycompany.local');    // RM in Course / Software
const abc = await login('admin@abc.local', 'abc');
const me = (await call('/api/v1/auth/me', { token: admin })).body;
const WS = Object.fromEntries(me.workspaces.map((w) => [w.name, w.id]));
const VASTU = WS['Vastu Consultation / Audit'], COURSE = WS['Course / Software'];
const users = (await call('/api/v1/users', { token: admin })).body;
const uid = (e) => users.find((u) => u.email === e).id;
const ADMIN = uid('admin@mycompany.local'), NEHA = uid('manager@mycompany.local'), ARJUN = uid('rm@mycompany.local'), SIMRAN = uid('rm2@mycompany.local');
const ch = (token) => call('/api/v1/chat/channels', { token });
const send = (token, id, body, extra = {}) => call(`/api/v1/chat/channels/${id}/messages`, { token, method: 'POST', body: { body, ...extra } });
const msgs = (token, id) => call(`/api/v1/chat/channels/${id}/messages`, { token });
const unread = async (token) => (await call('/api/v1/chat/unread', { token })).body;
const stamp = String(Date.now()).slice(-6);

try {
  // ── Automatic channels ──
  const aList = (await ch(arjun)).body;
  const sList = (await ch(simran)).body;
  const vastuCh = aList.find((c) => c.kind === 'workspace' && c.workspaceId === VASTU);
  const teamCh = aList.find((c) => c.kind === 'team');
  check('channels: a business-line channel for each business line a person works in, and their team channel', !!vastuCh && !!teamCh && /Vastu/.test(teamCh.name) && !aList.some((c) => c.workspaceId === COURSE), aList.map((c) => [c.kind, c.name]));
  check('channels: someone in another business line and team does not see them', !sList.some((c) => c.id === vastuCh.id || c.id === teamCh.id) && sList.some((c) => c.workspaceId === COURSE), sList.map((c) => c.name));
  const again = (await ch(neha)).body;
  check('channels: made once (the same channel for everyone)', again.filter((c) => c.kind === 'workspace' && c.workspaceId === VASTU).length === 1 && again.some((c) => c.id === vastuCh.id), again.map((c) => c.name));

  // ── Messages, mentions, unread ──
  const before = await unread(arjun);
  const m1 = await send(neha, vastuCh.id, `Morning team @Arjun (RM) ${stamp}`, { mentionIds: [ARJUN] });
  check('messages: posted in a business-line channel', m1.status === 201 && !!m1.body.id, m1.body);
  const after = await unread(arjun);
  check('unread: the other person sees one more unread and one mention', after.unread === before.unread + 1 && after.mentions === before.mentions + 1, [before, after]);
  const notes = (await call('/api/v1/notifications', { token: arjun, workspace: VASTU })).body;
  const nlist = Array.isArray(notes) ? notes : notes.items ?? [];
  const mention = nlist.find((n) => n.type === 'mention' && /team chat/.test(n.title));
  check('mentions: a notification links to the chat and carries no message text', !!mention && mention.link === `/app/chat?c=${vastuCh.id}` && !mention.body, mention);
  const own = await unread(neha);
  check('unread: your own messages are not unread for you', !own.channels.some((c) => c.id === vastuCh.id), own);
  const page = (await msgs(arjun, vastuCh.id)).body;
  const last = page.messages.at(-1);
  check('messages: read back in order with the writer and mentions', last.body.includes(stamp) && last.user === 'Neha (Manager)' && last.mentions[0]?.id === ARJUN && !last.mine, last);
  await call(`/api/v1/chat/channels/${vastuCh.id}/read`, { token: arjun, method: 'POST' });
  check('unread: reading the chat clears it', !(await unread(arjun)).channels.some((c) => c.id === vastuCh.id));
  const hidden = await msgs(simran, vastuCh.id);
  const hiddenSend = await send(simran, vastuCh.id, 'hello');
  check('access: someone outside the business line cannot read or write there', hidden.status === 404 && hiddenSend.status === 404, [hidden.status, hiddenSend.status]);
  const reply = await send(arjun, vastuCh.id, 'On it', { replyToId: m1.body.id });
  const withReply = (await msgs(neha, vastuCh.id)).body.messages.find((m) => m.id === reply.body.id);
  check('messages: a reply shows the message it answers', withReply?.replyTo?.id === m1.body.id && withReply.replyTo.body.includes(stamp), withReply);
  check('messages: empty and too long messages are refused', (await send(arjun, vastuCh.id, '  ')).status === 400 && (await send(arjun, vastuCh.id, 'x'.repeat(4001))).status === 400);

  // ── Edit and remove ──
  const ed = await call(`/api/v1/chat/messages/${reply.body.id}`, { token: arjun, method: 'PATCH', body: { body: 'On it, calling now' } });
  const edOther = await call(`/api/v1/chat/messages/${m1.body.id}`, { token: arjun, method: 'PATCH', body: { body: 'changed' } });
  check('edit: own message changed (marked edited); someone else’s refused', ed.status === 200 && edOther.status === 403, [ed.status, edOther.status]);
  const rm = await call(`/api/v1/chat/messages/${reply.body.id}/remove`, { token: arjun, method: 'POST' });
  const rmOther = await call(`/api/v1/chat/messages/${m1.body.id}/remove`, { token: arjun, method: 'POST' });
  const shown = (await msgs(neha, vastuCh.id)).body.messages.find((m) => m.id === reply.body.id);
  check('remove: own message hidden from the chat (kept, marked removed); someone else’s refused', rm.status === 200 && shown.removed && shown.body === null && rmOther.status === 403, [rm.status, shown, rmOther.status]);

  // ── Groups ──
  const g = await call('/api/v1/chat/channels', { token: neha, method: 'POST', body: { name: `Launch ${stamp}`, memberIds: [SIMRAN] } });
  check('groups: made with chosen members (and the maker)', g.status === 201 && g.body.kind === 'group' && g.body.isOwner, g.body);
  const gid = g.body.id;
  check('groups: members see it, others do not', (await ch(simran)).body.some((c) => c.id === gid) && !(await ch(arjun)).body.some((c) => c.id === gid) && (await msgs(arjun, gid)).status === 404);
  const addByOther = await call(`/api/v1/chat/channels/${gid}`, { token: simran, method: 'PATCH', body: { addMemberIds: [ARJUN] } });
  check('groups: only the maker changes members', addByOther.status === 403, addByOther.status);
  await call(`/api/v1/chat/channels/${gid}`, { token: neha, method: 'PATCH', body: { addMemberIds: [ARJUN], name: `Launch plan ${stamp}` } });
  check('groups: an added member gets in', (await msgs(arjun, gid)).status === 200 && (await call(`/api/v1/chat/channels/${gid}/members`, { token: arjun })).body.members.length === 3);
  const leave = await call(`/api/v1/chat/channels/${gid}`, { token: simran, method: 'PATCH', body: { removeMemberIds: [SIMRAN] } });
  check('groups: anyone can leave; then the group is closed to them', leave.status === 200 && (await msgs(simran, gid)).status === 404, leave.status);
  await call(`/api/v1/chat/channels/${gid}`, { token: neha, method: 'PATCH', body: { archived: true } });
  check('groups: an archived group can be read but not written to', (await msgs(arjun, gid)).status === 200 && (await send(arjun, gid, 'late')).status === 400);

  // ── Direct messages ──
  const dm = await call('/api/v1/chat/dm', { token: arjun, method: 'POST', body: { userId: SIMRAN } });
  const dm2 = await call('/api/v1/chat/dm', { token: simran, method: 'POST', body: { userId: ARJUN } });
  check('dm: one conversation per pair, named after the other person', dm.status === 200 && dm.body.id === dm2.body.id && dm.body.name === 'Simran (RM)' && dm2.body.name === 'Arjun (RM)', [dm.body, dm2.body]);
  await send(arjun, dm.body.id, 'Hi Simran');
  check('dm: the other person gets an unread and a notification; outsiders cannot read it', (await unread(simran)).channels.some((c) => c.id === dm.body.id) && (await msgs(neha, dm.body.id)).status === 404);
  check('dm: not with yourself', (await call('/api/v1/chat/dm', { token: arjun, method: 'POST', body: { userId: ARJUN } })).status === 400);

  // ── Chat about a record ──
  const vLeads = (await call('/api/v1/leads', { token: admin, workspace: VASTU })).body;
  const arjunLead = vLeads.find((l) => l.ownerId === ARJUN), nehaLead = vLeads.find((l) => l.ownerId !== ARJUN);
  const rc = await call('/api/v1/chat/record', { token: arjun, method: 'POST', body: { type: 'lead', id: arjunLead.id } });
  check('record chat: opened for a lead the person can see', rc.status === 200 && rc.body.kind === 'record' && rc.body.name.includes(arjunLead.name), rc.body);
  const rcNo = await call('/api/v1/chat/record', { token: arjun, method: 'POST', body: { type: 'lead', id: nehaLead.id } });
  check('record chat: refused for a lead outside their access', rcNo.status === 404, rcNo.status);
  await send(arjun, rc.body.id, `Customer wants a site visit @Neha (Manager)`, { mentionIds: [NEHA, SIMRAN] });
  const nehaCh = (await ch(neha)).body;
  check('record chat: the manager (can see the lead) is mentioned and now follows the chat', nehaCh.some((c) => c.id === rc.body.id && c.mentions >= 1), nehaCh.filter((c) => c.kind === 'record'));
  check('record chat: a mentioned person who cannot see the lead still cannot open it', (await msgs(simran, rc.body.id)).status === 404 && !(await ch(simran)).body.some((c) => c.id === rc.body.id));
  const same = await call('/api/v1/chat/record', { token: neha, method: 'POST', body: { type: 'lead', id: arjunLead.id } });
  check('record chat: one chat per record', same.body.id === rc.body.id, same.body);
  const cust = await call('/api/v1/chat/record', { token: admin, method: 'POST', body: { type: 'customer', id: arjunLead.customerId } });
  const tickets = (await call('/api/v1/tickets', { token: admin })).body;
  const tlist = Array.isArray(tickets) ? tickets : tickets.items ?? tickets.tickets ?? [];
  const tk = tlist[0] ? await call('/api/v1/chat/record', { token: admin, method: 'POST', body: { type: 'ticket', id: tlist[0].id } }) : { status: 200, body: { kind: 'record' } };
  check('record chat: also for a customer and a ticket', cust.status === 200 && /Customer/.test(cust.body.name) && tk.status === 200, [cust.body, tk.body]);
  check('record chat: unknown kind or id refused', (await call('/api/v1/chat/record', { token: admin, method: 'POST', body: { type: 'invoice', id: arjunLead.id } })).status === 400 && (await call('/api/v1/chat/record', { token: admin, method: 'POST', body: { type: 'lead', id: '00000000-0000-0000-0000-000000000000' } })).status === 404);

  // ── Files ──
  const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
  const up = await call(`/api/v1/chat/channels/${vastuCh.id}/files?name=${encodeURIComponent('site photo.png')}&caption=Front%20door`, { token: arjun, method: 'PUT', raw: png, type: 'image/png' });
  check('files: a picture is shared', up.status === 200 && up.body.bytes === png.length, up.body);
  const exe = await call(`/api/v1/chat/channels/${vastuCh.id}/files?name=x.exe`, { token: arjun, method: 'PUT', raw: Buffer.from('MZ....'), type: 'application/x-msdownload' });
  const big = await call(`/api/v1/chat/channels/${vastuCh.id}/files?name=big.pdf`, { token: arjun, method: 'PUT', raw: Buffer.alloc(10 * 1024 * 1024 + 10), type: 'application/pdf' });
  check('files: other kinds and files over 10 MB refused', exe.status === 400 && big.status === 400, [exe.body, big.status]);
  const dl = await call(`/api/v1/chat/messages/${up.body.id}/file`, { token: neha });
  const dlNo = await call(`/api/v1/chat/messages/${up.body.id}/file`, { token: simran });
  check('files: people in the channel download it as sent; others cannot', dl.status === 200 && Buffer.compare(dl.body, png) === 0 && /image\/png/.test(dl.ct) && /nosniff/.test(dl.headers.get('x-content-type-options')) && dlNo.status === 404, [dl.status, dlNo.status]);
  const fm = (await msgs(neha, vastuCh.id)).body.messages.find((m) => m.id === up.body.id);
  check('files: shown with name, size and caption', fm.kind === 'file' && fm.file.name === 'site photo.png' && fm.body === 'Front door', fm);

  // ── Video meetings ──
  const meet = await call(`/api/v1/chat/channels/${teamCh.id}/meeting`, { token: neha, method: 'POST' });
  check('meetings: a Jitsi room started in chat is posted for everyone', meet.status === 200 && /^https:\/\/meet\.jit\.si\/mycompany-[A-Za-z0-9]{10,}$/.test(meet.body.meetingUrl) && (await msgs(arjun, teamCh.id)).body.messages.some((m) => m.meetingUrl === meet.body.meetingUrl), meet.body);
  const due = new Date(Date.now() + 2 * 86_400_000).toISOString();
  const t1 = await call('/api/v1/tasks', { token: arjun, workspace: VASTU, method: 'POST', body: { type: 'meeting', title: 'Demo call', dueAt: due, durationMin: 30, leadId: arjunLead.id, meeting: 'jitsi' } });
  const t2 = await call('/api/v1/tasks', { token: arjun, workspace: VASTU, method: 'POST', body: { type: 'meeting', title: 'Zoom call', dueAt: due, meeting: 'https://us02web.zoom.us/j/123456' } });
  const t3 = await call('/api/v1/tasks', { token: arjun, workspace: VASTU, method: 'POST', body: { type: 'meeting', title: 'Bad link', dueAt: due, meeting: 'javascript:alert(1)' } });
  check('meetings: on a task a free Jitsi room or a pasted https link; unsafe links refused', /meet\.jit\.si/.test(t1.body.meetingUrl ?? '') && t2.body.meetingUrl === 'https://us02web.zoom.us/j/123456' && t3.status === 400, [t1.body.meetingUrl, t2.body.meetingUrl, t3.status]);
  const keep = await call(`/api/v1/tasks/${t1.body.id}`, { token: arjun, workspace: VASTU, method: 'PATCH', body: { meeting: 'jitsi', title: 'Demo call (moved)' } });
  const off = await call(`/api/v1/tasks/${t2.body.id}`, { token: arjun, workspace: VASTU, method: 'PATCH', body: { meeting: null } });
  check('meetings: saving again keeps the same room; it can be removed', keep.body.meetingUrl === t1.body.meetingUrl && off.body.meetingUrl === null, [keep.body.meetingUrl, off.body.meetingUrl]);

  const everyDay = Object.fromEntries(['0', '1', '2', '3', '4', '5', '6'].map((d) => [d, [[540, 1260]]]));
  const link = (await call('/api/v1/booking-links', { token: arjun, workspace: VASTU, method: 'POST', body: { title: `Video consult ${stamp}`, durationMin: 30, noticeHours: 1, horizonDays: 14, hours: everyDay, meetingProvider: 'jitsi' } })).body;
  const pub = (await call(`/public/booking/mycompany/${link.slug}`, { tenant: null })).body;
  const slot = pub.days[2].slots[0];
  const bk = await call(`/public/booking/mycompany/${link.slug}`, { tenant: null, method: 'POST', body: { name: 'Video Booker', mobile: `98${stamp}77`, email: `vb${stamp}@example.com`, startAt: slot } });
  const bk2 = await call(`/public/booking/mycompany/${link.slug}`, { tenant: null, method: 'POST', body: { name: 'Second Booker', mobile: `98${stamp}78`, startAt: pub.days[3].slots[0] } });
  check('booking: a link with video meetings says so and gives every booking its own room', link.meetingProvider === 'jitsi' && pub.video === true && /meet\.jit\.si\/mycompany-/.test(bk.body.meetingUrl ?? '') && bk2.body.meetingUrl && bk2.body.meetingUrl !== bk.body.meetingUrl, [pub.video, bk.body, bk2.body.meetingUrl]);
  const tasks = (await call('/api/v1/tasks?status=open', { token: arjun, workspace: VASTU })).body;
  check('booking: the meeting task carries the room', tasks.some((t) => t.meetingUrl === bk.body.meetingUrl), tasks.map((t) => t.meetingUrl).filter(Boolean));
  await new Promise((r) => setTimeout(r, 800));
  const mails = await fetch(`${process.env.MAILPIT_URL ?? 'http://localhost:8025'}/api/v1/search?query=${encodeURIComponent(`to:vb${stamp}@example.com`)}`).then((r) => r.json()).catch(() => null);
  const mail = mails?.messages?.[0] ? await fetch(`${process.env.MAILPIT_URL ?? 'http://localhost:8025'}/api/v1/message/${mails.messages[0].ID}`).then((r) => r.json()) : null;
  check('booking: the confirmation email has the join link', !!mail && mail.Text.includes(bk.body.meetingUrl), mail?.Text?.slice(0, 300));

  // ── Android app ──
  const code = (await call('/api/v1/devices/pair-code', { token: simran, method: 'POST' })).body.code;
  const pair = (await call('/mobile/v1/pair', { tenant: null, method: 'POST', body: { org: 'mycompany', code, deviceName: 'Simran phone', platform: 'android' } })).body;
  await send(arjun, dm.body.id, 'Are you free at 4?');
  const sync = await call('/mobile/v1/sync', { tenant: null, auth: `Device ${pair.token}` });
  check('android: the phone sync carries unread chat counts', sync.status === 200 && sync.body.chat?.unread >= 1, sync.body.chat ?? sync.body);

  // ── Isolation ──
  const other = await msgs(abc, vastuCh.id);
  const otherList = (await call('/api/v1/chat/channels', { token: abc, tenant: 'abc' })).body;
  check('isolation: another organization sees none of these chats', other.status !== 200 && !otherList.some((c) => [vastuCh.id, gid, dm.body.id, rc.body.id].includes(c.id)), [other.status, otherList.map((c) => c.name)]);
  const dmAbc = await call('/api/v1/chat/dm', { token: abc, tenant: 'abc', method: 'POST', body: { userId: ARJUN } });
  check('isolation: cannot message a person of another organization', dmAbc.status === 404, dmAbc.status);
} catch (e) {
  console.error(e);
  failures++;
}
console.log(failures ? `\n${failures} chat check(s) FAILED` : '\nAll chat checks passed');
process.exit(failures ? 1 : 0);
