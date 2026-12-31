import type { Request, Response } from 'express';
import { z } from 'zod';
import { Prisma, type Tx } from '@ubos/database';
import {
  DOMAIN_STATUS, EMPTY_SITE_INFO, SITE_LIMITS, SITE_SOCIALS, SITE_WORDS_SCHEMA, pageSlug, pictureId, picturesIn, portalDocType, readSiteWords, sitePicture, slugify, starterPages, validateSiteBlocks,
  type SiteBlock, type SiteInfo, type SitePage, type SiteView, type SiteWords,
} from '@ubos/shared';
import { randomToken } from '../../auth/crypto';
import { tenantFeatures } from '../../common/auth-for';
import { auth, ctx, tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { parse, parsePatch } from '../../common/errors';
import { rateLimit } from '../../common/rate-limit';
import { readBody } from '../../common/read-body';
import { storage } from '../../common/storage';
import { BadRequestException, NotFoundException } from '../../http/exceptions';
import { controller, param, query } from '../../http/router';
import { StreamableFile } from '../../http/streamable';
import { AiService } from '../ai/ai.service';
import { asTenantWith } from '../integration-runtime';
import { SiteDomains, type DomainKind } from './site-domains';
import { pagesBase } from '../../common/addresses';

const line = (max: number) => z.string().trim().max(max);
const Https = line(500).refine((v) => { if (!v) return true; try { return new URL(v).protocol === 'https:'; } catch { return false; } }, 'Links must start with https://');
const Info = z.object({
  tagline: line(120), logo: line(2000).refine((v) => !v || !!sitePicture(v), 'Upload the logo again'), phone: line(30), whatsapp: line(30), email: z.union([z.literal(''), z.string().trim().email().max(160)]),
  address: line(300), hours: line(120), mapUrl: Https, footer: line(300), socials: z.partialRecord(z.enum(Object.keys(SITE_SOCIALS) as [keyof typeof SITE_SOCIALS]), Https),
}).strict();
const Color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Choose a colour').transform((c) => c.toLowerCase());
const Name = z.string().trim().min(1).max(SITE_LIMITS.nameMax);
const Language = z.enum(['en', 'hi']);
const Create = z.object({ name: Name, about: line(600).default(''), language: Language.default('en'), ai: z.boolean().default(false), color: Color.optional() }).strict();
const Site = z.object({ name: Name, slug: line(60), color: Color, language: Language, info: Info, isPublished: z.boolean(), countVisitors: z.boolean() }).strict();
const Page = z.object({ title: line(80).min(1, 'Give the page a title'), slug: line(60), inMenu: z.boolean(), isHidden: z.boolean(), seoTitle: line(120), seoDescription: line(300), blocks: z.array(z.unknown()).max(SITE_LIMITS.blocks) }).strict();
const NewPage = z.object({ title: line(80).min(1, 'Give the page a title') }).strict();
const Order = z.object({ ids: z.array(z.string().uuid()).max(SITE_LIMITS.pages) }).strict();
const Domain = z.object({ kind: z.enum(['website', 'landing']), targetId: z.string().uuid(), host: line(300) }).strict();
const json = (v: unknown) => v as Prisma.InputJsonValue;
const infoOf = (v: unknown): SiteInfo => ({ ...EMPTY_SITE_INFO, ...((v ?? {}) as Partial<SiteInfo>) });
const siteUrl = (slug: string) => `${pagesBase()}/w/${ctx().tenant!.slug}/${slug}`;

/** The website of a business line (8.9): its look, pages, pictures and domains. */
export class WebsiteController {
  constructor(private db: DbService, private ai: AiService, private domains: SiteDomains) {}

  private ws() {
    const ws = auth().workspaceId;
    if (!ws) throw new BadRequestException({ code: 'WORKSPACE_REQUIRED', message: 'Choose a business line first' });
    return ws;
  }
  private async site(tx: Tx) {
    const s = await tx.website.findFirst({ where: { workspaceId: this.ws() } });
    if (!s) throw new NotFoundException({ code: 'SITE_NOT_FOUND', message: 'No website yet' });
    return s;
  }
  private async page(tx: Tx, id: string) {
    const s = await this.site(tx);
    const p = await tx.websitePage.findFirst({ where: { id, websiteId: s.id } });
    if (!p) throw new NotFoundException({ code: 'PAGE_NOT_FOUND', message: 'Page not found' });
    return p;
  }

  async get() {
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      const [s, forms, ai, { features }] = await Promise.all([
        tx.website.findFirst({ where: { workspaceId: ws } }), tx.leadForm.findMany({ where: { workspaceId: ws, isArchived: false }, select: { slug: true, name: true, isActive: true }, orderBy: { name: 'asc' } }),
        tx.aiSetting.findFirst({ select: { isEnabled: true, apiKeyEnc: true } }), tenantFeatures(tx),
      ]);
      const pages = s ? await tx.websitePage.findMany({ where: { websiteId: s.id }, orderBy: [{ sort: 'asc' }, { updatedAt: 'asc' }] }) : [];
      return {
        aiOn: features.has('module.ai') && !!(ai?.isEnabled && ai.apiKeyEnc), forms: forms.map((f) => ({ value: f.slug, label: f.isActive ? f.name : `${f.name} (switched off)` })),
        site: s && { id: s.id, slug: s.slug, name: s.name, color: s.color, language: s.language, info: infoOf(s.info), isPublished: s.isPublished, countVisitors: !!s.trackingId, url: siteUrl(s.slug) },
        pages: pages.map(({ tenantId: _t, websiteId: _w, updatedAt: _u, sort: _s, ...p }) => p), org: ctx().tenant!.slug,
        business: s ? null : await this.business(tx, ws),
      };
    });
  }

  /** What UBOS already knows about the business, so a new site starts filled in. */
  private async business(tx: Tx, ws: string) {
    const [b, w] = await Promise.all([tx.billingProfile.findFirst({ orderBy: { createdAt: 'asc' } }), tx.workspace.findUnique({ where: { id: ws }, select: { name: true } })]);
    return { name: (w?.name ?? ctx().tenant!.name).slice(0, SITE_LIMITS.nameMax), phone: b?.phone ?? '', email: b?.email ?? '', address: b?.address ?? '' };
  }

  async create(body: unknown) {
    const input = parse(Create, body);
    const ws = this.ws();
    if (await this.db.tenant((tx) => tx.website.findFirst({ where: { workspaceId: ws }, select: { id: true } }))) throw new BadRequestException({ code: 'SITE_EXISTS', message: 'This business line already has a website' });
    const words = input.ai ? await this.words(input.name, input.about, input.language) : undefined;
    return this.db.tenant(async (tx) => {
      const form = await tx.leadForm.findFirst({ where: { workspaceId: ws, isArchived: false, isActive: true }, orderBy: { createdAt: 'asc' }, select: { slug: true } });
      const b = await this.business(tx, ws);
      const s = await tx.website.create({ data: {
        tenantId: tenantId(), workspaceId: ws, slug: await this.freeSlug(tx, slugify(input.name)), name: input.name, language: input.language, createdById: auth().userId, ...(input.color ? { color: input.color } : {}),
        info: json({ ...EMPTY_SITE_INFO, phone: b.phone.slice(0, 30), whatsapp: b.phone.slice(0, 30), email: b.email, address: b.address.slice(0, 300) }),
      } });
      await tx.websitePage.createMany({ data: starterPages(input.name, input.language, form?.slug ?? null, words).map((p, sort) => ({ ...p, blocks: json(p.blocks), tenantId: tenantId(), websiteId: s.id, sort })) });
      await this.db.audit(tx, { workspaceId: ws, entity: 'website', entityId: s.id, action: 'website.created', newValue: { name: s.name, slug: s.slug, ai: input.ai } });
      return { id: s.id };
    });
  }

  private async words(name: string, about: string, language: 'en' | 'hi'): Promise<SiteWords> {
    if (about.length < 10) throw new BadRequestException({ code: 'ABOUT_NEEDED', message: 'Write a line or two about the business first' });
    rateLimit(`site-ai:${tenantId()}`, 5);
    return readSiteWords(await this.ai.json('website_words', SITE_WORDS_SCHEMA,
      `You write the words of a small Indian business's website in ${language === 'hi' ? 'simple Hindi (Devanagari; common English words are fine)' : 'simple, friendly English'}. Use only what you are told. Never make up prices, years, numbers of customers, awards, certificates, addresses, guarantees or customer reviews. headline: at most 10 words. sub: one sentence. about: two short paragraphs. services: 3 to 6 with a name and one or two sentences. points: 3 reasons to choose the business. faq: 3 to 5 questions a customer would ask, answered without inventing facts; when the answer depends on the business, tell the visitor to ask.`,
      `Business name: ${name}\nAbout the business: ${about}`));
  }

  private async freeSlug(tx: Tx, base: string) {
    const taken = await tx.website.findMany({ select: { slug: true } });
    return pageSlug(base, taken.map((t) => t.slug));
  }

  update(body: unknown) {
    const { countVisitors, slug, info, ...input } = parsePatch(Site.partial(), body);
    return this.db.tenant(async (tx) => {
      const s = await this.site(tx);
      const data: Prisma.WebsiteUpdateInput = { ...input };
      if (info) { await this.ownPictures(tx, s.id, info.logo); data.info = json(info); }
      if (slug !== undefined && slugify(slug) !== s.slug) {
        const next = slugify(slug);
        if (await tx.website.findFirst({ where: { slug: next, id: { not: s.id } }, select: { id: true } })) throw new BadRequestException({ code: 'SLUG_TAKEN', message: 'Another website already uses that address' });
        data.slug = next;
      }
      if (countVisitors !== undefined && countVisitors !== !!s.trackingId) data.trackingId = countVisitors ? await this.tracking(tx, s) : null;
      await tx.website.update({ where: { id: s.id }, data });
      const live = input.isPublished !== undefined && input.isPublished !== s.isPublished;
      await this.db.audit(tx, { workspaceId: s.workspaceId, entity: 'website', entityId: s.id, action: live ? (input.isPublished ? 'website.published' : 'website.unpublished') : 'website.saved', newValue: { fields: Object.keys(body as object) } });
      return { ok: true };
    });
  }

  /** The visitor counter of the site (6.4), for its own domains only. */
  private async tracking(tx: Tx, s: { id: string; name: string; workspaceId: string }) {
    const hosts = (await tx.siteDomain.findMany({ where: { kind: 'website', targetId: s.id, status: { not: 'off' } }, select: { host: true } })).map((d) => d.host);
    if (!hosts.length) throw new BadRequestException({ code: 'DOMAIN_FIRST', message: 'Add your own domain first; visitors are counted there' });
    const t = await tx.trackingSite.create({ data: { tenantId: tenantId(), name: s.name, domains: hosts, publicKey: randomToken(18).replace(/[^A-Za-z0-9]/g, 'x').slice(0, 24), workspaceId: s.workspaceId, createdById: auth().userId } });
    return t.id;
  }

  // ── Pages ──
  addPage(body: unknown) {
    const { title } = parse(NewPage, body);
    return this.db.tenant(async (tx) => {
      const s = await this.site(tx);
      const pages = await tx.websitePage.findMany({ where: { websiteId: s.id }, select: { slug: true, sort: true } });
      if (pages.length >= SITE_LIMITS.pages) throw new BadRequestException({ code: 'TOO_MANY_PAGES', message: `At most ${SITE_LIMITS.pages} pages` });
      const p = await tx.websitePage.create({ data: { tenantId: tenantId(), websiteId: s.id, title, slug: pageSlug(title, pages.map((x) => x.slug)), sort: Math.max(0, ...pages.map((x) => x.sort)) + 1, isHidden: true, blocks: [] } });
      await this.db.audit(tx, { workspaceId: s.workspaceId, entity: 'website', entityId: s.id, action: 'website.page_added', newValue: { title, slug: p.slug } });
      return { id: p.id };
    });
  }

  savePage(id: string, body: unknown) {
    const { blocks: raw, slug, ...input } = parsePatch(Page.partial(), body);
    return this.db.tenant(async (tx) => {
      const p = await this.page(tx, id);
      const data: Prisma.WebsitePageUpdateInput = { ...input };
      if (raw) {
        const { blocks, error } = validateSiteBlocks(raw);
        if (error) throw new BadRequestException({ code: 'INVALID_BLOCKS', message: error });
        const form = blocks.find((b) => b.type === 'form');
        if (form && !(await tx.leadForm.findFirst({ where: { slug: form.formSlug as string, workspaceId: this.ws(), isArchived: false }, select: { id: true } }))) throw new BadRequestException({ code: 'FORM_NOT_FOUND', message: 'That form is not in this business line' });
        await this.ownPictures(tx, p.websiteId, blocks);
        data.blocks = json(blocks);
      }
      if (p.slug === '') {
        if (input.isHidden || (slug !== undefined && slug !== '')) throw new BadRequestException({ code: 'HOME_PAGE', message: 'The home page keeps its address and cannot be hidden' });
      } else if (slug !== undefined && slugify(slug) !== p.slug) {
        const next = slugify(slug);
        if (await tx.websitePage.findFirst({ where: { websiteId: p.websiteId, slug: next }, select: { id: true } })) throw new BadRequestException({ code: 'SLUG_TAKEN', message: 'Another page already uses that address' });
        data.slug = next;
      }
      await tx.websitePage.update({ where: { id }, data });
      await this.db.audit(tx, { workspaceId: this.ws(), entity: 'website', entityId: p.websiteId, action: 'website.page_saved', newValue: { title: input.title ?? p.title, fields: Object.keys(body as object) } });
      return { ok: true };
    });
  }

  removePage(id: string) {
    return this.db.tenant(async (tx) => {
      const p = await this.page(tx, id);
      if (p.slug === '') throw new BadRequestException({ code: 'HOME_PAGE', message: 'The home page cannot be removed' });
      await tx.websitePage.delete({ where: { id } });
      await this.db.audit(tx, { workspaceId: this.ws(), entity: 'website', entityId: p.websiteId, action: 'website.page_removed', oldValue: { title: p.title, slug: p.slug, blocks: p.blocks } });
      return { ok: true };
    });
  }

  order(body: unknown) {
    const { ids } = parse(Order, body);
    return this.db.tenant(async (tx) => {
      const s = await this.site(tx);
      for (const [sort, id] of ids.entries()) await tx.websitePage.updateMany({ where: { id, websiteId: s.id }, data: { sort } });
      return { ok: true };
    });
  }

  // ── Pictures ──
  /** Every uploaded picture named must be one of this site's. */
  private async ownPictures(tx: Tx, websiteId: string, v: unknown) {
    const ids = picturesIn(typeof v === 'string' ? [v] : v);
    if (ids.length && (await tx.websiteImage.count({ where: { id: { in: ids }, websiteId } })) !== ids.length) throw new BadRequestException({ code: 'PICTURE_NOT_FOUND', message: 'A picture is missing. Upload it again.' });
  }

  async upload(req: Request) {
    rateLimit(`site-image:${tenantId()}`, 40);
    const data = await readBody(req, SITE_LIMITS.imageBytes);
    const type = portalDocType(data);
    if (!type || type === 'application/pdf') throw new BadRequestException({ code: 'NOT_A_PICTURE', message: 'Choose a JPG, PNG or WebP picture under 2 MB' });
    const s = await this.db.tenant(async (tx) => {
      const x = await this.site(tx);
      if ((await tx.websiteImage.count({ where: { websiteId: x.id } })) >= SITE_LIMITS.images) await this.sweep(tx, x.id);
      if ((await tx.websiteImage.count({ where: { websiteId: x.id } })) >= SITE_LIMITS.images) throw new BadRequestException({ code: 'TOO_MANY_PICTURES', message: `At most ${SITE_LIMITS.images} pictures. Remove some first.` });
      return x;
    });
    const key = `${tenantId()}/website/${randomToken(12).replace(/[^A-Za-z0-9]/g, 'x')}`;
    await storage.put(key, data);
    try {
      const img = await this.db.tenant((tx) => tx.websiteImage.create({ data: { tenantId: tenantId(), websiteId: s.id, key, type, bytes: data.length } }));
      return { ref: `file:${img.id}` };
    } catch (e) { await storage.remove(key); throw e; }
  }

  /** Frees pictures no page uses any more (only when the limit is reached, and not ones added in the last day). */
  private async sweep(tx: Tx, websiteId: string) {
    const [pages, site, images] = await Promise.all([tx.websitePage.findMany({ where: { websiteId }, select: { blocks: true } }), tx.website.findUniqueOrThrow({ where: { id: websiteId } }), tx.websiteImage.findMany({ where: { websiteId, createdAt: { lt: new Date(Date.now() - 86_400_000) } } })]);
    const used = new Set([...picturesIn(pages), ...picturesIn(site.info)]);
    for (const i of images.filter((x) => !used.has(x.id))) { await tx.websiteImage.delete({ where: { id: i.id } }); await storage.remove(i.key); }
  }

  // ── Domains (a website or a landing page of this business line) ──
  private async target(tx: Tx, kind: DomainKind, id: string) {
    const ws = this.ws();
    const ok = kind === 'website' ? await tx.website.findFirst({ where: { id, workspaceId: ws }, select: { id: true } }) : await tx.landingPage.findFirst({ where: { id, workspaceId: ws, isArchived: false }, select: { id: true } });
    if (!ok) throw new NotFoundException({ code: 'PAGE_NOT_FOUND', message: 'Page not found' });
    return ws;
  }
  listDomains(q: { kind?: string; targetId?: string }) {
    const { kind, targetId } = parse(Domain.omit({ host: true }), { kind: q.kind, targetId: q.targetId });
    return this.db.tenant(async (tx) => { await this.target(tx, kind, targetId); return { statuses: DOMAIN_STATUS, domains: await this.domains.list(tx, kind, targetId) }; });
  }
  addDomain(body: unknown) {
    const input = parse(Domain, body);
    return this.db.tenant(async (tx) => {
      const workspaceId = await this.target(tx, input.kind, input.targetId);
      const d = await this.domains.add(tx, { ...input, workspaceId });
      const s = input.kind === 'website' ? await tx.website.findUnique({ where: { id: input.targetId }, select: { trackingId: true } }) : null;
      if (s?.trackingId) await tx.trackingSite.updateMany({ where: { id: s.trackingId }, data: { domains: { push: d.host } } });
      return { id: d.id };
    });
  }
  private async domain(tx: Tx, id: string) {
    const d = await tx.siteDomain.findFirst({ where: { id, workspaceId: this.ws(), status: { not: 'off' } } });
    if (!d) throw new NotFoundException({ code: 'DOMAIN_NOT_FOUND', message: 'Domain not found' });
    return d;
  }
  async checkDomain(id: string) {
    rateLimit(`site-domain:${tenantId()}`, 10);
    await this.db.tenant((tx) => this.domain(tx, id));
    const d = await this.domains.check(id);
    return { status: d.status, problem: d.problem };
  }
  removeDomain(id: string) {
    return this.db.tenant(async (tx) => { await this.domains.remove(tx, await this.domain(tx, id)); return { ok: true }; });
  }
}

