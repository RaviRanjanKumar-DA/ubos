import { BadRequestException, NotFoundException, UnauthorizedException } from '../../http/exceptions';
import { Logger } from '../../common/logger';
import type { Request } from 'express';
import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { CHAT_EVENTS, CHAT_HELP, CHAT_PROVIDERS, LINK_CODE_ALPHABET, parseChatCommand, slackEscape, teamsEscape, validChatWebhook, validLinkCode, type ChatEvent, type ChatProvider } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { DbService } from '../../common/db.service';
import { auth, ctx, tenantId } from '../../common/context';
import { perWorkspace } from '../../common/per-workspace';
import { parse } from '../../common/errors';
import { authFor } from '../../common/auth-for';
import { scopeFilter, ticketScope } from '../../common/scope';
import { shape } from '../../common/chat-alerts';
import { decrypt, encrypt, sha256 } from '../../auth/crypto';
import { asTenantWith, rateLimit } from '../integration-runtime';
import { apiBase } from '../connected/providers';
import { ChatDispatcher, chatStandin, PAUSE_AFTER } from './chat-dispatcher';
import { controller, header, param } from '../../http/router';
import { appBase } from '../../common/addresses';

const Provider = z.enum(Object.keys(CHAT_PROVIDERS) as [ChatProvider, ...ChatProvider[]]);
const Url = z.string().trim().max(600);
const Secret = z.string().trim().min(16).max(200);
const AppBody = z.object({ provider: Provider, name: z.string().trim().min(2).max(80), webhookUrl: Url.optional(), secret: Secret.optional(), includeDetails: z.boolean().default(false) });
const AppPatch = z.object({ name: z.string().trim().min(2).max(80).optional(), webhookUrl: Url.nullable().optional(), secret: Secret.nullable().optional(), includeDetails: z.boolean().optional(), isActive: z.boolean().optional() });
const Alerts = z.object({ alerts: z.array(z.object({ workspaceId: z.string().uuid().nullable(), events: z.array(z.enum(Object.keys(CHAT_EVENTS) as [ChatEvent, ...ChatEvent[]])).min(1).max(20) })).max(20) });

const newKey = () => randomBytes(18).toString('base64url');
const LINK_MINUTES = 10;

/** Settings → Slack & Teams (6.7): channels for alerts and the /ubos command. Organization admins with integrations.manage. */
export class ChatAppsController {
  constructor(private db: DbService, private dispatcher: ChatDispatcher) {}

  private checkUrl(provider: ChatProvider, url: string) {
    if (!validChatWebhook(provider, url, chatStandin())) {
      throw new BadRequestException({ code: 'INVALID_WEBHOOK', message: provider === 'slack' ? 'Paste a Slack incoming webhook address (https://hooks.slack.com/…)' : 'Paste the Teams Workflows webhook address (https://…logic.azure.com/… or …powerplatform.com/…)' });
    }
  }
  private checkSecret(provider: ChatProvider, s: string) {
    if (provider === 'slack' && !/^[A-Za-z0-9]{16,128}$/.test(s)) throw new BadRequestException({ code: 'INVALID_SECRET', message: 'Paste the Signing Secret from your Slack app (Basic Information)' });
    if (provider === 'teams' && (!/^[A-Za-z0-9+/]+={0,2}$/.test(s) || Buffer.from(s, 'base64').length < 16)) throw new BadRequestException({ code: 'INVALID_SECRET', message: 'Paste the security token Teams showed when you made the outgoing webhook' });
  }

