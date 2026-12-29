import { BadRequestException, ForbiddenException, NotFoundException } from '../http/exceptions';
import { z } from 'zod';
import type { Prisma, Tx } from '@ubos/database';
import { DbService } from '../common/db.service';
import { auth, ctx, tenantId } from '../common/context';
import { parse, parsePatch } from '../common/errors';
import { scopeFilter } from '../common/scope';
import { activity, applyStageChange } from '../common/lead-ops';
import { notify } from '../common/notify';
import { Mailer } from '../auth/mailer';
import { emitEvent } from '../common/events';
import { BASE_CURRENCY, cleanBarcode, formatMoney, fromInrPaise, toInrPaise } from '@ubos/shared';
import { assertCurrency, rateFor } from '../common/currency';
import { applyBundles, approvalLimit, cleanTiers, discountLimit, nextTier, ownDiscountPct, priceByRules, MAX_BUNDLE_ITEMS, type BundleRule, type PriceTier } from '@ubos/shared';
import { controller, param, query } from '../http/router';

const Paise = z.number().int().min(0).max(10_000_000_000);
export const Barcode = z.string().trim().refine((b) => cleanBarcode(b) === b, 'A barcode is 3 to 40 letters or digits without spaces');
export const Hsn = z.string().trim().regex(/^\d{4,8}$/, 'HSN or SAC is 4 to 8 digits');
/** One barcode, one product: otherwise the counter could not tell what was scanned. */
export async function barcodeFree(tx: Tx, workspaceId: string, barcode: string | null | undefined, not?: string) {
  const other = barcode ? await tx.package.findFirst({ where: { workspaceId, barcode, ...(not ? { id: { not } } : {}) }, select: { name: true, isArchived: true } }) : null;
  if (other) throw new BadRequestException({ code: 'BARCODE_TAKEN', message: `${other.name}${other.isArchived ? ' (archived)' : ''} already has this barcode` });
}
const ProductBody = z.object({
  name: z.string().trim().min(2).max(80), code: z.string().trim().max(30).nullable().optional(), description: z.string().trim().max(1000).nullable().optional(),
  category: z.string().trim().max(40).nullable().optional(), unit: z.string().trim().min(1).max(20).default('unit'),
  mrpPaise: Paise, gstRate: z.number().min(0).max(28).default(18),
  accessKind: z.enum(['none', 'course', 'software', 'service']).default('none'), validityDays: z.number().int().min(1).max(3660).nullable().optional(), renewBeforeDays: z.number().int().min(1).max(180).default(30), remindCustomer: z.boolean().default(false),
  priceTiers: z.array(z.object({ minQty: z.number().int(), pricePaise: Paise })).max(10).optional(),
  suggestIds: z.array(z.string().uuid()).max(10).optional(),
  barcode: Barcode.nullable().optional(), hsnSac: Hsn.nullable().optional(), // 8.32
});
const ProductPatch = ProductBody.partial().extend({ isArchived: z.boolean().optional() });
const PriceListBody = z.object({
  name: z.string().trim().min(2).max(60), isDefault: z.boolean().default(false),
  validFrom: z.coerce.date().nullable().optional(), validTo: z.coerce.date().nullable().optional(),
  customerGroup: z.string().trim().max(40).nullable().optional(),
  currency: z.string().trim().toUpperCase().length(3).default(BASE_CURRENCY), // 6.5
  items: z.array(z.object({ packageId: z.string().uuid(), pricePaise: Paise, minPricePaise: Paise.nullable().optional(), tiers: z.array(z.object({ minQty: z.number().int(), pricePaise: Paise })).max(10).optional() })).max(500).default([]),
});
const BundleBody = z.object({
  name: z.string().trim().min(2).max(80), description: z.string().trim().max(500).nullable().optional(),
  items: z.array(z.object({ packageId: z.string().uuid(), qty: z.number().int().min(1).max(1000).default(1) })).min(2).max(MAX_BUNDLE_ITEMS),
  discountPct: z.number().min(0.5).max(90), validFrom: z.coerce.date().nullable().optional(), validTo: z.coerce.date().nullable().optional(), isActive: z.boolean().default(true),
});
const BundlePatch = BundleBody.partial().extend({ isArchived: z.boolean().optional() });
const PriceListPatch = PriceListBody.partial().extend({ isArchived: z.boolean().optional(), currency: z.string().trim().toUpperCase().length(3).optional() });
const QuoteItemIn = z.object({
  packageId: z.string().uuid().nullable().optional(), name: z.string().trim().min(1).max(120).optional(), qty: z.number().int().min(1).max(10_000).default(1),
  pricePaise: Paise.optional(), gstRate: z.number().min(0).max(28).optional(),
});
const QuoteBody = z.object({
  priceListId: z.string().uuid().nullable().optional(), validUntil: z.coerce.date().nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(), terms: z.string().trim().max(4000).nullable().optional(),
  currency: z.string().trim().toUpperCase().length(3).optional(), // 6.5: else the price list's, else the customer's, else INR
  items: z.array(QuoteItemIn).min(1).max(100),
});
const QuoteSettings = z.object({ quoteMaxDiscountPct: z.number().int().min(0).max(100), quoteTerms: z.string().trim().max(4000).nullable().optional() });
const Reason = z.object({ reason: z.string().trim().min(3).max(500) });
const Accept = z.object({ markWon: z.boolean().default(true) });
const Send = z.object({ email: z.boolean().default(false) });
const ByWs = z.object({ workspaceId: z.string().uuid().optional(), archived: z.enum(['true', 'false']).default('false') });

/** Tier errors become a plain 400. */
function tiersOrThrow(raw: unknown, listPricePaise: number) {
  try { return cleanTiers(raw, listPricePaise); }
  catch (e) { throw new BadRequestException({ code: 'INVALID_TIERS', message: e instanceof Error ? e.message : 'Check the tier prices' }); }
}


