import { BadRequestException, NotFoundException } from '../../http/exceptions';
import { timingSafeEqual } from 'crypto';
import { z } from 'zod';
import { cleanClick, confidence, heatCells, LANDING_BLOCK_TYPES, landingVariant, scrollReach, slugify, validateLandingBlocks } from '@ubos/shared';
import { Prisma, type Tx } from '@ubos/database';
import { keyedHash } from '../../auth/crypto';
import { asJson, cleanLandingVariants, cryptoRand, LandingAb, landingVariants, stableJson } from './ab';
import { DbService } from '../../common/db.service';
import { auth, ctx, tenantId } from '../../common/context';
import { parse, parsePatch } from '../../common/errors';
import { asTenantWith, rateLimit } from '../integration-runtime';
import { controller, param, query } from '../../http/router';
import { pagesBase } from '../../common/addresses';

const Domain = z.string().trim().toLowerCase().regex(/^(?!-)[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})+$/, 'Enter a domain like offers.yourcompany.in').max(200);
const Page = z.object({
  title: z.string().trim().min(2).max(120), slug: z.string().trim().max(60).optional(), blocks: z.array(z.record(z.string(), z.unknown())).max(40).optional(),
  brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(), seoTitle: z.string().trim().max(120).nullable().optional(), seoDescription: z.string().trim().max(300).nullable().optional(),
  customDomain: Domain.nullable().optional().or(z.literal('')), isPublished: z.boolean().optional(),
}).merge(LandingAb);
const Stop = z.object({ winner: z.enum(['A', 'B', 'C', 'D']) });
const Insights = z.object({ days: z.coerce.number().int().min(1).max(365).default(30), variant: z.enum(['A', 'B', 'C', 'D']).default('A'), device: z.enum(['all', 'mobile', 'desktop']).default('all') });
const Beacon = z.object({
  vt: z.string().max(200), mobile: z.boolean().optional(), depth: z.number().int().min(0).max(39).optional(),
  clicks: z.array(z.object({ block: z.unknown(), rx: z.unknown(), ry: z.unknown() })).max(25).optional(),
});
const VIEW_TOKEN_HOURS = 6;
const DAILY_CLICK_CAP = 50_000;
/** Signed per-view token: the beacon can only report clicks for the page and version this visitor was shown. */
const viewSig = (pageId: string, variant: string, ts: number) => keyedHash(`lpv:${pageId}:${variant}:${ts}`).slice(0, 32);
export const viewToken = (pageId: string, variant: string) => { const ts = Date.now(); return `${variant}.${ts}.${viewSig(pageId, variant, ts)}`; };
function readViewToken(pageId: string, vt: string): string | null {
  const m = /^([A-D])\.(\d{10,14})\.([0-9a-f]{32})$/.exec(vt);
  if (!m) return null;
  const ts = Number(m[2]);
  if (Date.now() - ts > VIEW_TOKEN_HOURS * 3_600_000 || ts > Date.now() + 60_000) return null;
  const want = viewSig(pageId, m[1], ts);
  return timingSafeEqual(Buffer.from(want), Buffer.from(m[3])) ? m[1] : null;
}
/** Depth is counted once per view token (memory only; a repeat after a restart just adds one more). */
const depthSeen = new Map<string, number>();
function firstDepth(vt: string) {
  const now = Date.now();
  if (depthSeen.size > 50_000) for (const [k, t] of depthSeen) if (now - t > VIEW_TOKEN_HOURS * 3_600_000) depthSeen.delete(k);
  if (depthSeen.has(vt)) return false;
  depthSeen.set(vt, now);
  return true;
}
const pageUrl = (slug: string) => `${pagesBase()}/lp/${ctx().tenant!.slug}/${slug}`;

/** Landing pages of a business line: blocks, an enquiry form (an existing web form), SEO, publish, views and enquiries. */
export class LandingPagesController {
  constructor(private db: DbService) {}

  private ws() {
    const ws = auth().workspaceId;
    if (!ws) throw new BadRequestException({ code: 'WORKSPACE_REQUIRED', message: 'Choose a business line first' });
    return ws;
  }

