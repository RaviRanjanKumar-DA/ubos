import { BadGatewayException, BadRequestException, ConflictException, NotFoundException } from '../../http/exceptions';
import { z } from 'zod';
import { APP_CATEGORIES, checkAppSettings, compareVersions, eventText, scopeText, updateAsks, type AppManifest } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';

type MarketApp = Prisma.MarketAppGetPayload<object>;
import { DbService } from '../../common/db.service';
import { auth, ctx, tenantId } from '../../common/context';
import { parse } from '../../common/errors';
import { rateLimit } from '../../common/rate-limit';
import { scopeFilter } from '../../common/scope';
import { decrypt, encrypt, randomToken, sha256 } from '../../auth/crypto';
import { apiBase } from '../connected/providers';
import { asManifest, callApp, contextToken } from './app-runtime';
import { controller, param, uuid } from '../../http/router';

const Install = z.object({
  accept: z.literal(true, { message: 'Agree to what the app may do' }),
  settings: z.record(z.string(), z.unknown()).default({}),
  workspaceId: z.string().uuid().nullable().default(null),
}).strict();
const Settings = z.object({ settings: z.record(z.string(), z.unknown()) }).strict();
const Accept = z.object({ accept: z.literal(true) }).strict();
const Action = z.object({ installId: z.string().uuid(), key: z.string().min(1).max(40) }).strict();

/** An app this organization may see: listed public apps, and its own apps. Suspended apps are hidden. */
export const visibleTo = (tid: string) => ({ status: { not: 'suspended' }, OR: [{ visibility: 'public', publishedAt: { not: null } }, { ownerTenantId: tid }] });

export function appCard(a: MarketApp, tid: string) {
  const m = asManifest(a.manifest);
  return {
    id: a.id, key: a.key, name: a.name, tagline: a.tagline, description: a.description, publisher: a.publisher, website: a.website, category: a.category,
    categoryLabel: APP_CATEGORIES[a.category as keyof typeof APP_CATEGORIES] ?? a.category, color: a.color, version: a.version, installs: a.installs,
    own: a.ownerTenantId === tid, listed: a.visibility === 'public' && !!a.publishedAt,
    scopes: m.scopes.map((s) => ({ key: s, text: scopeText(s) })), events: m.events.map((e) => ({ key: e, text: eventText(e) })),
    settings: m.settings, hasLeadTab: !!m.leadTab, leadActions: m.leadActions.map((x) => x.label),
  };
}

/** Rolls a live manifest out to installs that need no new consent (fewer or equal permissions and events). */
export async function rollOut(db: DbService, app: MarketApp) {
  const m = asManifest(app.manifest);
  const installs = await db.platform.appInstall.findMany({ where: { appId: app.id } });
  for (const i of installs) {
    if (compareVersions(app.version, i.version) <= 0) continue;
    const asks = updateAsks(i, m);
    if (asks.scopes.length || asks.events.length) continue;
    await db.platform.$transaction((tx) => applyVersion(tx, i, app, m));
  }
}

/** Puts an install on the app's live version: its key's permissions and its webhook follow the manifest. */
async function applyVersion(tx: Tx, i: { id: string; tenantId: string; apiKeyId: string | null; webhookId: string | null; workspaceId: string | null; installedById: string; status: string }, app: MarketApp, m: AppManifest) {
  if (i.apiKeyId) await tx.apiKey.updateMany({ where: { id: i.apiKeyId, tenantId: i.tenantId }, data: { scopes: m.scopes } });
  let webhookId = i.webhookId;
  if (webhookId && (!m.events.length || !m.webhookUrl)) { await tx.webhookSubscription.updateMany({ where: { id: webhookId, tenantId: i.tenantId }, data: { isActive: false } }); }
  else if (webhookId) await tx.webhookSubscription.updateMany({ where: { id: webhookId, tenantId: i.tenantId }, data: { url: m.webhookUrl!, events: m.events, isActive: i.status === 'active' } });
  else if (m.events.length && m.webhookUrl) webhookId = (await makeHook(tx, i.tenantId, app, m, i.workspaceId, i.installedById, i.id)).id;
  await tx.appInstall.update({ where: { id: i.id }, data: { version: app.version, scopes: m.scopes, events: m.events, webhookId } });
}

