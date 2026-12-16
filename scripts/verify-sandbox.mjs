// End-to-end checks for slice 7.3 (sandbox): making a test copy of the organization, what is and is not copied,
// made-up sample leads, who can sign in, mail kept back from people outside the team, comparing with live and
// deploying chosen changes (add / change only, rules that use new stages, blocked field type changes), removal,
// expiry, and security: permissions, other organizations, validation, isolation of data, audit.
// Usage: npm run verify:sandbox   (API running with SANDBOX_SWEEP_MS=2000, fresh seed, Mailpit on :8025, DATABASE_URL set)
// Changes inside the sandbox are made straight in the database (owner role) to keep this script about the sandbox itself.

import { PrismaClient } from '@prisma/client';

const API = process.env.API_URL ?? 'http://localhost:4000';
const MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 500)}` : ''}`);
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
const loginRes = (id, tenant = 'mycompany') => call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier: id, password: PASSWORD } });
const login = async (id, tenant) => (await loginRes(id, tenant)).body.accessToken;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mails = async () => (await (await fetch(`${MAILPIT}/api/v1/messages?limit=200`)).json()).messages ?? [];

const db = new PrismaClient();
try {
  await fetch(`${MAILPIT}/api/v1/messages`, { method: 'DELETE' });
  const stamp = Date.now().toString(36);
  const admin = await login('admin@mycompany.local');
  const manager = await login('manager@mycompany.local');
  const abc = await login('admin@abc.local', 'abc');
  const live = await db.tenant.findUnique({ where: { slug: 'mycompany' } });
  const liveCount = async (model, tenantId = live.id) => db[model].count({ where: { tenantId } });
  const before = { Workspace: await liveCount('workspace'), LeadStage: await liveCount('leadStage'), Lead: await liveCount('lead'), Customer: await liveCount('customer'), User: await liveCount('user') };

  // ── Permissions and validation ──
  check('manager (not admin) cannot see sandboxes', (await call('/api/v1/sandbox', { token: manager })).status === 403);
  check('manager cannot make a sandbox', (await call('/api/v1/sandbox', { token: manager, method: 'POST', body: {} })).status === 403);
  const empty = await call('/api/v1/sandbox', { token: admin });
  check('admin sees no sandbox yet', empty.status === 200 && empty.body.inSandbox === false && empty.body.sandboxes.length === 0, empty.body);
  check('too many sample leads refused', (await call('/api/v1/sandbox', { token: admin, method: 'POST', body: { sampleLeads: 999 } })).status === 400);
  check('unknown fields refused', (await call('/api/v1/sandbox', { token: admin, method: 'POST', body: { sampleLeads: 5, copyCustomers: true } })).status === 400);

  // ── Make one ──
  const made = await call('/api/v1/sandbox', { token: admin, method: 'POST', body: { sampleLeads: 20 } });
  check('sandbox made', made.status === 201 && /^mycompany-sandbox-[0-9a-f]{4}$/.test(made.body.slug) && made.body.samples === 20, made.body);
  const SB = made.body.slug, SBID = made.body.id;
  check('copy reports what was copied', made.body.copied?.Workspace === before.Workspace && made.body.copied?.User === before.User, made.body.copied);
  const second = await call('/api/v1/sandbox', { token: admin, method: 'POST', body: {} });
  check('only one sandbox at a time', second.status === 400 && second.body.code === 'SANDBOX_LIMIT', second.body);

  const sbT = await db.tenant.findUnique({ where: { id: SBID } });
  check('sandbox points at live and expires in 30 days', sbT.sandboxOfId === live.id && Math.abs(sbT.sandboxExpiresAt - Date.now() - 30 * 86_400_000) < 120_000);
  check('business lines and stages copied', (await liveCount('workspace', SBID)) === before.Workspace && (await liveCount('leadStage', SBID)) === before.LeadStage);
  const liveRolePerms = await db.rolePermission.count({ where: { role: { tenantId: live.id } } });
  check('role permissions copied', (await db.rolePermission.count({ where: { role: { tenantId: SBID } } })) === liveRolePerms);
  const sbCustomers = await db.customer.findMany({ where: { tenantId: SBID } });
  check('no real customers copied: only the made-up ones', sbCustomers.length === 20 && sbCustomers.every((c) => c.email.endsWith('@example.invalid') && c.name.includes('Sample')), sbCustomers.slice(0, 2));
  check('20 sample leads', (await liveCount('lead', SBID)) === 20);
  for (const m of ['activity', 'apiKey', 'webhookEndpoint', 'session', 'mailAccount', 'ticket', 'invoice']) {
    if (!db[m]) continue;
    check(`nothing copied from ${m}`, (await db[m].count({ where: { tenantId: SBID } })) === 0);
  }
  check('integrations start switched off', (await db.integrationConnection.count({ where: { tenantId: SBID, status: { not: 'inactive' } } })) === 0);
  const sbPages = await db.landingPage.findMany({ where: { tenantId: SBID } });
  check('landing pages are not published in the sandbox', sbPages.every((p) => !p.isPublished && !p.customDomain));
  check('live organization untouched', (await liveCount('lead')) === before.Lead && (await liveCount('customer')) === before.Customer);

  // ── Who can sign in ──
  const sbAdminRes = await loginRes('admin@mycompany.local', SB);
  check('admin signs in to the sandbox with the same password', sbAdminRes.status === 201 || sbAdminRes.status === 200, sbAdminRes.body);
  const sbAdmin = sbAdminRes.body.accessToken;
  check('other team members are copied but cannot sign in', !(await loginRes('manager@mycompany.local', SB)).body.accessToken);
  const info = await call('/api/v1/sandbox/info', { tenant: SB, token: sbAdmin });
  check('banner info inside the sandbox', info.body.sandbox?.liveSlug === 'mycompany', info.body);
  check('no banner in live', (await call('/api/v1/sandbox/info', { token: admin })).body.sandbox === null);
  const inner = await call('/api/v1/sandbox', { tenant: SB, token: sbAdmin, method: 'POST', body: {} });
  check('a sandbox cannot make its own sandbox', inner.status === 403 && inner.body.code === 'IN_SANDBOX', inner.body);
  const buy = await call('/api/v1/billing/orders', { tenant: SB, token: sbAdmin, method: 'POST', body: {} });
  check('nothing can be bought from a sandbox', buy.status === 403 && buy.body.code === 'SANDBOX_NO_BILLING', buy.body);
  check('sandboxes are not listed as customers in the platform console', !(await db.tenant.findMany({ where: { sandboxOfId: null } })).some((t) => t.id === SBID));
  check('live token does not work on the sandbox', [401, 403].includes((await call('/api/v1/sandbox/info', { tenant: SB, token: admin })).status));
  const me = (await call('/api/v1/auth/me', { tenant: SB, token: sbAdmin })).body;
  const W = me.workspaces[0].id;
  const sbLeads = await call('/api/v1/leads?limit=100', { tenant: SB, token: sbAdmin, workspace: W });
  const rows = Array.isArray(sbLeads.body) ? sbLeads.body : sbLeads.body.items ?? [];
  check('sandbox leads are only sample leads', sbLeads.status === 200 && rows.length > 0 && rows.every((l) => /Sample/.test(l.name ?? '')), rows.slice(0, 2));

  // ── Mail stays inside the team ──
  const list = (await call('/api/v1/lists', { tenant: SB, token: sbAdmin, workspace: W, method: 'POST', body: { name: 'SB list', kind: 'static', workspaceId: W } })).body;
  const camp = (await call('/api/v1/email-campaigns', { tenant: SB, token: sbAdmin, workspace: W, method: 'POST', body: { name: 'SB mail', subject: 'Sandbox hello', listId: list.id } })).body;
  const outside = await call(`/api/v1/email-campaigns/${camp.id}/test`, { tenant: SB, token: sbAdmin, workspace: W, method: 'POST', body: { email: 'real.customer@example.com' } });
  const own = await call(`/api/v1/email-campaigns/${camp.id}/test`, { tenant: SB, token: sbAdmin, workspace: W, method: 'POST', body: {} });
  await sleep(800);
  const got = await mails();
  check('mail to an outside address is not sent', outside.status === 200 && !got.some((m) => m.To?.some((t) => t.Address === 'real.customer@example.com')), { outside, got: got.map((m) => m.To) });
  check('mail to the team is sent', own.status === 200 && got.some((m) => m.To?.some((t) => t.Address === 'admin@mycompany.local') && m.Subject.includes('Sandbox hello')));
  const outbox = await call(`/api/v1/sandbox/${SBID}/outbox`, { token: admin });
  check('kept mail is shown to the live admin', outbox.body.mails?.length === 1 && outbox.body.mails[0].to === 'real.customer@example.com', outbox.body);

  // ── Other organizations ──
  check('another organization cannot read the outbox', (await call(`/api/v1/sandbox/${SBID}/outbox`, { tenant: 'abc', token: abc })).status === 404);
  check('another organization cannot compare or deploy', (await call(`/api/v1/sandbox/${SBID}/changes`, { tenant: 'abc', token: abc })).status === 404 && (await call(`/api/v1/sandbox/${SBID}/deploy`, { tenant: 'abc', token: abc, method: 'POST', body: { items: [{ kind: 'stage', key: 'x' }] } })).status === 404);
  check('another organization cannot remove it', (await call(`/api/v1/sandbox/${SBID}`, { tenant: 'abc', token: abc, method: 'DELETE' })).status === 404);
  check('the live organization is not a "sandbox" to remove', (await call(`/api/v1/sandbox/${live.id}`, { token: admin, method: 'DELETE' })).status === 404);
  check('bad id refused', (await call('/api/v1/sandbox/not-a-uuid/changes', { token: admin })).status === 400);

  // ── Changes in the sandbox ──
  const none = await call(`/api/v1/sandbox/${SBID}/changes`, { token: admin });
  check('fresh sandbox has no changes', none.status === 200 && none.body.changes.length === 0, none.body.changes?.slice(0, 3));
  const NEWCOLOR = `#${Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, '0')}`, NEWSLA = 3 + Math.floor(Math.random() * 50);
  const sbPipe = await db.pipeline.findFirst({ where: { tenantId: SBID }, include: { stages: { orderBy: { position: 'asc' } } }, orderBy: { position: 'asc' } });
  const newStage = await db.leadStage.create({ data: { tenantId: SBID, pipelineId: sbPipe.id, name: `Site visit ${stamp}`, position: 99, color: '#d5efe9' } });
  await db.leadStage.update({ where: { id: sbPipe.stages[0].id }, data: { color: NEWCOLOR, slaDays: NEWSLA } });
  const sbWs = await db.workspace.findUnique({ where: { id: sbPipe.workspaceId } });
  await db.leadField.create({ data: { tenantId: SBID, workspaceId: sbWs.id, key: `budget_${stamp}`, label: `Budget band ${stamp}`, type: 'dropdown', options: ['Low', 'High'] } });
  const anyField = await db.leadField.findFirst({ where: { tenantId: SBID, workspaceId: sbWs.id, type: { not: 'dropdown' }, key: { not: `budget_${stamp}` } } });
  if (anyField) await db.leadField.update({ where: { id: anyField.id }, data: { type: 'dropdown', label: `${anyField.label} (changed)` } });
  const sbAdminUser = await db.user.findFirst({ where: { tenantId: SBID, email: 'admin@mycompany.local' } });
  await db.automationRule.create({ data: { tenantId: SBID, workspaceId: sbWs.id, name: `Move to site visit ${stamp}`, trigger: 'lead.created', actions: [{ type: 'change_stage', stageId: newStage.id }], createdById: sbAdminUser.id } });
  const label = await db.label.findFirst({ where: { tenantId: SBID } });
  if (label) await db.label.delete({ where: { id: label.id } });

  const ch = await call(`/api/v1/sandbox/${SBID}/changes`, { token: admin });
  const C = Object.fromEntries((ch.body.changes ?? []).map((c) => [`${c.action}:${c.label}`, c]));
  check('new stage listed as add', C[`add:Site visit ${stamp}`]?.kind === 'stage', ch.body.changes);
  check('changed stage lists the changed columns', C[`change:${sbPipe.stages[0].name}`]?.changed?.join(',') === 'color,slaDays', C[`change:${sbPipe.stages[0].name}`]);
  check('new field listed', !!C[`add:Budget band ${stamp}`]);
  check('rule that uses a sandbox-only stage is blocked until the stage goes first', C[`add:Move to site visit ${stamp}`]?.blockers?.length === 1, C[`add:Move to site visit ${stamp}`]);
  if (anyField) check('field type change is blocked', C[`change:${anyField.label} (changed)`]?.blockers?.some((b) => b.includes('type')), C[`change:${anyField.label} (changed)`]);
  check('a label deleted in the sandbox is not deleted in live', !ch.body.changes.some((c) => c.kind === 'label'));

  const badDeploy = await call(`/api/v1/sandbox/${SBID}/deploy`, { token: admin, method: 'POST', body: { items: [{ kind: 'customer', key: 'x' }] } });
  check('deploy of an unknown kind refused', badDeploy.status === 400);
  check('manager cannot deploy', (await call(`/api/v1/sandbox/${SBID}/deploy`, { token: manager, method: 'POST', body: { items: [{ kind: 'stage', key: 'x' }] } })).status === 403);
  const dep = await call(`/api/v1/sandbox/${SBID}/deploy`, { token: admin, method: 'POST', body: { items: ch.body.changes.map((c) => ({ kind: c.kind, key: c.key })) } });
  check('deploy runs', dep.status === 201 || dep.status === 200, dep.body);
  check('stage, field and rule deployed (rule after its stage)', [`Site visit ${stamp}`, `Budget band ${stamp}`, `Move to site visit ${stamp}`].every((l) => dep.body.done?.some((d) => d.label === l)), dep.body);
  if (anyField) check('field with a type change skipped', dep.body.skipped?.some((s) => s.label.includes('(changed)')), dep.body.skipped);
  const liveStage = await db.leadStage.findFirst({ where: { tenantId: live.id, name: `Site visit ${stamp}` } });
  const liveRule = await db.automationRule.findFirst({ where: { tenantId: live.id, name: `Move to site visit ${stamp}` } });
  check('live rule points at the live stage, not the sandbox one', liveStage && liveRule?.actions?.[0]?.stageId === liveStage.id, liveRule?.actions);
  const liveAdmin = await db.user.findFirst({ where: { tenantId: live.id, email: 'admin@mycompany.local' } });
  check('live rule made by the deploying admin', liveRule?.createdById === liveAdmin.id);
  const liveFirst = await db.leadStage.findUnique({ where: { id: (await db.sandboxLink.findFirst({ where: { tenantId: SBID, sandboxId: sbPipe.stages[0].id } })).liveId } });
  check('stage change applied in live', liveFirst.color === NEWCOLOR && liveFirst.slaDays === NEWSLA);
  if (label) check('label still in live', !!(await db.label.findFirst({ where: { tenantId: live.id, name: label.name } })));
  const after = await call(`/api/v1/sandbox/${SBID}/changes`, { token: admin });
  check('after deploy only the blocked change is left', after.body.changes.length === (anyField ? 1 : 0), after.body.changes);
  const audits = await db.auditLog.findMany({ where: { tenantId: live.id, entity: 'sandbox' }, orderBy: { at: 'asc' } }).catch(() => db.auditLog.findMany({ where: { tenantId: live.id, entity: 'sandbox' } }));
  check('audit has created and deployed', ['sandbox.created', 'sandbox.deployed'].every((a) => audits.some((x) => x.action === a)), audits.map((a) => a.action));

  // ── List and remove ──
  const listed = await call('/api/v1/sandbox', { token: admin });
  check('list shows the sandbox with kept mail count', listed.body.sandboxes?.[0]?.slug === SB && listed.body.sandboxes[0].heldMails === 1, listed.body.sandboxes);
  const del = await call(`/api/v1/sandbox/${SBID}`, { token: admin, method: 'DELETE' });
  check('sandbox removed', del.status === 200, del.body);
  check('its rows are gone', (await liveCount('lead', SBID)) === 0 && (await liveCount('user', SBID)) === 0 && (await liveCount('workspace', SBID)) === 0 && (await db.sandboxOutbox.count({ where: { tenantId: SBID } })) === 0);
  check('removed sandbox is closed', (await db.tenant.findUnique({ where: { id: SBID } })).status === 'cancelled' && !(await loginRes('admin@mycompany.local', SB)).body.accessToken);
  check('live still has everything', (await liveCount('workspace')) === before.Workspace && (await liveCount('lead')) === before.Lead && (await liveCount('user')) === before.User);
  check('removal audited', !!(await db.auditLog.findFirst({ where: { tenantId: live.id, action: 'sandbox.removed' } })));

  // ── Expiry ──
  const again = await call('/api/v1/sandbox', { token: admin, method: 'POST', body: { sampleLeads: 0 } });
  check('a new sandbox can be made after removal', again.status === 201 && again.body.samples === 0, again.body);
  await db.tenant.update({ where: { id: again.body.id }, data: { sandboxExpiresAt: new Date(Date.now() - 1000) } });
  check('expired sandbox refuses sign-in', !(await loginRes('admin@mycompany.local', again.body.slug)).body.accessToken);
  let gone = false;
  for (let i = 0; i < 20 && !gone; i++) { await sleep(500); gone = (await db.tenant.findUnique({ where: { id: again.body.id } })).status === 'cancelled'; }
  check('expired sandbox is removed by the sweeper', gone && (await liveCount('workspace', again.body.id)) === 0);
  const platformList = await db.tenant.count({ where: { sandboxOfId: { not: null }, status: { not: 'cancelled' } } });
  check('no sandboxes left open', platformList === 0);
} catch (e) {
  console.error(e);
  failures++;
} finally {
  await db.$disconnect();
}
console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll sandbox checks passed');
process.exit(failures ? 1 : 0);