/** Products & packages, price lists and quotes (from a lead), with discount approval. */
export class SalesController {
  constructor(private db: DbService, private mailer: Mailer) {}

  // ── Products & packages ──

  products(query: unknown) {
    const q = parse(ByWs, query);
    const ws = this.ws(q.workspaceId);
    return this.db.tenant(async (tx) => {
      const rows = await tx.package.findMany({ where: { workspaceId: ws, isArchived: q.archived === 'true', NOT: { course: { forStaff: true } } }, orderBy: [{ category: 'asc' }, { name: 'asc' }], include: { _count: { select: { sales: true } } } });
      return rows.map(({ _count, gstRate, ...p }) => ({ ...p, gstRate: Number(gstRate), soldCount: _count.sales }));
    });
  }

  createProduct(body: unknown) {
    const input = parse(ProductBody, body);
    const ws = this.ws();
    this.assertManage(ws);
    return this.db.tenant(async (tx) => {
      const dup = await tx.package.findFirst({ where: { workspaceId: ws, name: { equals: input.name, mode: 'insensitive' }, isArchived: false } });
      if (dup) throw new BadRequestException({ code: 'DUPLICATE_PRODUCT', message: 'A product with this name already exists in this business line' });
      await barcodeFree(tx, ws, input.barcode);
      const extra = await this.productExtras(tx, ws, input, input.mrpPaise, null, []);
      const p = await tx.package.create({ data: { tenantId: tenantId(), workspaceId: ws, ...input, ...extra } });
      await this.db.audit(tx, { workspaceId: ws, entity: 'product', entityId: p.id, action: 'product.created', newValue: input });
      return { ...p, gstRate: Number(p.gstRate) };
    });
  }

  updateProduct(id: string, body: unknown) {
    const input = parsePatch(ProductPatch, body);
    return this.db.tenant(async (tx) => {
      const p = await tx.package.findUnique({ where: { id } });
      if (!p) throw new NotFoundException({ code: 'PRODUCT_NOT_FOUND', message: 'Product not found' });
      this.assertManage(p.workspaceId);
      await barcodeFree(tx, p.workspaceId, input.barcode, id);
      const extra = await this.productExtras(tx, p.workspaceId, input, input.mrpPaise ?? p.mrpPaise, id, p.priceTiers);
      const updated = await tx.package.update({ where: { id }, data: { ...input, ...extra } });
      await this.db.audit(tx, {
        workspaceId: p.workspaceId, entity: 'product', entityId: id,
        action: input.isArchived === true ? 'product.archived' : input.isArchived === false ? 'product.restored' : 'product.updated',
        oldValue: { name: p.name, mrpPaise: p.mrpPaise, gstRate: Number(p.gstRate), priceTiers: p.priceTiers, suggestIds: p.suggestIds }, newValue: input,
      });
      return { ...updated, gstRate: Number(updated.gstRate) };
    });
  }

  // ── Price lists ──

  priceLists(query: unknown) {
    const q = parse(ByWs, query);
    const ws = this.ws(q.workspaceId);
    return this.db.tenant((tx) => tx.priceList.findMany({ where: { workspaceId: ws, isArchived: q.archived === 'true' }, include: { items: true }, orderBy: [{ isDefault: 'desc' }, { name: 'asc' }] }));
  }

  createPriceList(body: unknown) {
    const input = parse(PriceListBody, body);
    const ws = this.ws();
    this.assertManage(ws);
    return this.db.tenant(async (tx) => {
      await assertCurrency(tx, input.currency);
      const items = await this.checkItems(tx, ws, input.items);
      if (input.isDefault) await tx.priceList.updateMany({ where: { workspaceId: ws, currency: input.currency }, data: { isDefault: false } }); // one default per currency
      const pl = await tx.priceList.create({
        data: {
          tenantId: tenantId(), workspaceId: ws, name: input.name, isDefault: input.isDefault, validFrom: input.validFrom ?? null, validTo: input.validTo ?? null, customerGroup: input.customerGroup || null, currency: input.currency,
          items: { create: items.map((i) => ({ tenantId: tenantId(), packageId: i.packageId, pricePaise: i.pricePaise, minPricePaise: i.minPricePaise ?? null, tiers: i.tiers as never })) },
        },
        include: { items: true },
      });
      await this.db.audit(tx, { workspaceId: ws, entity: 'price_list', entityId: pl.id, action: 'price_list.created', newValue: input });
      return pl;
    });
  }

  updatePriceList(id: string, body: unknown) {
    const input = parsePatch(PriceListPatch, body);
    return this.db.tenant(async (tx) => {
      const pl = await tx.priceList.findUnique({ where: { id }, include: { items: true } });
      if (!pl) throw new NotFoundException({ code: 'PRICE_LIST_NOT_FOUND', message: 'Price list not found' });
      this.assertManage(pl.workspaceId);
      if (input.isDefault) await tx.priceList.updateMany({ where: { workspaceId: pl.workspaceId, currency: input.currency ?? pl.currency, id: { not: id } }, data: { isDefault: false } });
      const { items, ...rest } = input;
      if (rest.currency) await assertCurrency(tx, rest.currency);
      await tx.priceList.update({ where: { id }, data: { ...rest, ...(rest.customerGroup !== undefined ? { customerGroup: rest.customerGroup || null } : {}) } });
      if (items) {
        // Prices are configuration: the new list replaces the old one (quotes keep the prices they were made with).
        const clean = await this.checkItems(tx, pl.workspaceId, items);
        await tx.priceListItem.deleteMany({ where: { priceListId: id } });
        await tx.priceListItem.createMany({ data: clean.map((i) => ({ tenantId: tenantId(), priceListId: id, packageId: i.packageId, pricePaise: i.pricePaise, minPricePaise: i.minPricePaise ?? null, tiers: i.tiers as never })) });
      }
      await this.db.audit(tx, {
        workspaceId: pl.workspaceId, entity: 'price_list', entityId: id, action: input.isArchived ? 'price_list.archived' : 'price_list.updated',
        oldValue: { name: pl.name, customerGroup: pl.customerGroup, currency: pl.currency, items: pl.items.map((i) => ({ packageId: i.packageId, pricePaise: i.pricePaise, minPricePaise: i.minPricePaise, tiers: i.tiers })) }, newValue: input,
      });
      return tx.priceList.findUnique({ where: { id }, include: { items: true } });
    });
  }

