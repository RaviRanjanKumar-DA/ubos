// End-to-end checks for slice 6.7: Slack and Microsoft Teams. Channel alerts (only listening events and business
// lines, details left out unless allowed, text escaped, retries), the /ubos command (signatures, replays, linking with a
// one-time code, answers with the linked person's own permissions), and who may set it up.
// Usage: npm run verify:chatapps   (API running with CHAT_STANDIN_URL=http://localhost:4596, seeded)
import http from 'node:http';
import { createHmac } from 'node:crypto';

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
const STANDIN = 'http://localhost:4596';
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 500)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body, headers = {}, raw } = {}) {
  const h = { 'Content-Type': 'application/json', ...headers };
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  if (workspace) h['X-Workspace'] = workspace;
  const res = await fetch(API + path, { method, headers: h, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}
const login = async (id, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier: id, password: PASSWORD } })).body.accessToken;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms = 12_000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(300); } return null; };

// Stand-in for Slack / Teams channel webhooks: records posts; /slack/fail answers 500.
const posts = [];
const server = http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => {
    let body; try { body = JSON.parse(b); } catch { body = b; }
    posts.push({ path: req.url, body });
    if (req.url.startsWith('/slack/fail')) { res.writeHead(500); return res.end('boom'); }
    res.writeHead(req.url.startsWith('/teams') ? 202 : 200); res.end('ok');
  });
});
await new Promise((r) => server.listen(4596, r));

const admin = await login('admin@mycompany.local');
const manager = await login('manager@mycompany.local');
const rm = await login('arjun');
const abc = await login('admin@abc.local', 'abc');
const me = (await call('/api/v1/auth/me', { token: admin })).body;
const WS = Object.fromEntries(me.workspaces.map((w) => [w.name, w.id]));
const VASTU = WS['Vastu Consultation / Audit'], LOGO = WS['Logo Designing'];
const ARJUN = (await call('/api/v1/auth/me', { token: rm })).body.user.id;
const NEHA = (await call('/api/v1/auth/me', { token: manager })).body.user.id;
const S = String(Date.now()).slice(-6);
const SLACK_SECRET = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6';
const TEAMS_TOKEN = Buffer.from('teams-outgoing-webhook-token-123456').toString('base64');
const A = { token: admin };

const slackCmd = async (url, fields, { ts = Math.floor(Date.now() / 1000), secret = SLACK_SECRET, sig } = {}) => {
  const raw = new URLSearchParams({ command: '/ubos', team_id: 'T01', user_name: 'arjun.s', response_url: 'https://hooks.slack.com/commands/x', ...fields }).toString();
  const s = sig ?? `v0=${createHmac('sha256', secret).update(`v0:${ts}:${raw}`).digest('hex')}`;
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Slack-Request-Timestamp': String(ts), 'X-Slack-Signature': s }, body: raw });
  const text = await res.text(); let body; try { body = JSON.parse(text); } catch { body = text; }
  return { status: res.status, body };
};
const teamsCmd = async (url, text, from, token = TEAMS_TOKEN) => {
  const raw = JSON.stringify({ type: 'message', text: `<at>UBOS</at> ${text}`, from: { id: `29:${from}`, aadObjectId: from, name: 'Neha S' } });
  const sig = createHmac('sha256', Buffer.from(token, 'base64')).update(raw).digest('base64');
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `HMAC ${sig}` }, body: raw });
  return { status: res.status, body: await res.json().catch(() => null) };
};