async function makeHook(tx: Tx, tid: string, app: MarketApp, m: AppManifest, workspaceId: string | null, userId: string, installId: string) {
  const secret = `whsec_${randomToken(24).replace(/[^A-Za-z0-9]/g, '')}`;
  const hook = await tx.webhookSubscription.create({ data: { tenantId: tid, name: `App: ${app.name}`.slice(0, 60), url: m.webhookUrl!, events: m.events, workspaceId, secretEncrypted: encrypt(secret), createdById: userId, appInstallId: installId } });
  return { id: hook.id, secret };
}

/**
 * App marketplace (7.4) for organization admins: browse apps, install one after agreeing to its permissions,
 * change its settings, pause, update and remove it. An installed app gets its own API key limited to the
 * permissions shown, and (if it asks for events) its own signed webhook.
 */
export class AppsController {
  constructor(private db: DbService) {}

  async catalogue() {
    const tid = tenantId();
    const apps = await this.db.platform.marketApp.findMany({ where: visibleTo(tid), orderBy: [{ installs: 'desc' }, { name: 'asc' }] });
    const installs = await this.db.tenant((tx) => tx.appInstall.findMany());
    const mine = new Map(installs.map((i) => [i.appId, i]));
    return {
      categories: APP_CATEGORIES,
      apps: apps.map((a) => ({ ...appCard(a, tid), installed: mine.has(a.id) })),
    };
  }

  async installed() {
    const tid = tenantId();
    const installs = await this.db.tenant((tx) => tx.appInstall.findMany({ orderBy: { installedAt: 'asc' } }));
    const apps = new Map((await this.db.platform.marketApp.findMany({ where: { id: { in: installs.map((i) => i.appId) } } })).map((a) => [a.id, a]));
    const lines = new Map((await this.db.tenant((tx) => tx.workspace.findMany({ select: { id: true, name: true } }))).map((w) => [w.id, w.name]));
    return {
      installs: installs.map((i) => {
        const a = apps.get(i.appId)!;
        const m = asManifest(a.manifest);
        const newer = compareVersions(a.version, i.version) > 0;
        const asks = newer ? updateAsks(i, m) : { scopes: [], events: [] };
        const secrets = i.secretsEncrypted ? Object.keys(JSON.parse(decrypt(i.secretsEncrypted))) : [];
        return {
          id: i.id, app: appCard(a, tid), version: i.version, status: a.status === 'suspended' ? 'suspended' : i.status, installedAt: i.installedAt,
          workspace: i.workspaceId ? lines.get(i.workspaceId) ?? null : null, scopes: i.scopes.map((s) => ({ key: s, text: scopeText(s) })),
          settings: i.settings, secretsSet: secrets,
          update: newer ? { version: a.version, scopes: asks.scopes.map((s) => ({ key: s, text: scopeText(s) })), events: asks.events.map((e) => ({ key: e, text: eventText(e) })) } : null,
        };
      }),
    };
  }

