import { NotFoundException } from '../http/exceptions';
import { z } from 'zod';
import { appendAudit } from '@ubos/database';
import type { Prisma } from '@ubos/database';
import { SITE_FEATURES, cleanChoices, isShown } from '@ubos/shared';
import { DbService } from '../common/db.service';
import { ctx } from '../common/context';
import { parse } from '../common/errors';
import { controller, param } from '../http/router';
import { PlatformGuard } from './console-guard';

const ShowBody = z.object({ show: z.boolean() });

/** Which features the public website lists. The features themselves are in packages/shared/src/site-features.ts. */
export class SiteFeatureController {
  constructor(private db: DbService) {}

  async choices() {
    const s = await this.db.platform.platformSetting.findUnique({ where: { id: 'default' }, select: { siteFeatures: true } });
    return { choices: cleanChoices(s?.siteFeatures) };
  }

  /** Shows or hides one feature. The row is locked, so two changes at the same moment both stay. */
  async save(id: string, body: unknown) {
    const { show } = parse(ShowBody, body);
    const f = SITE_FEATURES.find((x) => x.id === id);
    if (!f) throw new NotFoundException({ code: 'FEATURE_NOT_FOUND', message: 'This feature is not in the website list' });
    await this.db.platform.$transaction(async (tx) => {
      await tx.platformSetting.upsert({ where: { id: 'default' }, create: { id: 'default' }, update: {} });
      const [row] = await tx.$queryRaw<{ siteFeatures: unknown }[]>`SELECT "siteFeatures" FROM "PlatformSetting" WHERE "id" = 'default' FOR UPDATE`;
      const old = cleanChoices(row?.siteFeatures);
      if (isShown(f, old) === show) return;
      await tx.platformSetting.update({ where: { id: 'default' }, data: { siteFeatures: { ...old, [id]: show } as Prisma.InputJsonValue, updatedAt: new Date() } });
      await appendAudit(tx, { tenantId: null, actorType: 'platform_user', actorId: ctx().platformUserId, ip: ctx().ip, entity: 'platform', entityId: 'default', action: 'platform.site_feature_saved', oldValue: { feature: id, show: !show }, newValue: { feature: id, show } });
    });
    return this.choices();
  }
}

/** Routes: the website reads the choices, the owner changes them. */
export const SiteFeatureRoutes = controller({ prefix: 'public/v1/site', create: (get) => new SiteFeatureController(get(DbService)) }, (r, c) => {
  r.get('features', {}, () => c.choices());
});
export const SiteFeatureOwnerRoutes = controller({ prefix: 'platform/v1/site-features', guards: [PlatformGuard], create: (get) => new SiteFeatureController(get(DbService)) }, (r, c) => {
  r.get('', { console: 'website.view' }, () => c.choices());
  r.put(':id', { console: 'website.manage' }, (req) => c.save(param(req, 'id'), req.body));
});
