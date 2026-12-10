import { BadRequestException, Body, Controller, Get, HttpCode, Ip, NotFoundException, Param, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import { LANDING_BLOCK_TYPES, slugify, validateLandingBlocks } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { DbService } from '../../common/db.service';
import { RequireFeature, RequirePermission } from '../../common/auth.guard';
import { auth, ctx, tenantId } from '../../common/context';
import { parse } from '../../common/errors';
import { asTenant, rateLimit } from '../integration-runtime';
import { webBase } from '../connected/providers';

const Domain = z.string().trim().toLowerCase().regex(/^(?!-)[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})+$/, 'Enter a domain like offers.yourcompany.in').max(200);
const Page = z.object({
  title: z.string().trim().min(2).max(120), slug: z.string().trim().max(60).optional(), blocks: z.array(z.record(z.unknown())).max(40).optional(),
  brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(), seoTitle: z.string().trim().max(120).nullable().optional(), seoDescription: z.string().trim().max(300).nullable().optional(),
  customDomain: Domain.nullable().optional().or(z.literal('')), isPublished: z.boolean().optional(),
});
const pageUrl = (slug: string) => `${webBase()}/lp/${ctx().tenant!.slug}/${slug}`;

/** Landing pages of a business line: blocks, an enquiry form (an existing web form), SEO, publish, views and enquiries. */
@Controller('api/v1')
@RequireFeature('module.crm')
export class LandingPagesController {
  constructor(private db: DbService) {}

  private ws() {
    const ws = auth().workspaceId;
    if (!ws) throw new BadRequestException({ code: 'WORKSPACE_REQUIRED', message: 'Choose a business line first' });
    return ws;
  }

  @Get('landing-pages/options')
  @RequirePermission('marketing.manage')
  options() {
    const ws = this.ws();
    return this.db.tenant(async (tx) => {
      const forms = await tx.leadForm.findMany({ where: { workspaceId: ws, isArchived: false }, select: { slug: true, name: true, isActive: true }, orderBy: { name: 'asc' } });
      return { forms: forms.map((f) => ({ value: f.slug, label: f.isActive ? f.name : `${f.name} (switched off)` })), blockTypes: Object.entries(LANDING_BLOCK_TYPES).map(([value, label]) => ({ value, label })), urlBase: `${webBase()}/lp/${ctx().tenant!.slug}/` };
    });
  }

  @Get('landing-pages')
  @RequirePermission('marketing.manage')
  list() {
    const ws = this.ws();
    return this.db.tenant(async (tx) => (await tx.landingPage.findMany({ where: { workspaceId: ws, isArchived: false }, orderBy: { updatedAt: 'desc' } }))
      .map((p) => ({ id: p.id, title: p.title, slug: p.slug, isPublished: p.isPublished, views: p.views, submissions: p.submissions, conversion: p.views ? Math.round((p.submissions / p.views) * 1000) / 10 : 0, url: pageUrl(p.slug), updatedAt: p.updatedAt })));
  }

  @Post('landing-pages')
  @RequirePermission('marketing.manage')
  create(@Body() body: unknown) {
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

  @Get('landing-pages/:id')
  @RequirePermission('marketing.manage')
  one(@Param('id') id: string) {
    return this.db.tenant(async (tx) => { const p = await this.find(tx, id); return { ...p, url: pageUrl(p.slug) }; });
  }

  @Patch('landing-pages/:id')
  @RequirePermission('marketing.manage')
  update(@Param('id') id: string, @Body() body: unknown) {
    const input = parse(Page.partial(), body);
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
      const next = await tx.landingPage.update({ where: { id }, data });
      if (input.isPublished !== undefined && input.isPublished !== p.isPublished) await this.db.audit(tx, { workspaceId: p.workspaceId, entity: 'landing_page', entityId: id, action: input.isPublished ? 'landing_page.published' : 'landing_page.unpublished', newValue: { slug: next.slug } });
      return { ...next, url: pageUrl(next.slug) };
    });
  }

  /** Archived, never deleted (the address stays reserved). */
  @Post('landing-pages/:id/archive')
  @HttpCode(200)
  @RequirePermission('marketing.manage')
  archive(@Param('id') id: string) {
    return this.db.tenant(async (tx) => {
      const p = await this.find(tx, id);
      await tx.landingPage.update({ where: { id }, data: { isArchived: true, isPublished: false } });
      await this.db.audit(tx, { workspaceId: p.workspaceId, entity: 'landing_page', entityId: id, action: 'landing_page.archived', newValue: { slug: p.slug } });
      return { ok: true };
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

/** The published page for visitors (/lp/<org>/<slug>); each look counts as a view. */
@Controller('public/lp')
export class PublicLandingController {
  constructor(private db: DbService) {}

  @Get(':org/:slug')
  page(@Param('org') org: string, @Param('slug') slug: string, @Ip() ip: string) {
    return asTenant(this.db, org, (t) => this.db.tenant(async (tx) => {
      const p = await tx.landingPage.findFirst({ where: { slug, isPublished: true, isArchived: false } });
      if (!p) throw new NotFoundException({ code: 'PAGE_NOT_FOUND', message: 'This page is not available' });
      try { rateLimit(`lp-view:${p.id}:${ip}`, 6); await tx.landingPage.update({ where: { id: p.id }, data: { views: { increment: 1 } } }); } catch { /* repeated reloads are not counted */ }
      return { organization: t.name, title: p.title, slug: p.slug, blocks: validateLandingBlocks(p.blocks).blocks, brandColor: p.brandColor, seoTitle: p.seoTitle ?? p.title, seoDescription: p.seoDescription };
    }));
  }
}
