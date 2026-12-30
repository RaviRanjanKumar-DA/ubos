import type { Request, Response } from 'express';
import type { Store } from '@prisma/client';
import { z } from 'zod';
import { GST_STATES, inkOn, normalizeMobile, readAreas, RETURN_REASONS, returnUntil, slugify, STORE_LIMITS, STORE_PAYS, STORE_WAYS, storeState, validGstin, type ReturnReason, type StorePay, type StoreWay } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { randomToken, sha256 } from '../../auth/crypto';
import { Mailer } from '../../auth/mailer';
import { linkPartner } from '../../common/affiliates';
import { licensed } from '../../common/auth-for';
import { checkHuman } from '../../common/bot-guard';
import { auth, tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { parse, parsePatch } from '../../common/errors';
import { intakeLead } from '../../common/lead-intake';
import { notify } from '../../common/notify';
import { scopeFilter } from '../../common/scope';
import { storage } from '../../common/storage';
import { BadRequestException, ConflictException, NotFoundException } from '../../http/exceptions';
import { controller, param, query } from '../../http/router';
import { StreamableFile } from '../../http/streamable';
import { gateway } from '../checkout/checkout-core';
import { asTenantWith, rateLimit } from '../integration-runtime';
import { managersOf } from '../orders/stock';
import { trackingPage } from '../orders/shipment-core';
import { photoType, readPhoto } from '../packages/gallery';
import {
  acceptOrder, backQty, billOrder, cancelOrder, canComeBack, checkBack, codReceived, forSale, goodsBack, linesOf, openPayment, orderLink, owedPaise, placeOrder, productsOf, quoteCart, refundOrder, startOrder, storeHome, storeOrder, WITH,
  type OrderRow, type ReturnItems,
} from './store-core';

const VIEW = 'crm.order.view', MANAGE = 'store.manage', PRODUCTS = 'crm.product.manage', L = STORE_LIMITS;
const Paise = z.number().int().min(0).max(1_000_000_00).refine((n) => n % 100 === 0, 'Use whole rupees'), Id = z.string().uuid();
const text = (max: number) => z.string().trim().max(max).transform((v) => v || null).nullable();
const Mobile = z.string().trim().max(20).transform((v, c) => { if (!v) return null; const m = normalizeMobile(v); if (!m) c.addIssue({ code: 'custom', message: 'Enter a valid mobile number' }); return m ?? null; }).nullable();
const Email = z.union([z.literal(''), z.string().trim().toLowerCase().email().max(160)]).transform((v) => v || null).nullable();
const Settings = z.object({
  name: z.string().trim().min(2).max(80), slug: z.string().trim().toLowerCase().regex(/^[a-z0-9](?:[a-z0-9-]{1,38})[a-z0-9]$/, 'Use 3 to 40 small letters, digits and -'), intro: text(500), color: z.string().regex(/^#[0-9a-f]{6}$/i), language: z.enum(['en', 'hi']), isOpen: z.boolean(), pricesWithGst: z.boolean(), locationId: Id.nullable(),
  takesOnline: z.boolean(), takesCod: z.boolean(), codFeePaise: Paise, codMaxPaise: Paise.nullable(), ships: z.boolean(), shipPaise: Paise, freeFromPaise: Paise.nullable(), minOrderPaise: Paise, areas: z.string().max(5000).transform((v, c) => { const a = readAreas(v); if (!a || a.length > L.areas) c.addIssue({ code: 'custom', message: 'Write PIN codes or their first digits, with commas between them' }); return a ?? []; }),
  sendDays: z.number().int().min(0).max(60), pickup: z.boolean(), pickupText: text(300), returnDays: z.number().int().min(0).max(L.returnDays), returnText: text(2000), careName: text(120), careMobile: Mobile, careEmail: Email, whatsapp: Mobile,
}).strict();
const Item = z.object({ inStore: z.boolean(), variantGroup: text(120), variantName: text(60), madeIn: text(60), description: text(5000) }).strict();
const Many = z.object({ ids: z.array(Id).min(1).max(500), inStore: z.boolean() }).strict();
const ListQ = z.object({ view: z.enum(['todo', 'sent', 'delivered', 'cod', 'returns', 'refund', 'left', 'all']).default('todo'), q: z.string().trim().max(80).default('') });
const Reason = z.object({ reason: z.string().trim().min(3).max(300) }).strict();
const Lines = z.array(z.object({ line: z.number().int().min(0).max(100), qty: z.number().int().min(1).max(L.qty) }).strict()).min(1).max(100);
const REASONS = Object.keys(RETURN_REASONS) as [ReturnReason, ...ReturnReason[]];
const AskReturn = z.object({ reason: z.enum(REASONS), note: text(500).default(null), items: Lines }).strict();
const Answer = z.object({ agree: z.boolean(), reply: text(500).default(null) }).strict();
const Arrived = z.object({ items: z.array(z.object({ line: z.number().int().min(0).max(100), qty: z.number().int().min(1).max(L.qty), toStock: z.boolean().default(true) }).strict()).min(1).max(100), withDelivery: z.boolean().default(false) }).strict();
const Refund = z.object({ mode: z.enum(['razorpay', 'cash', 'upi', 'bank']), reference: text(80).default(null), amountPaise: z.number().int().min(1) }).strict();
const Cod = z.object({ ids: z.array(Id).min(1).max(200), mode: z.enum(['cash', 'bank', 'upi']).default('bank'), reference: text(80).default(null), receivedAt: z.coerce.date().default(() => new Date()) }).strict().refine((v) => v.receivedAt.getTime() <= Date.now() + 86_400_000, { message: 'The date cannot be in the future', path: ['receivedAt'] });

/** What the shop's own page and its buyers may know of it. */
const publicStore = (s: Store) => ({
  slug: s.slug, name: s.name, intro: s.intro, color: s.color, ink: inkOn(s.color), language: s.language, takesOnline: s.takesOnline, takesCod: s.takesCod, codFeePaise: s.codFeePaise, codMaxPaise: s.codMaxPaise, ships: s.ships, shipPaise: s.shipPaise, freeFromPaise: s.freeFromPaise, minOrderPaise: s.minOrderPaise,
  everywhere: !s.areas.length, sendDays: s.sendDays, pickup: s.pickup, pickupText: s.pickupText, returnDays: s.returnDays, returnText: s.returnText, careName: s.careName, careMobile: s.careMobile, careEmail: s.careEmail, whatsapp: s.whatsapp,
});

/** The online store (8.33): settings, what is in it, and everything that happens to an order after it was placed. */
export class StoreController {
  constructor(private db: DbService, private mailer: Mailer) {}

  private ws() {
    const w = auth().workspaceId;
    if (!w) throw new BadRequestException({ code: 'WORKSPACE_REQUIRED', message: 'Choose a business line first' });
    return w;
  }

  async get() {
    const workspaceId = this.ws(), orders = await licensed(this.db, 'svc.orders');
    return this.db.tenant(async (tx) => {
      const [s, w, billing, online, locations, products] = await Promise.all([
        tx.store.findUnique({ where: { tenantId_workspaceId: { tenantId: tenantId(), workspaceId } } }), tx.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { name: true } }), tx.billingProfile.findUnique({ where: { workspaceId }, select: { gstin: true, legalName: true, address: true, phone: true, email: true } }),
        gateway(tx), tx.stockLocation.findMany({ where: { workspaceId, isArchived: false }, orderBy: [{ isDefault: 'desc' }, { name: 'asc' }], select: { id: true, name: true } }), tx.package.count({ where: { workspaceId, isArchived: false, inStore: true } }),
      ]);
      const mine: Prisma.StoreOrderWhereInput = { workspaceId, lead: await scopeFilter(tx, VIEW as never) }, count = (v: z.infer<typeof ListQ>['view']) => tx.storeOrder.count({ where: { AND: [mine, this.view(v)] } });
      const [todo, returns, refund, cod] = await Promise.all([count('todo'), count('returns'), count('refund'), count('cod')]);
      return {
        store: s && { ...publicStore(s), isOpen: s.isOpen, pricesWithGst: s.pricesWithGst, locationId: s.locationId, areas: s.areas.join(', ') }, url: s && (await storeHome(tx, s)), suggest: { name: w.name, slug: slugify(w.name).slice(0, 40) || 'shop', careMobile: billing?.phone ?? null, careEmail: billing?.email ?? null },
        billing: !!billing, registered: !!billing?.gstin, online: !!online, orders, locations, products, counts: { todo, returns, refund, cod }, canManage: !!auth().permissions[MANAGE], canProducts: !!auth().permissions[PRODUCTS], canDispatch: !!auth().permissions['crm.order.dispatch'],
      };
    });
  }

  async save(body: unknown) {
    const workspaceId = this.ws();
    if (!(await licensed(this.db, 'svc.orders'))) throw new BadRequestException({ code: 'NEEDS_ORDERS', message: 'The online store needs sales orders in your licence' });
    return this.db.tenant(async (tx) => {
      const old = await tx.store.findUnique({ where: { tenantId_workspaceId: { tenantId: tenantId(), workspaceId } } });
      const input = old ? parsePatch(Settings.partial(), body) : parse(Settings, body), s = { ...old, ...input } as Store;
      const refuse = (code: string, message: string): never => { throw new BadRequestException({ code, message }); };
      if (input.locationId && !(await tx.stockLocation.findFirst({ where: { id: input.locationId, workspaceId, isArchived: false }, select: { id: true } }))) refuse('LOCATION_NOT_FOUND', 'Choose a stock location of this business line');
      if (await tx.store.findFirst({ where: { slug: s.slug, workspaceId: { not: workspaceId } }, select: { id: true } })) refuse('SLUG_TAKEN', 'Another business line already uses this address');
      if (s.isOpen) {
        if (!(await tx.billingProfile.findUnique({ where: { workspaceId }, select: { id: true } }))) refuse('NO_BILLING_PROFILE', 'Add your billing details first (Invoices → Billing details)');
        if (!s.takesOnline && !s.takesCod) refuse('NO_PAYMENT', 'Choose at least one way to pay');
        if (!s.ships && !s.pickup) refuse('NO_DELIVERY', 'Choose delivery, collection from the shop, or both');
        if (s.takesOnline && !(await gateway(tx))) refuse('GATEWAY_OFF', 'Razorpay is not connected (Integrations → Razorpay). Connect it, or switch online payment off.');
        if (!s.careName || !s.careMobile || !s.careEmail) refuse('NO_CARE', 'Buyers must be able to complain: write the name, mobile number and email of the person who looks after complaints (E-Commerce Rules, 2020)');
      }
      const saved = old ? await tx.store.update({ where: { id: old.id }, data: input }) : await tx.store.create({ data: { ...(input as z.infer<typeof Settings>), tenantId: tenantId(), workspaceId, createdById: auth().userId } });
      await this.db.audit(tx, { workspaceId, entity: 'store', entityId: saved.id, action: old ? 'store.updated' : 'store.created', oldValue: old && Object.fromEntries(Object.keys(input).map((k) => [k, old[k as keyof Store]])), newValue: input });
      return { ok: true };
    });
  }

  // ── Products ──

  products() {
    const workspaceId = this.ws();
    return this.db.tenant(async (tx) => {
      const rows = await tx.package.findMany({ where: { workspaceId, isArchived: false }, orderBy: [{ category: 'asc' }, { name: 'asc' }], take: 5000, select: { id: true, name: true, description: true, category: true, mrpPaise: true, offerPaise: true, trackStock: true, inStore: true, variantGroup: true, variantName: true, madeIn: true, photoKey: true, updatedAt: true, photos: { orderBy: [{ sort: 'asc' }, { createdAt: 'asc' }], select: { id: true } }, accessKind: true } });
      return rows.map(({ photoKey, updatedAt, photos, ...p }) => ({ ...p, photos: [...(photoKey ? [`${p.id}?v=${updatedAt.getTime()}`] : []), ...photos.map((x) => x.id)] }));
    });
  }
  private async product(tx: Tx, id: string) {
    const p = Id.safeParse(id).success ? await tx.package.findFirst({ where: { id, workspaceId: this.ws(), isArchived: false }, include: { photos: { select: { id: true, key: true } } } }) : null;
    if (!p) throw new NotFoundException({ code: 'PRODUCT_NOT_FOUND', message: 'Product not found' });
    return p;
  }
  saveProduct(id: string, body: unknown) {
    const input = parsePatch(Item.partial(), body);
    return this.db.tenant(async (tx) => {
      const p = await this.product(tx, id);
      if (input.inStore && !p.inStore && (await tx.package.count({ where: { workspaceId: p.workspaceId, inStore: true, isArchived: false } })) >= L.products) throw new BadRequestException({ code: 'TOO_MANY', message: `At most ${L.products} products in one store` });
      await tx.package.update({ where: { id }, data: input });
      await this.db.audit(tx, { workspaceId: p.workspaceId, entity: 'product', entityId: id, action: 'store.product_updated', newValue: input });
      return { ok: true };
    });
  }
  many(body: unknown) {
    const { ids, inStore } = parse(Many, body), workspaceId = this.ws();
    return this.db.tenant(async (tx) => {
      const { count } = await tx.package.updateMany({ where: { id: { in: ids }, workspaceId, isArchived: false }, data: { inStore } });
      if ((await tx.package.count({ where: { workspaceId, inStore: true, isArchived: false } })) > L.products) throw new BadRequestException({ code: 'TOO_MANY', message: `At most ${L.products} products in one store` });
      await this.db.audit(tx, { workspaceId, entity: 'store', entityId: workspaceId, action: inStore ? 'store.products_added' : 'store.products_removed', newValue: { count } });
      return { count };
    });
  }
  async addPhoto(id: string, req: Request) {
    const full = (p: { photoKey: string | null; photos: unknown[] }) => (p.photoKey ? 1 : 0) + p.photos.length >= L.photos;
    const refuse = () => new BadRequestException({ code: 'TOO_MANY', message: `At most ${L.photos} photos of one product` });
    const data = await readPhoto(req), type = photoType(data);
    if (!type) throw new BadRequestException({ code: 'NOT_A_PHOTO', message: 'Choose a JPG, PNG or WebP photo' });
    if (full(await this.db.tenant((tx) => this.product(tx, id)))) throw refuse();
    const key = `${tenantId()}/store/${id}-${randomToken(8).replace(/[^A-Za-z0-9]/g, 'x')}`;
    await storage.put(key, data);
    return this.db.tenant(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`photos:${id}`}))`;
      const p = await this.product(tx, id);
      if (full(p)) throw refuse();
      if (!p.photoKey) await tx.package.update({ where: { id }, data: { photoKey: key, photoType: type } });
      else await tx.productPhoto.create({ data: { tenantId: tenantId(), packageId: id, key, type, sort: p.photos.length } });
      await this.db.audit(tx, { workspaceId: p.workspaceId, entity: 'product', entityId: id, action: 'store.photo_added', newValue: { type, bytes: data.length } });
      return { ok: true };
    });
  }
  /** A photo for the team, also while the store is closed. */
  async teamPhoto(id: string, photoId: string, res: Response) {
    const x = await this.db.tenant(async (tx) => {
      const p = await this.product(tx, id);
      return photoId === id ? p.photoKey && { key: p.photoKey, type: p.photoType ?? 'image/jpeg' } : tx.productPhoto.findFirst({ where: { packageId: id, id: Id.safeParse(photoId).success ? photoId : id }, select: { key: true, type: true } });
    });
    if (!x) throw new NotFoundException({ code: 'PHOTO_NOT_FOUND', message: 'Photo not found' });
    res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Cache-Control', 'private, max-age=3600');
    return new StreamableFile(await storage.get(x.key), { type: x.type });
  }
  /** Takes a photo away. When it was the first one, the next takes its place. */
  async dropPhoto(id: string, photoId: string) {
    const key = await this.db.tenant(async (tx) => {
      const p = await this.product(tx, id), next = photoId === id ? await tx.productPhoto.findFirst({ where: { packageId: id }, orderBy: [{ sort: 'asc' }, { createdAt: 'asc' }] }) : null, x = p.photos.find((y) => y.id === photoId);
      if (photoId !== id && !x) throw new NotFoundException({ code: 'PHOTO_NOT_FOUND', message: 'Photo not found' });
      if (photoId === id) await tx.package.update({ where: { id }, data: { photoKey: next?.key ?? null, photoType: next?.type ?? null } });
      if (x ?? next) await tx.productPhoto.delete({ where: { id: (x ?? next)!.id } });
      await this.db.audit(tx, { workspaceId: p.workspaceId, entity: 'product', entityId: id, action: 'store.photo_removed', newValue: {} });
      return x?.key ?? null; // a first photo may also be in the gallery's history, so its file is kept
    });
    if (key) await storage.remove(key).catch(() => undefined);
    return { ok: true };
  }

  // ── Orders ──

  private view(v: z.infer<typeof ListQ>['view']): Prisma.StoreOrderWhereInput {
    const placed = { status: 'placed' }, live = { status: { not: 'cancelled' } };
    switch (v) {
      case 'todo': return { ...placed, OR: [{ salesOrderId: null }, { salesOrder: { status: { in: ['draft', 'confirmed', 'partially_dispatched'] } } }] };
      case 'sent': return { ...placed, salesOrder: { status: 'dispatched' } };
      case 'delivered': return { ...placed, salesOrder: { status: 'delivered' } };
      case 'cod': return { ...placed, pay: 'cod', salesOrder: { status: { in: ['partially_dispatched', 'dispatched', 'delivered'] } }, OR: [{ invoiceId: null }, { invoice: { ...live, duePaise: { gt: 0 } } }] };
      case 'returns': return { returns: { some: { status: { in: ['asked', 'agreed'] } } } };
      case 'refund': return { OR: [{ invoice: { ...live, duePaise: { lt: 0 } } }, { status: 'cancelled', paidPaise: { gt: 0 }, refundPaise: 0, OR: [{ invoiceId: null }, { invoice: { status: 'cancelled' } }] }] };
      case 'left': return { status: 'pending' };
      default: return { status: { not: 'replaced' } };
    }
  }
  list(raw: unknown) {
    const f = parse(ListQ, raw), workspaceId = this.ws();
    return this.db.tenant(async (tx) => {
      const has = { contains: f.q, mode: 'insensitive' as const };
      const rows = await tx.storeOrder.findMany({ where: { AND: [{ workspaceId, lead: await scopeFilter(tx, VIEW as never) }, this.view(f.view), f.q ? { OR: [{ name: has }, { mobile: has }, { email: has }, { salesOrder: { number: has } }, { invoice: { number: has } }] } : {}] }, orderBy: { createdAt: 'desc' }, take: 300, include: WITH });
      return rows.map((o) => this.short(o));
    });
  }
  private short(o: OrderRow) {
    const inv = o.invoice?.status === 'cancelled' ? null : o.invoice;
    return {
      id: o.id, number: o.salesOrder?.number ?? null, state: storeState(o, o.salesOrder?.status ?? null, new Date()), createdAt: o.createdAt, name: o.name, mobile: o.mobile, city: o.way === 'pickup' ? null : o.city, way: o.way as StoreWay, pay: o.pay as StorePay, pieces: linesOf(o).reduce((n, l) => n + l.qty, 0), what: linesOf(o).map((l) => `${l.qty} × ${l.name}`).join(', '),
      totalPaise: o.totalPaise, duePaise: o.status === 'placed' ? Math.max(0, inv?.duePaise ?? o.totalPaise - o.paidPaise) : 0, owedPaise: owedPaise(o), problem: o.problem, asked: o.returns.some((r) => r.status === 'asked'), leadId: o.leadId,
    };
  }
  private async mine(tx: Tx, id: string) {
    const o = Id.safeParse(id).success ? await tx.storeOrder.findFirst({ where: { id, workspaceId: this.ws(), lead: await scopeFilter(tx, VIEW as never) }, include: WITH }) : null;
    if (!o) throw new NotFoundException({ code: 'ORDER_NOT_FOUND', message: 'Order not found' });
    return o;
  }
  one(id: string) {
    return this.db.tenant(async (tx) => {
      const o = await this.mine(tx, id), inv = o.invoice?.status === 'cancelled' ? null : o.invoice, back = backQty(o), can = canComeBack(o);
      return {
        ...this.short(o), email: o.email, address: o.address, pincode: o.pincode, stateName: GST_STATES[o.stateCode] ?? '', gstin: o.gstin, note: o.note, lines: linesOf(o).map((l, i) => ({ name: l.name, qty: l.qty, unitPaise: l.unitPaise, offPaise: l.offPaise, back: back[i], canComeBack: can[i] })),
        goodsPaise: o.goodsPaise, offPaise: o.offPaise, coupon: o.coupon?.code ?? null, shipPaise: o.shipPaise, codPaise: o.codPaise, paidPaise: inv?.paidPaise ?? o.paidPaise, paymentRef: o.paymentRef, refundRef: o.refundRef, cancelledBy: o.cancelledBy, cancelReason: o.cancelReason, link: await orderLink(tx, o),
        order: o.salesOrder && { id: o.salesOrder.id, number: o.salesOrder.number, status: o.salesOrder.status }, invoice: inv && { id: inv.id, number: inv.number }, canCancel: o.status === 'placed' && !o.salesOrder?.dispatches.some((d) => d.status !== 'returned'),
        returns: o.returns.map((r) => ({ id: r.id, status: r.status, reason: r.reason, note: r.note, reply: r.reply, items: r.items as ReturnItems, creditPaise: r.creditPaise, createdAt: r.createdAt })), canManage: !!auth().permissions[MANAGE],
      };
    });
  }
  private async own(id: string) { return this.db.tenant((tx) => this.mine(tx, id)); }

  /** Tries again what could not be done by itself: stock, then the bill. */
  async again(id: string) {
    const o = await this.own(id);
    if (o.status !== 'placed') throw new BadRequestException({ code: 'NOT_OPEN', message: 'This order is not open' });
    const why = (await acceptOrder(this.db, id)) ?? (o.pay === 'online' || o.salesOrder?.dispatches.length ? await billOrder(this.db, id) : null);
    if (why) throw new BadRequestException({ code: 'STILL', message: why });
    return { ok: true };
  }
  async bill(id: string) {
    await this.own(id);
    const why = await billOrder(this.db, id);
    if (why) throw new BadRequestException({ code: 'NOT_BILLED', message: why });
    return { ok: true };
  }
  async cancel(id: string, body: unknown) { const { reason } = parse(Reason, body); await this.own(id); return cancelOrder(this.db, this.mailer, id, 'team', reason); }
  async refund(id: string, body: unknown) { const input = parse(Refund, body); await this.own(id); return refundOrder(this.db, this.mailer, id, input); }

  /** Money the courier or the delivery boy has handed over, for many orders at once. Each stands for itself. */
  async cod(body: unknown) {
    const { ids, ...input } = parse(Cod, body), problems: string[] = [];
    let done = 0, paise = 0;
    for (const id of [...new Set(ids)]) {
      const o = await this.own(id);
      try { paise += await codReceived(this.db, id, input); done++; } catch (e) { if (!(e instanceof BadRequestException)) throw e; problems.push(`${o.salesOrder?.number ?? o.name}: ${e.message}`); }
    }
    return { done, totalPaise: paise, problems };
  }

  // ── Returns ──

  /** A return the customer asked for by phone, or in the shop. */
  async newReturn(id: string, body: unknown) {
    const input = parse(AskReturn, body);
    await this.own(id);
    return this.db.tenant(async (tx) => {
      const o = await storeOrder(tx, id);
      if (o.returns.some((r) => r.status === 'asked' || r.status === 'agreed')) throw new ConflictException({ code: 'RETURN_OPEN', message: 'There is already an open return on this order' });
      checkBack(o, input.items);
      const r = await tx.storeReturn.create({ data: { ...input, tenantId: tenantId(), orderId: id, status: 'agreed', answeredAt: new Date(), answeredById: auth().userId } });
      await this.db.audit(tx, { workspaceId: o.workspaceId, entity: 'store_order', entityId: id, action: 'store_order.return_noted', newValue: input });
      return { id: r.id };
    });
  }
  private async return(id: string) {
    const r = Id.safeParse(id).success ? await this.db.tenant((tx) => tx.storeReturn.findUnique({ where: { id } })) : null;
    if (!r) throw new NotFoundException({ code: 'RETURN_NOT_FOUND', message: 'Return not found' });
    return { r, o: await this.own(r.orderId) };
  }
  async answer(id: string, body: unknown) {
    const input = parse(Answer, body), { o } = await this.return(id);
    if (!input.agree && (input.reply ?? '').length < 3) throw new BadRequestException({ code: 'REASON', message: 'Tell the customer why' });
    const link = await this.db.tenant(async (tx) => {
      const { count } = await tx.storeReturn.updateMany({ where: { id, status: input.agree ? 'asked' : { in: ['asked', 'agreed'] } }, data: { status: input.agree ? 'agreed' : 'refused', reply: input.reply, answeredAt: new Date(), answeredById: auth().userId } });
      if (!count) throw new BadRequestException({ code: 'RETURN_ENDED', message: 'This return has already been answered' });
      await this.db.audit(tx, { workspaceId: o.workspaceId, entity: 'store_order', entityId: o.id, action: input.agree ? 'store_order.return_agreed' : 'store_order.return_refused', newValue: { reply: input.reply } });
      return orderLink(tx, o);
    });
    if (o.email) await this.mailer.send(o.email, `Your return: ${o.salesOrder?.number ?? o.store.name}`, [`Hello ${o.name},`, '', input.agree ? 'We take the goods back. Please send or bring them to us; the money follows once they have arrived.' : 'We cannot take these goods back.', ...(input.reply ? [input.reply] : []), '', link, '', 'Thank you,', o.store.name].join('\n'), undefined, { fromName: o.store.name }).catch(() => undefined);
    return { ok: true };
  }
  async arrived(id: string, body: unknown) { const input = parse(Arrived, body); await this.return(id); return goodsBack(this.db, id, input); }
}

export const StoreRoutes = controller({ prefix: 'api/v1/store', feature: 'svc.store', create: (get) => new StoreController(get(DbService), get(Mailer)) }, (r, c) => {
  r.get('', { perm: VIEW }, () => c.get());
  r.put('', { perm: MANAGE }, (req) => c.save(req.body));
  r.get('products', { perm: VIEW }, () => c.products());
  r.post('products', { perm: PRODUCTS, status: 200 }, (req) => c.many(req.body));
  r.patch('products/:id', { perm: PRODUCTS }, (req) => c.saveProduct(param(req, 'id'), req.body));
  r.post('products/:id/photos', { perm: PRODUCTS, status: 200 }, (req) => c.addPhoto(param(req, 'id'), req));
  r.get('products/:id/photos/:photo', { perm: VIEW }, (req, res) => c.teamPhoto(param(req, 'id'), param(req, 'photo'), res));
  r.delete('products/:id/photos/:photo', { perm: PRODUCTS }, (req) => c.dropPhoto(param(req, 'id'), param(req, 'photo')));
  r.get('orders', { perm: VIEW }, (req) => c.list(query(req)));
  r.get('orders/:id', { perm: VIEW }, (req) => c.one(param(req, 'id')));
  r.post('orders/:id/again', { perm: MANAGE, status: 200 }, (req) => c.again(param(req, 'id')));
  r.post('orders/:id/bill', { perm: MANAGE, status: 200 }, (req) => c.bill(param(req, 'id')));
  r.post('orders/:id/cancel', { perm: MANAGE, status: 200 }, (req) => c.cancel(param(req, 'id'), req.body));
  r.post('orders/:id/refund', { perm: MANAGE, status: 200 }, (req) => c.refund(param(req, 'id'), req.body));
  r.post('orders/:id/returns', { perm: MANAGE }, (req) => c.newReturn(param(req, 'id'), req.body));
  r.post('returns/:id/answer', { perm: MANAGE, status: 200 }, (req) => c.answer(param(req, 'id'), req.body));
  r.post('returns/:id/arrived', { perm: MANAGE, status: 200 }, (req) => c.arrived(param(req, 'id'), req.body));
  r.post('cod', { perm: MANAGE, status: 200 }, (req) => c.cod(req.body));
});

const Cart = z.array(z.object({ id: Id, qty: z.number().int().min(1).max(L.qty) }).strict()).min(1).max(L.cartLines);
const WAYS = Object.keys(STORE_WAYS) as [StoreWay, ...StoreWay[]], PAYS = Object.keys(STORE_PAYS) as [StorePay, ...StorePay[]];
const Pin = z.string().trim().regex(/^[1-9]\d{5}$/, 'A PIN code has 6 digits'), StateCode = z.string().refine((s) => !!GST_STATES[s], 'Choose your state');
const Quote = z.object({ items: Cart, coupon: text(40).default(null), way: z.enum(WAYS).default('ship'), pay: z.enum(PAYS).default('online'), pincode: Pin.nullable().default(null), stateCode: StateCode.nullable().default(null) });
const Order = Quote.extend({
  name: z.string().trim().min(2).max(120), mobile: z.string().trim().min(8).max(20), email: Email.default(null), address: text(300).default(null), city: text(60).default(null), gstin: z.union([z.literal(''), z.string().trim().toUpperCase().refine(validGstin, 'That GSTIN is not valid')]).transform((v) => v || null).nullable().default(null),
  note: text(500).default(null), seenPaise: z.number().int().min(0), website: z.string().max(200).optional(),
}).superRefine((o, c) => {
  if (o.way !== 'ship') return;
  if ((o.address ?? '').length < 8) c.addIssue({ code: 'custom', path: ['address'], message: 'Write your full address' });
  if (!o.city) c.addIssue({ code: 'custom', path: ['city'], message: 'Write your city' });
  if (!o.pincode) c.addIssue({ code: 'custom', path: ['pincode'], message: 'Write your PIN code' });
  if (!o.stateCode) c.addIssue({ code: 'custom', path: ['stateCode'], message: 'Choose your state' });
});

/** The store as its visitors see it. No sign-in: an order is opened again with the private link the buyer got. */
export class PublicStoreController {
  constructor(private db: DbService, private mailer: Mailer) {}
  private in<T>(org: string, fn: (t: { id: string; slug: string; name: string }) => Promise<T>) {
    return asTenantWith('svc.store', this.db, org, async (t) => { if (!(await licensed(this.db, 'svc.orders'))) throw new NotFoundException({ code: 'STORE_NOT_FOUND', message: 'This shop is not available' }); return fn(t); });
  }
  private async open(tx: Tx, slug: string) {
    const s = await tx.store.findFirst({ where: { slug, isOpen: true, workspaceId: { in: (await tx.workspace.findMany({ where: { isArchived: false }, select: { id: true } })).map((w) => w.id) } } });
    if (!s) throw new NotFoundException({ code: 'STORE_NOT_FOUND', message: 'This shop is not available' });
    return s;
  }

  shop(org: string, slug: string) {
    return this.in(org, () => this.db.tenant(async (tx) => {
      const s = await this.open(tx, slug), b = await tx.billingProfile.findUnique({ where: { workspaceId: s.workspaceId } }), list = await productsOf(tx, s);
      return { store: { ...publicStore(s), takesOnline: s.takesOnline && !!(await gateway(tx)) }, seller: b && { legalName: b.legalName, address: b.address, gstin: b.gstin, phone: b.phone, email: b.email }, home: await storeHome(tx, s), products: list.map(({ gstBp: _g, description: _d, madeIn: _m, ...p }) => p) };
    }));
  }
  product(org: string, slug: string, id: string) {
    return this.in(org, () => this.db.tenant(async (tx) => {
      const s = await this.open(tx, slug), p = Id.safeParse(id).success ? (await productsOf(tx, s, { id }))[0] : null;
      if (!p) throw new NotFoundException({ code: 'PRODUCT_NOT_FOUND', message: 'This product is not sold here any more' });
      return { description: p.description, madeIn: p.madeIn, gstBp: p.gstBp };
    }));
  }
  /** Photos of what is for sale. The first photo has the product's own number. */
  photo(org: string, slug: string, id: string, res: Response) {
    return this.in(org, async () => {
      const x = Id.safeParse(id).success ? await this.db.tenant(async (tx) => {
        const s = await this.open(tx, slug), main = await tx.package.findFirst({ where: { id, ...forSale(s) }, select: { photoKey: true, photoType: true } });
        return main?.photoKey ? { key: main.photoKey, type: main.photoType ?? 'image/jpeg' } : tx.productPhoto.findFirst({ where: { id, package: forSale(s) }, select: { key: true, type: true } });
      }) : null;
      if (!x) throw new NotFoundException({ code: 'PHOTO_NOT_FOUND', message: 'Photo not found' });
      res.setHeader('Cache-Control', 'public, max-age=86400'); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      return new StreamableFile(await storage.get(x.key), { type: x.type });
    });
  }

  quote(org: string, slug: string, body: unknown, ip: string) {
    const pick = parse(Quote, body);
    return this.in(org, (t) => {
      rateLimit(`store-quote:${t.id}:${ip}`, 60);
      if (pick.coupon) rateLimit(`store-coupon:${t.id}:${ip}`, 20); // codes are not to be guessed
      return this.db.tenant(async (tx) => {
        const s = await this.open(tx, slug), { sum, coupon, couponProblem, gone, short, problem } = await quoteCart(tx, s, pick);
        return { lines: (sum?.lines ?? []).map((l) => ({ id: l.packageId, name: l.name, qty: l.qty, unitPaise: l.unitPaise })), goodsPaise: sum?.goodsPaise ?? 0, offPaise: sum?.offPaise ?? 0, shipPaise: sum?.shipPaise ?? 0, codPaise: sum?.codPaise ?? 0, gstPaise: sum ? sum.bill.cgstPaise + sum.bill.sgstPaise + sum.bill.igstPaise : 0, totalPaise: sum?.totalPaise ?? 0, coupon: coupon?.code ?? null, couponProblem, gone, short, problem };
      });
    });
  }

  order(org: string, slug: string, body: unknown, ip: string) {
    const input = parse(Order, body);
    return this.in(org, async (t) => {
      rateLimit(`store-order:${t.id}:${ip}`, 10);
      if (input.website || (await checkHuman(body, ip, `store:${t.id}`)) === 'bot') return { ok: true, message: 'Thank you' };
      const step = await this.db.tenant(async (tx) => {
        const s = await this.open(tx, slug), refuse = (message: string): never => { throw new BadRequestException({ code: 'NOT_OFFERED', message }); };
        if (input.way === 'ship' ? !s.ships : !s.pickup) refuse('This way of delivery is not offered');
        if (input.pay === 'cod' ? !s.takesCod : !s.takesOnline || !(await gateway(tx))) refuse('This way to pay is not offered');
        const lead = await intakeLead(tx, t.id, s.workspaceId, { name: input.name, mobile: input.mobile, email: input.email, city: input.city, source: 'store', remark: `Started an order in ${s.name}` }, 'add_remark', 'online store');
        if (lead.errors.length || !lead.leadId || !lead.customerId) throw new BadRequestException({ code: 'INVALID_DETAILS', message: lead.errors.join('; ') || 'Please check your details and try again.' });
        rateLimit(`store-order:${t.id}:${lead.customerId}`, 10);
        const partner = await linkPartner(tx, s.workspaceId, { customerId: lead.customerId, mobile: input.mobile, email: input.email }), ship = input.way === 'ship';
        const buyer = { customerId: lead.customerId, leadId: lead.leadId, partnerId: partner?.id ?? null, name: input.name, mobile: normalizeMobile(input.mobile) ?? input.mobile, email: input.email, address: ship ? input.address : null, city: ship ? input.city : null, pincode: ship ? input.pincode : null, gstin: input.gstin, note: input.note };
        return { s, ...(await placeOrder(this.db, tx, s, buyer, input, input.seenPaise)) };
      });
      const link = `${step.home}/o/${step.token}`;
      if (step.order.status === 'pending') return { ok: true, token: step.token, payUrl: await openPayment(this.db, step.s.name, step.order, link, step.closed) };
      await startOrder(this.db, this.mailer, step.order.id);
      return { ok: true, token: step.token };
    });
  }

  private async byToken(tx: Tx, token: string) {
    const o = await tx.storeOrder.findUnique({ where: { tokenHash: sha256(token) }, include: WITH });
    if (!o || o.status === 'replaced') throw new NotFoundException({ code: 'ORDER_NOT_FOUND', message: 'Order not found' });
    return o;
  }
  private returnable(o: OrderRow) {
    const at = o.salesOrder?.dispatches.filter((d) => d.status === 'delivered').map((d) => d.deliveredAt).filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0] ?? null, until = returnUntil(at, o.store.returnDays);
    return until && until > new Date() && o.status === 'placed' && !o.returns.some((r) => r.status === 'asked' || r.status === 'agreed') && canComeBack(o).some((n) => n > 0) ? until : null;
  }
  /** What the holder of the link sees. Never the full name, number or address that was typed in. */
  status(org: string, token: string) {
    return this.in(org, () => this.db.tenant(async (tx) => {
      const o = await this.byToken(tx, token), can = canComeBack(o), state = storeState(o, o.salesOrder?.status ?? null, new Date()), inv = o.invoice?.status === 'cancelled' ? null : o.invoice;
      const parcels = o.salesOrder?.dispatches.length ? await tx.shipment.findMany({ where: { dispatchId: { in: o.salesOrder.dispatches.map((d) => d.id) }, status: { not: 'cancelled' } }, select: { dispatchId: true, status: true, expectedOn: true } }) : [];
      return {
        store: publicStore(o.store), number: o.salesOrder?.number ?? null, state, createdAt: o.createdAt, way: o.way, pay: o.pay, city: o.city, expectedAt: state === 'new' && o.way === 'ship' ? o.salesOrder?.expectedAt ?? null : null,
        lines: linesOf(o).map((l, i) => ({ id: l.packageId, name: l.name, qty: l.qty, unitPaise: l.unitPaise, canComeBack: can[i] })), goodsPaise: o.goodsPaise, offPaise: o.offPaise, shipPaise: o.shipPaise, codPaise: o.codPaise, totalPaise: o.totalPaise,
        payUrl: state === 'unpaid' ? o.payUrl : null, paid: !!o.paidAt || (!!inv && inv.duePaise <= 0), owedPaise: owedPaise(o), refunded: (inv?.refundedPaise ?? o.refundPaise) > 0,
        parcels: (o.salesOrder?.dispatches ?? []).filter((d) => d.status !== 'returned').map((d) => { const s = parcels.find((p) => p.dispatchId === d.id); return { status: d.status, at: d.createdAt, deliveredAt: d.deliveredAt, carrier: d.carrier, trackingNo: d.trackingNo, trackingUrl: d.trackingUrl ?? (s && d.trackingNo ? trackingPage(d.trackingNo) : null), expectedOn: s?.expectedOn ?? null }; }),
        canCancel: o.status === 'placed' && !o.salesOrder?.dispatches.some((d) => d.status !== 'returned'), returnUntil: this.returnable(o), returns: o.returns.map((r) => ({ status: r.status, reason: r.reason, reply: r.reply, createdAt: r.createdAt, creditPaise: r.creditPaise })),
      };
    }));
  }
  cancel(org: string, token: string, ip: string) {
    return this.in(org, async (t) => {
      rateLimit(`store-cancel:${t.id}:${ip}`, 5);
      const o = await this.db.tenant((tx) => this.byToken(tx, token));
      return cancelOrder(this.db, this.mailer, o.id, 'buyer', 'Cancelled by the customer');
    });
  }
  askReturn(org: string, token: string, body: unknown, ip: string) {
    const input = parse(AskReturn, body);
    return this.in(org, async (t) => {
      rateLimit(`store-return:${t.id}:${ip}`, 5);
      return this.db.tenant(async (tx) => {
        const o = await storeOrder(tx, (await this.byToken(tx, token)).id);
        if (!this.returnable(o)) throw new BadRequestException({ code: 'NO_RETURN', message: 'These goods cannot be sent back any more. Please contact the shop.' });
        checkBack(o, input.items);
        await tx.storeReturn.create({ data: { ...input, tenantId: tenantId(), orderId: o.id } });
        await this.db.audit(tx, { workspaceId: o.workspaceId, entity: 'store_order', entityId: o.id, action: 'store_order.return_asked', newValue: { reason: input.reason, items: input.items }, actorType: 'customer', actorId: o.customerId });
        await notify(tx, await managersOf(tx, o.workspaceId, MANAGE), { type: 'order', title: `Return asked: ${o.salesOrder?.number ?? ''}`, body: `${o.name}: ${RETURN_REASONS[input.reason]}${input.note ? `. ${input.note}` : ''}`, link: `/app/store?order=${o.id}` });
        return { ok: true };
      });
    });
  }
}

export const PublicStoreRoutes = controller({ prefix: 'public/store', create: (get) => new PublicStoreController(get(DbService), get(Mailer)) }, (r, c) => {
  r.get(':org/o/:token', {}, (req) => c.status(param(req, 'org'), param(req, 'token')));
  r.post(':org/o/:token/cancel', { status: 200 }, (req) => c.cancel(param(req, 'org'), param(req, 'token'), req.ip as string));
  r.post(':org/o/:token/return', { status: 200 }, (req) => c.askReturn(param(req, 'org'), param(req, 'token'), req.body, req.ip as string));
  r.get(':org/:slug', {}, (req) => c.shop(param(req, 'org'), param(req, 'slug')));
  r.get(':org/:slug/product/:id', {}, (req) => c.product(param(req, 'org'), param(req, 'slug'), param(req, 'id')));
  r.get(':org/:slug/photo/:id', {}, (req, res) => c.photo(param(req, 'org'), param(req, 'slug'), param(req, 'id'), res));
  r.post(':org/:slug/quote', { status: 200 }, (req) => c.quote(param(req, 'org'), param(req, 'slug'), req.body, req.ip as string));
  r.post(':org/:slug/order', { status: 200 }, (req) => c.order(param(req, 'org'), param(req, 'slug'), req.body, req.ip as string));
});

/** The buyer's store orders for the customer portal, newest first. */
export async function portalStoreOrders(tx: Tx, customerId: string) {
  const rows = await tx.storeOrder.findMany({ where: { customerId, status: { in: ['placed', 'cancelled'] } }, orderBy: { createdAt: 'desc' }, take: 50, include: WITH });
  return Promise.all(rows.map(async (o) => ({ id: o.id, store: o.store.name, number: o.salesOrder?.number ?? null, state: storeState(o, o.salesOrder?.status ?? null, new Date()), createdAt: o.createdAt, what: linesOf(o).map((l) => `${l.qty} × ${l.name}`).join(', '), totalPaise: o.totalPaise, link: await orderLink(tx, o) })));
}