  // ── Bundles (5.17) ──

  bundles(query: unknown) {
    const q = parse(ByWs, query);
    const ws = this.ws(q.workspaceId);
    return this.db.tenant((tx) => tx.bundle.findMany({ where: { workspaceId: ws, isArchived: q.archived === 'true' }, orderBy: { name: 'asc' } }));
  }

  createBundle(body: unknown) {
    const input = parse(BundleBody, body);
    const ws = this.ws();
    this.assertManage(ws);
    return this.db.tenant(async (tx) => {
      await this.checkBundle(tx, ws, input.items, input.validFrom, input.validTo);
      const b = await tx.bundle.create({ data: { tenantId: tenantId(), workspaceId: ws, ...input, description: input.description ?? null, validFrom: input.validFrom ?? null, validTo: input.validTo ?? null, createdById: auth().userId } });
      await this.db.audit(tx, { workspaceId: ws, entity: 'bundle', entityId: b.id, action: 'bundle.created', newValue: input });
      return b;
    });
  }

  updateBundle(id: string, body: unknown) {
    const input = parsePatch(BundlePatch, body);
    return this.db.tenant(async (tx) => {
      const b = await tx.bundle.findUnique({ where: { id } });
      if (!b) throw new NotFoundException({ code: 'BUNDLE_NOT_FOUND', message: 'Bundle not found' });
      this.assertManage(b.workspaceId);
      await this.checkBundle(tx, b.workspaceId, input.items ?? (b.items as { packageId: string; qty: number }[]), input.validFrom === undefined ? b.validFrom : input.validFrom, input.validTo === undefined ? b.validTo : input.validTo);
      const updated = await tx.bundle.update({ where: { id }, data: input });
      await this.db.audit(tx, { workspaceId: b.workspaceId, entity: 'bundle', entityId: id, action: input.isArchived ? 'bundle.archived' : 'bundle.updated', oldValue: { name: b.name, items: b.items, discountPct: b.discountPct, isActive: b.isActive }, newValue: input });
      return updated;
    });
  }

  quoteSettings(id: string, body: unknown) {
    const input = parse(QuoteSettings, body);
    this.assertManage(id);
    return this.db.tenant(async (tx) => {
      const ws = await tx.workspace.findUnique({ where: { id } });
      if (!ws) throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Business line not found' });
      await tx.workspace.update({ where: { id }, data: { quoteMaxDiscountPct: input.quoteMaxDiscountPct, quoteTerms: input.quoteTerms ?? null } });
      await this.db.audit(tx, { workspaceId: id, entity: 'workspace', entityId: id, action: 'workspace.quote_settings_changed', oldValue: { quoteMaxDiscountPct: ws.quoteMaxDiscountPct }, newValue: input });
      return { ok: true };
    });
  }

  getQuoteSettings(id: string) {
    return this.db.tenant(async (tx) => {
      const ws = await tx.workspace.findUnique({ where: { id }, select: { quoteMaxDiscountPct: true, quoteTerms: true } });
      if (!ws) throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Business line not found' });
      return { ...ws, canManage: this.canManage(id), myLimitPct: await this.myLimit(tx, id) };
    });
  }

  // ── Quotes ──

  leadQuotes(id: string) {
    return this.db.tenant(async (tx) => {
      await this.lead(tx, id, 'crm.lead.view');
      const quotes = await tx.quote.findMany({ where: { leadId: id }, include: { items: { orderBy: { position: 'asc' } } }, orderBy: { createdAt: 'desc' } });
      const approvals = await tx.approvalRequest.findMany({ where: { entityId: { in: quotes.map((q) => q.id) } }, orderBy: { createdAt: 'desc' } });
      return quotes.map((q) => ({ ...q, approval: approvals.find((a) => a.entityId === q.id) ?? null }));
    });
  }

  quote(id: string) {
    return this.db.tenant(async (tx) => {
      const q = await tx.quote.findUnique({ where: { id }, include: { items: { orderBy: { position: 'asc' } } } });
      if (!q) throw new NotFoundException({ code: 'QUOTE_NOT_FOUND', message: 'Quote not found' });
      const lead = await this.lead(tx, q.leadId, 'crm.lead.view');
      const [customer, ws, by, approval] = await Promise.all([
        tx.customer.findUniqueOrThrow({ where: { id: q.customerId }, select: { name: true, code: true, email: true, mobile: true, city: true } }),
        tx.workspace.findUniqueOrThrow({ where: { id: q.workspaceId }, select: { name: true, gstin: true } }),
        tx.user.findUnique({ where: { id: q.createdById }, select: { name: true, email: true } }),
        tx.approvalRequest.findFirst({ where: { entityId: q.id }, orderBy: { createdAt: 'desc' } }),
      ]);
      return { ...q, lead: { id: lead.id }, customer, workspace: ws, organization: ctx().tenant?.name, createdBy: by, approval };
    });
  }