  options() {
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      const forms = await tx.leadForm.findMany({ where: { workspaceId: ws, isArchived: false }, select: { slug: true, name: true, isActive: true }, orderBy: { name: 'asc' } });
      return { forms: forms.map((f) => ({ value: f.slug, label: f.isActive ? f.name : `${f.name} (switched off)` })), blockTypes: Object.entries(LANDING_BLOCK_TYPES).map(([value, label]) => ({ value, label })), urlBase: `${pagesBase()}/lp/${ctx().tenant!.slug}/` };
    });
  }

  list() {
    const ws = this.ws();
    return this.db.tenant(async (tx) => (await tx.landingPage.findMany({ where: { workspaceId: ws, isArchived: false }, orderBy: { updatedAt: 'desc' } }))
      .map((p) => ({ id: p.id, title: p.title, slug: p.slug, isPublished: p.isPublished, views: p.views, submissions: p.submissions, conversion: p.views ? Math.round((p.submissions / p.views) * 1000) / 10 : 0, url: pageUrl(p.slug), updatedAt: p.updatedAt })));
  }

  create(body: unknown) {
    const input = parse(Page, body);
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      const slug = await this.freeSlug(tx, slugify(input.slug || input.title));
      const form = await tx.leadForm.findFirst({ where: { workspaceId: ws, isArchived: false, isActive: true }, orderBy: { createdAt: 'asc' } });
      const starter = [
        { type: 'hero', headline: input.title, sub: 'Tell visitors in one line why they should enquire.', button: 'Enquire now' },
        { type: 'bullets', items: ['First benefit', 'Second benefit', 'Third benefit'] },
        ...(form ? [{ type: 'form', formSlug: form.slug }] : []),
      ];
      const { blocks, error } = validateLandingBlocks(input.blocks ?? starter);
      if (error) throw new BadRequestException({ code: 'INVALID_BLOCKS', message: error });
      const p = await tx.landingPage.create({ data: { tenantId: tenantId(), workspaceId: ws, slug, title: input.title, blocks: blocks as unknown as Prisma.InputJsonValue, brandColor: input.brandColor ?? '#5b3fd6', createdById: auth().userId } });
      await this.db.audit(tx, { workspaceId: ws, entity: 'landing_page', entityId: p.id, action: 'landing_page.created', newValue: { title: p.title, slug } });
      return { id: p.id, slug, url: pageUrl(slug) };
    });
  }

  one(id: string) {
    return this.db.tenant(async (tx) => { const p = await this.find(tx, id); return { ...p, url: pageUrl(p.slug) }; });
  }

  update(id: string, body: unknown) {
    const input = parsePatch(Page.partial(), body);
    return this.db.tenant(async (tx) => {
      const p = await this.find(tx, id);
      const data: Prisma.LandingPageUpdateInput = { title: input.title, brandColor: input.brandColor, seoTitle: input.seoTitle, seoDescription: input.seoDescription, isPublished: input.isPublished };
      if (input.customDomain !== undefined) data.customDomain = input.customDomain || null;
      if (input.slug !== undefined && slugify(input.slug) !== p.slug) {
        const s = slugify(input.slug);
        if (await tx.landingPage.findFirst({ where: { slug: s, id: { not: id } }, select: { id: true } })) throw new BadRequestException({ code: 'SLUG_TAKEN', message: 'Another page already uses that address' });
        data.slug = s;
      }
      const blocks = input.blocks ? validateLandingBlocks(input.blocks) : validateLandingBlocks(p.blocks);
      if (blocks.error) throw new BadRequestException({ code: 'INVALID_BLOCKS', message: blocks.error });
      const formBlock = blocks.blocks.find((b) => b.type === 'form') as { formSlug: string } | undefined;
      if (formBlock && !(await tx.leadForm.findFirst({ where: { slug: formBlock.formSlug, workspaceId: p.workspaceId, isArchived: false }, select: { id: true } }))) throw new BadRequestException({ code: 'FORM_NOT_FOUND', message: 'That form is not in this business line' });
      if (input.isPublished && !formBlock && !blocks.blocks.some((b) => b.type === 'button')) throw new BadRequestException({ code: 'NO_ACTION', message: 'Add an enquiry form or a button before publishing' });
      if (input.blocks) data.blocks = blocks.blocks as unknown as Prisma.InputJsonValue;
      if (input.heatmapOn !== undefined) data.heatmapOn = input.heatmapOn;
      if (input.abVariants !== undefined || input.abWeightA !== undefined) {
        const weightA = input.abWeightA ?? p.abWeightA;
        const raw = input.abVariants !== undefined ? input.abVariants : landingVariants(p.abVariants);
        const v = await cleanLandingVariants(tx, p.workspaceId, raw, weightA);
        if (p.abActive && (stableJson(v ?? []) !== stableJson(landingVariants(p.abVariants)) || weightA !== p.abWeightA)) throw new BadRequestException({ code: 'AB_RUNNING', message: 'Stop the test before changing its versions or shares' });
        data.abVariants = v ? asJson(v) : Prisma.DbNull;
        data.abWeightA = weightA;
      }
      const next = await tx.landingPage.update({ where: { id }, data });
      if (input.isPublished !== undefined && input.isPublished !== p.isPublished) await this.db.audit(tx, { workspaceId: p.workspaceId, entity: 'landing_page', entityId: id, action: input.isPublished ? 'landing_page.published' : 'landing_page.unpublished', newValue: { slug: next.slug } });
      return { ...next, url: pageUrl(next.slug) };
    });
  }

  /** Archived, never deleted (the address stays reserved). */
  archive(id: string) {
    return this.db.tenant(async (tx) => {
      const p = await this.find(tx, id);
      await tx.landingPage.update({ where: { id }, data: { isArchived: true, isPublished: false } });
      await this.db.audit(tx, { workspaceId: p.workspaceId, entity: 'landing_page', entityId: id, action: 'landing_page.archived', newValue: { slug: p.slug } });
      return { ok: true };
    });
  }

  /** Starts an A/B test with the saved versions: results start from zero, visitors are split by the shares. */
  start(id: string) {
    return this.db.tenant(async (tx) => {
      const p = await this.find(tx, id);
      if (p.abActive) throw new BadRequestException({ code: 'AB_RUNNING', message: 'A test is already running' });
      const v = landingVariants(p.abVariants);
      if (!v.length) throw new BadRequestException({ code: 'AB_NO_VERSIONS', message: 'Add version B first' });
      if (!p.isPublished) throw new BadRequestException({ code: 'NOT_PUBLISHED', message: 'Publish the page first' });
      await cleanLandingVariants(tx, p.workspaceId, v, p.abWeightA); // forms may have been archived since
      await tx.landingVariantStat.deleteMany({ where: { pageId: id } });
      await tx.landingPage.update({ where: { id }, data: { abActive: true, abStartedAt: new Date(), abWinner: null } });
      await this.db.audit(tx, { workspaceId: p.workspaceId, entity: 'landing_page', entityId: id, action: 'landing_page.ab_started', newValue: { versions: ['A', ...v.map((x) => x.key)], shares: [p.abWeightA, ...v.map((x) => x.weight)] } });
      return { ok: true };
    });
  }

  /** Ends the test. Choosing B, C or D makes that version the page (its blocks replace A's). */
  stop(id: string, body: unknown) {
    const input = parse(Stop, body);
    return this.db.tenant(async (tx) => {
      const p = await this.find(tx, id);
      if (!p.abActive) throw new BadRequestException({ code: 'AB_NOT_RUNNING', message: 'No test is running' });
      const v = landingVariants(p.abVariants);
      const win = input.winner === 'A' ? null : v.find((x) => x.key === input.winner);
      if (input.winner !== 'A' && !win) throw new BadRequestException({ code: 'AB_KEY', message: 'No such version' });
      const blocks = win ? validateLandingBlocks(win.blocks) : null;
      if (blocks?.error) throw new BadRequestException({ code: 'INVALID_BLOCKS', message: blocks.error });
      await tx.landingPage.update({ where: { id }, data: { abActive: false, abWinner: input.winner, ...(blocks ? { blocks: asJson(blocks.blocks), abVariants: Prisma.DbNull } : {}) } });
      await this.db.audit(tx, { workspaceId: p.workspaceId, entity: 'landing_page', entityId: id, action: 'landing_page.ab_stopped', newValue: { winner: input.winner } });
      return { ok: true, winner: input.winner };
    });
  }

  /** Test results per version, click heatmap and scroll reach for one version, device and period. */
  insights(id: string, q: unknown) {
    const input = parse(Insights, q);
    return this.db.tenant(async (tx) => {
      const p = await this.find(tx, id);
      const versions = landingVariants(p.abVariants);
      const stats = await tx.landingVariantStat.findMany({ where: { pageId: id } });
      const A = stats.find((x) => x.variant === 'A');
      const results = ['A', ...versions.map((v) => v.key)].map((k) => {
        const s = stats.find((x) => x.variant === k);
        const views = s?.views ?? 0, subs = s?.submissions ?? 0;
        return { key: k, share: k === 'A' ? p.abWeightA : versions.find((v) => v.key === k)!.weight, views, submissions: subs, conversion: views ? Math.round((subs / views) * 1000) / 10 : 0,
          confidence: k === 'A' || !A ? null : confidence({ n: A.views, x: A.submissions }, { n: views, x: subs }) };
      });
      const blocks = input.variant === 'A' ? validateLandingBlocks(p.blocks).blocks : validateLandingBlocks(versions.find((v) => v.key === input.variant)?.blocks ?? []).blocks;
      const mobile = input.device === 'all' ? undefined : input.device === 'mobile';
      const since = new Date(Date.now() - input.days * 86_400_000);
      const clicks = await tx.landingClick.findMany({ where: { pageId: id, variant: input.variant, at: { gte: since }, ...(mobile === undefined ? {} : { mobile }) }, select: { block: true, rx: true, ry: true }, take: 100_000, orderBy: { at: 'desc' } });
      const depths = await tx.landingDepth.groupBy({ by: ['block'], where: { pageId: id, variant: input.variant, ...(mobile === undefined ? {} : { mobile }) }, _sum: { count: true } });
      const perDepth = Array.from({ length: blocks.length }, (_, i) => depths.find((d) => d.block === i)?._sum.count ?? 0);
      const cells = heatCells(clicks.filter((c) => c.block < blocks.length));
      return {
        abActive: p.abActive, abStartedAt: p.abStartedAt, abWinner: p.abWinner, heatmapOn: p.heatmapOn, results,
        variant: input.variant, blocks, brandColor: p.brandColor, clicks: clicks.length,
        heat: blocks.map((_, i) => ({ block: i, clicks: clicks.filter((c) => c.block === i).length, cells: cells.get(i) ?? [] })),
        reach: scrollReach(perDepth, blocks.length), visitors: perDepth.reduce((a, b) => a + b, 0),
      };
    });
  }

  private async find(tx: Tx, id: string) {
    const p = await tx.landingPage.findUnique({ where: { id } });
    if (!p || p.isArchived || p.workspaceId !== auth().workspaceId) throw new NotFoundException({ code: 'PAGE_NOT_FOUND', message: 'Page not found' });
    return p;
  }

  private async freeSlug(tx: Tx, base: string) {
    for (let i = 0; i < 50; i++) {
      const s = i ? `${base.slice(0, 55)}-${i + 1}` : base;
      if (!(await tx.landingPage.findFirst({ where: { slug: s }, select: { id: true } }))) return s;
    }
    return `${base.slice(0, 50)}-${Date.now().toString(36)}`;
  }
}

