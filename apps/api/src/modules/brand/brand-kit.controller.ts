import type { Request, Response } from 'express';
import QRCode from 'qrcode';
import { z } from 'zod';
import { Prisma, type Tx } from '@ubos/database';
import {
  BRAND, CARD_STYLES, EMPTY_CONTACT, LETTER_STYLES, LOGO_FONTS, LOGO_ICONS, LOGO_IDEAS_SCHEMA, LOGO_LAYOUTS, LOGO_SHAPES, NAME_IDEAS_SCHEMA, cardVcard, portalDocType, readLogoIdeas, readNameIdeas,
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
import { controller, query } from '../../http/router';
import { StreamableFile } from '../../http/streamable';
import { AiService } from '../ai/ai.service';

const keys = <T extends object>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
const Color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Choose a colour').transform((c) => c.toLowerCase());
const Name = z.string().trim().min(1).max(BRAND.nameMax);
const Tagline = z.string().trim().max(BRAND.taglineMax);
const About = z.string().trim().max(300);
const line = (max: number) => z.string().trim().max(max);
const Spec = z.object({
  name: Name, tagline: Tagline, icon: z.enum(['letters', ...keys(LOGO_ICONS)]), shape: z.enum(keys(LOGO_SHAPES)), font: z.enum(keys(LOGO_FONTS)), layout: z.enum(keys(LOGO_LAYOUTS)), color: Color, accent: Color,
}).strict();
const Contact = z.object({ legalName: line(150), address: line(300), phone: line(40), email: line(160), website: line(160), gstin: line(15), regNo: line(40) }).strict();
const Kit = z.object({
  name: Name, tagline: Tagline, about: About, color: Color, accent: Color, spec: Spec, contact: Contact, cardStyle: z.enum(keys(CARD_STYLES)), letterStyle: z.enum(keys(LETTER_STYLES)),
}).strict();
const Names = z.object({ about: About.min(3, 'Say in a few words what the business does'), word: line(40).optional(), style: line(100).optional(), language: z.enum(['any', 'english', 'hindi']).default('any'), not: z.array(line(BRAND.nameMax)).max(60).default([]) }).strict();
const Logos = z.object({ name: Name, tagline: Tagline.default(''), about: About.default('') }).strict();
const Person = z.object({ name: line(80).min(1), title: line(80), phone: line(30), email: line(160) }).strict();
const VIEW = { perm: 'business.view', minScope: 'ORGANIZATION' } as const;
const EDIT = { perm: 'business.manage', minScope: 'ORGANIZATION', status: 200 } as const;

/** Brand kit (8.8): name ideas, a logo, a visiting card and a letterhead. One kit per organization. */
export class BrandKitController {
  constructor(private db: DbService, private ai: AiService) {}

  /** The kit, or one filled from what UBOS already knows (invoice details), so nothing is typed twice. */
  get() {
    return this.db.tenant(async (tx) => {
      const [kit, profile, seller, ai, { features }] = await Promise.all([
        tx.brandKit.findUnique({ where: { tenantId: tenantId() } }), tx.businessProfile.findUnique({ where: { tenantId: tenantId() }, select: { entity: true } }),
        tx.billingProfile.findFirst({ orderBy: { createdAt: 'asc' } }), tx.aiSetting.findFirst({ select: { isEnabled: true, apiKeyEnc: true } }), tenantFeatures(tx),
      ]);
      const contact = { ...EMPTY_CONTACT, ...(seller ? { legalName: seller.legalName, address: seller.address, phone: seller.phone ?? '', email: seller.email ?? '', gstin: seller.gstin ?? '' } : {}) };
      return {
        saved: !!kit, hasLogo: !!kit?.logoKey, aiOn: features.has('module.ai') && !!(ai?.isEnabled && ai.apiKeyEnc), entity: profile?.entity ?? null,
        kit: {
          name: kit?.name ?? ctx().tenant!.name.slice(0, BRAND.nameMax), tagline: kit?.tagline ?? '', about: kit?.about ?? '', color: kit?.color ?? '#0f5c4a', accent: kit?.accent ?? '#e08a1e', spec: kit?.spec ?? null,
          contact: kit ? { ...EMPTY_CONTACT, ...(kit.contact as object) } : contact, cardStyle: kit?.cardStyle ?? 'clean', letterStyle: kit?.letterStyle ?? 'line',
        },
      };
    });
  }

  private async upsert(tx: Tx, data: Partial<Prisma.BrandKitUncheckedCreateInput>) {
    const base = { ...data, updatedById: auth().userId };
    return tx.brandKit.upsert({ where: { tenantId: tenantId() }, update: base as Prisma.BrandKitUncheckedUpdateInput, create: { name: ctx().tenant!.name.slice(0, BRAND.nameMax), contact: { ...EMPTY_CONTACT }, ...base, tenantId: tenantId() } });
  }

  /** Saves the fields that are sent and keeps the rest. */
  save(body: unknown) {
    const input = parsePatch(Kit.partial(), body);
    return this.db.tenant(async (tx) => {
      const k = await this.upsert(tx, input as Partial<Prisma.BrandKitUncheckedCreateInput>);
      await this.db.audit(tx, { entity: 'brand_kit', entityId: k.id, action: 'brand.saved', newValue: { fields: Object.keys(input), name: k.name } });
      return { ok: true };
    });
  }

  async names(body: unknown) {
    rateLimit(`brand-ai:${tenantId()}`, 10);
    const input = parse(Names, body);
    const language = { any: 'Mix English, Hindi and Sanskrit words, written in English letters.', english: 'Use English words.', hindi: 'Use Hindi or Sanskrit words and write the names in Devanagari.' }[input.language];
    const r = await this.ai.json<{ ideas: unknown }>('brand_names', NAME_IDEAS_SCHEMA,
      `You suggest names for a new Indian business. Give 10 different names of one to three words, at most ${BRAND.nameMax} characters each, easy to say and spell on the phone. ${language} Do not use names of known brands or companies, or words that need government approval (such as Bank, Insurance, National, Government). For each give a short meaning in simple English and a tagline of at most ${BRAND.taglineMax} characters.`,
      `What the business does: ${input.about}${input.word ? `\nWord to use if it fits: ${input.word}` : ''}${input.style ? `\nFeeling: ${input.style}` : ''}${input.not.length ? `\nAlready suggested, do not repeat: ${input.not.join(', ')}` : ''}`);
    return { ideas: readNameIdeas(r) };
  }

  async logos(body: unknown) {
    rateLimit(`brand-ai:${tenantId()}`, 10);
    const input = parse(Logos, body);
    const r = await this.ai.json<{ ideas: unknown }>('brand_logos', LOGO_IDEAS_SCHEMA,
      'You are a logo designer for small Indian businesses. Choose 8 different logos for the business from the parts in the schema. The picture must fit what the business does; "letters" uses the first letters of the name. Vary the pictures, letters, colours and layouts. Give the reason for each in one short simple English sentence.',
      `Name: ${input.name}\nTagline: ${input.tagline || 'none'}\nWhat the business does: ${input.about || 'not said'}`);
    return { ideas: readLogoIdeas(r, input.name, input.tagline) };
  }

  /** The finished picture: drawn from the choices in the browser (`own` left out), or the organization's own file. */
  async logo(req: Request, own: boolean) {
    rateLimit(`brand-logo:${tenantId()}`, 20);
    const data = await readBody(req, BRAND.logoBytes);
    const type = portalDocType(data);
    if (!type || type === 'application/pdf') throw new BadRequestException({ code: 'NOT_A_PICTURE', message: 'Choose a JPG, PNG or WebP picture under 2 MB' });
    const logoKey = `${tenantId()}/brand/logo-${randomToken(8).replace(/[^A-Za-z0-9]/g, 'x')}`;
    await storage.put(logoKey, data);
    let old: string | null;
    try {
      old = await this.db.tenant(async (tx) => {
        const before = await tx.brandKit.findUnique({ where: { tenantId: tenantId() }, select: { logoKey: true } });
        const k = await this.upsert(tx, { logoKey, logoType: type, ...(own ? { spec: Prisma.DbNull } : {}) });
        await this.db.audit(tx, { entity: 'brand_kit', entityId: k.id, action: 'brand.logo_changed', newValue: { type, bytes: data.length, own } });
        return before?.logoKey ?? null;
      });
    } catch (e) { await storage.remove(logoKey); throw e; }
    if (old) await storage.remove(old);
    return { ok: true };
  }

  async logoFile(res: Response) {
    const k = await this.db.tenant((tx) => tx.brandKit.findUnique({ where: { tenantId: tenantId() }, select: { logoKey: true, logoType: true } }));
    if (!k?.logoKey || !k.logoType) throw new NotFoundException({ code: 'NO_LOGO', message: 'No logo saved yet' });
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(await storage.get(k.logoKey), { type: k.logoType });
  }

  /** Copies the logo and colour to the customer portal, which certificates use too. The copy stays if the kit changes. */
  async toPortal() {
    const k = await this.db.tenant((tx) => tx.brandKit.findUnique({ where: { tenantId: tenantId() } }));
    if (!k?.logoKey) throw new NotFoundException({ code: 'NO_LOGO', message: 'Save a logo first' });
    const logoKey = `${tenantId()}/portal/logo-${randomToken(6).replace(/[^A-Za-z0-9]/g, 'x')}`;
    await storage.put(logoKey, await storage.get(k.logoKey));
    const look = { logoKey, logoType: k.logoType, brandColor: k.color };
    return this.db.tenant(async (tx) => {
      const s = await tx.portalSetting.upsert({ where: { tenantId: tenantId() }, update: look, create: { ...look, tenantId: tenantId(), title: `${ctx().tenant!.name} — customer portal` } });
      await this.db.audit(tx, { entity: 'portal', entityId: s.id, action: 'portal.logo_changed', newValue: { from: 'brand_kit', brandColor: k.color } });
      return { ok: true };
    });
  }

  /** QR code of a visiting card; scanning it saves the contact. Nothing is stored. */
  async cardQr(body: unknown) {
    const person = parse(Person, body);
    const { kit } = await this.get();
    return { svg: await QRCode.toString(cardVcard(person, kit.name, kit.contact as typeof EMPTY_CONTACT), { type: 'svg', margin: 0, errorCorrectionLevel: 'L' }) };
  }
}

/** Routes of BrandKitController (Express). Ideas from AI also need the AI module and the organization's own Claude key. */
export const BrandKitRoutes = controller({ prefix: 'api/v1/brand-kit', create: (get) => new BrandKitController(get(DbService), get(AiService)) }, (r, c) => {
  r.get('', VIEW, () => c.get());
  r.put('', EDIT, (req) => c.save(req.body));
  r.post('names', { ...EDIT, feature: 'module.ai' }, (req) => c.names(req.body));
  r.post('logo-ideas', { ...EDIT, feature: 'module.ai' }, (req) => c.logos(req.body));
  r.post('logo', EDIT, (req) => c.logo(req, query(req, 'own') === '1'));
  r.get('logo', VIEW, (_req, res) => c.logoFile(res));
  r.post('portal', { perm: 'portal.manage', minScope: 'ORGANIZATION', status: 200 }, () => c.toPortal());
  r.post('card-qr', { ...VIEW, status: 200 }, (req) => c.cardQr(req.body));
});