/** Routes of WebsiteController (Express). */
export const WebsiteRoutes = controller({ prefix: 'api/v1', feature: 'svc.website', create: (get) => new WebsiteController(get(DbService), get(AiService), get(SiteDomains)) }, (r, c) => {
  const M = { perm: 'marketing.manage' } as const, OK = { ...M, status: 200 };
  const D = { ...M, feature: 'module.marketing' } as const; // landing pages have domains too, without the website builder
  r.get('website', M, () => c.get());
  r.post('website', M, (req) => c.create(req.body));
  r.patch('website', M, (req) => c.update(req.body));
  r.post('website/pages', M, (req) => c.addPage(req.body));
  r.post('website/pages/order', OK, (req) => c.order(req.body));
  r.patch('website/pages/:id', M, (req) => c.savePage(param(req, 'id'), req.body));
  r.delete('website/pages/:id', M, (req) => c.removePage(param(req, 'id')));
  r.post('website/images', M, (req) => c.upload(req));
  r.get('site-domains', D, (req) => c.listDomains(query(req)));
  r.post('site-domains', D, (req) => c.addDomain(req.body));
  r.post('site-domains/:id/check', { ...D, status: 200 }, (req) => c.checkDomain(param(req, 'id')));
  r.delete('site-domains/:id', D, (req) => c.removeDomain(param(req, 'id')));
});

