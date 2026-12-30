import { z } from 'zod';
import { appendAudit, type Prisma, type Tx } from '@ubos/database';
import { SERVICE_KEYS, SETUP_PARTNER, SETUP_PARTNER_KINDS, mayPayCommission } from '@ubos/shared';
import { Mailer } from '../auth/mailer';
import { ctx } from '../common/context';
import { DbService } from '../common/db.service';
import { parse } from '../common/errors';
import { BadRequestException, ConflictException, NotFoundException } from '../http/exceptions';
import { controller, param } from '../http/router';
import { webBase } from '../modules/connected/providers';
import { PlatformGuard } from './console-guard';

const keysOf = <T extends object>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
const text = (max: number) => z.string().trim().max(max).nullable().optional().transform((v) => v || null);
const rupees = z.number().int().min(0).max(100_000_000);
const Partner = z.object({
  kind: z.enum(keysOf(SETUP_PARTNER_KINDS)), name: z.string().trim().min(2).max(120), contactName: text(120), email: z.string().trim().toLowerCase().email().max(160),
  mobile: text(20), city: text(80), membershipNo: text(40), payTo: text(300), commissionPct: z.number().int().min(0).max(SETUP_PARTNER.maxCommissionPct), status: z.enum(['active', 'paused']),
}).strict().refine((p) => mayPayCommission(p.kind) || p.commissionPct === 0, { path: ['commissionPct'], message: 'A CA, CS or cost accountant may not pay commission. Keep it 0 and use the service charge.' });
const Offer = z.object({
  partnerId: z.string().uuid(), stepKey: z.enum(keysOf(SERVICE_KEYS)), title: z.string().trim().min(3).max(120), details: text(1000), papers: text(500),
  feePaise: rupees, chargePaise: rupees.refine((v) => v === 0 || v >= 100, 'At least ₹1, or 0'), days: z.number().int().min(1).max(365), isActive: z.boolean(),
}).strict();
const Ref = z.object({ ref: z.string().trim().min(2).max(100) }).strict();
const Why = z.object({ reason: z.string().trim().min(3).max(300) }).strict();

/** Platform Console (8.7): partners who do registrations, what they sell, the orders, and commission or refunds to settle. */
export class SetupPartnersAdminController {
  constructor(private db: DbService, private mailer: Mailer) {}

  private log(tx: Tx, entity: string, entityId: string, action: string, newValue: object, oldValue?: object) {
    return appendAudit(tx, { tenantId: null, actorType: 'platform_user', actorId: ctx().platformUserId, ip: ctx().ip, entity, entityId, action, newValue: newValue as never, oldValue: oldValue as never });
  }

  async list() {
    const [partners, offers] = await Promise.all([this.db.platform.setupPartner.findMany({ orderBy: { name: 'asc' }, take: 500 }), this.db.platform.setupOffer.findMany({ orderBy: [{ stepKey: 'asc' }, { title: 'asc' }], take: 1000 })]);
    return { partners, offers };
  }

