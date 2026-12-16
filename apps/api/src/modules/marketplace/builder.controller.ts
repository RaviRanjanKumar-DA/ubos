import { BadRequestException, ConflictException, NotFoundException } from '../../http/exceptions';
import { z } from 'zod';
import { APP_LIMITS, compareVersions, stable, type AppManifest } from '@ubos/shared';
import { Prisma } from '@ubos/database';
import { DbService } from '../../common/db.service';
import { auth, tenantId } from '../../common/context';
import { parse } from '../../common/errors';
import { rateLimit } from '../../common/rate-limit';
import { encrypt, randomToken } from '../../auth/crypto';
import { AppBody, AppMeta, ManifestSchema, asManifest, checkManifest } from './app-runtime';
import { rollOut } from './apps.controller';
import { controller, param, uuid } from '../../http/router';

const Edit = AppMeta.extend({ version: z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/, 'Use a version like 1.0.0'), manifest: ManifestSchema }).strict();
type Draft = { meta: z.infer<typeof AppMeta>; manifest: AppManifest; version: string };
const newSecret = () => `appsec_${randomToken(30).replace(/[^A-Za-z0-9]/g, '')}`;

/**
 * Build your own apps (7.4). An app starts private: only this organization can install it. Asking for a public
 * listing sends it to UBOS for review; once listed, later changes wait for review while the approved version stays live.
 */
export class AppBuilderController {
  constructor(private db: DbService) {}

  async list() {
    const apps = await this.db.platform.marketApp.findMany({ where: { ownerTenantId: tenantId() }, orderBy: { createdAt: 'asc' } });
    return { apps: apps.map((a) => this.view(a)) };
  }

  async create(body: unknown) {
    const input = parse(AppBody, body);
    rateLimit(`app-create:${tenantId()}`, 10);
    await checkManifest(input.manifest as AppManifest);
    if ((await this.db.platform.marketApp.count({ where: { ownerTenantId: tenantId() } })) >= APP_LIMITS.appsPerOrganization) throw new BadRequestException({ code: 'APP_LIMIT', message: `At most ${APP_LIMITS.appsPerOrganization} apps per organization` });
    if (await this.db.platform.marketApp.findUnique({ where: { key: input.key }, select: { id: true } })) throw new ConflictException({ code: 'KEY_TAKEN', message: 'This app address is taken' });
    const secret = newSecret();
    const { manifest, version, key, ...meta } = input;
    const a = await this.db.platform.marketApp.create({ data: { ...meta, key, version, manifest: manifest as unknown as Prisma.InputJsonValue, ownerTenantId: tenantId(), createdById: auth().userId, signingSecretEncrypted: encrypt(secret) } });
    await this.db.tenant((tx) => this.db.audit(tx, { entity: 'market_app', entityId: a.id, action: 'app.created', newValue: { key, version, scopes: manifest.scopes } }));
    return { ...this.view(a), signingSecret: secret };
  }

  /**
   * Private or never-listed apps change straight away (a manifest change needs a higher version, and installs
   * that need no new consent move to it). A listed app keeps its approved version live and saves a draft for review.
   */
  async update(id: string, body: unknown) {
    const input = parse(Edit, body);
    const a = await this.mine(id);
    const manifest = input.manifest as AppManifest;
    await checkManifest(manifest);
    const { version, manifest: _m, ...meta } = input;
    const changedManifest = stable(manifest) !== stable(asManifest(a.manifest));
    if (changedManifest && compareVersions(version, a.version) <= 0) throw new BadRequestException({ code: 'VERSION_NOT_HIGHER', message: `A changed manifest needs a version higher than ${a.version}` });
    if (a.publishedAt) {
      const draft: Draft = { meta, manifest, version: changedManifest ? version : a.version };
      const saved = await this.db.platform.marketApp.update({ where: { id: a.id }, data: { draftManifest: draft as unknown as Prisma.InputJsonValue, draftVersion: draft.version } });
      await this.db.tenant((tx) => this.db.audit(tx, { entity: 'market_app', entityId: a.id, action: 'app.draft_saved', newValue: { version: draft.version } }));
      return this.view(saved);
    }
    const saved = await this.db.platform.marketApp.update({ where: { id: a.id }, data: { ...meta, version, manifest: manifest as unknown as Prisma.InputJsonValue, ...(a.status === 'rejected' ? { status: 'draft' } : {}) } });
    await this.db.tenant((tx) => this.db.audit(tx, { entity: 'market_app', entityId: a.id, action: 'app.updated', newValue: { version, scopes: manifest.scopes } }));
    if (changedManifest) await rollOut(this.db, saved);
    return this.view(saved);
  }

