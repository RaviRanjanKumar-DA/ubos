import { randomBytes } from 'crypto';
import { z } from 'zod';
import { addressLines, feedGap, GST_STATES, payGap, payMessage, pinIn, type BillLine, type ShopGoods } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { BadRequestException, ConflictException, ForbiddenException, HttpException, NotFoundException } from '../../http/exceptions';
import { controller, param } from '../../http/router';
import { auth, ctx, tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { parse } from '../../common/errors';
import { invoiceScope } from '../../common/scope';
import { apiBase } from '../connected/providers';
import { draftInvoice, issueInvoice } from '../finance/invoices.controller';
import { portalPaymentLink } from '../finance/payment-links';
import { readConfig } from '../integration-runtime';
import { OrdersController } from '../orders/orders.controller';
import { chatFor } from '../whatsapp/whatsapp.controller';
import { WhatsAppService, windowOpen } from '../whatsapp/whatsapp.service';
import { galleryUrl, rupees, shopProducts, type OrderLine } from './shop-core';
import { firstCheck, WhatsAppShopService } from './shop.service';

const CHAT = 'crm.whatsapp.chat', SETUP = 'crm.product.manage', ORDER = 'crm.order.manage', BILL = 'finance.invoice.manage', ISSUE = 'finance.invoice.issue';
const DAYS = 3;
const Settings = z.object({
  catalogId: z.union([z.literal(''), z.string().trim().regex(/^\d{5,25}$/, 'The catalogue ID is a number, shown in Commerce Manager under Settings')]).default(''),
  payConfig: z.union([z.literal(''), z.string().trim().regex(/^[\w .-]{1,60}$/, 'Write the name exactly as in WhatsApp Manager')]).default(''),
  goods: z.enum(['service', 'india', 'other']), autoReply: z.boolean(),
}).strict();
const Send = z.object({ packageIds: z.array(z.string().uuid()).min(1).max(30), text: z.string().trim().max(1000).default('') }).strict();
const Ask = z.object({ invoiceId: z.string().uuid() }).strict();
const MakeBill = z.object({ issue: z.boolean().default(false) }).strict();

/** The shop inside WhatsApp (8.25): its settings, sending products, turning carts into orders and bills, asking for money. */
export class WhatsAppShopController {
  constructor(private db: DbService, private wa: WhatsAppService, private shop: WhatsAppShopService) {}

  settings() {
    return this.db.tenant(async (tx) => {
      const s = await tx.whatsAppShop.findFirst();
      const ws = s && auth().accessibleWorkspaceIds.includes(s.workspaceId) ? s.workspaceId : auth().workspaceId;
      const [conn, gallery, line, products, orders, razorpay] = await Promise.all([
        tx.integrationConnection.findFirst({ where: { key: 'whatsapp', workspaceId: null, status: 'active' } }),
        ws ? tx.workspaceGallery.findUnique({ where: { workspaceId: ws } }) : null,
        ws ? tx.workspace.findUnique({ where: { id: ws }, select: { id: true, name: true } }) : null,
        ws ? shopProducts(tx, ws) : [],
        tx.whatsAppOrder.groupBy({ by: ['status'], _count: { _all: true } }),
        tx.integrationConnection.findFirst({ where: { key: 'razorpay', workspaceId: null, status: 'active' }, select: { id: true } }),
      ]);
      const chatsGoTo = conn ? readConfig(conn.configEncrypted).values.businessLine || null : null;
      return {
        connected: !!conn, razorpay: !!razorpay, canSetUp: !!auth().permissions[SETUP], saved: !!s, line, elsewhere: !!(line && chatsGoTo && chatsGoTo !== line.id),
        catalogId: s?.catalogId ?? '', payConfig: s?.payConfig ?? '', goods: (s?.goods ?? 'india') as ShopGoods, autoReply: s?.autoReply ?? true,
        gallery: gallery && { isActive: gallery.isActive, url: galleryUrl(gallery.slug), feedUrl: `${apiBase()}/public/catalogue/${ctx().tenant!.slug}/${gallery.slug}.csv` },
        products: products.map((p) => ({ id: p.id, name: p.name, category: p.category, pricePaise: p.pricePaise, gap: feedGap(p) })),
        newOrders: orders.find((o) => o.status === 'new')?._count._all ?? 0, allOrders: orders.reduce((n, o) => n + o._count._all, 0),
      };
    });
  }

  save(body: unknown) {
    const input = parse(Settings, body);
    return this.db.tenant(async (tx) => {
      const old = await tx.whatsAppShop.findFirst();
      const workspaceId = old?.workspaceId ?? auth().workspaceId;
      if (!workspaceId) throw new BadRequestException({ code: 'WORKSPACE_REQUIRED', message: 'Choose a business line first' });
      if (!auth().accessibleWorkspaceIds.includes(workspaceId)) throw new ForbiddenException({ code: 'FORBIDDEN', message: 'The WhatsApp shop belongs to a business line you cannot open' });
      const data = { catalogId: input.catalogId || null, payConfig: input.payConfig || null, goods: input.goods, autoReply: input.autoReply, updatedById: auth().userId };
      const s = await tx.whatsAppShop.upsert({ where: { tenantId: tenantId() }, create: { tenantId: tenantId(), workspaceId, ...data }, update: data });
      await this.db.audit(tx, { workspaceId, entity: 'whatsapp_shop', entityId: s.id, action: 'whatsapp_shop.saved', oldValue: old && { catalogId: old.catalogId, payConfig: old.payConfig, goods: old.goods }, newValue: { catalogId: s.catalogId, payConfig: s.payConfig, goods: s.goods } });
      return { ok: true };
    });
  }

  /** Lets another business line have the shop: there is one WhatsApp number, so also one catalogue. */
  move() {
    const workspaceId = auth().workspaceId;
    if (!workspaceId) throw new BadRequestException({ code: 'WORKSPACE_REQUIRED', message: 'Choose a business line first' });
    return this.db.tenant(async (tx) => {
      const s = await tx.whatsAppShop.findFirst();
      if (!s || !auth().accessibleWorkspaceIds.includes(s.workspaceId)) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Set up the shop first' });
      await tx.whatsAppShop.update({ where: { id: s.id }, data: { workspaceId, updatedById: auth().userId } });
      await this.db.audit(tx, { workspaceId, entity: 'whatsapp_shop', entityId: s.id, action: 'whatsapp_shop.moved', oldValue: { workspaceId: s.workspaceId }, newValue: { workspaceId } });
      return { ok: true };
    });
  }

  /** What the chat shows beside the messages: orders from the customer, bills to pay and requests on their way. */
  chat(id: string) {
    return this.db.tenant(async (tx) => {
      const conv = await chatFor(tx, id), may = auth().permissions;
      const shop = await tx.whatsAppShop.findFirst();
      const [orders, payments, bills] = await Promise.all([
        tx.whatsAppOrder.findMany({ where: { conversationId: id }, orderBy: { createdAt: 'desc' }, take: 10 }),
        tx.whatsAppPayment.findMany({ where: { conversationId: id, status: { not: 'replaced' } }, orderBy: { createdAt: 'desc' }, take: 5, select: { id: true, invoiceId: true, amountPaise: true, status: true, problem: true, expiresAt: true, paidAt: true, createdAt: true } }),
        may[BILL] && conv.customerId ? tx.invoice.findMany({ where: { AND: [{ customerId: conv.customerId, status: 'issued', duePaise: { gt: 0 } }, await invoiceScope(tx, BILL)] }, orderBy: { issuedAt: 'desc' }, take: 20, select: { id: true, number: true, duePaise: true } }) : [],
      ]);
      const registered = new Map((await tx.invoice.findMany({ where: { id: { in: [...orders.map((o) => o.invoiceId), ...payments.map((p) => p.invoiceId)].filter((x): x is string => !!x) } }, select: { id: true, number: true } })).map((i) => [i.id, i.number]));
      return {
        whatsapp: conv.channel === 'whatsapp', workspaceId: shop?.workspaceId ?? conv.workspaceId, catalogue: !!shop?.catalogId, inChatPay: !!shop?.payConfig,
        orders: orders.map((o) => ({ id: o.id, items: (o.items as unknown as OrderLine[]).map(({ name, qty }) => ({ name, qty })), unknownLines: o.unknownLines, note: o.note, totalPaise: o.totalPaise, askedPaise: o.askedPaise, status: o.status, salesOrderId: o.salesOrderId, invoiceId: o.invoiceId, invoiceNumber: registered.get(o.invoiceId ?? '') ?? null, createdAt: o.createdAt })),
        payments: payments.map((p) => ({ ...p, invoice: registered.get(p.invoiceId) ?? null })), bills,
        can: { order: !!conv.leadId && !!may[ORDER] && auth().features.has('svc.orders'), bill: !!conv.customerId && !!may[BILL] && auth().features.has('svc.invoices'), issue: !!may[ISSUE] },
      };
    });
  }

  /** What can be sent into a chat: products shown in the gallery. */
  products() {
    return this.db.tenant(async (tx) => {
      const ws = (await tx.whatsAppShop.findFirst())?.workspaceId ?? auth().workspaceId;
      return ws ? (await shopProducts(tx, ws)).filter((p) => p.showInGallery).map((p) => ({ id: p.id, name: p.name, category: p.category, pricePaise: p.pricePaise, ready: !feedGap(p) })) : [];
    });
  }

  /** Sends products: from Meta's catalogue when there is one, otherwise as a price list with the gallery link. */
  async send(id: string, body: unknown) {
    const input = parse(Send, body);
    const job = await this.db.tenant(async (tx) => {
      const conv = await this.open(tx, id), shop = await tx.whatsAppShop.findFirst(), ws = shop?.workspaceId ?? auth().workspaceId;
      const products = ws ? (await shopProducts(tx, ws, input.packageIds)).filter((p) => p.showInGallery) : [];
      if (products.length !== new Set(input.packageIds).size) throw new BadRequestException({ code: 'PRODUCT_NOT_FOUND', message: 'A product is no longer in your gallery' });
      const missing = shop?.catalogId ? products.filter((p) => feedGap(p)) : [];
      if (missing.length) throw new BadRequestException({ code: 'NOT_IN_CATALOGUE', message: `Not in the WhatsApp catalogue yet: ${missing.map((p) => p.name).join(', ')}. Add a photo (JPG or PNG) and a price in the gallery.`.slice(0, 400) });
      const gallery = ws ? await tx.workspaceGallery.findUnique({ where: { workspaceId: ws } }) : null;
      return { conv, shop, products, gallery };
    });
    const { conv, shop, products, gallery } = job, names = products.map((p) => p.name).join(', ');
    if (!shop?.catalogId) {
      const list = products.map((p) => `• ${p.name}: ${rupees(p.pricePaise)}`).join('\n');
      return this.wa.sendText(tenantId(), id, auth().userId, [input.text, list, gallery?.isActive ? galleryUrl(gallery.slug) : ''].filter(Boolean).join('\n\n').slice(0, 4096));
    }
    const text = input.text || 'Have a look, and add what you like to your cart.', catalog_id = shop.catalogId;
    return this.wa.sendInteractive(tenantId(), conv, auth().userId, {
      type: 'product', body: `${text}\nProducts: ${names}`.slice(0, 4000),
      interactive: products.length === 1
        ? { type: 'product', body: { text }, action: { catalog_id, product_retailer_id: products[0].id } }
        : { type: 'product_list', header: { type: 'text', text: (gallery?.title ?? 'Our products').slice(0, 60) }, body: { text }, action: { catalog_id, sections: [{ title: 'Products', product_items: products.map((p) => ({ product_retailer_id: p.id })) }] } },
    });
  }

  // ── The customer's cart ──

  /** Takes a cart for one person, so that two people cannot both turn it into something. */
  private async take(tx: Tx, id: string, status: 'ordered' | 'billed' | 'closed') {
    const o = z.string().uuid().safeParse(id).success ? await tx.whatsAppOrder.findUnique({ where: { id } }) : null;
    if (!o) throw new NotFoundException({ code: 'ORDER_NOT_FOUND', message: 'Order not found' });
    const conv = await chatFor(tx, o.conversationId);
    const taken = await tx.whatsAppOrder.updateMany({ where: { id, status: 'new' }, data: { status, handledById: auth().userId, handledAt: new Date() } });
    if (!taken.count) throw new ConflictException({ code: 'ALREADY_HANDLED', message: 'Someone has already handled this order' });
    const items = o.items as unknown as OrderLine[];
    if (status !== 'closed' && !items.length) throw new BadRequestException({ code: 'EMPTY', message: 'None of these products are in your list any more' });
    return { o, conv, items, notes: `Order from WhatsApp${o.note ? `: ${o.note}` : ''}` };
  }

  order(id: string) {
    if (!auth().features.has('svc.orders')) throw new ForbiddenException({ code: 'MODULE_NOT_ENABLED', message: 'Sales orders are not in your licence' });
    return this.db.tenant(async (tx) => {
      const { o, conv, items, notes } = await this.take(tx, id, 'ordered');
      if (!conv.leadId) throw new BadRequestException({ code: 'LEAD_NEEDED', message: 'Create a lead from this chat first' });
      const made = await new OrdersController(this.db).createIn(tx, { leadId: conv.leadId, items: items.map(({ packageId, qty }) => ({ packageId, qty })), notes });
      await tx.whatsAppOrder.update({ where: { id: o.id }, data: { salesOrderId: made.id } });
      return { id: made.id, number: made.number };
    });
  }

  bill(id: string, body: unknown) {
    const { issue } = parse(MakeBill, body ?? {});
    if (!auth().features.has('svc.invoices')) throw new ForbiddenException({ code: 'MODULE_NOT_ENABLED', message: 'Invoices are not in your licence' });
    if (issue && !auth().permissions[ISSUE]) throw new BadRequestException({ code: 'CANNOT_ISSUE', message: 'You can save a draft; someone who may issue invoices has to issue it' });
    return this.db.tenant(async (tx) => {
      const { o, conv, items, notes } = await this.take(tx, id, 'billed');
      if (!conv.customerId) throw new BadRequestException({ code: 'LEAD_NEEDED', message: 'Create a lead from this chat first' });
      const lead = conv.leadId ? await tx.lead.findFirst({ where: { id: conv.leadId, workspaceId: o.workspaceId }, select: { id: true } }) : null;
      const draft = await draftInvoice(this.db, tx, { id: lead?.id ?? null, workspaceId: o.workspaceId, customerId: conv.customerId }, { items: items.map((i) => ({ description: i.name.slice(0, 300), hsnSac: null, qty: i.qty, unitPaise: i.unitPaise, discountPaise: 0, gstBp: i.gstBp })), notes: notes.slice(0, 2000) }, null);
      const inv = issue ? await issueInvoice(this.db, tx, draft) : draft;
      await tx.whatsAppOrder.update({ where: { id: o.id }, data: { invoiceId: inv.id } });
      return { id: inv.id, number: inv.number };
    });
  }

  close(id: string) {
    return this.db.tenant(async (tx) => {
      const { o } = await this.take(tx, id, 'closed');
      await this.db.audit(tx, { workspaceId: o.workspaceId, entity: 'whatsapp_order', entityId: o.id, action: 'whatsapp_order.closed' });
      return { ok: true };
    });
  }

  // ── Money ──

  private async open(tx: Tx, id: string) {
    const conv = await chatFor(tx, id);
    if (conv.channel !== 'whatsapp') throw new BadRequestException({ code: 'ONLY_WHATSAPP', message: 'This works in WhatsApp chats only' });
    if (!windowOpen(conv.lastInboundAt)) throw new BadRequestException({ code: 'WINDOW_CLOSED', message: 'More than 24 hours since the customer’s last message. This can be sent once they write again.' });
    return conv;
  }

  private dueBill(tx: Tx, conv: { customerId: string | null }, invoiceId: string, scope: Prisma.InvoiceWhereInput) {
    return tx.invoice.findFirst({ where: { AND: [{ id: invoiceId, customerId: conv.customerId ?? '-', status: 'issued' }, scope] }, include: { items: { orderBy: { position: 'asc' } } } });
  }

  /** Asks for the money of a bill: inside WhatsApp when that is set up, otherwise with a Razorpay link. */
  async ask(id: string, body: unknown) {
    const { invoiceId } = parse(Ask, body);
    const earlier = await this.db.tenant(async (tx) => {
      const conv = await this.open(tx, id);
      if (!(await this.dueBill(tx, conv, invoiceId, await invoiceScope(tx, BILL)))) throw new NotFoundException({ code: 'INVOICE_NOT_FOUND', message: 'Choose an issued bill of this customer' });
      return { conv, rows: await tx.whatsAppPayment.findMany({ where: { invoiceId, status: 'pending' } }) };
    });
    // An earlier request is asked about first, then ended: the customer must not be able to pay the same bill twice.
    for (const p of earlier.rows) {
      if ((await this.shop.check(p.id)) === 'paid') continue;
      const ended = await this.db.tenant(async (tx) => (await tx.whatsAppPayment.updateMany({ where: { id: p.id, status: 'pending' }, data: { status: 'replaced' } })).count && tx.conversation.findUnique({ where: { id: p.conversationId } }));
      if (ended) await this.shop.orderStatus(ended, p.referenceId, 'canceled', 'This payment request was replaced by a new one.');
    }
    const job = await this.db.tenant(async (tx) => {
      const inv = await this.dueBill(tx, earlier.conv, invoiceId, await invoiceScope(tx, BILL));
      if (!inv || inv.duePaise <= 0) throw new BadRequestException({ code: 'NOTHING_DUE', message: 'This bill is already paid' });
      const shop = await tx.whatsAppShop.findFirst(), customer = await tx.customer.findUniqueOrThrow({ where: { id: inv.customerId }, select: { city: true } });
      return { inv, shop, ask: shop?.payConfig ? this.request(inv, { goods: shop.goods as ShopGoods, payConfig: shop.payConfig }, customer.city) : null };
    });
    const { inv } = job;
    let why = job.ask ? payGap(job.ask) : null, note: string | null = why && GAP[why];
    if (job.ask && !why) {
      const p = await this.db.tenant((tx) => tx.whatsAppPayment.create({ data: { tenantId: tenantId(), workspaceId: inv.workspaceId, conversationId: id, invoiceId, referenceId: job.ask!.referenceId, configName: job.ask!.config, amountPaise: inv.duePaise, expiresAt: job.ask!.expiresAt, nextCheckAt: firstCheck(), createdById: auth().userId } }))
        .catch((e) => { throw (e as { code?: string }).code === 'P2002' ? new ConflictException({ code: 'ALREADY_ASKED', message: 'Someone is asking for this bill right now' }) : e; });
      try {
        await this.wa.sendInteractive(tenantId(), earlier.conv, auth().userId, { type: 'payment', body: `${job.ask.text}\n${rupees(inv.duePaise)}`, interactive: payMessage(job.ask) });
        await this.noted(inv, 'whatsapp', p.id);
        return { how: 'chat' as const, note: null };
      } catch (e) {
        // Only a clear "no" from Meta ends the request. Without an answer it may have arrived, so it stays open and is asked about.
        if (!refused(e)) throw e;
        note = (e as Error).message;
        await this.db.tenant((tx) => tx.whatsAppPayment.update({ where: { id: p.id }, data: { status: 'failed', nextCheckAt: null, problem: note!.slice(0, 300) } }));
      }
    }
    const link = await portalPaymentLink(this.db, invoiceId).catch((e) => { throw codeOf(e) === 'GATEWAY_OFF' ? new BadRequestException({ code: 'GATEWAY_OFF', message: [note, 'Connect Razorpay under Integrations first.'].filter(Boolean).join(' ') }) : e; });
    await this.wa.sendText(tenantId(), id, auth().userId, `Bill ${inv.number}: ${rupees(link.amountPaise)}\nPay here with UPI, card or net banking: ${link.url}`);
    await this.noted(inv, 'link', link.id);
    return { how: 'link' as const, note };
  }

  private noted(inv: { id: string; number: string | null; workspaceId: string; duePaise: number }, how: string, ref: string) {
    return this.db.tenant((tx) => this.db.audit(tx, { workspaceId: inv.workspaceId, entity: 'invoice', entityId: inv.id, action: 'invoice.payment_asked', newValue: { invoice: inv.number, amountPaise: inv.duePaise, via: 'whatsapp', how, ref } }));
  }

  private request(inv: Prisma.InvoiceGetPayload<{ include: { items: true } }>, shop: { goods: ShopGoods; payConfig: string }, city: string | null) {
    const seller = (inv.seller ?? {}) as { legalName?: string; address?: string };
    const place = (address: string | null | undefined) => { const [line1, line2] = addressLines(address ?? ''); return { line1, line2, pincode: pinIn(address) }; };
    return {
      referenceId: `${inv.number!.replace(/[^A-Za-z0-9]/g, '-').slice(0, 22)}-${randomBytes(5).toString('hex')}`, config: shop.payConfig, duePaise: inv.duePaise, billName: `Invoice ${inv.number}`, expiresAt: new Date(Date.now() + DAYS * 86_400_000),
      text: `Your bill ${inv.number} from ${seller.legalName ?? ctx().tenant!.name}. Check it and pay right here.`, goods: shop.goods,
      lines: inv.items.map((i): BillLine => ({ name: i.description, qty: i.qty, unitPaise: i.unitPaise, discountPaise: i.discountPaise, taxablePaise: i.taxablePaise, taxPaise: i.cgstPaise + i.sgstPaise + i.igstPaise })),
      seller: { name: seller.legalName ?? ctx().tenant!.name, ...place(seller.address) }, buyer: { name: inv.customerName, city, state: GST_STATES[inv.placeOfSupply] ?? null, ...place(inv.customerAddress) },
    };
  }

  async check(id: string) {
    await this.db.tenant(async (tx) => {
      const p = z.string().uuid().safeParse(id).success ? await tx.whatsAppPayment.findUnique({ where: { id } }) : null;
      if (!p) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
      await chatFor(tx, p.conversationId);
    });
    return { status: await this.shop.check(id) };
  }
}

const GAP = {
  origin: 'Goods made outside India cannot be paid inside WhatsApp from here, so a link was sent.',
  seller: 'Your billing address needs a PIN code to be paid inside WhatsApp, so a link was sent.',
  address: 'The bill has no delivery address with a PIN code, so a link was sent.',
};
const codeOf = (e: unknown) => (e instanceof HttpException ? (e.getResponse() as { code?: string }).code : undefined);
const refused = (e: unknown) => codeOf(e) === 'WHATSAPP_REFUSED';

/** Routes of WhatsAppShopController (Express). */
export const WhatsAppShopRoutes = controller({ prefix: 'api/v1', feature: 'svc.whatsapp_shop', create: (get) => new WhatsAppShopController(get(DbService), get(WhatsAppService), get(WhatsAppShopService)) }, (r, c) => {
  r.get('whatsapp-shop', { perm: CHAT }, () => c.settings());
  r.put('whatsapp-shop', { perm: SETUP }, (req) => c.save(req.body));
  r.post('whatsapp-shop/move', { perm: SETUP }, () => c.move());
  r.get('whatsapp-shop/products', { perm: CHAT }, () => c.products());
  r.get('conversations/:id/shop', { perm: CHAT }, (req) => c.chat(param(req, 'id')));
  r.post('conversations/:id/products', { perm: CHAT }, (req) => c.send(param(req, 'id'), req.body));
  r.post('conversations/:id/pay', { perm: BILL }, (req) => c.ask(param(req, 'id'), req.body));
  r.post('whatsapp-orders/:id/order', { perm: ORDER }, (req) => c.order(param(req, 'id')));
  r.post('whatsapp-orders/:id/bill', { perm: BILL }, (req) => c.bill(param(req, 'id'), req.body));
  r.post('whatsapp-orders/:id/close', { perm: CHAT }, (req) => c.close(param(req, 'id')));
  r.post('whatsapp-payments/:id/check', { perm: BILL }, (req) => c.check(param(req, 'id')));
});