  async install(id: string, body: unknown) {
    const input = parse(Install, body);
    const tid = tenantId();
    rateLimit(`app-install:${tid}`, 10);
    const app = await this.app(id);
    const m = asManifest(app.manifest);
    const { plain, secrets, errors } = checkAppSettings(m.settings, input.settings);
    if (errors.length) throw new BadRequestException({ code: 'INVALID_SETTINGS', message: errors[0], details: { errors } });
    const raw = `ubos_${randomToken(30).replace(/[^A-Za-z0-9]/g, '').slice(0, 36)}`;
    const made = await this.db.tenant(async (tx) => {
      if (await tx.appInstall.findFirst({ where: { appId: app.id } })) throw new ConflictException({ code: 'ALREADY_INSTALLED', message: 'This app is already installed' });
      if (input.workspaceId && !(await tx.workspace.findFirst({ where: { id: input.workspaceId } }))) throw new BadRequestException({ code: 'INVALID_WORKSPACE', message: 'Unknown business line' });
      const i = await tx.appInstall.create({ data: { tenantId: tid, appId: app.id, version: app.version, scopes: m.scopes, events: m.events, workspaceId: input.workspaceId, settings: plain, secretsEncrypted: Object.keys(secrets).length ? encrypt(JSON.stringify(secrets)) : null, installedById: auth().userId } });
      const key = await tx.apiKey.create({ data: { tenantId: tid, name: `App: ${app.name}`.slice(0, 60), prefix: raw.slice(0, 12), keyHash: sha256(raw), scopes: m.scopes, workspaceId: input.workspaceId, createdById: auth().userId, appInstallId: i.id } });
      const hook = m.events.length && m.webhookUrl ? await makeHook(tx, tid, app, m, input.workspaceId, auth().userId, i.id) : null;
      await tx.appInstall.update({ where: { id: i.id }, data: { apiKeyId: key.id, webhookId: hook?.id ?? null } });
      await this.db.audit(tx, { entity: 'app_install', entityId: i.id, action: 'app.installed', newValue: { app: app.key, version: app.version, scopes: m.scopes, events: m.events, workspaceId: input.workspaceId } });
      return { install: i, hook };
    });
    await this.db.platform.marketApp.update({ where: { id: app.id }, data: { installs: { increment: 1 } } });
    // The app gets its key straight from UBOS when it has a setup address; otherwise the admin copies it once.
    if (m.installUrl) {
      const r = await callApp(m.installUrl, app.signingSecretEncrypted, {
        type: 'install', installId: made.install.id, organization: { slug: ctx().tenant!.slug, name: ctx().tenant!.name }, apiBase: apiBase(),
        apiKey: raw, webhookSecret: made.hook?.secret ?? null, scopes: m.scopes, events: m.events, workspaceId: input.workspaceId, settings: { ...plain, ...secrets },
      }, made.install.id);
      if (!r.ok) {
        await this.removeInstall(made.install.id, false);
        throw new BadGatewayException({ code: 'APP_SETUP_FAILED', message: `${app.name} did not accept the setup (${r.status || 'no answer'}). Nothing was installed.` });
      }
      return { id: made.install.id, apiKey: null };
    }
    return { id: made.install.id, apiKey: raw, webhookSecret: made.hook?.secret ?? null };
  }

  async settings(id: string, body: unknown) {
    const input = parse(Settings, body);
    const i = await this.installOf(id);
    const app = await this.db.platform.marketApp.findUniqueOrThrow({ where: { id: i.appId } });
    const m = asManifest(app.manifest);
    const old = i.secretsEncrypted ? (JSON.parse(decrypt(i.secretsEncrypted)) as Record<string, string>) : {};
    const { plain, secrets, errors } = checkAppSettings(m.settings, input.settings, old);
    if (errors.length) throw new BadRequestException({ code: 'INVALID_SETTINGS', message: errors[0], details: { errors } });
    await this.db.tenant(async (tx) => {
      await tx.appInstall.update({ where: { id: i.id }, data: { settings: plain, secretsEncrypted: Object.keys(secrets).length ? encrypt(JSON.stringify(secrets)) : null } });
      await this.db.audit(tx, { entity: 'app_install', entityId: i.id, action: 'app.settings_changed', newValue: { app: app.key, settings: plain, secretsSet: Object.keys(secrets) } });
    });
    if (m.installUrl) await callApp(m.installUrl, app.signingSecretEncrypted, { type: 'settings', installId: i.id, organization: { slug: ctx().tenant!.slug }, settings: { ...plain, ...secrets } }, i.id);
    return { ok: true };
  }

  disable(id: string) { return this.setStatus(id, 'disabled'); }

  enable(id: string) { return this.setStatus(id, 'active'); }

  /** Moves to the app's newest version after the admin agreed to what it newly asks for. */
  async update(id: string, body: unknown) {
    parse(Accept, body);
    const i = await this.installOf(id);
    const app = await this.db.platform.marketApp.findUniqueOrThrow({ where: { id: i.appId } });
    if (compareVersions(app.version, i.version) <= 0) return { version: i.version };
    const m = asManifest(app.manifest);
    await this.db.tenant(async (tx) => {
      await applyVersion(tx, i, app, m);
      await this.db.audit(tx, { entity: 'app_install', entityId: i.id, action: 'app.updated', oldValue: { version: i.version, scopes: i.scopes, events: i.events }, newValue: { version: app.version, scopes: m.scopes, events: m.events } });
    });
    return { version: app.version };
  }