/** Routes of LandingPagesController (Express). */
export const LandingPagesRoutes = controller({ prefix: 'api/v1', feature: 'module.marketing', create: (get) => new LandingPagesController(get(DbService)) }, (r, c) => {
  r.get('landing-pages/options', { perm: 'marketing.manage' }, () => c.options());
  r.get('landing-pages', { perm: 'marketing.manage' }, () => c.list());
  r.post('landing-pages', { perm: 'marketing.manage' }, (req) => c.create(req.body));
  r.get('landing-pages/:id', { perm: 'marketing.manage' }, (req) => c.one(param(req, 'id')));
  r.patch('landing-pages/:id', { perm: 'marketing.manage' }, (req) => c.update(param(req, 'id'), req.body));
  r.post('landing-pages/:id/archive', { perm: 'marketing.manage', status: 200 }, (req) => c.archive(param(req, 'id')));
  r.post('landing-pages/:id/ab/start', { perm: 'marketing.manage', status: 200 }, (req) => c.start(param(req, 'id')));
  r.post('landing-pages/:id/ab/stop', { perm: 'marketing.manage', status: 200 }, (req) => c.stop(param(req, 'id'), req.body));
  r.get('landing-pages/:id/insights', { perm: 'marketing.manage' }, (req) => c.insights(param(req, 'id'), query(req)));
});