/**
 * The published site for the web app, whole and in one answer. "Not there" is a normal answer (found: false), because the
 * web server asks for everyone and must not be taken for someone guessing addresses.
 */
export class PublicSiteController {
  constructor(private db: DbService, private domains: SiteDomains) {}

  private async found<T>(fn: () => Promise<T | null>): Promise<{ found: false } | (T & { found: true })> {
    try { const v = await fn(); return v ? { ...v, found: true } : { found: false }; } catch (e) { if (e instanceof NotFoundException) return { found: false }; throw e; }
  }

  bySlug(org: string, slug: string) { return this.found(() => this.website(org, { slug })); }

  byHost(host: string) {
    return this.found(async () => {
      const d = await this.domains.byHost(host);
      if (!d) return null;
      if (d.kind === 'website') return this.website(d.org, { id: d.targetId });
      return asTenantWith('module.marketing', this.db, d.org, () => this.db.tenant(async (tx) => {
        const p = await tx.landingPage.findFirst({ where: { id: d.targetId, isPublished: true, isArchived: false }, select: { slug: true, title: true, seoTitle: true, seoDescription: true } });
        return p && { kind: 'landing' as const, org: d.org, slug: p.slug, title: p.seoTitle ?? p.title, description: p.seoDescription };
      }));
    });
  }

