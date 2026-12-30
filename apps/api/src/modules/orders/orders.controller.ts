import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '../../http/exceptions';
import { z } from 'zod';
import { BASE_CURRENCY, dispatchProblems, orderStatusFrom, safeTrackingUrl, toInrPaise, type OrderStatus } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { DbService } from '../../common/db.service';
import { auth, tenantId } from '../../common/context';
import { parse } from '../../common/errors';
import { scopeFilter } from '../../common/scope';
import { activity } from '../../common/lead-ops';
import { notify } from '../../common/notify';
import { draftInvoice } from '../finance/invoices.controller';
import { lotsAt, lotsSent, LotsOut, today } from './lots';
import { changeStock } from './stock';
import { Mailer } from '../../auth/mailer';
import { storeOrderSent } from '../store/store-core';
import { controller, param, query } from '../../http/router';

const VIEW = 'crm.order.view', MANAGE = 'crm.order.manage', DISPATCH = 'crm.order.dispatch';
const id = z.string().uuid();
const Head = z.object({ locationId: id.nullable().optional(), shipTo: z.string().trim().max(500).nullable().optional(), expectedAt: z.coerce.date().nullable().optional(), notes: z.string().trim().max(2000).nullable().optional() }).strict();
const Lines = z.array(z.object({ packageId: id, qty: z.number().int().min(1).max(100_000) }).strict()).min(1).max(100);
const NewOrder = Head.extend({ leadId: id, items: Lines }).strict();
const EditOrder = Head.extend({ items: Lines.optional() }).strict();
const FromQuote = Head.pick({ locationId: true, shipTo: true, expectedAt: true }).strict();
const Reason = z.object({ reason: z.string().trim().min(3).max(500) }).strict();
const NewDispatch = z.object({
  items: z.array(z.object({ itemId: id, qty: z.number().int().min(0).max(100_000), lots: LotsOut }).strict()).min(1).max(100),
  carrier: z.string().trim().max(80).nullable().optional(), trackingNo: z.string().trim().max(80).regex(/^[A-Za-z0-9 _./-]*$/, 'Letters, digits and - / . only').nullable().optional(),
  trackingUrl: z.string().trim().max(500).nullable().optional(), note: z.string().trim().max(1000).nullable().optional(),
}).strict();
const ListQ = z.object({ status: z.enum(['all', 'open', 'draft', 'confirmed', 'partially_dispatched', 'dispatched', 'delivered', 'cancelled']).default('all'), q: z.string().trim().max(80).optional() }).strict();
const OPEN: OrderStatus[] = ['confirmed', 'partially_dispatched', 'dispatched'];

/**
 * Sales orders (6.11): made from a quote (its prices) or from products (their prices), confirmed to reserve stock at
 * a location, dispatched in one or more parts with tracking, delivered or returned, and invoiced. Every order belongs
 * to a lead and follows that lead's data scope for each permission.
 */
export class OrdersController {
  constructor(private db: DbService) {}

  private async find(tx: Tx, orderId: string, perm: string) {
    if (!id.safeParse(orderId).success) throw new NotFoundException({ code: 'ORDER_NOT_FOUND', message: 'Order not found' });
    const o = await tx.salesOrder.findFirst({ where: { id: orderId, lead: await scopeFilter(tx, perm as never) }, include: { items: { orderBy: { position: 'asc' } }, dispatches: { orderBy: { createdAt: 'asc' } } } });
    if (!o) throw new NotFoundException({ code: 'ORDER_NOT_FOUND', message: 'Order not found' });
    return o;
  }

  /** Numbers run per organization and year without gaps, under a lock (SO-2026-0001, DN-2026-0001). */
  private async nextNumber(tx: Tx, kind: 'SO' | 'DN') {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${kind}:${tenantId()}`}))`;
    const prefix = `${kind}-${new Date().getFullYear()}-`;
    const n = kind === 'SO' ? await tx.salesOrder.count({ where: { number: { startsWith: prefix } } }) : await tx.dispatch.count({ where: { number: { startsWith: prefix } } });
    return `${prefix}${String(n + 1).padStart(4, '0')}`;
  }

