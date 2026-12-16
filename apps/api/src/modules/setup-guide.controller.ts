import { BadRequestException } from '../http/exceptions';
import { z } from 'zod';
import { DbService } from '../common/db.service';
import { tenantId } from '../common/context';
import { parse } from '../common/errors';
import { setupGuide, STEP_IDS } from '../common/setup-guide';
import { controller, param } from '../http/router';

/** Setup Guide for organization admins: progress is read from real data; a step can be skipped (and un-skipped). */
export class SetupGuideController {
  constructor(private db: DbService) {}

  get() {
    return this.db.tenant((tx) => setupGuide(tx, tenantId()));
  }

  skip(id: string, body: unknown) {
    const { skipped } = parse(z.object({ skipped: z.boolean() }), body);
    if (!STEP_IDS.has(id)) throw new BadRequestException({ code: 'UNKNOWN_STEP', message: 'Unknown setup step' });
    return this.db.tenant(async (tx) => {
      const cur = (await tx.organizationSetting.findUnique({ where: { tenantId: tenantId() }, select: { setupSkipped: true } }))?.setupSkipped ?? [];
      const next = skipped ? [...new Set([...cur, id])] : cur.filter((x) => x !== id);
      await tx.organizationSetting.upsert({ where: { tenantId: tenantId() }, create: { tenantId: tenantId(), setupSkipped: next }, update: { setupSkipped: next } });
      await this.db.audit(tx, { entity: 'settings', entityId: 'setup_guide', action: skipped ? 'setup.step_skipped' : 'setup.step_unskipped', newValue: { step: id } });
      return { ok: true };
    });
  }
}

/** Routes of SetupGuideController (Express). */
export const SetupGuideRoutes = controller({ prefix: 'api/v1/setup-guide', create: (get) => new SetupGuideController(get(DbService)) }, (r, c) => {
  r.get('', { perm: 'org.workspace.manage', minScope: 'ORGANIZATION' }, () => c.get());
  r.post('steps/:id/skip', { perm: 'org.workspace.manage', minScope: 'ORGANIZATION', status: 200 }, (req) => c.skip(param(req, 'id'), req.body));
});