  private website(org: string, where: { id: string } | { slug: string }) {
    return asTenantWith('svc.website', this.db, org, (t) => this.db.tenant(async (tx) => {
      const s = await tx.website.findFirst({ where: { ...where, isPublished: true } });
      if (!s) return null;
      const [pages, domain, track, store] = await Promise.all([
        tx.websitePage.findMany({ where: { websiteId: s.id, isHidden: false }, orderBy: [{ sort: 'asc' }, { updatedAt: 'asc' }] }), tx.siteDomain.findFirst({ where: { kind: 'website', targetId: s.id, status: 'live' }, orderBy: { liveAt: 'asc' }, select: { host: true } }),
        s.trackingId ? tx.trackingSite.findFirst({ where: { id: s.trackingId, isActive: true }, select: { publicKey: true } }) : null,
        tx.store.findFirst({ where: { workspaceId: s.workspaceId, isOpen: true }, select: { slug: true } }),
      ]);
      const site: SiteView = {
        org: t.slug, slug: s.slug, name: s.name, color: s.color, language: s.language as 'en' | 'hi', info: infoOf(s.info),
        pages: pages.map((p): SitePage => ({ slug: p.slug, title: p.title, inMenu: p.inMenu, seoTitle: p.seoTitle, seoDescription: p.seoDescription, blocks: p.blocks as unknown as SiteBlock[] })),
      };
      // The online store (8.33) opens under /shop of the same address, unless the business has a page of its own there.
      const features = store ? (await tenantFeatures(tx)).features : null, shop = store && features!.has('svc.store') && features!.has('svc.orders') && !pages.some((p) => p.slug === 'shop') ? store.slug : null;
      return { kind: 'website' as const, site, shop, domain: domain?.host ?? null, trackingKey: track?.publicKey ?? null };
    }));
  }

  /** Pictures of websites are public by nature. The id cannot be guessed, and only pictures are ever stored here. */
  async image(id: string, res: Response) {
    const i = pictureId(`file:${id}`) ? await this.db.platform.websiteImage.findUnique({ where: { id } }) : null;
    if (!i) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    return new StreamableFile(await storage.get(i.key), { type: i.type });
  }
}
export const PublicSiteRoutes = controller({ prefix: 'public', create: (get) => new PublicSiteController(get(DbService), get(SiteDomains)) }, (r, c) => {
  r.get('sites/host/:host', {}, (req) => c.byHost(param(req, 'host')));
  r.get('sites/:org/:slug', {}, (req) => c.bySlug(param(req, 'org'), param(req, 'slug')));
  r.get('site-images/:id', {}, (req, res) => c.image(param(req, 'id'), res));
});