/** The published page for visitors (/lp/<org>/<slug>); each look counts as a view. */
export class PublicLandingController {
  constructor(private db: DbService) {}

  /** ?v = the visitor's random id (kept in their browser) so a reload shows the same version of a test. */
  page(org: string, slug: string, ip: string, vid?: string) {
    return asTenantWith('module.marketing', this.db, org, (t) => this.db.tenant(async (tx) => {
      const p = await tx.landingPage.findFirst({ where: { slug, isPublished: true, isArchived: false } });
      if (!p) throw new NotFoundException({ code: 'PAGE_NOT_FOUND', message: 'This page is not available' });
      const versions = p.abActive ? landingVariants(p.abVariants) : [];
      const visitor = typeof vid === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(vid) ? vid : null;
      const variant = versions.length ? landingVariant([{ key: 'A', weight: p.abWeightA }, ...versions], visitor ? `${p.id}:${visitor}` : null, cryptoRand) : 'A';
      const blocks = variant === 'A' ? p.blocks : versions.find((v) => v.key === variant)!.blocks;
      try {
        rateLimit(`lp-view:${p.id}:${ip}`, 6);
        await tx.landingPage.update({ where: { id: p.id }, data: { views: { increment: 1 } } });
        if (p.abActive) await tx.landingVariantStat.upsert({ where: { pageId_variant: { pageId: p.id, variant } }, create: { tenantId: t.id, pageId: p.id, variant, views: 1 }, update: { views: { increment: 1 } } });
      } catch { /* repeated reloads are not counted */ }
      return { organization: t.name, title: p.title, slug: p.slug, blocks: validateLandingBlocks(blocks).blocks, brandColor: p.brandColor, seoTitle: p.seoTitle ?? p.title, seoDescription: p.seoDescription,
        variant, vt: viewToken(p.id, variant), heatmap: p.heatmapOn };
    }));
  }