  async uninstall(id: string) {
    await this.installOf(id);
    await this.removeInstall(id, true);
    return { ok: true };
  }

  // ── Lead page: app tabs and buttons ──

  /** Tabs and buttons of active apps for a lead the person can see. Tabs carry a signed, 10-minute context (ids only). */
  async forLead(leadId: string) {
    const { lead, installs } = await this.leadApps(leadId);
    const tabs = [], actions = [];
    for (const { i, app, m } of installs) {
      if (m.leadTab) {
        const token = contextToken(decrypt(app.signingSecretEncrypted), { iss: 'ubos', org: ctx().tenant!.slug, installId: i.id, leadId: lead.id, userId: auth().userId });
        const u = new URL(m.leadTab.url);
        u.searchParams.set('ubos', token);
        tabs.push({ installId: i.id, app: app.name, color: app.color, label: m.leadTab.label, src: u.toString() });
      }
      for (const a of m.leadActions) actions.push({ installId: i.id, app: app.name, key: a.key, label: a.label });
    }
    return { tabs, actions };
  }

  /** Runs an app's lead button: UBOS sends the app a signed request with the lead id; the app may answer with a message. */
  async runAction(leadId: string, body: unknown) {
    const input = parse(Action, body);
    rateLimit(`app-action:${auth().userId}`, 20);
    const { lead, installs } = await this.leadApps(leadId);
    const found = installs.find((x) => x.i.id === input.installId);
    const action = found?.m.leadActions.find((a) => a.key === input.key);
    if (!found || !action) throw new NotFoundException({ code: 'NOT_FOUND', message: 'This app button is not available' });
    const r = await callApp(action.url, found.app.signingSecretEncrypted, { type: 'lead_action', action: action.key, installId: found.i.id, organization: { slug: ctx().tenant!.slug }, leadId: lead.id, user: { id: auth().userId, name: auth().name } }, found.i.id);
    await this.db.tenant((tx) => this.db.audit(tx, { entity: 'lead', entityId: lead.id, action: 'app.action_run', newValue: { app: found.app.key, button: action.key, status: r.status } }));
    if (!r.ok) throw new BadGatewayException({ code: 'APP_ACTION_FAILED', message: `${found.app.name} did not answer (${r.status || 'no answer'})` });
    const j = (r.json ?? {}) as { message?: unknown; link?: unknown };
    const link = typeof j.link === 'string' && /^https:\/\//i.test(j.link) ? j.link.slice(0, 500) : null;
    return { message: typeof j.message === 'string' ? j.message.slice(0, 300) : 'Done', link };
  }

  // ── helpers ──

  private async app(id: string) {
    const app = await this.db.platform.marketApp.findFirst({ where: { id, ...visibleTo(tenantId()) } });
    if (!app) throw new NotFoundException({ code: 'NOT_FOUND', message: 'App not found' });
    return app;
  }

  private async installOf(id: string) {
    const i = await this.db.tenant((tx) => tx.appInstall.findFirst({ where: { id } }));
    if (!i) throw new NotFoundException({ code: 'NOT_FOUND', message: 'App not installed' });
    return i;
  }

  private async setStatus(id: string, status: 'active' | 'disabled') {
    const i = await this.installOf(id);
    await this.db.tenant(async (tx) => {
      await tx.appInstall.update({ where: { id: i.id }, data: { status } });
      if (i.webhookId) await tx.webhookSubscription.updateMany({ where: { id: i.webhookId }, data: { isActive: status === 'active' } });
      await this.db.audit(tx, { entity: 'app_install', entityId: i.id, action: status === 'active' ? 'app.enabled' : 'app.disabled' });
    });
    return { status };
  }