  async savePartner(id: string | null, body: unknown) {
    const input = parse(Partner, body);
    const out = await this.db.platform.$transaction(async (tx) => {
      const before = id ? await tx.setupPartner.findUnique({ where: { id } }) : null;
      if (id && !before) throw new NotFoundException({ code: 'PARTNER_NOT_FOUND', message: 'Partner not found' });
      const same = await tx.setupPartner.findUnique({ where: { email: input.email } });
      if (same && same.id !== id) throw new ConflictException({ code: 'EMAIL_IN_USE', message: 'Another partner has this email' });
      const p = before ? await tx.setupPartner.update({ where: { id: before.id }, data: input }) : await tx.setupPartner.create({ data: input });
      // A changed email or a pause signs the partner out everywhere.
      if (before && (before.email !== p.email || p.status !== 'active')) await tx.setupPartnerSession.updateMany({ where: { partnerId: p.id, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.log(tx, 'setup_partner', p.id, before ? 'platform.setup_partner_changed' : 'platform.setup_partner_added', { ...input }, before ? { name: before.name, email: before.email, status: before.status, commissionPct: before.commissionPct } : undefined);
      return p;
    });
    if (!id) {
      await this.mailer.send(out.email, 'You are now a UBOS partner', `Hello ${out.contactName || out.name},\n\nWork from UBOS customers will come to your partner page:\n${webBase()}/service-partner\n\nSign in with this email address. We send a code each time, so there is no password.`).catch(() => undefined);
    }
    return { id: out.id };
  }

  saveOffer(id: string | null, body: unknown) {
    const input = parse(Offer, body);
    return this.db.platform.$transaction(async (tx) => {
      if (!(await tx.setupPartner.findUnique({ where: { id: input.partnerId } }))) throw new BadRequestException({ code: 'PARTNER_NOT_FOUND', message: 'Choose a partner' });
      const before = id ? await tx.setupOffer.findUnique({ where: { id } }) : null;
      if (id && !before) throw new NotFoundException({ code: 'OFFER_NOT_FOUND', message: 'Service not found' });
      const o = before ? await tx.setupOffer.update({ where: { id: before.id }, data: input }) : await tx.setupOffer.create({ data: input });
      await this.log(tx, 'setup_offer', o.id, before ? 'platform.setup_offer_changed' : 'platform.setup_offer_added', { ...input }, before ? { feePaise: before.feePaise, chargePaise: before.chargePaise, isActive: before.isActive } : undefined);
      return { id: o.id };
    });
  }

  /** Orders of every organization with the money still to settle. The papers and messages stay between customer and partner. */
  orders() { return this.views({}); }

  private async views(where: Prisma.ServiceRequestWhereInput) {
    const rows = await this.db.platform.serviceRequest.findMany({ where, orderBy: { createdAt: 'desc' }, take: 500 });
    const [tenants, bills] = await Promise.all([
      this.db.platform.tenant.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.tenantId))] } }, select: { id: true, name: true } }),
      this.db.platform.tenantOrder.findMany({ where: { id: { in: rows.map((r) => r.orderId).filter((x): x is string => !!x) } }, select: { id: true, status: true, number: true, invoiceId: true } }),
    ]);
    const name = new Map(tenants.map((t) => [t.id, t.name])), bill = new Map(bills.map((b) => [b.id, b]));
    return rows.map((r) => {
      const b = r.orderId ? bill.get(r.orderId) : undefined;
      const paid = b?.status === 'paid';
      return {
        id: r.id, number: r.number, title: r.title, status: r.status, customer: { id: r.tenantId, name: name.get(r.tenantId) ?? '' }, partner: r.partnerName, partnerKind: r.partnerKind, createdAt: r.createdAt, doneAt: r.doneAt, closedNote: r.closedNote,
        feePaise: r.feePaise, payUbosPaise: r.chargePaise + r.gstPaise, chargePaid: paid, invoiceId: b?.invoiceId ?? null, feePaidAt: r.feePaidAt, commissionPaise: r.commissionPaise, commissionPaidRef: r.commissionPaidRef, refundRef: r.refundRef,
        commissionDue: r.status === 'done' && !!r.feePaidAt && r.commissionPaise > 0 && !r.commissionPaidAt,
        refundDue: paid && (r.status === 'cancelled' || r.status === 'declined') && !r.refundedAt,
      };
    });
  }

  private act(id: string, fn: (tx: Tx, r: Awaited<ReturnType<SetupPartnersAdminController['views']>>[number]) => Promise<unknown>) {
    return this.db.platform.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`service-request:${id}`}))`;
      const [r] = await this.views({ id });
      if (!r) throw new NotFoundException({ code: 'REQUEST_NOT_FOUND', message: 'Order not found' });
      await fn(tx, r);
      return { ok: true };
    });
  }

  commission(id: string, body: unknown) {
    const { ref } = parse(Ref, body);
    return this.act(id, async (tx, r) => {
      if (!r.commissionDue) throw new ConflictException({ code: 'NOT_DUE', message: 'No commission is due on this order' });
      await tx.serviceRequest.update({ where: { id }, data: { commissionPaidAt: new Date(), commissionPaidRef: ref } });
      await this.log(tx, 'service_request', id, 'platform.setup_commission_received', { number: r.number, commissionPaise: r.commissionPaise, ref });
    });
  }

  refund(id: string, body: unknown) {
    const { ref } = parse(Ref, body);
    return this.act(id, async (tx, r) => {
      if (!r.refundDue) throw new ConflictException({ code: 'NOT_DUE', message: 'No refund is due on this order' });
      await tx.serviceRequest.update({ where: { id }, data: { refundedAt: new Date(), refundRef: ref } });
      await this.log(tx, 'service_request', id, 'platform.setup_charge_refunded', { number: r.number, payUbosPaise: r.payUbosPaise, ref });
      await appendAudit(tx, { tenantId: r.customer.id, actorType: 'platform_user', actorId: ctx().platformUserId, entity: 'service_request', entityId: id, action: 'business.service_refunded', newValue: { number: r.number, payUbosPaise: r.payUbosPaise, ref } });
    });
  }

  /** Stops work that is stuck, whatever its state; a paid service charge then shows as a refund to make. */
  cancel(id: string, body: unknown) {
    const { reason } = parse(Why, body);
    return this.act(id, async (tx, r) => {
      if (['done', 'cancelled', 'declined'].includes(r.status)) throw new ConflictException({ code: 'REQUEST_CLOSED', message: 'This order is already closed' });
      const n = await tx.serviceRequest.updateMany({ where: { id, status: r.status }, data: { status: 'cancelled', closedAt: new Date(), closedNote: reason } });
      if (!n.count) throw new ConflictException({ code: 'REQUEST_CLOSED', message: 'This order just changed. Please look again.' });
      const x = await tx.serviceRequest.findUniqueOrThrow({ where: { id } });
      if (x.orderId) await tx.tenantOrder.updateMany({ where: { id: x.orderId, status: 'pending' }, data: { status: 'cancelled' } });
      await tx.notification.create({ data: { tenantId: x.tenantId, userId: x.createdById, type: 'reminder', title: `${x.title} was cancelled by UBOS`, body: reason, link: '/app/business-setup?tab=orders' } });
      await this.log(tx, 'service_request', id, 'platform.setup_order_cancelled', { number: r.number, reason }, { status: r.status });
      await appendAudit(tx, { tenantId: x.tenantId, actorType: 'platform_user', actorId: ctx().platformUserId, entity: 'service_request', entityId: id, action: 'business.service_cancelled', oldValue: { status: r.status }, newValue: { status: 'cancelled', reason } });
    });
  }
}

/** Routes of SetupPartnersAdminController (Express). */
export const SetupPartnersAdminRoutes = controller({ prefix: 'platform/v1/setup-partners', guards: [PlatformGuard], create: (get) => new SetupPartnersAdminController(get(DbService), get(Mailer)) }, (r, c) => {
  r.get('', { console: 'partners.view' }, () => c.list());
  r.post('partners', { console: 'partners.manage' }, (req) => c.savePartner(null, req.body));
  r.put('partners/:id', { console: 'partners.manage' }, (req) => c.savePartner(param(req, 'id'), req.body));
  r.post('offers', { console: 'partners.manage' }, (req) => c.saveOffer(null, req.body));
  r.put('offers/:id', { console: 'partners.manage' }, (req) => c.saveOffer(param(req, 'id'), req.body));
  r.get('orders', { console: 'partners.view' }, () => c.orders());
  r.post('orders/:id/commission', { console: 'partners.manage', status: 200 }, (req) => c.commission(param(req, 'id'), req.body));
  r.post('orders/:id/refund', { console: 'partners.manage', status: 200 }, (req) => c.refund(param(req, 'id'), req.body));
  r.post('orders/:id/cancel', { console: 'partners.manage', status: 200 }, (req) => c.cancel(param(req, 'id'), req.body));
});