  list() {
    return this.db.tenant(async (tx) => {
      const [apps, workspaces] = await Promise.all([
        tx.chatApp.findMany({ orderBy: { createdAt: 'asc' }, include: { alerts: { orderBy: { createdAt: 'asc' } }, _count: { select: { links: true } } } }),
        tx.workspace.findMany({ where: { isArchived: false }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      ]);
      const slug = ctx().tenant!.slug;
      return {
        providers: Object.entries(CHAT_PROVIDERS).map(([value, label]) => ({ value, label })),
        events: Object.entries(CHAT_EVENTS).map(([value, label]) => ({ value, label })),
        workspaces,
        apps: apps.map((a) => ({
          id: a.id, provider: a.provider, name: a.name, includeDetails: a.includeDetails, isActive: a.isActive,
          webhook: a.webhookUrlEnc ? maskUrl(decryptSafe(a.webhookUrlEnc)) : null, hasSecret: !!a.secretEnc,
          commandUrl: `${apiBase()}/public/chat-apps/${slug}/${a.commandKey}`,
          paused: a.failureCount >= PAUSE_AFTER, failureCount: a.failureCount, lastStatus: a.lastStatus, lastError: a.lastError, lastSentAt: a.lastSentAt, lastCommandAt: a.lastCommandAt,
          linkedPeople: a._count.links, alerts: a.alerts.map((x) => ({ id: x.id, workspaceId: x.workspaceId, events: x.events })),
        })),
      };
    });
  }

  create(body: unknown) {
    const input = parse(AppBody, body);
    if (input.webhookUrl) this.checkUrl(input.provider, input.webhookUrl);
    if (input.secret) this.checkSecret(input.provider, input.secret);
    return this.db.tenant(async (tx) => {
      if ((await tx.chatApp.count()) >= 20) throw new BadRequestException({ code: 'TOO_MANY', message: 'At most 20 Slack / Teams connections' });
      const a = await tx.chatApp.create({ data: { tenantId: tenantId(), provider: input.provider, name: input.name, webhookUrlEnc: input.webhookUrl ? encrypt(input.webhookUrl) : null, secretEnc: input.secret ? encrypt(input.secret) : null, commandKey: newKey(), includeDetails: input.includeDetails, createdById: auth().userId } });
      await this.db.audit(tx, { entity: 'chat_app', entityId: a.id, action: 'chat_app.created', newValue: { provider: a.provider, name: a.name, webhook: !!input.webhookUrl, commands: !!input.secret, includeDetails: a.includeDetails } });
      return { id: a.id };
    });
  }

  update(id: string, body: unknown) {
    const input = parse(AppPatch, body);
    return this.db.tenant(async (tx) => {
      const a = await this.app(tx, id);
      const provider = a.provider as ChatProvider;
      if (input.webhookUrl) this.checkUrl(provider, input.webhookUrl);
      if (input.secret) this.checkSecret(provider, input.secret);
      const data: Prisma.ChatAppUpdateInput = {
        ...(input.name !== undefined ? { name: input.name } : {}), ...(input.includeDetails !== undefined ? { includeDetails: input.includeDetails } : {}), ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(input.webhookUrl !== undefined ? { webhookUrlEnc: input.webhookUrl ? encrypt(input.webhookUrl) : null, failureCount: 0, lastError: null } : {}),
        ...(input.secret !== undefined ? { secretEnc: input.secret ? encrypt(input.secret) : null } : {}),
      };
      await tx.chatApp.update({ where: { id }, data });
      await this.db.audit(tx, { entity: 'chat_app', entityId: id, action: 'chat_app.updated', oldValue: { name: a.name, includeDetails: a.includeDetails, isActive: a.isActive }, newValue: { ...input, webhookUrl: input.webhookUrl === undefined ? undefined : input.webhookUrl ? 'changed' : 'removed', secret: input.secret === undefined ? undefined : input.secret ? 'changed' : 'removed' } });
      return { ok: true };
    });
  }

  remove(id: string) {
    return this.db.tenant(async (tx) => {
      const a = await this.app(tx, id);
      await tx.chatApp.delete({ where: { id } });
      await this.db.audit(tx, { entity: 'chat_app', entityId: id, action: 'chat_app.deleted', oldValue: { provider: a.provider, name: a.name } });
      return { ok: true };
    });
  }

  /** A new command address; the old one stops working at once (if it leaked). */
  rotate(id: string) {
    return this.db.tenant(async (tx) => {
      await this.app(tx, id);
      const a = await tx.chatApp.update({ where: { id }, data: { commandKey: newKey() } });
      await this.db.audit(tx, { entity: 'chat_app', entityId: id, action: 'chat_app.key_rotated' });
      return { commandUrl: `${apiBase()}/public/chat-apps/${ctx().tenant!.slug}/${a.commandKey}` };
    });
  }

  saveAlerts(id: string, body: unknown) {
    const { alerts } = parse(Alerts, body);
    return this.db.tenant(async (tx) => {
      await this.app(tx, id);
      const ws = [...new Set(alerts.map((a) => a.workspaceId).filter(Boolean))] as string[];
      if (ws.length && (await tx.workspace.count({ where: { id: { in: ws }, isArchived: false } })) !== ws.length) throw new BadRequestException({ code: 'INVALID_WORKSPACE', message: 'Unknown business line' });
      await tx.chatAlert.deleteMany({ where: { appId: id } });
      if (alerts.length) await tx.chatAlert.createMany({ data: alerts.map((a) => ({ tenantId: tenantId(), appId: id, workspaceId: a.workspaceId, events: [...new Set(a.events)] })) });
      await this.db.audit(tx, { entity: 'chat_app', entityId: id, action: 'chat_app.alerts_saved', newValue: { alerts } });
      return { ok: true };
    });
  }

  /** Sends a test message now and says how it went. */
  async test(id: string) {
    const d = await this.db.tenant(async (tx) => {
      const a = await this.app(tx, id);
      if (!a.webhookUrlEnc) throw new BadRequestException({ code: 'NO_WEBHOOK', message: 'Add the channel address first' });
      if (a.failureCount >= PAUSE_AFTER) await tx.chatApp.update({ where: { id }, data: { failureCount: 0 } });
      const title = `Test from ${ctx().tenant!.name}: UBOS alerts will appear here`;
      return tx.chatDelivery.create({ data: { tenantId: tenantId(), appId: id, event: 'test', summary: title, payload: shape(a.provider as ChatProvider, { title, facts: [['Sent by', auth().name]], link: `${appBase()}/app/chat-apps` }) as object } });
    });
    await this.dispatcher.deliver(d.id);
    return this.db.tenant(async (tx) => {
      const r = await tx.chatDelivery.findUniqueOrThrow({ where: { id: d.id } });
      return { ok: r.status === 'delivered', status: r.responseStatus, error: r.error };
    });
  }

  deliveries(id: string) {
    return this.db.tenant(async (tx) => {
      await this.app(tx, id);
      return tx.chatDelivery.findMany({ where: { appId: id }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, event: true, summary: true, status: true, attempts: true, responseStatus: true, error: true, createdAt: true, deliveredAt: true } });
    });
  }

  links(id: string) {
    return this.db.tenant(async (tx) => {
      await this.app(tx, id);
      const rows = await tx.chatUserLink.findMany({ where: { appId: id }, orderBy: { createdAt: 'asc' } });
      const users = new Map((await tx.user.findMany({ where: { id: { in: rows.map((r) => r.userId) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
      return rows.map((r) => ({ id: r.id, user: users.get(r.userId) ?? 'Former user', externalName: r.externalName, createdAt: r.createdAt, lastUsedAt: r.lastUsedAt }));
    });
  }

  unlinkSomeone(id: string, linkId: string) {
    return this.db.tenant(async (tx) => {
      const l = await tx.chatUserLink.findFirst({ where: { id: linkId, appId: id } });
      if (!l) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
      await tx.chatUserLink.delete({ where: { id: linkId } });
      await this.db.audit(tx, { entity: 'chat_app', entityId: id, action: 'chat_app.unlinked', oldValue: { userId: l.userId, externalName: l.externalName } });
      return { ok: true };
    });
  }

  private async app(tx: Tx, id: string) {
    const a = /^[0-9a-f-]{36}$/i.test(id) ? await tx.chatApp.findUnique({ where: { id } }) : null;
    if (!a) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Connection not found' });
    return a;
  }
}

/** Routes of ChatAppsController (Express). */
export const ChatAppsRoutes = controller({ prefix: 'api/v1/chat-apps', create: (get) => new ChatAppsController(get(DbService), get(ChatDispatcher)) }, (r, c) => {
  r.get('', { feature: 'module.integrations', perm: 'integrations.manage', minScope: 'ORGANIZATION' }, () => c.list());
  r.post('', { feature: 'module.integrations', perm: 'integrations.manage', minScope: 'ORGANIZATION' }, (req) => c.create(req.body));
  r.patch(':id', { feature: 'module.integrations', perm: 'integrations.manage', minScope: 'ORGANIZATION' }, (req) => c.update(param(req, 'id'), req.body));
  r.delete(':id', { feature: 'module.integrations', perm: 'integrations.manage', minScope: 'ORGANIZATION' }, (req) => c.remove(param(req, 'id')));
  r.post(':id/rotate-key', { feature: 'module.integrations', perm: 'integrations.manage', minScope: 'ORGANIZATION' }, (req) => c.rotate(param(req, 'id')));
  r.put(':id/alerts', { feature: 'module.integrations', perm: 'integrations.manage', minScope: 'ORGANIZATION' }, (req) => c.saveAlerts(param(req, 'id'), req.body));
  r.post(':id/test', { feature: 'module.integrations', perm: 'integrations.manage', minScope: 'ORGANIZATION', status: 200 }, (req) => c.test(param(req, 'id')));
  r.get(':id/deliveries', { feature: 'module.integrations', perm: 'integrations.manage', minScope: 'ORGANIZATION' }, (req) => c.deliveries(param(req, 'id')));
  r.get(':id/links', { feature: 'module.integrations', perm: 'integrations.manage', minScope: 'ORGANIZATION' }, (req) => c.links(param(req, 'id')));
  r.delete(':id/links/:linkId', { feature: 'module.integrations', perm: 'integrations.manage', minScope: 'ORGANIZATION' }, (req) => c.unlinkSomeone(param(req, 'id'), param(req, 'linkId')));
});

/** My Security → Slack & Teams: a one-time code to link my account, and my links. Every signed-in person. */
export class MyChatLinksController {
  constructor(private db: DbService) {}

  mine() {
    return this.db.tenant(async (tx) => {
      const me = auth().userId;
      const [links, apps] = await Promise.all([
        tx.chatUserLink.findMany({ where: { userId: me }, include: { app: { select: { name: true, provider: true } } }, orderBy: { createdAt: 'asc' } }),
        tx.chatApp.count({ where: { isActive: true, secretEnc: { not: null } } }),
      ]);
      return { available: apps > 0, links: links.map((l) => ({ id: l.id, app: l.app.name, provider: l.app.provider, externalName: l.externalName, createdAt: l.createdAt, lastUsedAt: l.lastUsedAt })) };
    });
  }

  /** The code is shown once; only its hash is kept. A new code cancels my older unused ones. */
  code() {
    const me = auth().userId;
    rateLimit(`chat-link-code:${me}`, 5);
    return this.db.tenant(async (tx) => {
      if (!(await tx.chatApp.count({ where: { isActive: true, secretEnc: { not: null } } }))) throw new BadRequestException({ code: 'NO_CHAT_APP', message: 'Your admin has not connected Slack or Teams commands yet' });
      await tx.chatLinkCode.deleteMany({ where: { userId: me, usedAt: null } });
      const code = Array.from({ length: 8 }, () => LINK_CODE_ALPHABET[randomInt(LINK_CODE_ALPHABET.length)]).join('');
      const expiresAt = new Date(Date.now() + LINK_MINUTES * 60_000);
      await tx.chatLinkCode.create({ data: { tenantId: tenantId(), userId: me, codeHash: sha256(`${tenantId()}:${code}`), expiresAt } });
      return { code, expiresAt, command: `/ubos link ${code}` };
    });
  }

  unlink(id: string) {
    return this.db.tenant(async (tx) => {
      const l = await tx.chatUserLink.findFirst({ where: { id, userId: auth().userId } });
      if (!l) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
      await tx.chatUserLink.delete({ where: { id } });
      await this.db.audit(tx, { entity: 'chat_app', entityId: l.appId, action: 'chat_app.unlinked', oldValue: { userId: l.userId, externalName: l.externalName } });
      return { ok: true };
    });
  }
}

/** Routes of MyChatLinksController (Express). */
export const MyChatLinksRoutes = controller({ prefix: 'api/v1/me/chat-links', create: (get) => new MyChatLinksController(get(DbService)) }, (r, c) => {
  r.get('', {}, () => c.mine());
  r.post('code', { status: 200 }, () => c.code());
  r.delete(':id', {}, (req) => c.unlink(param(req, 'id')));
});

interface Caller { externalUserId: string; externalName: string | null; text: string }
type Reply = { text: string; lines?: string[] };

/**
 * The /ubos command from Slack (slash command) or Teams (outgoing webhook). Every request must carry the provider's
 * signature made with the secret saved in UBOS; Slack requests older than 5 minutes are refused (replays). People act
 * with their own UBOS permissions after linking their account with a one-time code. No phone numbers or emails are sent.
 */
export class PublicChatCommandController {
  private readonly log = new Logger('ChatCommand');
  constructor(private db: DbService) {}

  async command(org: string, key: string, req: Request & { rawBody?: Buffer }, headers: Record<string, string | undefined>, body: Record<string, unknown>) {
    if (!/^[A-Za-z0-9_-]{20,40}$/.test(key)) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
    return asTenantWith('module.integrations', this.db, org, async (t) => {
      const ip = ctx().ip ?? 'unknown';
      rateLimit(`chat-cmd-ip:${ip}`, 120);
      const app = await this.db.tenant((tx) => tx.chatApp.findUnique({ where: { commandKey: key } }));
      if (!app || !app.isActive || !app.secretEnc) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
      const provider = app.provider as ChatProvider;
      const raw = req.rawBody ?? Buffer.alloc(0);
      if (!verify(provider, decrypt(app.secretEnc), raw, headers)) throw new UnauthorizedException({ code: 'BAD_SIGNATURE', message: 'Signature does not match' });
      rateLimit(`chat-cmd:${app.id}`, 60);
      if (provider === 'slack' && body.ssl_check) return {};
      const caller = readCaller(provider, body);
      if (!caller) throw new BadRequestException({ code: 'BAD_REQUEST', message: 'Not a command' });
      const reply = await this.run(t, app.id, caller).catch((e) => { this.log.warn(`Command failed: ${(e as Error).message}`); return { text: 'Something went wrong. Please try again.' } as Reply; });
      await this.db.tenant((tx) => tx.chatApp.update({ where: { id: app.id }, data: { lastCommandAt: new Date() } }));
      return answer(provider, reply);
    });
  }

  private async run(t: { id: string; slug: string; name: string; status: string }, appId: string, caller: Caller): Promise<Reply> {
    const cmd = parseChatCommand(caller.text);
    if (cmd.kind === 'help') return { text: `UBOS commands for ${t.name}:`, lines: CHAT_HELP };
    if (cmd.kind === 'link') {
      rateLimit(`chat-link:${appId}`, 10);
      if (!validLinkCode(cmd.code)) return { text: 'That code does not look right. Get a new one in UBOS → My Security → Slack & Teams.' };
      return this.db.tenant(async (tx) => {
        const c = await tx.chatLinkCode.findUnique({ where: { codeHash: sha256(`${t.id}:${cmd.code}`) } });
        if (!c || c.usedAt || c.expiresAt < new Date()) return { text: 'That code is wrong or has expired. Get a new one in UBOS → My Security → Slack & Teams.' };
        const user = await tx.user.findFirst({ where: { id: c.userId, isActive: true }, select: { id: true, name: true } });
        if (!user) return { text: 'That account is switched off.' };
        await tx.chatLinkCode.update({ where: { id: c.id }, data: { usedAt: new Date() } });
        await tx.chatUserLink.upsert({ where: { appId_externalUserId: { appId, externalUserId: caller.externalUserId } }, create: { tenantId: t.id, appId, externalUserId: caller.externalUserId, externalName: caller.externalName, userId: user.id }, update: { userId: user.id, externalName: caller.externalName } });
        await this.db.audit(tx, { entity: 'chat_app', entityId: appId, action: 'chat_app.linked', newValue: { userId: user.id, externalName: caller.externalName }, actorType: 'tenant_user', actorId: user.id });
        return { text: `Linked to ${user.name}. Try /ubos help.` };
      });
    }
    const link = await this.db.tenant((tx) => tx.chatUserLink.findUnique({ where: { appId_externalUserId: { appId, externalUserId: caller.externalUserId } } }));
    if (!link) return { text: 'Link your UBOS account first: open UBOS → My Security → Slack & Teams, get a code, then type /ubos link CODE.' };
    if (cmd.kind === 'unlink') {
      await this.db.tenant(async (tx) => {
        await tx.chatUserLink.delete({ where: { id: link.id } });
        await this.db.audit(tx, { entity: 'chat_app', entityId: appId, action: 'chat_app.unlinked', oldValue: { userId: link.userId, externalName: link.externalName }, actorType: 'tenant_user', actorId: link.userId });
      });
      return { text: 'Unlinked. UBOS will not answer you here until you link again.' };
    }
    const active = await this.db.tenant((tx) => tx.user.findFirst({ where: { id: link.userId, isActive: true }, select: { id: true } }));
    if (!active) return { text: 'Your UBOS account is switched off.' };
    // From here on the request acts as the linked person, with exactly their permissions and data scope.
    ctx().auth = await authFor(this.db, t, link.userId, 'chat-app');
    const a = ctx().auth!;
    if (a.mustChangePassword || a.mfaSetupRequired) return { text: `Finish your sign-in set-up (new password or two-factor) in UBOS first: ${appBase()}` };
    return this.db.tenant(async (tx) => {
      await tx.chatUserLink.update({ where: { id: link.id }, data: { lastUsedAt: new Date() } });
      if (cmd.kind === 'lead') {
        const scopes = await perWorkspace(a, 'crm.lead.view', () => scopeFilter(tx, 'crm.lead.view'));
        if (!scopes.length) return { text: 'You cannot see leads in UBOS.' };
        const q = cmd.query;
        const digits = q.replace(/\D/g, '');
        const leads = await tx.lead.findMany({
          where: { AND: [{ OR: scopes }, { customer: { OR: [{ name: { contains: q, mode: 'insensitive' } }, { code: { equals: q.toUpperCase() } }, { email: { equals: q.toLowerCase() } }, ...(digits.length >= 5 ? [{ mobile: { contains: digits } }] : [])] } }] },
          orderBy: { updatedAt: 'desc' }, take: 5, select: { id: true, ownerId: true, stageId: true, workspaceId: true, customer: { select: { name: true, code: true } } },
        });
        if (!leads.length) return { text: `No leads you can see match “${q}”.` };
        const [stages, owners, wss] = await Promise.all([
          tx.leadStage.findMany({ where: { id: { in: leads.map((l) => l.stageId) } }, select: { id: true, name: true } }),
          tx.user.findMany({ where: { id: { in: leads.map((l) => l.ownerId).filter(Boolean) as string[] } }, select: { id: true, name: true } }),
          tx.workspace.findMany({ where: { id: { in: leads.map((l) => l.workspaceId) } }, select: { id: true, name: true } }),
        ]);
        const n = (rows: { id: string; name: string }[], id: string | null) => rows.find((r) => r.id === id)?.name ?? '—';
        return { text: `Leads matching “${q}”:`, lines: leads.map((l) => `${l.customer.name} (${l.customer.code}) · ${n(wss, l.workspaceId)} · ${n(stages, l.stageId)} · owner ${n(owners, l.ownerId)} · ${appBase()}/app/leads/${l.id}`) };
      }
      if (cmd.kind === 'tasks') {
        const end = new Date(); end.setUTCHours(18, 29, 59, 999); if (end.getTime() < Date.now()) end.setTime(end.getTime() + 86_400_000); // end of today, India time
        const [tasks, follow] = await Promise.all([
          tx.task.findMany({ where: { assigneeId: a.userId, doneAt: null, dueAt: { lte: end } }, orderBy: { dueAt: 'asc' }, take: 10, select: { title: true, dueAt: true } }),
          tx.followUp.findMany({ where: { userId: a.userId, doneAt: null, dueAt: { lte: end } }, orderBy: { dueAt: 'asc' }, take: 10, select: { dueAt: true, note: true, leadId: true, lead: { select: { customer: { select: { name: true } } } } } }),
        ]);
        const when = (d: Date) => `${d < new Date() ? 'overdue, ' : ''}${d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`;
        const lines = [...tasks.map((x) => `Task: ${x.title} (${when(x.dueAt)})`), ...follow.map((f) => `Follow up ${f.lead?.customer.name ?? ''} (${when(f.dueAt)})${f.note ? `: ${f.note.slice(0, 80)}` : ''}`)];
        return lines.length ? { text: 'Due today and overdue:', lines: [...lines, `${appBase()}/app/me`] } : { text: 'Nothing due today. 🎉' };
      }
      // ticket
      const tscopes = await perWorkspace(a, 'support.ticket.view', () => ticketScope(tx, 'support.ticket.view'));
      if (!tscopes.length) return { text: 'You cannot see support tickets in UBOS.' };
      const tk = await tx.ticket.findFirst({ where: { AND: [{ OR: tscopes }, { number: cmd.number }] }, select: { id: true, number: true, subject: true, status: true, priority: true, resolutionDueAt: true, customer: { select: { name: true } } } });
      if (!tk) return { text: `No ticket #${cmd.number} that you can see.` };
      return { text: `Ticket #${tk.number}: ${tk.subject}`, lines: [`${tk.customer.name} · ${tk.status} · ${tk.priority} priority`, `Resolve by ${tk.resolutionDueAt.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`, `${appBase()}/app/tickets/${tk.id}`] };
    });
  }
}

/** Routes of PublicChatCommandController (Express). */
export const PublicChatCommandRoutes = controller({ prefix: 'public/chat-apps/:org/:key', create: (get) => new PublicChatCommandController(get(DbService)) }, (r, c) => {
  r.post('', { status: 200 }, (req) => c.command(param(req, 'org'), param(req, 'key'), req, header(req), req.body));
});

function verify(provider: ChatProvider, secret: string, raw: Buffer, h: Record<string, string | undefined>) {
  const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
  if (provider === 'slack') {
    const ts = h['x-slack-request-timestamp'], sig = h['x-slack-signature'];
    if (!ts || !sig || !/^\d{9,11}$/.test(ts) || Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
    return same(sig, `v0=${createHmac('sha256', secret).update(`v0:${ts}:`).update(raw).digest('hex')}`);
  }
  const m = /^HMAC (.+)$/.exec(h.authorization ?? '');
  if (!m) return false;
  return same(m[1], createHmac('sha256', Buffer.from(secret, 'base64')).update(raw).digest('base64'));
}

function readCaller(provider: ChatProvider, b: Record<string, unknown>): Caller | null {
  const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');
  if (provider === 'slack') {
    const id = str(b.user_id, 40); const team = str(b.team_id, 40);
    return id ? { externalUserId: `${team}:${id}`, externalName: str(b.user_name, 80) || null, text: str(b.text, 300) } : null;
  }
  const from = (b.from ?? {}) as Record<string, unknown>;
  const id = str(from.aadObjectId, 80) || str(from.id, 200);
  return id ? { externalUserId: id, externalName: str(from.name, 80) || null, text: str(b.text, 600).replace(/<at>[^<]*<\/at>/gi, ' ').replace(/<[^>]+>/g, ' ') } : null;
}

/** Slack: only the person who typed sees the answer. Teams outgoing webhooks always answer in the channel thread. */
function answer(provider: ChatProvider, r: Reply) {
  if (provider === 'slack') return { response_type: 'ephemeral', text: [slackEscape(r.text), ...(r.lines ?? []).map((l) => `• ${slackEscape(l)}`)].join('\n') };
  return { type: 'message', text: [teamsEscape(r.text), ...(r.lines ?? []).map((l) => `- ${teamsEscape(l)}`)].join('\n\n') };
}

function decryptSafe(v: string) { try { return decrypt(v); } catch { return ''; } }
/** Only the host and the last few characters, so the secret part of a webhook address is never shown again. */
function maskUrl(u: string) { try { const x = new URL(u); return `${x.protocol}//${x.host}/…${u.slice(-4)}`; } catch { return '…'; } }