  /** Clicks (for the heatmap) and how far the visitor scrolled, sent by the page with its signed view token. */
  beacon(org: string, slug: string, ip: string, body: unknown) {
    const input = parse(Beacon, typeof body === 'string' ? safeJson(body) : body);
    rateLimit(`lp-beacon:${ip}`, 60);
    return asTenantWith('module.marketing', this.db, org, (t) => this.db.tenant(async (tx) => {
      const p = await tx.landingPage.findFirst({ where: { slug, isPublished: true, isArchived: false }, select: { id: true, blocks: true, abVariants: true, heatmapOn: true } });
      if (!p || !p.heatmapOn) return;
      const variant = readViewToken(p.id, input.vt);
      if (!variant) throw new BadRequestException({ code: 'BAD_TOKEN', message: 'Reload the page' });
      const blocks = variant === 'A' ? p.blocks : landingVariants(p.abVariants).find((v) => v.key === variant)?.blocks;
      if (!blocks) return; // that version was removed since
      const count = validateLandingBlocks(blocks).blocks.length;
      const mobile = input.mobile === true;
      const clicks = (input.clicks ?? []).map((c) => cleanClick(c, count)).filter((c): c is NonNullable<typeof c> => !!c);
      if (clicks.length) {
        const today = await tx.landingClick.count({ where: { pageId: p.id, at: { gte: new Date(Date.now() - 86_400_000) } } });
        if (today < DAILY_CLICK_CAP) await tx.landingClick.createMany({ data: clicks.map((c) => ({ tenantId: t.id, pageId: p.id, variant, mobile, ...c })) });
      }
      if (input.depth !== undefined && input.depth < count && firstDepth(input.vt)) {
        await tx.landingDepth.upsert({ where: { pageId_variant_mobile_block: { pageId: p.id, variant, mobile, block: input.depth } }, create: { tenantId: t.id, pageId: p.id, variant, mobile, block: input.depth, count: 1 }, update: { count: { increment: 1 } } });
      }
    }));
  }
}

/** Routes of PublicLandingController (Express). */
export const PublicLandingRoutes = controller({ prefix: 'public/lp', create: (get) => new PublicLandingController(get(DbService)) }, (r, c) => {
  r.get(':org/:slug', {}, (req) => c.page(param(req, 'org'), param(req, 'slug'), req.ip as string, query(req, 'v')));
  r.post(':org/:slug/beacon', { status: 204 }, (req) => c.beacon(param(req, 'org'), param(req, 'slug'), req.ip as string, req.body));
});

/** navigator.sendBeacon posts text/plain; parse it ourselves (small, and a bad body is just ignored). */
function safeJson(s: string): unknown {
  if (s.length > 8_000) return {};
  try { return JSON.parse(s); } catch { return {}; }
}