  /** Ask UBOS to list the app publicly (or to approve the waiting draft of a listed app). */
  async submit(id: string) {
    const a = await this.mine(id);
    if ((await this.db.platform.tenant.findUnique({ where: { id: tenantId() }, select: { sandboxOfId: true } }))?.sandboxOfId) throw new BadRequestException({ code: 'IN_SANDBOX', message: 'Apps are listed from the live organization, not from a sandbox' });
    if (a.status === 'submitted') return this.view(a);
    if (a.publishedAt && !a.draftManifest) throw new BadRequestException({ code: 'NOTHING_TO_REVIEW', message: 'Save a change first; the listed version is already approved' });
    const saved = await this.db.platform.marketApp.update({ where: { id: a.id }, data: { status: 'submitted', reviewNote: null } });
    await this.db.tenant((tx) => this.db.audit(tx, { entity: 'market_app', entityId: a.id, action: 'app.submitted', newValue: { version: a.draftVersion ?? a.version } }));
    return this.view(saved);
  }

  async rotate(id: string) {
    const a = await this.mine(id);
    const secret = newSecret();
    await this.db.platform.marketApp.update({ where: { id: a.id }, data: { signingSecretEncrypted: encrypt(secret) } });
    await this.db.tenant((tx) => this.db.audit(tx, { entity: 'market_app', entityId: a.id, action: 'app.secret_rotated' }));
    return { signingSecret: secret };
  }

  /** Only an app nobody has installed can be deleted. */
  async remove(id: string) {
    const a = await this.mine(id);
    if (await this.db.platform.appInstall.count({ where: { appId: a.id } })) throw new BadRequestException({ code: 'APP_IN_USE', message: 'Organizations have this app installed. It cannot be deleted.' });
    await this.db.platform.marketApp.delete({ where: { id: a.id } });
    await this.db.tenant((tx) => this.db.audit(tx, { entity: 'market_app', entityId: a.id, action: 'app.deleted', oldValue: { key: a.key } }));
    return { ok: true };
  }

  private async mine(id: string) {
    const a = await this.db.platform.marketApp.findFirst({ where: { id, ownerTenantId: tenantId() } });
    if (!a) throw new NotFoundException({ code: 'NOT_FOUND', message: 'App not found' });
    return a;
  }

  private view(a: Awaited<ReturnType<DbService['platform']['marketApp']['findFirstOrThrow']>>) {
    const d = a.draftManifest as Draft | null;
    return {
      id: a.id, key: a.key, name: a.name, tagline: a.tagline, description: a.description, publisher: a.publisher, website: a.website, category: a.category, color: a.color,
      version: a.version, manifest: asManifest(a.manifest), status: a.status, reviewNote: a.reviewNote, listed: !!a.publishedAt, installs: a.installs,
      draft: d ? { version: d.version, meta: d.meta, manifest: d.manifest } : null, createdAt: a.createdAt,
    };
  }
}

/** Routes of AppBuilderController (Express). */
export const AppBuilderRoutes = controller({ prefix: 'api/v1/app-builder', create: (get) => new AppBuilderController(get(DbService)) }, (r, c) => {
  r.get('', { perm: 'org.apps.manage', minScope: 'ORGANIZATION' }, () => c.list());
  r.post('', { perm: 'org.apps.manage', minScope: 'ORGANIZATION' }, (req) => c.create(req.body));
  r.put(':id', { perm: 'org.apps.manage', minScope: 'ORGANIZATION' }, (req) => c.update(uuid(param(req, 'id')), req.body));
  r.post(':id/submit', { perm: 'org.apps.manage', minScope: 'ORGANIZATION', status: 200 }, (req) => c.submit(uuid(param(req, 'id'))));
  r.post(':id/rotate-secret', { perm: 'org.apps.manage', minScope: 'ORGANIZATION', status: 200 }, (req) => c.rotate(uuid(param(req, 'id'))));
  r.delete(':id', { perm: 'org.apps.manage', minScope: 'ORGANIZATION' }, (req) => c.remove(uuid(param(req, 'id'))));
});