  createQuote(leadId: string, body: unknown) {
    const input = parse(QuoteBody, body);
    return this.db.tenant(async (tx) => {
      const lead = await this.lead(tx, leadId, 'crm.quote.manage');
      const ws = await tx.workspace.findUniqueOrThrow({ where: { id: lead.workspaceId } });
      const calc = await this.compute(tx, lead, input);
      const year = new Date().getFullYear();
      const count = await tx.quote.count({ where: { number: { startsWith: `Q-${year}-` } } });
      const q = await tx.quote.create({
        data: {
          tenantId: tenantId(), workspaceId: lead.workspaceId, leadId, customerId: lead.customerId, number: `Q-${year}-${String(count + 1).padStart(4, '0')}`,
          priceListId: calc.priceListId, validUntil: input.validUntil ?? new Date(Date.now() + 15 * 86_400_000), notes: input.notes ?? null,
          terms: input.terms ?? ws.quoteTerms ?? null, createdById: auth().userId, currency: calc.currency, fxRate: calc.fxRate, ...calc.totals, needsApproval: calc.needsApproval, ownDiscountPct: calc.ownPct, limitPct: calc.limitPct,
          items: { create: calc.items.map((i) => ({ tenantId: tenantId(), ...i })) },
        },
        include: { items: true },
      });
      await tx.leadActivity.create({ data: activity(lead, auth().userId, { type: 'quote', remark: `Quote ${q.number} created: ${formatMoney(q.totalPaise, q.currency)}`, data: { quoteId: q.id } }) });
      await this.db.audit(tx, { workspaceId: lead.workspaceId, entity: 'quote', entityId: q.id, action: 'quote.created', newValue: { number: q.number, currency: q.currency, totalPaise: q.totalPaise, totalInrPaise: q.totalInrPaise, discountPaise: q.discountPaise, needsApproval: q.needsApproval } });
      return { ...q, reasons: calc.reasons };
    });
  }

  /** The quote editor asks this while you type: prices by the rules, whether approval is needed, and what to suggest. Saves nothing. */
  previewQuote(leadId: string, body: unknown) {
    const input = parse(QuoteBody.extend({ items: z.array(QuoteItemIn).max(100) }), body);
    return this.db.tenant(async (tx) => {
      const lead = await this.lead(tx, leadId, 'crm.quote.manage');
      const calc = await this.compute(tx, lead, input);
      return {
        priceListId: calc.priceListId, priceListName: calc.priceListName, currency: calc.currency, fxRate: calc.fxRate, exportNote: calc.currency !== BASE_CURRENCY, items: calc.items, totals: calc.totals, needsApproval: calc.needsApproval, reasons: calc.reasons,
        ownDiscountPct: Math.round(calc.ownPct * 10) / 10, limitPct: calc.limitPct, bundles: calc.bundlesApplied, suggestions: await this.suggestions(tx, lead.workspaceId, calc),
      };
    });
  }

  updateQuote(id: string, body: unknown) {
    const input = parse(QuoteBody, body);
    return this.db.tenant(async (tx) => {
      const q = await this.editableQuote(tx, id);
      const calc = await this.compute(tx, { workspaceId: q.workspaceId, customerId: q.customerId }, input);
      // Any change after approval needs a fresh approval; a pending request is withdrawn.
      if (q.approvalId) await tx.approvalRequest.updateMany({ where: { id: q.approvalId, status: 'pending' }, data: { status: 'cancelled', decidedAt: new Date() } });
      await tx.quoteItem.deleteMany({ where: { quoteId: id } });
      const updated = await tx.quote.update({
        where: { id },
        data: {
          status: 'draft', approvalId: null, priceListId: calc.priceListId, validUntil: input.validUntil ?? q.validUntil, notes: input.notes ?? null, terms: input.terms ?? null,
          currency: calc.currency, fxRate: calc.fxRate, ...calc.totals, needsApproval: calc.needsApproval, ownDiscountPct: calc.ownPct, limitPct: calc.limitPct, items: { create: calc.items.map((i) => ({ tenantId: tenantId(), ...i })) },
        },
        include: { items: true },
      });
      await this.db.audit(tx, { workspaceId: q.workspaceId, entity: 'quote', entityId: id, action: 'quote.updated', oldValue: { totalPaise: q.totalPaise, currency: q.currency, status: q.status }, newValue: { totalPaise: updated.totalPaise, currency: updated.currency, needsApproval: updated.needsApproval } });
      return { ...updated, reasons: calc.reasons };
    });
  }

  /** Send to the customer — or, when the discount is beyond the limit, ask a manager first. */
  send(id: string, body: unknown) {
    const input = parse(Send, body ?? {});
    return this.db.tenant(async (tx) => {
      const q = await this.editableQuote(tx, id);
      const lead = await tx.lead.findUniqueOrThrow({ where: { id: q.leadId } });
      if (q.needsApproval && q.status !== 'approved') {
        if (q.status === 'pending_approval') throw new BadRequestException({ code: 'AWAITING_APPROVAL', message: 'This quote is waiting for approval' });
        const ap = await tx.approvalRequest.create({
          data: {
            tenantId: tenantId(), workspaceId: q.workspaceId, leadId: q.leadId, kind: 'quote_discount', entityId: q.id, requestedById: auth().userId,
            title: `Discount on ${q.number}: ${formatMoney(q.discountPaise, q.currency)} off ${formatMoney(q.subtotalPaise, q.currency)}${q.ownDiscountPct > 0 ? ` (own discount ${Math.round(q.ownDiscountPct * 10) / 10}%)` : ''}`,
            details: { number: q.number, subtotalPaise: q.subtotalPaise, discountPaise: q.discountPaise, ruleDiscountPaise: q.ruleDiscountPaise, ownDiscountPct: Math.round(q.ownDiscountPct * 10) / 10, limitPct: q.limitPct, totalPaise: q.totalPaise },
          },
        });
        await tx.quote.update({ where: { id }, data: { status: 'pending_approval', approvalId: ap.id } });
        await notify(tx, await this.approvers(tx, q.workspaceId, q.ownDiscountPct), { type: 'approval', title: `Approval needed: ${ap.title}`, link: '/app/approvals' });
        await this.db.audit(tx, { workspaceId: q.workspaceId, entity: 'quote', entityId: id, action: 'quote.approval_requested', newValue: { approvalId: ap.id } });
        return { status: 'pending_approval', approvalId: ap.id };
      }
      let emailed = false;
      if (input.email) {
        const c = await tx.customer.findUniqueOrThrow({ where: { id: q.customerId } });
        if (!c.email) throw new BadRequestException({ code: 'NO_EMAIL', message: 'This customer has no email address' });
        const items = await tx.quoteItem.findMany({ where: { quoteId: id }, orderBy: { position: 'asc' } });
        const lines = items.map((i) => `• ${i.name} × ${i.qty} — ${formatMoney(i.pricePaise * i.qty, q.currency)}`).join('\n');
        await this.mailer.send(c.email, `Quote ${q.number} from ${ctx().tenant?.name ?? 'us'}`,
          `Dear ${c.name},\n\nPlease find our quote ${q.number}:\n\n${lines}\n\nTax: ${formatMoney(q.taxPaise, q.currency)}\nTotal: ${formatMoney(q.totalPaise, q.currency)}\nValid until: ${q.validUntil?.toDateString() ?? '—'}\n\n${q.terms ?? ''}\n\nRegards,\n${auth().name}`);
        emailed = true;
      }
      await tx.quote.update({ where: { id }, data: { status: 'sent', sentAt: new Date() } });
      await tx.leadActivity.create({ data: activity(lead, auth().userId, { type: 'quote', remark: `Quote ${q.number} sent${emailed ? ' by email' : ''}`, data: { quoteId: id } }) });
      await this.db.audit(tx, { workspaceId: q.workspaceId, entity: 'quote', entityId: id, action: 'quote.sent', newValue: { emailed } });
      return { status: 'sent', emailed };
    });
  }

