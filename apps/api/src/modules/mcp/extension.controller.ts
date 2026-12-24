import { ForbiddenException, HttpException, NotFoundException, UnauthorizedException } from '../../http/exceptions';
import { Logger } from '../../common/logger';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { LIVE_TENANT_STATUSES } from '@ubos/shared';
import { DbService } from '../../common/db.service';
import { auth, ctx, tenantId } from '../../common/context';
import { assertPersonReady, authFor } from '../../common/auth-for';
import { parse } from '../../common/errors';
import { rateLimit } from '../integration-runtime';
import { webBase } from '../connected/providers';
import { hashToken, onlyKind, resourceFor, resourceMetadataUrl } from './oauth';
import { toolByName, ToolError, type Ctx } from './mcp-tools';
import { controller, param, query } from '../../http/router';

/** Where the extension may call from: extension pages only (a web page can never present the extension's token anyway). */
function originAllowed(origin: string | undefined) {
  if (!origin) return true; // the extension's background worker may send none
  const m = /^(chrome-extension|moz-extension|safari-web-extension):\/\/([a-z0-9-]{8,64})$/i.exec(origin.replace(/\/$/, ''));
  if (!m) return false;
  const ids = (process.env.EXTENSION_IDS ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  return !ids.length || ids.includes(m[2]);
}

const SOURCES = ['linkedin', 'gmail', 'whatsapp_web', 'browser_extension'] as const;
const Lookup = z.object({
  email: z.string().trim().toLowerCase().email().max(160).optional(),
  mobile: z.string().trim().max(20).regex(/^\+?[0-9 ()-]{5,20}$/).optional(),
  name: z.string().trim().min(2).max(120).optional(),
}).strict();
const NewLead = z.object({
  businessLineId: z.string().uuid(), name: z.string().trim().min(2).max(120),
  mobile: z.string().trim().max(20).optional(), email: z.string().trim().email().max(160).optional(), city: z.string().trim().max(80).optional(),
  company: z.string().trim().max(120).optional(), title: z.string().trim().max(120).optional(),
  source: z.enum(SOURCES).default('browser_extension'), remark: z.string().trim().max(2000).optional(),
  pageUrl: z.string().trim().max(500).url().refine((u) => u.startsWith('https://'), 'https only').optional(),
}).strict();
const Note = z.object({ note: z.string().trim().min(1).max(2000) }).strict();
const FollowUp = z.object({ dueAt: z.string().datetime({ offset: true }), note: z.string().trim().max(500).optional() }).strict();
const Settings = z.object({ extensionEnabled: z.boolean() }).strict();

/**
 * The UBOS browser extension's API (6.10): look up the person on the open LinkedIn / Gmail / WhatsApp Web page, save
 * them as a lead, add a note or a follow-up. Every call needs an access token issued by the UBOS sign-in for exactly
 * this organization's extension address, and runs as the person who signed in, with their permissions per business
 * line (the same checks as the AI assistant tools).
 */
export class ExtensionController {
  private readonly log = new Logger('Extension');
  constructor(private db: DbService) {}

  /** Checks the caller and returns a runner for one tool. */
  private async session(orgRaw: string, req: Request, res: Response, write: boolean) {
    res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    if (!originAllowed(req.headers.origin)) throw new ForbiddenException({ code: 'ORIGIN_NOT_ALLOWED', message: 'Origin not allowed' });
    const org = orgRaw.toLowerCase();
    const t = /^[a-z0-9-]{2,60}$/.test(org) ? await this.db.app.tenant.findUnique({ where: { slug: org } }) : null;
    if (!t || !LIVE_TENANT_STATUSES.includes(t.status)) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
    const deny = (message: string, error = 'invalid_token') => {
      res.set('WWW-Authenticate', `Bearer resource_metadata="${resourceMetadataUrl(t.slug, 'ext')}", error="${error}"`);
      return new UnauthorizedException({ code: 'EXTENSION_SIGN_IN', message });
    };
    const m = /^Bearer ([A-Za-z0-9_-]{20,200})$/.exec(req.headers.authorization ?? '');
    if (!m) throw deny('Sign in to UBOS from the extension.');
    const g = await this.db.platform.mcpGrant.findUnique({ where: { accessHash: hashToken(m[1]) } });
    // Audience: a token for an AI assistant (or another organization) never works here.
    if (!g || g.revokedAt || g.accessExpiresAt < new Date() || g.tenantId !== t.id || g.resource !== resourceFor(t.slug, 'ext')) throw deny('Your UBOS sign-in has expired. Sign in again.');
    try { rateLimit(`ext:${g.id}`, 120); if (write) rateLimit(`ext-write:${g.id}`, 30); } catch { throw new HttpException({ code: 'RATE_LIMITED', message: 'Too many requests. Wait a minute.' }, 429); }
    const tenant = { id: t.id, slug: t.slug, name: t.name, status: t.status };
    ctx().tenant = tenant;
    const setting = await this.db.tenant((tx) => tx.organizationSetting.findUnique({ where: { tenantId: t.id } }));
    if (!setting?.extensionEnabled) throw new ForbiddenException({ code: 'EXTENSION_DISABLED', message: 'Your administrator has switched off the browser extension.' });
    const user = await this.db.tenant((tx) => tx.user.findFirst({ where: { id: g.userId, isActive: true }, select: { id: true } }));
    if (!user) throw deny('This account is switched off.');
    await this.db.platform.mcpGrant.update({ where: { id: g.id }, data: { lastUsedAt: new Date(), calls: { increment: 1 } } });
    ctx().auth = await authFor(this.db, tenant, g.userId, `ext:${g.id}`);
    const base = ctx().auth!;
    await assertPersonReady(this.db, base, req.ip);
    const run = async <T = Record<string, unknown>>(name: string, args: unknown): Promise<T> => {
      const tool = toolByName.get(name)!;
      const input = parse(tool.input, args);
      try {
        return (await this.db.tenant((tx) => tool.run({ db: this.db, tx, base, tenantId: t.id, client: g.clientName, via: 'browser_extension' } satisfies Ctx, input as never))) as T;
      } catch (e) {
        if (e instanceof ToolError) throw new HttpException({ code: 'NOT_ALLOWED', message: e.message }, 400);
        if (e instanceof HttpException) throw e;
        this.log.error(`${name} failed: ${(e as Error).message}`);
        throw new HttpException({ code: 'FAILED', message: 'Something went wrong in UBOS. Please try again.' }, 500);
      }
    };
    return { run, tenant, base };
  }

  async me(org: string, req: Request, res: Response) {
    const { run, tenant, base } = await this.session(org, req, res, false);
    const { businessLines } = await run<{ businessLines: { id: string; name: string; canViewLeads: boolean; canCreateLeads: boolean }[] }>('list_business_lines', {});
    return { user: base.name, organization: tenant.name, app: webBase(), businessLines: businessLines.filter((b) => b.canViewLeads || b.canCreateLeads) };
  }

  /** Strong matches (email, mobile) first; a name alone only gives "possible" matches. */
  async lookup(org: string, q: unknown, req: Request, res: Response) {
    const a = parse(Lookup, q);
    const { run } = await this.session(org, req, res, false);
    type Row = { id: string; name: string; businessLine?: string; stage?: string; owner?: string | null; url: string };
    const seen = new Map<string, Row & { match: string }>();
    const add = (rows: Row[], match: string) => { for (const r of rows) if (!seen.has(r.id)) seen.set(r.id, { ...r, match }); };
    const search = async (query: string) => (await run<{ leads: Row[] }>('search_leads', { query, limit: 5 }).catch((e) => { if (e instanceof HttpException && e.getStatus() === 400) return { leads: [] }; throw e; })).leads;
    if (a.email) add(await search(a.email), 'email');
    if (a.mobile && a.mobile.replace(/\D/g, '').length >= 8) add(await search(a.mobile.replace(/\D/g, '').slice(-10)), 'mobile');
    if (!seen.size && a.name) add(await search(a.name), 'name');
    const matches = [...seen.values()].slice(0, 8).map((r) => ({ id: r.id, name: r.name, businessLine: r.businessLine, stage: r.stage, owner: r.owner, url: r.url, match: r.match }));
    const strong = matches.find((m) => m.match !== 'name');
    return { matches, lead: strong ? await run('get_lead', { leadId: strong.id }) : null };
  }

  async lead(org: string, id: string, req: Request, res: Response) {
    const { run } = await this.session(org, req, res, false);
    return run('get_lead', { leadId: id });
  }

  async create(org: string, body: unknown, req: Request, res: Response) {
    const a = parse(NewLead, body ?? {});
    const { run } = await this.session(org, req, res, true);
    const lines = [a.title && a.company ? `${a.title} at ${a.company}` : a.title || a.company, a.remark, a.pageUrl ? `Saved from ${a.pageUrl}` : null].filter(Boolean);
    return run('create_lead', { businessLineId: a.businessLineId, name: a.name, mobile: a.mobile, email: a.email, city: a.city, source: a.source, remark: lines.join('\n').slice(0, 2000) || undefined });
  }

  async note(org: string, id: string, body: unknown, req: Request, res: Response) {
    const a = parse(Note, body ?? {});
    const { run } = await this.session(org, req, res, true);
    return run('add_lead_note', { leadId: id, note: a.note });
  }

  async followUp(org: string, id: string, body: unknown, req: Request, res: Response) {
    const a = parse(FollowUp, body ?? {});
    const { run } = await this.session(org, req, res, true);
    return run('schedule_follow_up', { leadId: id, dueAt: a.dueAt, note: a.note });
  }
}

/** Routes of ExtensionController (Express). */
export const ExtensionRoutes = controller({ prefix: 'ext/v1/:org', create: (get) => new ExtensionController(get(DbService)) }, (r, c) => {
  r.get('me', {}, (req, res) => c.me(param(req, 'org'), req, res));
  r.get('lookup', {}, (req, res) => c.lookup(param(req, 'org'), query(req), req, res));
  r.get('leads/:id', {}, (req, res) => c.lead(param(req, 'org'), param(req, 'id'), req, res));
  r.post('leads', {}, (req, res) => c.create(param(req, 'org'), req.body, req, res));
  r.post('leads/:id/notes', { status: 200 }, (req, res) => c.note(param(req, 'org'), param(req, 'id'), req.body, req, res));
  r.post('leads/:id/follow-ups', { status: 200 }, (req, res) => c.followUp(param(req, 'org'), param(req, 'id'), req.body, req, res));
});

const view = (g: { id: string; clientName: string; createdAt: Date; lastUsedAt: Date | null; calls: number }) => ({ id: g.id, client: g.clientName, createdAt: g.createdAt, lastUsedAt: g.lastUsedAt, calls: g.calls });

/** The extension page in the app: my connected browsers, and the organization switch for admins. */
export class ExtensionSettingsController {
  constructor(private db: DbService) {}

  mine() {
    return this.db.tenant(async (tx) => {
      const s = await tx.organizationSetting.findUnique({ where: { tenantId: tenantId() } });
      const grants = await tx.mcpGrant.findMany({ where: { userId: auth().userId, revokedAt: null, refreshExpiresAt: { gt: new Date() }, ...onlyKind(ctx().tenant!.slug, 'ext') }, orderBy: { createdAt: 'desc' } });
      return { enabled: s?.extensionEnabled ?? true, address: resourceFor(ctx().tenant!.slug, 'ext'), connections: grants.map(view) };
    });
  }

  revokeMine(id: string) {
    return this.end(id, true);
  }

  all() {
    return this.db.tenant(async (tx) => {
      const s = await tx.organizationSetting.findUnique({ where: { tenantId: tenantId() } });
      const grants = await tx.mcpGrant.findMany({ where: { revokedAt: null, refreshExpiresAt: { gt: new Date() }, ...onlyKind(ctx().tenant!.slug, 'ext') }, orderBy: { createdAt: 'desc' }, take: 500 });
      const users = new Map((await tx.user.findMany({ where: { id: { in: grants.map((g) => g.userId) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
      return { enabled: s?.extensionEnabled ?? true, connections: grants.map((g) => ({ ...view(g), user: users.get(g.userId) ?? 'Former user' })) };
    });
  }

  /** Switching the extension off also signs out every browser at once. */
  save(body: unknown) {
    const input = parse(Settings, body);
    return this.db.tenant(async (tx) => {
      const old = await tx.organizationSetting.findUnique({ where: { tenantId: tenantId() } });
      await tx.organizationSetting.upsert({ where: { tenantId: tenantId() }, create: { tenantId: tenantId(), ...input }, update: input });
      let ended = 0;
      if (!input.extensionEnabled) ended = (await tx.mcpGrant.updateMany({ where: { revokedAt: null, ...onlyKind(ctx().tenant!.slug, 'ext') }, data: { revokedAt: new Date(), revokedReason: 'switched_off' } })).count;
      await this.db.audit(tx, { entity: 'organization_setting', entityId: tenantId(), action: 'extension.settings_changed', oldValue: { extensionEnabled: old?.extensionEnabled ?? true }, newValue: { ...input, ended } });
      return { ok: true, ended };
    });
  }

  revoke(id: string) {
    return this.end(id, false);
  }

  private end(id: string, mine: boolean) {
    return this.db.tenant(async (tx) => {
      const g = /^[0-9a-f-]{36}$/i.test(id) ? await tx.mcpGrant.findFirst({ where: { id, revokedAt: null, ...(mine ? { userId: auth().userId } : {}), ...onlyKind(ctx().tenant!.slug, 'ext') } }) : null;
      if (!g) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
      await tx.mcpGrant.update({ where: { id }, data: { revokedAt: new Date(), revokedReason: mine ? 'revoked_by_user' : 'revoked_by_admin' } });
      await this.db.audit(tx, { entity: 'mcp_grant', entityId: id, action: 'extension.revoked', oldValue: { client: g.clientName, userId: g.userId } });
      return { ok: true };
    });
  }
}

/** Routes of ExtensionSettingsController (Express). */
export const ExtensionSettingsRoutes = controller({ prefix: 'api/v1/extension', create: (get) => new ExtensionSettingsController(get(DbService)) }, (r, c) => {
  r.get('me', {}, () => c.mine());
  r.delete('me/:id', {}, (req) => c.revokeMine(param(req, 'id')));
  r.get('', { perm: 'integrations.manage', minScope: 'ORGANIZATION' }, () => c.all());
  r.put('settings', { perm: 'integrations.manage', minScope: 'ORGANIZATION' }, (req) => c.save(req.body));
  r.delete(':id', { perm: 'integrations.manage', minScope: 'ORGANIZATION' }, (req) => c.revoke(param(req, 'id')));
});