  async location(tx: Tx, workspaceId: string, locationId: string | null | undefined) {
    if (!locationId) return (await tx.stockLocation.findFirst({ where: { workspaceId, isArchived: false }, orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }] }))?.id ?? null;
    const l = await tx.stockLocation.findFirst({ where: { id: locationId, workspaceId, isArchived: false } });
    if (!l) throw new BadRequestException({ code: 'LOCATION_NOT_FOUND', message: 'Choose a stock location of this business line' });
    return l.id;
  }

  /** Products of the lead's business line, priced from the product (offer price, else MRP). */
  private async productLines(tx: Tx, workspaceId: string, lines: z.infer<typeof Lines>) {
    const products = await tx.package.findMany({ where: { id: { in: lines.map((l) => l.packageId) }, workspaceId, isArchived: false } });
    return lines.map((l, position) => {
      const p = products.find((x) => x.id === l.packageId);
      if (!p) throw new BadRequestException({ code: 'PRODUCT_NOT_FOUND', message: 'A product is not in this business line' });
      return { tenantId: tenantId(), packageId: p.id, name: p.name, qty: l.qty, pricePaise: p.offerPaise ?? p.mrpPaise, gstRate: Number(p.gstRate), position };
    });
  }

  private totals(items: { qty: number; pricePaise: number; gstRate: number }[]) {
    const subtotalPaise = items.reduce((n, i) => n + i.qty * i.pricePaise, 0);
    const taxPaise = items.reduce((n, i) => n + Math.round((i.qty * i.pricePaise * i.gstRate) / 100), 0);
    return { subtotalPaise, taxPaise, totalPaise: subtotalPaise + taxPaise };
  }

  private view(o: Awaited<ReturnType<OrdersController['find']>>) {
    const a = auth().permissions;
    return {
      ...o, dispatches: o.dispatches.map((d) => ({ ...d, trackingUrl: safeTrackingUrl(d.trackingUrl) })),
      can: { manage: !!a[MANAGE], dispatch: !!a[DISPATCH], invoice: !!a['finance.invoice.manage'] },
    };
  }

  list(query: unknown) {
    const q = parse(ListQ, query);
    return this.db.tenant(async (tx) => {
      const where: Prisma.SalesOrderWhereInput = { lead: await scopeFilter(tx, VIEW as never) };
      if (q.status === 'open') where.status = { in: OPEN };
      else if (q.status !== 'all') where.status = q.status;
      if (q.q) where.OR = [{ number: { contains: q.q.toUpperCase() } }, { lead: { customer: { name: { contains: q.q, mode: 'insensitive' } } } }];
      const rows = await tx.salesOrder.findMany({ where, orderBy: { createdAt: 'desc' }, take: 200, include: { lead: { select: { customer: { select: { name: true } } } }, items: { select: { qty: true, dispatchedQty: true } } } });
      return rows.map(({ lead, items, ...o }) => ({ ...o, customer: lead.customer.name, units: items.reduce((n, i) => n + i.qty, 0), sent: items.reduce((n, i) => n + i.dispatchedQty, 0) }));
    });
  }

  forLead(leadId: string) {
    if (!id.safeParse(leadId).success) throw new NotFoundException({ code: 'LEAD_NOT_FOUND', message: 'Lead not found' });
    return this.db.tenant(async (tx) => tx.salesOrder.findMany({ where: { leadId, lead: await scopeFilter(tx, VIEW as never) }, orderBy: { createdAt: 'desc' }, select: { id: true, number: true, status: true, totalPaise: true, currency: true, createdAt: true, quoteId: true } }));
  }

  one(orderId: string) {
    return this.db.tenant(async (tx) => {
      const o = await this.find(tx, orderId, VIEW);
      const [store, lead, location, invoice, quote] = await Promise.all([
        storeOrderOf(tx, o.id),
        tx.lead.findUnique({ where: { id: o.leadId }, select: { id: true, customer: { select: { name: true, code: true } } } }),
        o.locationId ? tx.stockLocation.findUnique({ where: { id: o.locationId }, select: { id: true, name: true } }) : null,
        o.invoiceId ? tx.invoice.findUnique({ where: { id: o.invoiceId }, select: { id: true, number: true, status: true } }) : null,
        o.quoteId ? tx.quote.findUnique({ where: { id: o.quoteId }, select: { id: true, number: true } }) : null,
      ]);
      return { ...this.view(o), customer: lead?.customer, location, invoice, quote, storeOrderId: store?.id ?? null, lots: await lotsSent(tx, o.id) };
    });
  }

  /** The batches and serial numbers one can choose from when sending this order. */
  lots(orderId: string) {
    return this.db.tenant(async (tx) => {
      const o = await this.find(tx, orderId, DISPATCH), open = o.items.filter((i) => i.packageId && i.trackStock && i.dispatchedQty < i.qty);
      const products = o.locationId && open.length ? await tx.package.findMany({ where: { id: { in: open.map((i) => i.packageId!) }, lotKind: { not: 'none' } }, select: { id: true, lotKind: true } }) : [];
      const out = [];
      for (const p of products) {
        const lots = await lotsAt(tx, p.id, o.locationId!), level = await tx.stockLevel.findFirst({ where: { packageId: p.id, locationId: o.locationId! }, select: { onHand: true } });
        out.push({ packageId: p.id, lotKind: p.lotKind, loose: (level?.onHand ?? 0) - lots.reduce((n, l) => n + l.qty, 0), lots: lots.filter((l) => !l.expiresOn || l.expiresOn >= today()).sort((a, b) => (a.expiresOn ?? '9').localeCompare(b.expiresOn ?? '9') || a.code.localeCompare(b.code)) });
      }
      return out;
    });
  }

  create(body: unknown) {
    const input = parse(NewOrder, body);
    return this.db.tenant((tx) => this.createIn(tx, input));
  }

  /** The same inside a transaction of the caller (orders that come from WhatsApp, 8.25). */
  async createIn(tx: Tx, input: z.infer<typeof NewOrder>) {
    const lead = await tx.lead.findFirst({ where: { AND: [{ id: input.leadId }, await scopeFilter(tx, MANAGE as never)] } });
    if (!lead) throw new NotFoundException({ code: 'LEAD_NOT_FOUND', message: 'Lead not found' });
    const items = await this.productLines(tx, lead.workspaceId, input.items);
    return this.write(tx, lead, items, { ...input, ...this.totals(items) });
  }

  /** Writes a draft order with prices that are already agreed (the online store, 8.33). The caller has checked everything. */
  async write(tx: Tx, lead: { id: string; workspaceId: string; customerId: string }, items: { packageId: string; name: string; qty: number; pricePaise: number; gstRate: number; position: number }[], input: { locationId?: string | null; shipTo?: string | null; expectedAt?: Date | null; notes?: string | null; subtotalPaise: number; taxPaise: number; totalPaise: number }) {
    const { subtotalPaise, taxPaise, totalPaise } = input;
    const o = await tx.salesOrder.create({
      data: { tenantId: tenantId(), workspaceId: lead.workspaceId, number: await this.nextNumber(tx, 'SO'), leadId: lead.id, customerId: lead.customerId, locationId: await this.location(tx, lead.workspaceId, input.locationId), shipTo: input.shipTo ?? null, expectedAt: input.expectedAt ?? null, notes: input.notes ?? null, createdById: auth().userId, subtotalPaise, taxPaise, totalPaise, items: { create: items.map((i) => ({ ...i, tenantId: tenantId() })) } },
    });
    await this.db.audit(tx, { workspaceId: lead.workspaceId, entity: 'sales_order', entityId: o.id, action: 'order.created', newValue: { number: o.number, totalPaise: o.totalPaise } });
    return o;
  }

  fromQuote(quoteId: string, body: unknown) {
    const input = parse(FromQuote, body ?? {});
    if (!id.safeParse(quoteId).success) throw new NotFoundException({ code: 'QUOTE_NOT_FOUND', message: 'Quote not found' });
    return this.db.tenant(async (tx) => {
      const q = await tx.quote.findUnique({ where: { id: quoteId }, include: { items: { orderBy: { position: 'asc' } } } });
      const lead = q ? await tx.lead.findFirst({ where: { AND: [{ id: q.leadId }, await scopeFilter(tx, MANAGE as never)] } }) : null;
      if (!q || !lead) throw new NotFoundException({ code: 'QUOTE_NOT_FOUND', message: 'Quote not found' });
      if (!['approved', 'sent', 'accepted'].includes(q.status)) throw new BadRequestException({ code: 'QUOTE_NOT_READY', message: 'Only an approved, sent or accepted quote can become an order' });
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`SOQ:${quoteId}`}))`;
      const existing = await tx.salesOrder.findFirst({ where: { quoteId, status: { not: 'cancelled' } }, select: { id: true, number: true } });
      if (existing) throw new ConflictException({ code: 'ALREADY_ORDERED', message: `This quote already has order ${existing.number}`, details: { id: existing.id } });
      const tracked = new Map((await tx.package.findMany({ where: { id: { in: q.items.map((i) => i.packageId).filter(Boolean) as string[] }, workspaceId: lead.workspaceId }, select: { id: true } })).map((p) => [p.id, true]));
      const items = q.items.map((i, position) => ({ tenantId: tenantId(), packageId: i.packageId && tracked.has(i.packageId) ? i.packageId : null, name: i.name, qty: i.qty, pricePaise: i.pricePaise, gstRate: i.gstRate, position }));
      const t = this.totals(items);
      const o = await tx.salesOrder.create({
        data: { tenantId: tenantId(), workspaceId: lead.workspaceId, number: await this.nextNumber(tx, 'SO'), leadId: lead.id, customerId: lead.customerId, quoteId: q.id, currency: q.currency, locationId: await this.location(tx, lead.workspaceId, input.locationId), shipTo: input.shipTo ?? null, expectedAt: input.expectedAt ?? null, notes: q.notes, createdById: auth().userId,
          subtotalPaise: q.subtotalPaise - q.discountPaise, taxPaise: q.taxPaise, totalPaise: q.totalPaise || t.totalPaise, items: { create: items } },
      });
      await tx.leadActivity.create({ data: activity(lead, auth().userId, { type: 'remark', remark: `Sales order ${o.number} made from quote ${q.number}` }) });
      await this.db.audit(tx, { workspaceId: lead.workspaceId, entity: 'sales_order', entityId: o.id, action: 'order.created', newValue: { number: o.number, quote: q.number, totalPaise: o.totalPaise } });
      return o;
    });
  }

  update(orderId: string, body: unknown) {
    const input = parse(EditOrder, body);
    return this.db.tenant(async (tx) => {
      const o = await this.find(tx, orderId, MANAGE);
      if (o.status !== 'draft') throw new BadRequestException({ code: 'NOT_DRAFT', message: 'Only a draft order can be changed' });
      if (input.items && (await storeOrderOf(tx, o.id))) throw new BadRequestException({ code: 'STORE_ORDER', message: 'The customer ordered this in the online store. Cancel it there, and ask them to order again.' });
      if (input.items && o.quoteId) throw new BadRequestException({ code: 'FROM_QUOTE', message: 'Items of an order made from a quote follow the quote. Change the quote instead.' });
      const data: Prisma.SalesOrderUpdateInput = {};
      if (input.locationId !== undefined) data.locationId = await this.location(tx, o.workspaceId, input.locationId);
      if (input.shipTo !== undefined) data.shipTo = input.shipTo;
      if (input.expectedAt !== undefined) data.expectedAt = input.expectedAt;
      if (input.notes !== undefined) data.notes = input.notes;
      if (input.items) {
        const items = await this.productLines(tx, o.workspaceId, input.items);
        await tx.salesOrderItem.deleteMany({ where: { orderId: o.id } });
        Object.assign(data, this.totals(items), { items: { create: items } });
      }
      await tx.salesOrder.update({ where: { id: o.id }, data });
      return this.view(await this.find(tx, o.id, MANAGE));
    });
  }

  /** Reserves stock for every product that is counted, at the order's location. All or nothing. */
  confirm(orderId: string) {
    return this.db.tenant((tx) => this.confirmIn(tx, orderId));
  }

  async confirmIn(tx: Tx, orderId: string) {
    const o = await this.find(tx, orderId, MANAGE);
    const claimed = await tx.salesOrder.updateMany({ where: { id: o.id, status: 'draft' }, data: { status: 'confirmed', confirmedAt: new Date() } });
    if (!claimed.count) throw new BadRequestException({ code: 'NOT_DRAFT', message: 'This order is already confirmed or cancelled' });
    const products = new Map((await tx.package.findMany({ where: { id: { in: o.items.map((i) => i.packageId).filter(Boolean) as string[] } }, select: { id: true, trackStock: true } })).map((p) => [p.id, p.trackStock]));
    const tracked = o.items.filter((i) => i.packageId && products.get(i.packageId));
    if (tracked.length && !o.locationId) throw new BadRequestException({ code: 'LOCATION_REQUIRED', message: 'Choose the stock location this order is sent from' });
    for (const i of tracked) {
      await changeStock(tx, { workspaceId: o.workspaceId, packageId: i.packageId!, locationId: o.locationId!, kind: 'reserve', reserved: i.qty, orderId: o.id, note: o.number });
      await tx.salesOrderItem.update({ where: { id: i.id }, data: { trackStock: true, reservedQty: i.qty } });
    }
    await tx.storeOrder.updateMany({ where: { salesOrderId: o.id }, data: { problem: null } });
    await this.db.audit(tx, { workspaceId: o.workspaceId, entity: 'sales_order', entityId: o.id, action: 'order.confirmed', newValue: { number: o.number, reservedLines: tracked.length } });
    return this.view(await this.find(tx, o.id, MANAGE));
  }

  /** Releases what is still held. Not possible once something is on its way or delivered (return it first). */
  cancel(orderId: string, body: unknown) {
    const { reason } = parse(Reason, body);
    return this.db.tenant(async (tx) => {
      // The bill and the money hang on it too, so it is cancelled where they are.
      if (await storeOrderOf(tx, orderId)) throw new BadRequestException({ code: 'STORE_ORDER', message: 'This order came from the online store. Cancel it there, so that the bill and the money are put right too.' });
      return this.cancelIn(tx, orderId, reason);
    });
  }

  async cancelIn(tx: Tx, orderId: string, reason: string) {
    const o = await this.find(tx, orderId, MANAGE);
    if (o.dispatches.some((d) => d.status !== 'returned')) throw new BadRequestException({ code: 'HAS_DISPATCHES', message: 'Part of this order has been sent. Mark those dispatches returned first.' });
    const claimed = await tx.salesOrder.updateMany({ where: { id: o.id, status: { in: ['draft', 'confirmed'] } }, data: { status: 'cancelled', cancelledAt: new Date(), cancelReason: reason } });
    if (!claimed.count) throw new BadRequestException({ code: 'CANNOT_CANCEL', message: 'This order cannot be cancelled now' });
    for (const i of o.items.filter((x) => x.trackStock && x.reservedQty > 0 && x.packageId && o.locationId)) {
      await changeStock(tx, { workspaceId: o.workspaceId, packageId: i.packageId!, locationId: o.locationId!, kind: 'release', reserved: -i.reservedQty, orderId: o.id, note: `${o.number} cancelled` });
      await tx.salesOrderItem.update({ where: { id: i.id }, data: { reservedQty: 0 } });
    }
    await this.db.audit(tx, { workspaceId: o.workspaceId, entity: 'sales_order', entityId: o.id, action: 'order.cancelled', newValue: { number: o.number, reason } });
    return { ok: true };
  }

  dispatch(orderId: string, body: unknown) {
    const input = parse(NewDispatch, body);
    const trackingUrl = input.trackingUrl ? safeTrackingUrl(input.trackingUrl) : null;
    if (input.trackingUrl && !trackingUrl) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'The tracking link must be an https address' });
    return this.db.tenant(async (tx) => {
      const o0 = await this.find(tx, orderId, DISPATCH);
      // One dispatch at a time per order, so two people cannot both send the last units.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`DISPATCH:${o0.id}`}))`;
      const o = await this.find(tx, orderId, DISPATCH);
      if (!['confirmed', 'partially_dispatched'].includes(o.status)) throw new BadRequestException({ code: 'NOT_DISPATCHABLE', message: o.status === 'draft' ? 'Confirm the order first' : 'Nothing is left to send on this order' });
      const take = input.items.filter((t) => t.qty > 0);
      const problems = dispatchProblems(o.items, take);
      if (problems.length) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: problems.join('. ') });
      const d = await tx.dispatch.create({ data: { tenantId: tenantId(), orderId: o.id, number: await this.nextNumber(tx, 'DN'), carrier: input.carrier ?? null, trackingNo: input.trackingNo ?? null, trackingUrl, note: input.note ?? null, items: take.map(({ itemId, qty }) => ({ itemId, qty })), createdById: auth().userId } });
      for (const t of take) {
        const line = o.items.find((i) => i.id === t.itemId)!;
        if (line.trackStock && line.packageId && o.locationId) {
          await changeStock(tx, { workspaceId: o.workspaceId, packageId: line.packageId, locationId: o.locationId, kind: 'dispatch', onHand: -t.qty, reserved: -t.qty, orderId: o.id, dispatchId: d.id, note: d.number, lots: t.lots });
          await tx.salesOrderItem.update({ where: { id: line.id }, data: { dispatchedQty: { increment: t.qty }, reservedQty: { decrement: t.qty } } });
        } else await tx.salesOrderItem.update({ where: { id: line.id }, data: { dispatchedQty: { increment: t.qty } } });
      }
      await restatus(tx, o.id);
      await this.db.audit(tx, { workspaceId: o.workspaceId, entity: 'dispatch', entityId: d.id, action: 'order.dispatched', newValue: { order: o.number, dispatch: d.number, units: take.reduce((n, t) => n + t.qty, 0) } });
      const lead = await tx.lead.findUnique({ where: { id: o.leadId } });
      if (lead?.ownerId) await notify(tx, [lead.ownerId], { type: 'order', title: `${o.number} dispatched (${d.number})`, body: input.carrier ? `Sent with ${input.carrier}${input.trackingNo ? `, ${input.trackingNo}` : ''}.` : null, link: `/app/orders/${o.id}` });
      return d;
    });
  }

  delivered(dispatchId: string) {
    return this.db.tenant(async (tx) => {
      const d = await this.dispatchOf(tx, dispatchId);
      const done = await tx.dispatch.updateMany({ where: { id: d.id, status: 'shipped' }, data: { status: 'delivered', deliveredAt: new Date() } });
      if (!done.count) throw new BadRequestException({ code: 'NOT_SHIPPED', message: 'Only a dispatch on its way can be marked delivered' });
      await restatus(tx, d.orderId);
      await this.db.audit(tx, { entity: 'dispatch', entityId: d.id, action: 'order.delivered', newValue: { dispatch: d.number } });
      return { ok: true };
    });
  }

  /** Goods came back: they are counted in stock again and held for the order (cancel the order to free them). */
  returned(dispatchId: string, body: unknown) {
    const { reason } = parse(Reason, body);
    return this.db.tenant(async (tx) => {
      const d = await this.dispatchOf(tx, dispatchId);
      const done = await tx.dispatch.updateMany({ where: { id: d.id, status: { in: ['shipped', 'delivered'] } }, data: { status: 'returned', returnedAt: new Date(), note: [d.note, `Returned: ${reason}`].filter(Boolean).join('\n').slice(0, 1500) } });
      if (!done.count) throw new BadRequestException({ code: 'ALREADY_RETURNED', message: 'This dispatch was already returned' });
      const o = await tx.salesOrder.findUniqueOrThrow({ where: { id: d.orderId }, include: { items: true } });
      for (const t of d.items as { itemId: string; qty: number }[]) {
        const line = o.items.find((i) => i.id === t.itemId);
        if (!line) continue;
        if (line.trackStock && line.packageId && o.locationId) {
          await changeStock(tx, { workspaceId: o.workspaceId, packageId: line.packageId, locationId: o.locationId, kind: 'return', onHand: t.qty, reserved: t.qty, orderId: o.id, dispatchId: d.id, note: `${d.number}: ${reason}`, back: true });
          await tx.salesOrderItem.update({ where: { id: line.id }, data: { dispatchedQty: { decrement: t.qty }, reservedQty: { increment: t.qty } } });
        } else await tx.salesOrderItem.update({ where: { id: line.id }, data: { dispatchedQty: { decrement: t.qty } } });
      }
      await restatus(tx, o.id);
      await this.db.audit(tx, { workspaceId: o.workspaceId, entity: 'dispatch', entityId: d.id, action: 'order.returned', newValue: { dispatch: d.number, reason } });
      return { ok: true };
    });
  }

  /** A draft GST invoice for the whole order (needs the invoice permission too). One live invoice per order and quote. */
  invoice(orderId: string) {
    if (!auth().permissions['finance.invoice.manage']) throw new ForbiddenException({ code: 'FORBIDDEN', message: 'You cannot create invoices' });
    return this.db.tenant(async (tx) => {
      const o = await this.find(tx, orderId, MANAGE);
      const lead = await tx.lead.findFirst({ where: { AND: [{ id: o.leadId }, await scopeFilter(tx, 'finance.invoice.manage' as never)] } });
      if (!lead) throw new NotFoundException({ code: 'ORDER_NOT_FOUND', message: 'Order not found' });
      if (await storeOrderOf(tx, o.id)) throw new BadRequestException({ code: 'STORE_ORDER', message: 'The bill of an online store order is made in the store, with its delivery fee and coupon' });
      if (o.status === 'draft' || o.status === 'cancelled') throw new BadRequestException({ code: 'NOT_CONFIRMED', message: 'Confirm the order first' });
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`SOINV:${o.id}`}))`;
      const current = o.invoiceId ? await tx.invoice.findUnique({ where: { id: o.invoiceId }, select: { id: true, status: true } }) : null;
      if (current && current.status !== 'cancelled') throw new ConflictException({ code: 'ALREADY_INVOICED', message: 'This order already has an invoice', details: { id: current.id } });
      const byQuote = o.quoteId ? await tx.invoice.findFirst({ where: { quoteId: o.quoteId, status: { not: 'cancelled' } }, select: { id: true } }) : null;
      if (byQuote) throw new ConflictException({ code: 'ALREADY_INVOICED', message: 'The quote of this order already has an invoice', details: { id: byQuote.id } });
      const foreign = o.currency !== BASE_CURRENCY;
      const q = foreign && o.quoteId ? await tx.quote.findUnique({ where: { id: o.quoteId }, select: { fxRate: true } }) : null;
      const items = o.items.map((i) => ({ description: i.name.slice(0, 300), hsnSac: null, qty: i.qty, unitPaise: foreign ? toInrPaise(i.pricePaise, o.currency, q?.fxRate ?? 1) : i.pricePaise, discountPaise: 0, gstBp: Math.round(i.gstRate * 100) }));
      const inv = await draftInvoice(this.db, tx, lead, { items, notes: `Sales order ${o.number}`, terms: null } as never, o.quoteId);
      await tx.salesOrder.update({ where: { id: o.id }, data: { invoiceId: inv.id } });
      return inv;
    });
  }

  private async dispatchOf(tx: Tx, dispatchId: string) {
    const d = id.safeParse(dispatchId).success ? await tx.dispatch.findUnique({ where: { id: dispatchId } }) : null;
    if (!d) throw new NotFoundException({ code: 'DISPATCH_NOT_FOUND', message: 'Dispatch not found' });
    await this.find(tx, d.orderId, DISPATCH); // the order must be in the person's scope
    return d;
  }
}

const storeOrderOf = (tx: Tx, salesOrderId: string) => tx.storeOrder.findFirst({ where: { salesOrderId }, select: { id: true } });

/** The order's own status follows what was sent and what arrived. */
export async function restatus(tx: Tx, orderId: string) {
  const o = await tx.salesOrder.findUniqueOrThrow({ where: { id: orderId }, include: { items: true, dispatches: true } });
  const next = orderStatusFrom(o.status as OrderStatus, o.items, o.dispatches as { status: 'shipped' | 'delivered' | 'returned' }[]);
  if (next !== o.status) await tx.salesOrder.update({ where: { id: o.id }, data: { status: next, deliveredAt: next === 'delivered' ? new Date() : null } });
}

/** Routes of OrdersController (Express). */
export const OrdersRoutes = controller({ prefix: 'api/v1', feature: 'svc.orders', create: (get) => Object.assign(new OrdersController(get(DbService)), { sent: (id: string) => storeOrderSent(get(DbService), get(Mailer), id) }) }, (r, c) => {
  r.get('orders', { perm: VIEW }, (req) => c.list(query(req)));
  r.get('leads/:id/orders', { perm: VIEW }, (req) => c.forLead(param(req, 'id')));
  r.get('orders/:id', { perm: VIEW }, (req) => c.one(param(req, 'id')));
  r.get('orders/:id/lots', { perm: DISPATCH }, (req) => c.lots(param(req, 'id')));
  r.post('orders', { perm: MANAGE }, (req) => c.create(req.body));
  r.post('orders/from-quote/:quoteId', { perm: MANAGE }, (req) => c.fromQuote(param(req, 'quoteId'), req.body));
  r.put('orders/:id', { perm: MANAGE }, (req) => c.update(param(req, 'id'), req.body));
  r.post('orders/:id/confirm', { perm: MANAGE, status: 200 }, (req) => c.confirm(param(req, 'id')));
  r.post('orders/:id/cancel', { perm: MANAGE, status: 200 }, (req) => c.cancel(param(req, 'id'), req.body));
  r.post('orders/:id/dispatches', { perm: DISPATCH }, async (req) => { const d = await c.dispatch(param(req, 'id'), req.body); await c.sent(d.orderId); return d; });
  r.post('dispatches/:id/delivered', { perm: DISPATCH, status: 200 }, (req) => c.delivered(param(req, 'id')));
  r.post('dispatches/:id/returned', { perm: DISPATCH, status: 200 }, (req) => c.returned(param(req, 'id'), req.body));
  r.post('orders/:id/invoice', { perm: MANAGE }, (req) => c.invoice(param(req, 'id')));
});