let slackId = null, teamsId = null;
try {
  // ── Who may set it up ──
  check('a salesperson cannot see the connections', (await call('/api/v1/chat-apps', { token: rm })).status === 403);
  check('a business-line manager cannot add one', (await call('/api/v1/chat-apps', { token: manager, method: 'POST', body: { provider: 'slack', name: 'x' } })).status === 403);
  check('a webhook on another host is refused', (await call('/api/v1/chat-apps', { ...A, method: 'POST', body: { provider: 'slack', name: 'Evil', webhookUrl: 'https://evil.example.com/services/T/B/X' } })).body.code === 'INVALID_WEBHOOK');
  check('a look-alike Slack host is refused', (await call('/api/v1/chat-apps', { ...A, method: 'POST', body: { provider: 'slack', name: 'Evil', webhookUrl: 'https://hooks.slack.com.evil.io/services/T000/B000/XXXXXXXX' } })).body.code === 'INVALID_WEBHOOK');
  check('an internal address is refused', (await call('/api/v1/chat-apps', { ...A, method: 'POST', body: { provider: 'teams', name: 'Evil', webhookUrl: 'http://169.254.169.254/latest/meta-data' } })).body.code === 'INVALID_WEBHOOK');
  check('a weak signing secret is refused', (await call('/api/v1/chat-apps', { ...A, method: 'POST', body: { provider: 'slack', name: 'Weak', secret: 'short secret!!!!!!' } })).body.code === 'INVALID_SECRET');
  const sl = await call('/api/v1/chat-apps', { ...A, method: 'POST', body: { provider: 'slack', name: `Sales ${S}`, webhookUrl: `${STANDIN}/slack/hook-${S}`, secret: SLACK_SECRET } });
  slackId = sl.body.id;
  check('an admin connects Slack', sl.status === 201 && !!slackId, sl.body);
  const tm = await call('/api/v1/chat-apps', { ...A, method: 'POST', body: { provider: 'teams', name: `Ops ${S}`, webhookUrl: `${STANDIN}/teams/hook-${S}`, secret: TEAMS_TOKEN, includeDetails: true } });
  teamsId = tm.body.id;
  check('an admin connects Teams', tm.status === 201, tm.body);
  const list = (await call('/api/v1/chat-apps', A)).body;
  const slApp = list.apps.find((a) => a.id === slackId), tmApp = list.apps.find((a) => a.id === teamsId);
  check('saved addresses are never shown in full', slApp.webhook && !slApp.webhook.includes(`hook-${S}`) && !JSON.stringify(list).includes(SLACK_SECRET) && !JSON.stringify(list).includes(TEAMS_TOKEN), slApp.webhook);
  check('each connection has its own command address', slApp.commandUrl.includes('/public/chat-apps/mycompany/') && slApp.commandUrl !== tmApp.commandUrl);
  check('another organization does not see them', !(await call('/api/v1/chat-apps', { token: abc, tenant: 'abc' })).body.apps.some((a) => a.id === slackId));
  check('nor change them', (await call(`/api/v1/chat-apps/${slackId}`, { token: abc, tenant: 'abc', method: 'PATCH', body: { name: 'hacked' } })).status === 404);

  // ── Test message ──
  const t1 = await call(`/api/v1/chat-apps/${slackId}/test`, { ...A, method: 'POST' });
  check('a test message is posted to the channel', t1.body.ok === true && posts.some((p) => p.path === `/slack/hook-${S}` && JSON.stringify(p.body).includes('Test from')), t1.body);

  // ── Alerts ──
  check('alerts for an unknown business line are refused', (await call(`/api/v1/chat-apps/${slackId}/alerts`, { ...A, method: 'PUT', body: { alerts: [{ workspaceId: '00000000-0000-0000-0000-000000000000', events: ['lead.created'] }] } })).body.code === 'INVALID_WORKSPACE');
  check('an unknown event is refused', (await call(`/api/v1/chat-apps/${slackId}/alerts`, { ...A, method: 'PUT', body: { alerts: [{ workspaceId: null, events: ['user.password_changed'] }] } })).status === 400);
  check('Slack listens to new leads in Vastu only', (await call(`/api/v1/chat-apps/${slackId}/alerts`, { ...A, method: 'PUT', body: { alerts: [{ workspaceId: VASTU, events: ['lead.created', 'lead.won'] }] } })).status === 200);
  await call(`/api/v1/chat-apps/${teamsId}/alerts`, { ...A, method: 'PUT', body: { alerts: [{ workspaceId: null, events: ['lead.created'] }] } });
  const nameV = `Chat <!channel> *Vastu* ${S}`;
  const mob = `98406${S.slice(-5)}`;
  const lv = await call('/api/v1/leads', { token: manager, workspace: VASTU, method: 'POST', body: { name: nameV, mobile: mob, email: `chat${S}@example.com`, source: 'website', ownerId: NEHA, customFields: { property_type: 'Home' } } });
  check('a lead is made', lv.status === 201, lv.body);
  const slPost = await waitFor(() => posts.find((p) => p.path === `/slack/hook-${S}` && JSON.stringify(p.body).includes(`${S}`) && JSON.stringify(p.body).includes('New lead')));
  check('Slack gets the new lead', !!slPost, posts.map((p) => p.path));
  const slText = JSON.stringify(slPost?.body ?? {});
  check('Slack: names cannot ping the channel', slText.includes('&lt;!channel&gt;') && !slText.includes('<!channel>'), slText.slice(0, 300));
  check('Slack: no mobile or email unless allowed', !slText.includes(mob) && !slText.includes(`chat${S}@example.com`));
  check('Slack: a button opens the lead in UBOS', slText.includes(`/app/leads/${lv.body.id}`));
  const tmPost = await waitFor(() => posts.find((p) => p.path === `/teams/hook-${S}` && JSON.stringify(p.body).includes(S)));
  const tmText = JSON.stringify(tmPost?.body ?? {});
  check('Teams gets an Adaptive Card', !!tmPost && tmText.includes('AdaptiveCard') && tmText.includes('Action.OpenUrl'), tmText.slice(0, 200));
  check('Teams: details shown when the channel allows them', tmText.includes(mob));
  check('Teams: Markdown in names is neutralised', tmText.includes('\\\\*Vastu\\\\*') || tmText.includes('\\*Vastu\\*'), tmText.slice(0, 400));
  const before = posts.filter((p) => p.path === `/slack/hook-${S}`).length;
  await call('/api/v1/leads', { token: manager, workspace: LOGO, method: 'POST', body: { name: `Chat Logo ${S}`, mobile: `98405${S.slice(-5)}`, source: 'website' } });
  await waitFor(() => posts.some((p) => p.path === `/teams/hook-${S}` && JSON.stringify(p.body).includes(`Chat Logo ${S}`)));
  await sleep(1500);
  check('Slack is not told about other business lines', posts.filter((p) => p.path === `/slack/hook-${S}`).length === before);
  const log = (await call(`/api/v1/chat-apps/${slackId}/deliveries`, A)).body;
  check('the alert log lists what was sent', log.some((d) => d.status === 'delivered' && d.summary.includes('New lead')), log.slice(0, 2));

  // ── Failing channel: retries and a visible error ──
  await call(`/api/v1/chat-apps/${slackId}`, { ...A, method: 'PATCH', body: { webhookUrl: `${STANDIN}/slack/fail-${S}` } });
  const t2 = await call(`/api/v1/chat-apps/${slackId}/test`, { ...A, method: 'POST' });
  check('a failing channel says why', t2.body.ok === false && /500/.test(t2.body.error ?? ''), t2.body);
  check('…and shows it on the connection', (await call('/api/v1/chat-apps', A)).body.apps.find((a) => a.id === slackId).lastError?.includes('500'));
  await call(`/api/v1/chat-apps/${slackId}`, { ...A, method: 'PATCH', body: { webhookUrl: `${STANDIN}/slack/hook-${S}` } });

  // ── /ubos in Slack ──
  const slUrl = slApp.commandUrl;
  check('a request without a signature is refused', (await fetch(slUrl, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'text=help&user_id=U1' })).status === 401);
  check('a wrong signature is refused', (await slackCmd(slUrl, { text: 'help', user_id: 'UARJUN' }, { secret: 'wrongwrongwrongwrongwrongwrong12' })).status === 401);
  check('an old (replayed) request is refused', (await slackCmd(slUrl, { text: 'help', user_id: 'UARJUN' }, { ts: Math.floor(Date.now() / 1000) - 600 })).status === 401);
  check('a made-up command address finds nothing', (await slackCmd(slUrl.replace(/[^/]+$/, 'abcdefghijklmnopqrstuvwx'), { text: 'help', user_id: 'UARJUN' })).status === 404);
  check('another organization\'s address with this key finds nothing', (await slackCmd(slUrl.replace('/mycompany/', '/abc/'), { text: 'help', user_id: 'UARJUN' })).status === 404);
  const help = await slackCmd(slUrl, { text: 'help', user_id: 'UARJUN' });
  check('help answers only the person who asked', help.status === 200 && help.body.response_type === 'ephemeral' && help.body.text.includes('/ubos tasks'), help.body);
  const notLinked = await slackCmd(slUrl, { text: nameV.slice(0, 10), user_id: 'UARJUN' });
  check('nothing is found before linking', notLinked.body.text.includes('Link your UBOS account first'), notLinked.body);
  check('a wrong link code is refused', (await slackCmd(slUrl, { text: 'link ABCD2345', user_id: 'UARJUN' })).body.text.includes('wrong or has expired'));
  const code = (await call('/api/v1/me/chat-links/code', { token: rm, method: 'POST' })).body;
  check('a person gets a one-time link code', /^[A-Z2-9]{8}$/.test(code.code ?? ''), code);
  const abcApp = (await call('/api/v1/chat-apps', { token: abc, tenant: 'abc', method: 'POST', body: { provider: 'slack', name: 'ABC Slack', secret: SLACK_SECRET } })).body.id;
  const abcCode = (await call('/api/v1/me/chat-links/code', { token: abc, tenant: 'abc', method: 'POST' })).body;
  const abcTry = (await slackCmd(slUrl, { text: `link ${abcCode.code}`, user_id: 'UEVIL' })).body;
  check('another organization\'s code does not work here', /^[A-Z2-9]{8}$/.test(abcCode.code ?? '') && abcTry.text.includes('wrong or has expired'), [abcCode, abcTry]);
  if (abcApp) await call(`/api/v1/chat-apps/${abcApp}`, { token: abc, tenant: 'abc', method: 'DELETE' });
  const linked = await slackCmd(slUrl, { text: `link ${code.code}`, user_id: 'UARJUN' });
  check('Arjun links his Slack account', linked.body.text.includes('Linked to'), linked.body);
  check('the code works only once', (await slackCmd(slUrl, { text: `link ${code.code}`, user_id: 'UEVIL' })).body.text.includes('wrong or has expired'));
  // Arjun (own leads only) searches for Neha's lead: not visible.
  const hidden = await slackCmd(slUrl, { text: `Vastu* ${S}`, user_id: 'UARJUN' });
  const hidden2 = await slackCmd(slUrl, { text: mob, user_id: 'UARJUN' });
  check('Arjun cannot find a colleague\'s lead', hidden.body.text.includes('No leads') && hidden2.body.text.includes('No leads'), [hidden.body, hidden2.body]);
  const own = await call('/api/v1/leads', { token: rm, workspace: VASTU, method: 'POST', body: { name: `Chat Own ${S}`, mobile: `98404${S.slice(-5)}`, source: 'website', customFields: { property_type: 'Home' } } });
  const found = await slackCmd(slUrl, { text: `Chat Own ${S}`, user_id: 'UARJUN' });
  check('Arjun finds his own lead, with a link', found.body.text.includes(`Chat Own ${S}`) && found.body.text.includes(`/app/leads/${own.body.id}`), found.body);
  check('answers never carry the mobile number', !found.body.text.includes(`98404${S.slice(-5)}`));
  check('another Slack user is still not linked', (await slackCmd(slUrl, { text: `Chat Own ${S}`, user_id: 'UOTHER' })).body.text.includes('Link your UBOS account first'));
  const tasks = await slackCmd(slUrl, { text: 'tasks', user_id: 'UARJUN' });
  check('tasks answers', tasks.status === 200 && typeof tasks.body.text === 'string', tasks.body);
  const tk = await slackCmd(slUrl, { text: 'ticket 999999', user_id: 'UARJUN' });
  check('a ticket you cannot see is not shown', /No ticket|cannot see/.test(tk.body.text), tk.body);
  // Admin sees who linked; unlinking from UBOS stops answers.
  const links = (await call(`/api/v1/chat-apps/${slackId}/links`, A)).body;
  check('the admin sees who linked', links.some((l) => l.externalName === 'arjun.s'), links);
  const mine = (await call('/api/v1/me/chat-links', { token: rm })).body;
  check('Arjun sees his link', mine.links.some((l) => l.app === `Sales ${S}`));
  check('nobody else can remove Arjun\'s link', (await call(`/api/v1/me/chat-links/${mine.links[0].id}`, { token: manager, method: 'DELETE' })).status === 404);
  await call(`/api/v1/me/chat-links/${mine.links.find((l) => l.app === `Sales ${S}`).id}`, { token: rm, method: 'DELETE' });
  check('after unlinking, nothing is found', (await slackCmd(slUrl, { text: `Chat Own ${S}`, user_id: 'UARJUN' })).body.text.includes('Link your UBOS account first'));

  // ── /ubos in Teams ──
  const tmUrl = tmApp.commandUrl;
  check('Teams: a wrong signature is refused', (await teamsCmd(tmUrl, 'help', NEHA, Buffer.from('another-token-xxxxxxxxxxxxxxxx').toString('base64'))).status === 401);
  const tcode = (await call('/api/v1/me/chat-links/code', { token: manager, method: 'POST' })).body.code;
  const tl = await teamsCmd(tmUrl, `link ${tcode}`, NEHA);
  check('Teams: Neha links her account', tl.status === 200 && tl.body.text.includes('Linked to'), tl.body);
  const tf = await teamsCmd(tmUrl, `find ${S}`, NEHA);
  check('Teams: Neha (manager) finds the Vastu leads', tf.body.text.includes('Chat Own') && tf.body.text.includes('Vastu'), tf.body);

  // ── Switching off and rotating ──
  const rot = await call(`/api/v1/chat-apps/${slackId}/rotate-key`, { ...A, method: 'POST' });
  check('a new command address replaces the old one', rot.body.commandUrl !== slUrl && (await slackCmd(slUrl, { text: 'help', user_id: 'UARJUN' })).status === 404);
  await call(`/api/v1/chat-apps/${slackId}`, { ...A, method: 'PATCH', body: { isActive: false } });
  check('a switched-off connection answers nothing', (await slackCmd(rot.body.commandUrl, { text: 'help', user_id: 'UARJUN' })).status === 404);
  const audit = (await call('/api/v1/audit-logs?entity=chat_app&limit=50', A)).body;
  const acts = (audit.items ?? audit.rows ?? audit).map((x) => x.action);
  check('set-up, linking and changes are audited', ['chat_app.created', 'chat_app.alerts_saved', 'chat_app.linked', 'chat_app.key_rotated'].every((x) => acts.includes(x)), acts);
} finally {
  for (const id of [slackId, teamsId]) if (id) await call(`/api/v1/chat-apps/${id}`, { ...A, method: 'DELETE' });
  server.close();
}
console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll Slack & Teams checks passed');
process.exit(failures ? 1 : 0);