  /** Revokes the app's key, stops its webhook, forgets its settings and tells the app (best effort). */
  private async removeInstall(id: string, tell: boolean) {
    const i = await this.installOf(id);
    const app = await this.db.platform.marketApp.findUnique({ where: { id: i.appId } });
    await this.db.tenant(async (tx) => {
      if (i.apiKeyId) await tx.apiKey.updateMany({ where: { id: i.apiKeyId }, data: { revokedAt: new Date() } });
      if (i.webhookId) await tx.webhookSubscription.updateMany({ where: { id: i.webhookId }, data: { isActive: false } });
      await tx.appInstall.delete({ where: { id: i.id } });
      await this.db.audit(tx, { entity: 'app_install', entityId: i.id, action: 'app.uninstalled', oldValue: { app: app?.key, version: i.version } });
    });
    if (app) {
      await this.db.platform.marketApp.updateMany({ where: { id: app.id, installs: { gt: 0 } }, data: { installs: { decrement: 1 } } });
      const m = asManifest(app.manifest);
      if (tell && m.uninstallUrl) await callApp(m.uninstallUrl, app.signingSecretEncrypted, { type: 'uninstall', installId: i.id, organization: { slug: ctx().tenant!.slug } }, i.id).catch(() => undefined);
    }
  }

  /** The lead (inside the person's scope) and the active installs that may show on it. */
  private async leadApps(leadId: string) {
    const { lead, installs } = await this.db.tenant(async (tx) => ({
      lead: await tx.lead.findFirst({ where: { id: leadId, AND: [await scopeFilter(tx, 'crm.lead.view')] }, select: { id: true, workspaceId: true } }),
      installs: await tx.appInstall.findMany({ where: { status: 'active' } }),
    }));
    if (!lead) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Lead not found' });
    const fits = installs.filter((i) => i.scopes.includes('leads:read') && (!i.workspaceId || i.workspaceId === lead.workspaceId));
    const apps = new Map((await this.db.platform.marketApp.findMany({ where: { id: { in: fits.map((i) => i.appId) }, status: { not: 'suspended' } } })).map((a) => [a.id, a]));
    return {
      lead,
      installs: fits.filter((i) => apps.has(i.appId)).map((i) => ({ i, app: apps.get(i.appId)!, m: asManifest(apps.get(i.appId)!.manifest) })),
    };
  }
}

/** Routes of AppsController (Express). */
export const AppsRoutes = controller({ prefix: 'api/v1/apps', create: (get) => new AppsController(get(DbService)) }, (r, c) => {
  r.get('', { perm: 'org.apps.manage', minScope: 'ORGANIZATION' }, () => c.catalogue());
  r.get('installed', { perm: 'org.apps.manage', minScope: 'ORGANIZATION' }, () => c.installed());
  r.post(':id/install', { perm: 'org.apps.manage', minScope: 'ORGANIZATION' }, (req) => c.install(uuid(param(req, 'id')), req.body));
  r.put('installed/:id/settings', { perm: 'org.apps.manage', minScope: 'ORGANIZATION' }, (req) => c.settings(uuid(param(req, 'id')), req.body));
  r.post('installed/:id/disable', { perm: 'org.apps.manage', minScope: 'ORGANIZATION', status: 200 }, (req) => c.disable(uuid(param(req, 'id'))));
  r.post('installed/:id/enable', { perm: 'org.apps.manage', minScope: 'ORGANIZATION', status: 200 }, (req) => c.enable(uuid(param(req, 'id'))));
  r.post('installed/:id/update', { perm: 'org.apps.manage', minScope: 'ORGANIZATION', status: 200 }, (req) => c.update(uuid(param(req, 'id')), req.body));
  r.delete('installed/:id', { perm: 'org.apps.manage', minScope: 'ORGANIZATION' }, (req) => c.uninstall(uuid(param(req, 'id'))));
  r.get('lead/:leadId', { perm: 'crm.lead.view' }, (req) => c.forLead(uuid(param(req, 'leadId'))));
  r.post('lead/:leadId/action', { perm: 'crm.lead.view', status: 200 }, (req) => c.runAction(uuid(param(req, 'leadId')), req.body));
});

