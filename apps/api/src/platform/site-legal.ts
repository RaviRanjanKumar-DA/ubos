import { BadRequestException } from '../http/exceptions';
import { z } from 'zod';
import { appendAudit } from '@ubos/database';
import type { Prisma } from '@ubos/database';
import { LEGAL_LIMITS, PHONE_RE, cleanLegal, legalMissing, publicLegal } from '@ubos/shared';
import { DbService } from '../common/db.service';
import { ctx } from '../common/context';
import { parse } from '../common/errors';
import { controller } from '../http/router';
import { PlatformGuard } from './console-guard';

const t = (k: keyof typeof LEGAL_LIMITS) => z.string().trim().max(LEGAL_LIMITS[k]);
const Body = z.object({
  name: t('name'), address: t('address'), city: t('city'), grievance: t('grievance'),
  email: z.union([z.literal(''), t('email').toLowerCase().email('Enter a valid email')]),
  phone: z.union([z.literal(''), t('phone').regex(PHONE_RE, 'Enter a valid phone number')]),
  show: z.boolean(),
}).strict();

/** Company details on the public legal pages: the website reads them once the owner switches them on. */
export class SiteLegalController {
  constructor(private db: DbService) {}

  private async stored() {
    return (await this.db.platform.platformSetting.findUnique({ where: { id: 'default' }, select: { siteLegal: true } }))?.siteLegal ?? null;
  }
  async open() {
    return { legal: publicLegal(await this.stored()) };
  }

  /** For the owner's form: what is saved and, while nothing is, the company profile as a start. */
  async get() {
    const s = await this.db.platform.platformSetting.findUnique({ where: { id: 'default' }, select: { siteLegal: true, sellerName: true, sellerAddress: true, sellerEmail: true, sellerPhone: true } });
    if (s?.siteLegal) return { ...cleanLegal(s.siteLegal), saved: true };
    return { ...cleanLegal({ name: s?.sellerName, address: s?.sellerAddress, email: s?.sellerEmail, phone: s?.sellerPhone }), saved: false };
  }

  async save(body: unknown) {
    const next = cleanLegal(parse(Body, body));
    const missing = legalMissing(next);
    if (next.show && missing.length) throw new BadRequestException({ code: 'LEGAL_INCOMPLETE', message: `Fill in first: ${missing.join(', ')}` });
    await this.db.platform.$transaction(async (tx) => {
      const old = await tx.platformSetting.findUnique({ where: { id: 'default' }, select: { siteLegal: true } });
      const siteLegal = { ...next } as Prisma.InputJsonValue;
      await tx.platformSetting.upsert({ where: { id: 'default' }, create: { id: 'default', siteLegal }, update: { siteLegal, updatedAt: new Date() } });
      await appendAudit(tx, { tenantId: null, actorType: 'platform_user', actorId: ctx().platformUserId, ip: ctx().ip, entity: 'platform', entityId: 'default', action: 'platform.site_legal_saved', oldValue: { ...cleanLegal(old?.siteLegal) }, newValue: { ...next } });
    });
    return this.get();
  }
}

/** Routes: the website reads what is public, the owner writes it. */
export const SiteLegalRoutes = controller({ prefix: 'public/v1/site', create: (get) => new SiteLegalController(get(DbService)) }, (r, c) => {
  r.get('legal', {}, () => c.open());
});
export const SiteLegalOwnerRoutes = controller({ prefix: 'platform/v1/site-legal', guards: [PlatformGuard], create: (get) => new SiteLegalController(get(DbService)) }, (r, c) => {
  r.get('', { console: 'settings.view' }, () => c.get());
  r.put('', { console: 'settings.manage' }, (req) => c.save(req.body));
});
