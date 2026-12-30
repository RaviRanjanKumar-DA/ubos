import { paidTransaction, readCart } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { tenantFeatures } from '../../common/auth-for';
import { tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { live } from '../../common/live';
import { notify } from '../../common/notify';
import { Logger } from '../../common/logger';
import { recordInvoicePayment } from '../finance/invoice-payments';
import { WhatsAppService, type ShopHooks } from '../whatsapp/whatsapp.service';
import { rupees, shopProducts, type OrderLine } from './shop-core';

type Chat = Prisma.ConversationGetPayload<object>;
const MINUTE = 60_000, HOUR = 3_600_000, MAX_PAISE = 2_000_000_000;

/** The shop inside WhatsApp (8.25): carts that customers send, and payments made in the chat. */
export class WhatsAppShopService implements ShopHooks {
  private readonly log = new Logger('WhatsAppShop');
  constructor(private db: DbService, private wa: WhatsAppService) { wa.shop = this; }

  /** Keeps the cart, with our own prices: what the message says was only what the customer's phone showed. */
  async cart(tx: Tx, conv: Chat, messageId: string, order: { text?: string; product_items?: unknown }) {
    const cart = readCart(order);
    const shop = await tx.whatsAppShop.findFirst();
    const workspaceId = shop?.workspaceId ?? conv.workspaceId;
    if (!workspaceId || !cart.length || !(await tenantFeatures(tx)).features.has('svc.whatsapp_shop')) return null;
    const products = new Map((await shopProducts(tx, workspaceId, cart.map((l) => l.retailerId))).map((p) => [p.id, p]));
    const known = cart.filter((l) => products.has(l.retailerId));
    const items = known.map((l): OrderLine => { const p = products.get(l.retailerId)!; return { packageId: p.id, name: p.name, qty: l.qty, unitPaise: p.unitPaise, gstBp: p.gstBp, askedPaise: l.askedPaise }; });
    const total = known.reduce((n, l) => n + l.qty * products.get(l.retailerId)!.pricePaise, 0), asked = known.reduce((n, l) => n + l.qty * l.askedPaise, 0);
    const note = typeof order.text === 'string' ? order.text.trim().slice(0, 1000) || null : null;
    const o = await tx.whatsAppOrder.create({ data: { tenantId: tenantId(), workspaceId, conversationId: conv.id, messageId, items: items as unknown as Prisma.InputJsonValue, unknownLines: cart.length - known.length, note, totalPaise: Math.min(total, MAX_PAISE), askedPaise: Math.min(asked, MAX_PAISE) } });
    await tx.message.update({ where: { id: messageId }, data: { body: [`Order from WhatsApp: ${items.map((i) => `${i.qty} × ${i.name}`).join(', ') || 'products we do not have'}`.slice(0, 3000), note].filter(Boolean).join('\n') } });
    const lead = conv.leadId ? await tx.lead.findUnique({ where: { id: conv.leadId }, select: { ownerId: true } }) : null;
    await notify(tx, [conv.assigneeId, lead?.ownerId].filter((x): x is string => !!x), { type: 'order', title: `New order on WhatsApp${items.length ? `: ${rupees(o.totalPaise)}` : ''}`, body: items.map((i) => `${i.qty} × ${i.name}`).join(', ').slice(0, 300) || null, link: `/app/inbox?c=${conv.id}` });
    await this.db.audit(tx, { workspaceId, entity: 'whatsapp_order', entityId: o.id, action: 'whatsapp_order.received', newValue: { lines: items.length, totalPaise: o.totalPaise } });
    return o.id;
  }

  /** Tells the customer that the order arrived. A failure here must not make Meta send the order again. */
  async thank(conv: Chat, orderId: string) {
    const o = await this.db.tenant(async (tx) => ((await tx.whatsAppShop.findFirst())?.autoReply ? tx.whatsAppOrder.findUnique({ where: { id: orderId } }) : null));
    const items = (o?.items ?? []) as unknown as OrderLine[];
    if (!o || !items.length) return;
    const text = [`Thank you! We have your order:`, ...items.slice(0, 20).map((i) => `• ${i.qty} × ${i.name}`), ...(items.length > 20 ? [`and ${items.length - 20} more`] : []), `Total: ${rupees(o.totalPaise)} (taxes included)`, 'We will confirm it here shortly.'].join('\n');
    await this.wa.sendBot(conv.tenantId, conv.id, conv.waId, text, []).catch((e) => this.log.warn(e instanceof Error ? e.message : String(e)));
  }

  async paymentNews(referenceId: string) {
    const p = await this.db.tenant((tx) => tx.whatsAppPayment.findFirst({ where: { referenceId }, select: { id: true } }));
    if (p) await this.check(p.id);
  }

  /**
   * Asks Meta about one request and records the money when it has arrived. The webhook itself is never believed.
   * This also runs when the licence no longer has the shop: money that a customer paid must reach the bill.
   */
  async check(id: string): Promise<string> {
    const job = await this.db.tenant(async (tx) => ({ p: await tx.whatsAppPayment.findUniqueOrThrow({ where: { id } }), cfg: await this.wa.config(tx) }));
    if (job.p.status === 'paid' || !job.cfg) return job.p.status;
    const found = paidTransaction(await this.wa.paymentState(job.cfg, job.p.configName, job.p.referenceId), job.p);
    if (found.state !== 'paid') {
      const problem = found.state === 'failed' ? 'The last try to pay did not go through' : null;
      if (problem !== job.p.problem && job.p.status === 'pending') await this.db.tenant((tx) => tx.whatsAppPayment.update({ where: { id }, data: { problem } }));
      return job.p.status;
    }
    const done = await this.db.tenant(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`invoice-pay:${job.p.invoiceId}`}))`;
      const claimed = await tx.whatsAppPayment.updateMany({ where: { id, status: { not: 'paid' } }, data: { status: 'paid', paidAt: found.at ?? new Date(), gatewayRef: found.id, nextCheckAt: null, problem: null } });
      if (!claimed.count || (await tx.payment.findFirst({ where: { source: 'gateway', reference: found.id }, select: { id: true } }))) return null;
      const inv = await tx.invoice.findUniqueOrThrow({ where: { id: job.p.invoiceId } });
      const pay = await recordInvoicePayment(tx, inv, { amountPaise: job.p.amountPaise, mode: 'online', reference: found.id, receivedAt: found.at ?? new Date(), userId: null, source: 'gateway' });
      const lead = inv.leadId ? await tx.lead.findUnique({ where: { id: inv.leadId }, select: { ownerId: true } }) : null;
      const odd = inv.status !== 'issued' ? ' The invoice was cancelled; check this payment.' : job.p.amountPaise > inv.duePaise ? ' This is more than was due; check this payment.' : '';
      await notify(tx, [job.p.createdById, ...(lead?.ownerId ? [lead.ownerId] : [])], { type: 'assignment', title: `Payment received on invoice ${inv.number}`, body: `${rupees(job.p.amountPaise)} paid in WhatsApp.${odd}`, link: `/app/invoices/${inv.id}` });
      await this.db.audit(tx, { workspaceId: inv.workspaceId, entity: 'payment', entityId: pay.id, action: 'payment.gateway_received', newValue: { invoice: inv.number, amountPaise: pay.amountPaise, reference: pay.reference, via: 'whatsapp' } });
      return { inv, conv: await tx.conversation.findUnique({ where: { id: job.p.conversationId } }) };
    });
    if (done?.conv) {
      live.publish(done.conv.tenantId, { type: 'message.updated', conversationId: done.conv.id });
      await this.orderStatus(done.conv, job.p.referenceId, 'processing', `We received ${rupees(job.p.amountPaise)} for invoice ${done.inv.number}. Thank you!`);
    }
    return 'paid';
  }

  /** Changes what the customer's payment screen says. Nice to have: a failure is only noted. */
  async orderStatus(conv: Chat, referenceId: string, status: 'processing' | 'canceled', text: string) {
    await this.wa.sendInteractive(conv.tenantId, conv, null, { type: 'payment', body: text, interactive: { type: 'order_status', body: { text }, action: { name: 'review_order', parameters: { reference_id: referenceId, order: { status } } } } })
      .catch((e) => this.log.warn(e instanceof Error ? e.message : String(e)));
  }

  /** Asks about open requests, in case Meta's message never came: after 10 minutes, then every hour until they end. */
  async run(force: boolean) {
    const now = new Date();
    const due = await this.db.tenant(async (tx) => {
      const rows = await tx.whatsAppPayment.findMany({ where: { nextCheckAt: force ? { not: null } : { lte: now } }, orderBy: { nextCheckAt: 'asc' }, take: 20 });
      // Set forward first, so that an answer that never comes does not make UBOS ask every minute.
      if (rows.length) await tx.whatsAppPayment.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { nextCheckAt: new Date(now.getTime() + HOUR) } });
      return rows;
    });
    for (const p of due) {
      const status = await this.check(p.id);
      // One hour more than the request itself, for a payment made in the last minute.
      if (status !== 'paid' && p.expiresAt.getTime() + HOUR < now.getTime()) await this.db.tenant((tx) => tx.whatsAppPayment.updateMany({ where: { id: p.id, status: { not: 'paid' } }, data: { nextCheckAt: null, ...(p.status === 'pending' ? { status: 'expired' } : {}) } }));
    }
    return due.length;
  }
}

export const firstCheck = () => new Date(Date.now() + 10 * MINUTE);
