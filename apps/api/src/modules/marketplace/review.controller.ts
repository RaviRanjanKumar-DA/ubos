import { BadRequestException, NotFoundException } from '../../http/exceptions';
import { z } from 'zod';
import { eventText, scopeText, type AppManifest } from '@ubos/shared';
import { appendAudit, Prisma } from '@ubos/database';
import { DbService } from '../../common/db.service';
import { ctx } from '../../common/context';
import { parse } from '../../common/errors';
import { PlatformGuard } from '../../platform/console-guard';
import { asManifest } from './app-runtime';
import { rollOut } from './apps.controller';
import { controller, param, query, uuid } from '../../http/router';

const Note = z.object({ note: z.string().trim().min(3).max(500) }).strict();
type Draft = { meta: Record<string, unknown>; manifest: AppManifest; version: string };

/**
 * Platform Console (7.4): review apps that ask for a public listing, and suspend an app that misbehaves.
 * A suspended app disappears from the marketplace, its keys stop working and its tabs and buttons go away.
 */
export class AppReviewController {
  constructor(private db: DbService) {}

  async list(status?: string) {
    const where = status && ['draft', 'submitted', 'approved', 'rejected', 'suspended'].includes(status) ? { status } : {};
    const apps = await this.db.platform.marketApp.findMany({ where, orderBy: [{ updatedAt: 'desc' }], take: 200 });
    const owners = new Map((await this.db.platform.tenant.findMany({ where: { id: { in: apps.map((a) => a.ownerTenantId!).filter(Boolean) } }, select: { id: true, name: true, slug: true } })).map((t) => [t.id, t]));
    return {
      apps: apps.map((a) => {
        const d = a.draftManifest as Draft | null;
        const m = d?.manifest ?? asManifest(a.manifest);
        return {
          id: a.id, key: a.key, name: a.name, tagline: a.tagline, description: a.description, publisher: a.publisher, website: a.website, status: a.status,
          visibility: a.visibility, listed: !!a.publishedAt, version: a.version, reviewVersion: d?.version ?? a.version, reviewNote: a.reviewNote, installs: a.installs,
          owner: a.ownerTenantId ? owners.get(a.ownerTenantId) ?? null : null, updatedAt: a.updatedAt, draftMeta: d?.meta ?? null,
          scopes: m.scopes.map((s) => ({ key: s, text: scopeText(s) })), events: m.events.map((e) => ({ key: e, text: eventText(e) })),
          urls: { webhook: m.webhookUrl ?? null, install: m.installUrl ?? null, uninstall: m.uninstallUrl ?? null, leadTab: m.leadTab?.url ?? null, actions: m.leadActions.map((x) => x.url) },
        };
      }),
    };
  }

  async approve(id: string) {
    const a = await this.find(id);
    if (a.status !== 'submitted') throw new BadRequestException({ code: 'NOT_SUBMITTED', message: 'Only an app waiting for review can be approved' });
    const d = a.draftManifest as Draft | null;
    const saved = await this.db.platform.marketApp.update({
      where: { id: a.id },
      data: {
        ...(d ? { ...(d.meta as object), manifest: d.manifest as unknown as Prisma.InputJsonValue, version: d.version, draftManifest: Prisma.DbNull, draftVersion: null } : {}),
        status: 'approved', visibility: 'public', reviewNote: null, publishedAt: a.publishedAt ?? new Date(),
      },
    });
    await this.audit(a.id, 'app.approved', { key: a.key, version: saved.version });
    await rollOut(this.db, saved);
    return { status: saved.status, version: saved.version };
  }

  /** A first listing goes back to draft; a listed app keeps its approved version and its draft waits for changes. */
  async reject(id: string, body: unknown) {
    const { note } = parse(Note, body);
    const a = await this.find(id);
    if (a.status !== 'submitted') throw new BadRequestException({ code: 'NOT_SUBMITTED', message: 'Only an app waiting for review can be rejected' });
    await this.db.platform.marketApp.update({ where: { id: a.id }, data: { status: a.publishedAt ? 'approved' : 'rejected', reviewNote: note } });
    await this.audit(a.id, 'app.rejected', { key: a.key, note });
    return { ok: true };
  }

  async suspend(id: string, body: unknown) {
    const { note } = parse(Note, body);
    const a = await this.find(id);
    await this.db.platform.marketApp.update({ where: { id: a.id }, data: { status: 'suspended', reviewNote: note } });
    // Stop its webhooks everywhere; keys are refused while the app is suspended (public API checks the app).
    await this.db.platform.webhookSubscription.updateMany({ where: { appInstallId: { in: (await this.db.platform.appInstall.findMany({ where: { appId: a.id }, select: { id: true } })).map((i) => i.id) } }, data: { isActive: false } });
    await this.audit(a.id, 'app.suspended', { key: a.key, note });
    return { ok: true };
  }

  async restore(id: string) {
    const a = await this.find(id);
    if (a.status !== 'suspended') throw new BadRequestException({ code: 'NOT_SUSPENDED', message: 'This app is not suspended' });
    await this.db.platform.marketApp.update({ where: { id: a.id }, data: { status: a.publishedAt ? 'approved' : 'draft', reviewNote: null } });
    const active = await this.db.platform.appInstall.findMany({ where: { appId: a.id, status: 'active' }, select: { id: true } });
    await this.db.platform.webhookSubscription.updateMany({ where: { appInstallId: { in: active.map((i) => i.id) } }, data: { isActive: true } });
    await this.audit(a.id, 'app.restored', { key: a.key });
    return { ok: true };
  }

  private async find(id: string) {
    const a = await this.db.platform.marketApp.findUnique({ where: { id } });
    if (!a) throw new NotFoundException({ code: 'NOT_FOUND', message: 'App not found' });
    return a;
  }

  private audit(entityId: string, action: string, newValue: Record<string, unknown>) {
    return appendAudit(this.db.platform, { tenantId: null, actorType: 'platform_user', actorId: ctx().platformUserId, ip: ctx().ip, entity: 'market_app', entityId, action, newValue: newValue as never });
  }
}

/** Routes of AppReviewController (Express). */
export const AppReviewRoutes = controller({ prefix: 'platform/v1/apps', guards: [PlatformGuard], create: (get) => new AppReviewController(get(DbService)) }, (r, c) => {
  r.get('', { console: 'apps.view' }, (req) => c.list(query(req, 'status')));
  r.post(':id/approve', { console: 'apps.manage', status: 200 }, (req) => c.approve(uuid(param(req, 'id'))));
  r.post(':id/reject', { console: 'apps.manage', status: 200 }, (req) => c.reject(uuid(param(req, 'id')), req.body));
  r.post(':id/suspend', { console: 'apps.manage', status: 200 }, (req) => c.suspend(uuid(param(req, 'id')), req.body));
  r.post(':id/restore', { console: 'apps.manage', status: 200 }, (req) => c.restore(uuid(param(req, 'id'))));
});
