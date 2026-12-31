import { BadRequestException } from '../http/exceptions';
import { z } from 'zod';
import { appendAudit } from '@ubos/database';
import type { Prisma } from '@ubos/database';
import { INDUSTRIES, SITE_FEATURES, SITE_TEXT_LIMITS as MAX, cleanSiteTexts, isSiteLink } from '@ubos/shared';
import { DbService } from '../common/db.service';
import { ctx } from '../common/context';
import { parse } from '../common/errors';
import { controller } from '../http/router';
import { PlatformGuard } from './console-guard';

const t = (max: number) => z.string().trim().max(max);
const Link = (max: number) => t(max).refine((v) => !v || isSiteLink(v), 'Use an https:// address, or a page of this website like /f/…');
/** Only the parts that are sent change, so two tabs of the console do not undo each other. */
const Body = z.object({
  headline: t(MAX.headline), intro: t(MAX.intro), demoUrl: Link(MAX.demoUrl), notice: t(MAX.notice), noticeUrl: Link(MAX.noticeUrl),
  faqs: z.array(z.object({ q: t(MAX.q).min(3), a: t(MAX.a).min(3) }).strict()).max(MAX.faqs).nullable(),
  hidden: z.array(z.enum(INDUSTRIES.map((i) => i.slug) as [string, ...string[]])).max(INDUSTRIES.length - 1, 'At least one industry has to stay'),
  feature: z.object({ id: z.string().refine((id) => SITE_FEATURES.some((f) => f.id === id), 'This feature is not in the website list'), title: t(MAX.title), text: t(MAX.text) }).strict(),
}).partial().strict();

/** The owner's own words on the public website. */
export class SiteTextController {
  constructor(private db: DbService) {}

  async get() {
    const s = await this.db.platform.platformSetting.findUnique({ where: { id: 'default' }, select: { siteTexts: true } });
    return { texts: cleanSiteTexts(s?.siteTexts) };
  }

  async save(body: unknown) {
    const { feature, ...part } = parse(Body, body);
    if (!feature && !Object.keys(part).length) throw new BadRequestException({ code: 'NOTHING_TO_SAVE', message: 'Nothing to save' });
    await this.db.platform.$transaction(async (tx) => {
      await tx.platformSetting.upsert({ where: { id: 'default' }, create: { id: 'default' }, update: {} });
      const [row] = await tx.$queryRaw<{ siteTexts: unknown }[]>`SELECT "siteTexts" FROM "PlatformSetting" WHERE "id" = 'default' FOR UPDATE`;
      const old = cleanSiteTexts(row?.siteTexts);
      const next = cleanSiteTexts({ ...old, ...part, features: feature ? { ...old.features, [feature.id]: { title: feature.title, text: feature.text } } : old.features });
      await tx.platformSetting.update({ where: { id: 'default' }, data: { siteTexts: next as unknown as Prisma.InputJsonValue, updatedAt: new Date() } });
      const changed = [...Object.keys(part), ...(feature ? [`feature ${feature.id}`] : [])];
      await appendAudit(tx, { tenantId: null, actorType: 'platform_user', actorId: ctx().platformUserId, ip: ctx().ip, entity: 'platform', entityId: 'default', action: 'platform.site_texts_saved', oldValue: old as never, newValue: { changed, ...next } as never });
    });
    return this.get();
  }
}

export const SiteTextRoutes = controller({ prefix: 'public/v1/site', create: (get) => new SiteTextController(get(DbService)) }, (r, c) => {
  r.get('texts', {}, () => c.get());
});
export const SiteTextOwnerRoutes = controller({ prefix: 'platform/v1/site-texts', guards: [PlatformGuard], create: (get) => new SiteTextController(get(DbService)) }, (r, c) => {
  r.get('', { console: 'website.view' }, () => c.get());
  r.put('', { console: 'website.manage' }, (req) => c.save(req.body));
});