  /** Customer said yes: optionally marks the lead won, which starts the after-sale process. */
  accept(id: string, body: unknown) {
    const input = parse(Accept, body ?? {});
    return this.db.tenant(async (tx) => {
      const q = await this.quoteInScope(tx, id);
      if (!['sent', 'approved'].includes(q.status)) throw new BadRequestException({ code: 'QUOTE_NOT_SENT', message: q.status === 'accepted' ? 'This quote is already accepted' : 'Send the quote before marking it accepted' });
      await tx.quote.update({ where: { id }, data: { status: 'accepted', decidedAt: new Date() } });
      const lead = await tx.lead.findUniqueOrThrow({ where: { id: q.leadId } });
      await tx.leadActivity.create({ data: activity(lead, auth().userId, { type: 'quote', remark: `Quote ${q.number} accepted by the customer`, data: { quoteId: id } }) });
      let won = false;
      if (input.markWon) {
        const stage = await tx.leadStage.findFirst({ where: { pipelineId: lead.pipelineId, isWon: true }, orderBy: { position: 'asc' } });
        if (stage && stage.id !== lead.stageId) {
          const refused = await applyStageChange(tx, lead, stage, auth().userId);
          if (refused) throw new BadRequestException({ code: 'STAGE_RULE', message: refused });
          won = true;
        }
      }
      await this.db.audit(tx, { workspaceId: q.workspaceId, entity: 'quote', entityId: id, action: 'quote.accepted', newValue: { markWon: won } });
      await emitEvent(tx, tenantId(), q.workspaceId, 'quote.accepted', { quoteId: id, number: q.number, leadId: q.leadId, customerId: q.customerId, totalPaise: q.totalPaise, currency: q.currency, totalInrPaise: q.totalInrPaise });
      const runs = await tx.processRun.findMany({ where: { leadId: q.leadId, status: 'active' }, select: { id: true } });
      return { status: 'accepted', won, processRunIds: runs.map((r) => r.id) };
    });
  }

  reject(id: string, body: unknown) {
    const input = parse(Reason, body);
    return this.db.tenant(async (tx) => {
      const q = await this.quoteInScope(tx, id);
      if (q.status !== 'sent') throw new BadRequestException({ code: 'QUOTE_NOT_SENT', message: 'Only a sent quote can be declined by the customer' });
      await tx.quote.update({ where: { id }, data: { status: 'rejected', decidedAt: new Date(), notes: [q.notes, `Declined: ${input.reason}`].filter(Boolean).join('\n') } });
      await this.db.audit(tx, { workspaceId: q.workspaceId, entity: 'quote', entityId: id, action: 'quote.rejected', newValue: input });
      return { status: 'rejected' };
    });
  }

  // ── helpers ──

