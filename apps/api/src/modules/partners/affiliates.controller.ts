import { z } from 'zod';
import type { Prisma } from '@ubos/database';
import { AFFILIATE, affiliateOrg, cleanRef, PARTNER } from '@ubos/shared';
import { Mailer } from '../../auth/mailer';
import { auth, ctx, tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { parse } from '../../common/errors';
import { BadRequestException, NotFoundException } from '../../http/exceptions';
import { controller, param } from '../../http/router';
import { asTenantWith, rateLimit } from '../integration-runtime';
import { webBase } from '../connected/providers';
import { ensureRefCode, program, sharePages } from './affiliate-core';

const Program = z.object({
  isEnabled: z.boolean(), selfJoin: z.boolean(), review: z.boolean(), commissionPct: z.number().min(0).max(PARTNER.maxPct), commissionFlatPaise: z.number().int().min(0).max(100_000_000),
  linkDays: z.number().int().min(1).max(AFFILIATE.maxLinkDays), terms: z.string().trim().max(5000).nullable(), allEvents: z.boolean(),
  targets: z.array(z.string().regex(/^(page|form|gallery|checkout):[0-9a-f-]{36}$/)).max(200),
}).strict();
const Visit = z.object({ ref: z.string().max(20), page: z.string().max(200) }).strict();
/** Different pages counted per partner and day; more than this is someone playing with addresses. */
const MAX_PAGES = 50;

/** The affiliate program (8.5): its rules, requests to join, and counting visits through links. */
export class AffiliatesController {
  constructor(private db: DbService, private mailer: Mailer) {}

  settings() {
    return this.db.tenant(async (tx) => {
      const { isEnabled, selfJoin, review, commissionPct, commissionFlatPaise, linkDays, terms, allEvents, targets } = await program(tx);
      const portal = await tx.portalSetting.findFirst({ select: { isEnabled: true } });
      return { settings: { isEnabled, selfJoin, review, commissionPct, commissionFlatPaise, linkDays, terms, allEvents, targets }, pages: (await sharePages(tx, ctx().tenant!.slug, [])).filter((p) => p.type !== 'event'), portalOn: !!portal?.isEnabled };
    });
  }

  save(body: unknown) {
    const input = parse(Program, body);
    if (input.selfJoin && !input.commissionPct && !input.commissionFlatPaise) throw new BadRequestException({ code: 'NO_COMMISSION', message: 'Set what a new affiliate earns first' });
    return this.db.tenant(async (tx) => {
      const old = await tx.affiliateSetting.findFirst();
      const { id } = await tx.affiliateSetting.upsert({ where: { tenantId: tenantId() }, create: { tenantId: tenantId(), ...input }, update: input });
      await this.db.audit(tx, { entity: 'affiliate_setting', entityId: id, action: 'affiliate.settings_changed', oldValue: (old ?? undefined) as Prisma.InputJsonValue | undefined, newValue: input });
      return { ok: true };
    });
  }

  /** Accepts or declines a customer who asked to join. */
  async answer(id: string, body: unknown) {
    const { approve } = parse(z.object({ approve: z.boolean() }).strict(), body);
    const p = await this.db.tenant(async (tx) => {
      const done = await tx.partner.updateMany({ where: { id, status: 'requested' }, data: { status: approve ? 'active' : 'declined' } });
      if (!done.count) throw new NotFoundException({ code: 'REQUEST_NOT_FOUND', message: 'This request was already answered' });
      const p = await tx.partner.findUniqueOrThrow({ where: { id } });
      if (approve) await ensureRefCode(tx, p);
      await this.db.audit(tx, { entity: 'partner', entityId: id, action: approve ? 'affiliate.approved' : 'affiliate.declined', newValue: { code: p.code, by: auth().userId } });
      return p;
    });
    const t = ctx().tenant!;
    if (approve && p.email) await this.mailer.send(p.email, `You can now earn with ${t.name}`, `Hello ${p.name},\n\nYour request to join the affiliate program of ${t.name} is approved.\n\nSign in to your customer portal, open "Earn with us" and share your links:\n${webBase()}/portal/${t.slug}\n\nThank you,\n${t.name}`, undefined, { fromName: t.name }).catch(() => undefined);
    return { ok: true };
  }

  /** Counts a visit through a link and says how long the browser should remember it. Unknown codes get the same kind of answer. */
  visit(org: string, body: unknown, ip: string) {
    const input = parse(Visit, body);
    return asTenantWith('module.partners', this.db, org, (t) => {
      rateLimit(`affiliate-visit:${t.id}:${ip}`, 30);
      return this.db.tenant(async (tx) => {
        const s = await program(tx);
        const ref = cleanRef(input.ref);
        const p = s.isEnabled && ref ? await tx.partner.findFirst({ where: { refCode: ref, status: 'active' }, select: { id: true } }) : null;
        if (!p) return { days: 0 };
        if (affiliateOrg(input.page)?.toLowerCase() === t.slug) {
          const day = new Date(new Date().toISOString().slice(0, 10));
          const key = { partnerId: p.id, day, page: input.page };
          const known = await tx.affiliateVisit.updateMany({ where: key, data: { visits: { increment: 1 } } });
          if (!known.count && (await tx.affiliateVisit.count({ where: { partnerId: p.id, day } })) < MAX_PAGES) await tx.affiliateVisit.upsert({ where: { partnerId_day_page: key }, create: { tenantId: t.id, ...key, visits: 1 }, update: { visits: { increment: 1 } } });
        }
        return { days: s.linkDays };
      });
    });
  }
}

/** Staff routes of AffiliatesController (Express). */
export const AffiliatesRoutes = controller({ prefix: 'api/v1/affiliates', feature: 'module.partners', create: (get) => new AffiliatesController(get(DbService), get(Mailer)) }, (r, c) => {
  r.get('settings', { perm: 'partner.view' }, () => c.settings());
  r.put('settings', { perm: 'partner.manage', minScope: 'ORGANIZATION' }, (req) => c.save(req.body));
  r.post('requests/:id', { perm: 'partner.manage', minScope: 'ORGANIZATION', status: 200 }, (req) => c.answer(param(req, 'id'), req.body));
});
/** The one public route: a visit through an affiliate link. */
export const PublicAffiliateRoutes = controller({ prefix: 'public/affiliate/:org', create: (get) => new AffiliatesController(get(DbService), get(Mailer)) }, (r, c) => {
  r.post('visit', { status: 200 }, (req) => c.visit(param(req, 'org'), req.body, req.ip as string));
});