  private ws(explicit?: string) {
    const ws = explicit ?? auth().workspaceId;
    if (!ws) throw new BadRequestException({ code: 'WORKSPACE_REQUIRED', message: 'Choose a business line first' });
    if (!auth().accessibleWorkspaceIds.includes(ws)) throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'You do not work in this business line' });
    return ws;
  }

  private canManage(workspaceId: string) {
    const a = auth();
    const scope = a.permissions['crm.product.manage'];
    return scope === 'ORGANIZATION' || (!!scope && a.workspaceId === workspaceId);
  }

  private assertManage(workspaceId: string) {
    if (!this.canManage(workspaceId)) throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'Only this business line’s managers can change products and prices' });
  }

  private async lead(tx: Tx, id: string, perm: 'crm.lead.view' | 'crm.quote.manage') {
    const lead = await tx.lead.findFirst({ where: { AND: [await scopeFilter(tx, perm), { id }] } });
    if (!lead) throw new NotFoundException({ code: 'LEAD_NOT_FOUND', message: 'Lead not found' });
    return lead;
  }

  private async quoteInScope(tx: Tx, id: string) {
    const q = await tx.quote.findUnique({ where: { id } });
    if (!q) throw new NotFoundException({ code: 'QUOTE_NOT_FOUND', message: 'Quote not found' });
    await this.lead(tx, q.leadId, 'crm.quote.manage');
    return q;
  }

  private async editableQuote(tx: Tx, id: string) {
    const q = await this.quoteInScope(tx, id);
    if (!['draft', 'pending_approval', 'approved'].includes(q.status)) {
      throw new BadRequestException({ code: 'QUOTE_LOCKED', message: `A ${q.status} quote cannot be changed — create a new quote instead` });
    }
    return q;
  }

  /**
   * People who may approve in this business line (for the notification). With a discount, only those whose own approval
   * limit covers it; if nobody's does, all approvers are told (an organization-wide approver can still decide).
   */
  private async approvers(tx: Tx, workspaceId: string, pct = 0) {
    const now = new Date();
    const rows = await tx.userRole.findMany({
      where: { OR: [{ workspaceId }, { workspaceId: null }], AND: [{ OR: [{ validTo: null }, { validTo: { gt: now } }] }], user: { isActive: true }, role: { permissions: { some: { isDeny: false, permission: { key: 'process.approve' } } } } },
      select: { userId: true, role: { select: { maxDiscountPct: true } } },
    });
    const limits = new Map<string, (number | null)[]>();
    for (const r of rows) limits.set(r.userId, [...(limits.get(r.userId) ?? []), r.role.maxDiscountPct]);
    const all = [...limits.keys()];
    const able = all.filter((u) => approvalLimit(limits.get(u)!) >= pct);
    return able.length ? able : all;
  }

  /** The signed-in person's own discount limit in a business line. */
  private async myLimit(tx: Tx, workspaceId: string) {
    const w = await tx.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { quoteMaxDiscountPct: true } });
    const names = auth().assignments.filter((a) => a.workspaceId === null || a.workspaceId === workspaceId).map((a) => a.roleName);
    const roles = names.length ? await tx.role.findMany({ where: { name: { in: names } }, select: { maxDiscountPct: true } }) : [];
    return discountLimit(roles.map((r) => r.maxDiscountPct), w.quoteMaxDiscountPct);
  }

  private async checkBundle(tx: Tx, workspaceId: string, items: { packageId: string; qty: number }[], from?: Date | null, to?: Date | null) {
    const ids = [...new Set(items.map((i) => i.packageId))];
    if (ids.length !== items.length) throw new BadRequestException({ code: 'DUPLICATE_ITEM', message: 'Each product can appear once in a bundle' });
    if (ids.length < 2) throw new BadRequestException({ code: 'BUNDLE_TOO_SMALL', message: 'A bundle needs at least two products' });
    if ((await tx.package.count({ where: { id: { in: ids }, workspaceId, isArchived: false } })) !== ids.length) throw new BadRequestException({ code: 'INVALID_PRODUCT', message: 'Choose active products of this business line' });
    if (from && to && to <= from) throw new BadRequestException({ code: 'INVALID_DATES', message: 'The end date must be after the start date' });
  }

  private async checkItems(tx: Tx, workspaceId: string, items: { packageId: string; pricePaise: number; minPricePaise?: number | null; tiers?: PriceTier[] }[]) {
    const ids = [...new Set(items.map((i) => i.packageId))];
    if (ids.length !== items.length) throw new BadRequestException({ code: 'DUPLICATE_ITEM', message: 'Each product can appear once in a price list' });
    const found = await tx.package.count({ where: { id: { in: ids }, workspaceId } });
    if (found !== ids.length) throw new BadRequestException({ code: 'INVALID_PRODUCT', message: 'Choose products of this business line' });
    if (items.some((i) => i.minPricePaise != null && i.minPricePaise > i.pricePaise)) throw new BadRequestException({ code: 'INVALID_MIN_PRICE', message: 'The lowest price cannot be above the list price' });
    return items.map((i) => ({ ...i, tiers: tiersOrThrow(i.tiers, i.pricePaise) }));
  }

  /** Tier prices checked against the MRP; suggested products must be other products of the same business line. */
  private async productExtras(tx: Tx, workspaceId: string, input: { priceTiers?: PriceTier[]; suggestIds?: string[] }, mrpPaise: number, selfId: string | null, oldTiers: unknown) {
    const out: { priceTiers?: Prisma.InputJsonArray; suggestIds?: string[] } = {};
    out.priceTiers = tiersOrThrow(input.priceTiers ?? (oldTiers as PriceTier[]), mrpPaise) as unknown as Prisma.InputJsonArray; // stored as JSON
    if (input.suggestIds) {
      const ids = [...new Set(input.suggestIds)].filter((x) => x !== selfId);
      if (ids.length && (await tx.package.count({ where: { id: { in: ids }, workspaceId } })) !== ids.length) throw new BadRequestException({ code: 'INVALID_PRODUCT', message: 'Suggest products of this business line' });
      out.suggestIds = ids;
    }
    return out;
  }

  /**
   * Prices each line: price list (the one picked, else the customer's group list, else the default) or MRP; then the
   * automatic rules (tier for the quantity, bundles); then the offered price. Only the salesperson's own discount below
   * the rule price is checked against their limit. Lines below a price list's lowest price also need approval.
   */
  private async compute(tx: Tx, lead: { workspaceId: string; customerId: string }, input: z.infer<typeof QuoteBody>) {
    const workspaceId = lead.workspaceId;
    const now = new Date();
    const live = { isArchived: false, AND: [{ OR: [{ validFrom: null }, { validFrom: { lte: now } }] }, { OR: [{ validTo: null }, { validTo: { gt: now } }] }] };
    let pl = input.priceListId ? await tx.priceList.findFirst({ where: { id: input.priceListId, workspaceId, isArchived: false }, include: { items: true } }) : null;
    if (input.priceListId && !pl) throw new BadRequestException({ code: 'INVALID_PRICE_LIST', message: 'Choose a price list of this business line' });
    if (pl && input.currency && input.currency !== pl.currency) throw new BadRequestException({ code: 'CURRENCY_MISMATCH', message: `The price list “${pl.name}” is in ${pl.currency}` });
    // 6.5: the quote's currency comes from the list picked, else the one asked for, else the customer's, else INR.
    const c = await tx.customer.findUnique({ where: { id: lead.customerId }, select: { priceGroup: true, currency: true } });
    const currency = pl?.currency ?? input.currency ?? c?.currency ?? BASE_CURRENCY;
    if (currency !== BASE_CURRENCY) await assertCurrency(tx, currency);
    const fxRate = await rateFor(tx, currency);
    if (!pl && c?.priceGroup) pl = await tx.priceList.findFirst({ where: { workspaceId, currency, customerGroup: { equals: c.priceGroup, mode: 'insensitive' }, ...live }, include: { items: true }, orderBy: { createdAt: 'desc' } });
    if (!pl) pl = await tx.priceList.findFirst({ where: { workspaceId, currency, isDefault: true, ...live }, include: { items: true } });
    if (!pl && currency !== BASE_CURRENCY) pl = await tx.priceList.findFirst({ where: { workspaceId, currency, customerGroup: null, ...live }, include: { items: true }, orderBy: { createdAt: 'desc' } });
    // Product MRPs and their volume prices are in rupees: converted at today's rate when the list has no price.
    const conv = (paise: number) => fromInrPaise(paise, currency, fxRate);
    const convTiers = (t: unknown) => ((t ?? []) as PriceTier[]).map((x) => ({ minQty: x.minQty, pricePaise: conv(x.pricePaise) }));
    const productIds = input.items.map((i) => i.packageId).filter(Boolean) as string[];
    const [products, bundleRows, limitPct] = await Promise.all([
      tx.package.findMany({ where: { id: { in: productIds }, workspaceId, isArchived: false } }),
      tx.bundle.findMany({ where: { workspaceId, isActive: true, ...live } }),
      this.myLimit(tx, workspaceId),
    ]);
    const bundles: BundleRule[] = bundleRows.map((b) => ({ id: b.id, name: b.name, discountPct: b.discountPct, items: b.items as { packageId: string; qty: number }[] }));
    const base = input.items.map((i) => {
      if (!i.packageId) {
        if (!i.name || i.pricePaise === undefined) throw new BadRequestException({ code: 'INVALID_ITEM', message: 'A custom line needs a name and a price' });
        return { packageId: null, qty: i.qty, listPricePaise: i.pricePaise, tiers: [] as PriceTier[], product: null, pi: null };
      }
      const p = products.find((x) => x.id === i.packageId);
      if (!p) throw new BadRequestException({ code: 'INVALID_PRODUCT', message: 'Choose active products of this business line' });
      const pi = pl?.items.find((x) => x.packageId === p.id) ?? null;
      return { packageId: p.id, qty: i.qty, listPricePaise: pi?.pricePaise ?? conv(p.mrpPaise), tiers: (pi ? (pi.tiers ?? []) as unknown as PriceTier[] : convTiers(p.priceTiers)), product: p, pi };
    });
    const ruled = priceByRules(base, bundles);
    const reasons: string[] = [];
    // A quote in another currency is an export: no GST (zero-rated supply under LUT / bond).
    const exportQuote = currency !== BASE_CURRENCY;
    const items = input.items.map((i, position) => {
      const b = base[position], r = ruled[position];
      if (!b.product) return { packageId: null, name: i.name!, qty: i.qty, listPricePaise: b.listPricePaise, rulePricePaise: null, ruleNote: null, pricePaise: i.pricePaise!, gstRate: exportQuote ? 0 : i.gstRate ?? 0, position };
      const price = i.pricePaise ?? r.rulePricePaise;
      const floor = b.pi?.minPricePaise;
      if (floor != null && price < Math.min(floor, r.rulePricePaise)) reasons.push(`${b.product.name} is below its lowest allowed price (${formatMoney(floor, currency)})`);
      return { packageId: b.product.id, name: i.name ?? b.product.name, qty: i.qty, listPricePaise: b.listPricePaise, rulePricePaise: r.rulePricePaise, ruleNote: r.note, pricePaise: price, gstRate: exportQuote ? 0 : i.gstRate ?? Number(b.product.gstRate), position };
    });
    const subtotalPaise = items.reduce((s, i) => s + i.listPricePaise * i.qty, 0);
    const ruleDiscountPaise = items.reduce((s, i) => s + (i.rulePricePaise === null ? 0 : (i.listPricePaise - i.rulePricePaise) * i.qty), 0);
    const netPaise = items.reduce((s, i) => s + i.pricePaise * i.qty, 0);
    const discountPaise = Math.max(0, subtotalPaise - netPaise);
    const taxPaise = Math.round(items.reduce((s, i) => s + (i.pricePaise * i.qty * i.gstRate) / 100, 0));
    const ownPct = ownDiscountPct(items.map((i) => ({ packageId: i.packageId, qty: i.qty, rulePricePaise: i.rulePricePaise ?? i.pricePaise, pricePaise: i.pricePaise })));
    if (ownPct > limitPct + 1e-9) reasons.push(`Your own discount ${ownPct.toFixed(1)}% is above your ${limitPct}% limit`);
    const { applied, nearly } = applyBundles(base, bundles);
    return {
      items, priceListId: pl?.id ?? null, priceListName: pl?.name ?? null, currency, fxRate, base, bundles, nearly, limitPct, ownPct,
      bundlesApplied: applied.map((a) => ({ id: a.bundle.id, name: a.bundle.name, discountPct: a.bundle.discountPct })),
      totals: { subtotalPaise, ruleDiscountPaise, discountPaise, taxPaise, totalPaise: netPaise + taxPaise, totalInrPaise: toInrPaise(netPaise + taxPaise, currency, fxRate) }, needsApproval: reasons.length > 0, reasons,
    };
  }

  /** What else to offer: a bundle one product away, the next volume price, products set to go with these, and what accepted quotes paired them with. */
  private async suggestions(tx: Tx, workspaceId: string, calc: Awaited<ReturnType<SalesController['compute']>>) {
    type S = { kind: 'bundle' | 'tier' | 'suggested' | 'together'; packageId: string; qty: number; text: string };
    const inQuote = new Set(calc.items.map((i) => i.packageId).filter(Boolean) as string[]);
    const out: S[] = [];
    const names = new Map<string, string>();
    const name = async (ids: string[]) => {
      const need = ids.filter((x) => !names.has(x));
      if (need.length) for (const p of await tx.package.findMany({ where: { id: { in: need }, workspaceId, isArchived: false }, select: { id: true, name: true } })) names.set(p.id, p.name);
    };
    for (const n of calc.nearly) {
      await name(n.missing.map((m) => m.packageId));
      const m = n.missing.find((x) => names.has(x.packageId));
      if (m) out.push({ kind: 'bundle', packageId: m.packageId, qty: m.qty, text: `Add ${n.missing.map((x) => `${x.qty > 1 ? `${x.qty} × ` : ''}${names.get(x.packageId) ?? 'a product'}`).join(' and ')} to get ${n.bundle.name} (−${n.bundle.discountPct}%)` });
    }
    for (const b of calc.base) {
      if (!b.product) continue;
      const t = nextTier(b.tiers, b.qty);
      if (t) out.push({ kind: 'tier', packageId: b.product.id, qty: t.minQty, text: `${t.minQty} or more ${b.product.name}: ${formatMoney(t.pricePaise, calc.currency)} each (now ${b.qty})` });
    }
    const wanted = [...new Set(calc.base.flatMap((b) => b.product?.suggestIds ?? []))].filter((x) => !inQuote.has(x));
    await name(wanted);
    for (const id of wanted) if (names.has(id)) out.push({ kind: 'suggested', packageId: id, qty: 1, text: `Often sold with ${calc.base.find((b) => b.product?.suggestIds.includes(id))?.product?.name}: ${names.get(id)}` });
    if (inQuote.size) {
      const past = await tx.quote.findMany({ where: { workspaceId, status: 'accepted', createdAt: { gte: new Date(Date.now() - 365 * 86_400_000) }, items: { some: { packageId: { in: [...inQuote] } } } }, select: { items: { select: { packageId: true } } }, take: 500, orderBy: { createdAt: 'desc' } });
      const count = new Map<string, number>();
      for (const q of past) for (const id of new Set(q.items.map((i) => i.packageId).filter(Boolean) as string[])) if (!inQuote.has(id)) count.set(id, (count.get(id) ?? 0) + 1);
      const top = [...count.entries()].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, 3);
      await name(top.map(([id]) => id));
      for (const [id, n] of top) if (names.has(id)) out.push({ kind: 'together', packageId: id, qty: 1, text: `${names.get(id)}: bought together in ${n} accepted quotes` });
    }
    const seen = new Set<string>();
    return out.filter((x) => { const k = `${x.kind === 'tier' ? 'tier' : 'add'}:${x.packageId}`; if (seen.has(k) || (x.kind !== 'tier' && inQuote.has(x.packageId))) return false; seen.add(k); return true; }).slice(0, 6);
  }
}

/** Routes of SalesController (Express). */
export const SalesRoutes = controller({ prefix: 'api/v1', feature: 'module.crm', create: (get) => new SalesController(get(DbService), get(Mailer)) }, (r, c) => {
  r.get('products', { perm: 'crm.lead.view' }, (req) => c.products(query(req)));
  r.post('products', { perm: 'crm.product.manage' }, (req) => c.createProduct(req.body));
  r.patch('products/:id', { perm: 'crm.product.manage' }, (req) => c.updateProduct(param(req, 'id'), req.body));
  r.get('price-lists', { perm: 'crm.lead.view' }, (req) => c.priceLists(query(req)));
  r.post('price-lists', { perm: 'crm.product.manage' }, (req) => c.createPriceList(req.body));
  r.put('price-lists/:id', { perm: 'crm.product.manage' }, (req) => c.updatePriceList(param(req, 'id'), req.body));
  r.get('bundles', { perm: 'crm.lead.view' }, (req) => c.bundles(query(req)));
  r.post('bundles', { perm: 'crm.product.manage' }, (req) => c.createBundle(req.body));
  r.patch('bundles/:id', { perm: 'crm.product.manage' }, (req) => c.updateBundle(param(req, 'id'), req.body));
  r.put('workspaces/:id/quote-settings', { perm: 'crm.product.manage' }, (req) => c.quoteSettings(param(req, 'id'), req.body));
  r.get('workspaces/:id/quote-settings', { perm: 'crm.lead.view' }, (req) => c.getQuoteSettings(param(req, 'id')));
  r.get('leads/:id/quotes', { perm: 'crm.lead.view' }, (req) => c.leadQuotes(param(req, 'id')));
  r.get('quotes/:id', { perm: 'crm.lead.view' }, (req) => c.quote(param(req, 'id')));
  r.post('leads/:id/quotes', { perm: 'crm.quote.manage' }, (req) => c.createQuote(param(req, 'id'), req.body));
  r.post('leads/:id/quotes/preview', { perm: 'crm.quote.manage' }, (req) => c.previewQuote(param(req, 'id'), req.body));
  r.put('quotes/:id', { perm: 'crm.quote.manage' }, (req) => c.updateQuote(param(req, 'id'), req.body));
  r.post('quotes/:id/send', { perm: 'crm.quote.manage' }, (req) => c.send(param(req, 'id'), req.body));
  r.post('quotes/:id/accept', { perm: 'crm.quote.manage' }, (req) => c.accept(param(req, 'id'), req.body));
  r.post('quotes/:id/reject', { perm: 'crm.quote.manage' }, (req) => c.reject(param(req, 'id'), req.body));
});
