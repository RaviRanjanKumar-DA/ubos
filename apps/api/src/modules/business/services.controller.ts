import type { Response } from 'express';
import { z } from 'zod';
import type { Prisma, Tx } from '@ubos/database';
import { customerMayCancel, partnerShownBefore, serviceAmounts, serviceOpen } from '@ubos/shared';
import { randomToken } from '../../auth/crypto';
import { Mailer } from '../../auth/mailer';
import { auth, ctx, tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { parse } from '../../common/errors';
import { rateLimit } from '../../common/rate-limit';
import { BadRequestException, ConflictException, NotFoundException } from '../../http/exceptions';
import { controller, param } from '../../http/router';
import { appBase } from '../../common/addresses';
import { openPayLink } from '../../platform/checkout';
import { activeGateway } from '../../platform/gateways';
import { GST_PCT } from '../billing.controller';
import { mailPartner, paperFile, thread, type ServiceRow } from './service-core';
import { sendPaper } from './papers';

const Mobile = z.string().trim().regex(/^\+?[0-9 ]{10,16}$/, 'Enter a valid mobile number');
const Ids = z.array(z.string().uuid()).max(30);
const Order = z.object({
  offerId: z.string().uuid(),
  /** The prices the customer saw: an offer changed meanwhile is never ordered at another price. */
  feePaise: z.number().int(), payUbosPaise: z.number().int(),
  contactName: z.string().trim().min(2).max(120), contactMobile: Mobile, note: z.string().trim().max(1000).optional(),
  documentIds: Ids.default([]),
  agree: z.literal(true, 'Please agree to share these details with the partner'),
}).strict();
const Say = z.object({ body: z.string().trim().min(1).max(2000) }).strict();
const Share = z.object({ documentIds: Ids.min(1) }).strict();
const Cancel = z.object({ reason: z.string().trim().max(300).optional() }).strict();
const MAX_OPEN = 20;

/**
 * Work ordered from a partner (8.7), on Start a business. The customer pays the partner's fee to the partner and UBOS's
 * service charge to UBOS. Partners and offers are platform data; the order itself belongs to the organization.
 */
export class ServicesController {
  constructor(private db: DbService, private mailer: Mailer) {}

  private async liveOffers(where: Prisma.SetupOfferWhereInput = {}) {
    const rows = await this.db.platform.setupOffer.findMany({ where: { isActive: true, ...where }, orderBy: [{ stepKey: 'asc' }, { feePaise: 'asc' }], take: 200 });
    const partners = new Map((await this.db.platform.setupPartner.findMany({ where: { id: { in: rows.map((o) => o.partnerId) }, status: 'active' } })).map((p) => [p.id, p]));
    return rows.flatMap((o) => { const p = partners.get(o.partnerId); return p ? [{ o, p, money: serviceAmounts({ ...o, kind: p.kind, commissionPct: p.commissionPct }, GST_PCT) }] : []; });
  }

  async offers() {
    const [live, gateway] = await Promise.all([this.liveOffers(), activeGateway(this.db.platform)]);
    const offers = live.map(({ o, p, money }) => ({
      id: o.id, stepKey: o.stepKey, title: o.title, details: o.details, papers: o.papers, days: o.days, partnerKind: p.kind, partner: partnerShownBefore(p.kind, p.name), city: p.city,
      feePaise: money.feePaise, chargePaise: money.chargePaise, gstPaise: money.gstPaise, payUbosPaise: money.payUbosPaise,
    }));
    return { onlinePay: !!gateway, offers };
  }

  async list() {
    const rows = await this.db.tenant((tx) => tx.serviceRequest.findMany({ orderBy: { createdAt: 'desc' }, take: 200 }));
    return rows.map((r) => this.view(r));
  }

  private view(r: ServiceRow) {
    return {
      id: r.id, number: r.number, stepKey: r.stepKey, title: r.title, status: r.status, partner: r.partnerName, partnerKind: r.partnerKind, feePaise: r.feePaise, payUbosPaise: r.chargePaise + r.gstPaise,
      createdAt: r.createdAt, doneAt: r.doneAt, reference: r.reference, closedNote: r.closedNote, feePaid: !!r.feePaidAt, refunded: !!r.refundedAt, orderId: r.orderId, mayCancel: customerMayCancel(r.status),
    };
  }

  private async row(tx: Tx, id: string) {
    const r = await tx.serviceRequest.findUnique({ where: { id } });
    if (!r) throw new NotFoundException({ code: 'REQUEST_NOT_FOUND', message: 'Order not found' });
    return r;
  }

  async one(id: string) {
    const out = await this.db.tenant(async (tx) => { const r = await this.row(tx, id); return { r, ...(await thread(tx, id)) }; });
    // How to reach and pay the partner: known only once the partner has taken the work.
    const p = out.r.startedAt ? await this.db.platform.setupPartner.findUnique({ where: { id: out.r.partnerId } }) : null;
    return {
      ...this.view(out.r), note: out.r.note, messages: out.messages, papers: out.papers,
      partnerContact: p ? { name: p.name, person: p.contactName, email: p.email, mobile: p.mobile, city: p.city, membershipNo: p.membershipNo, payTo: p.payTo } : null,
    };
  }

  private async share(tx: Tx, requestId: string, ids: string[]) {
    const docs = await tx.businessDocument.findMany({ where: { id: { in: ids } }, select: { id: true, title: true } });
    if (docs.length !== new Set(ids).size) throw new BadRequestException({ code: 'DOCUMENT_NOT_FOUND', message: 'One of the papers was not found' });
    await tx.servicePaper.createMany({ data: docs.map((d) => ({ tenantId: tenantId(), requestId, by: 'customer', title: d.title, documentId: d.id })), skipDuplicates: true });
    return docs.map((d) => d.title);
  }

  async order(body: unknown) {
    rateLimit(`service-order:${tenantId()}`, 10);
    const input = parse(Order, body);
    const [hit] = await this.liveOffers({ id: input.offerId });
    if (!hit) throw new NotFoundException({ code: 'OFFER_NOT_FOUND', message: 'This service is not available any more' });
    const { o, p, money } = hit;
    if (money.feePaise !== input.feePaise || money.payUbosPaise !== input.payUbosPaise) throw new ConflictException({ code: 'PRICE_CHANGED', message: 'The price has changed. Please check it again.' });
    return this.db.tenant(async (tx) => {
      if ((await tx.serviceRequest.count({ where: { status: { in: ['awaiting_payment', 'new', 'working', 'needs_papers'] } } })) >= MAX_OPEN) throw new BadRequestException({ code: 'TOO_MANY', message: `At most ${MAX_OPEN} orders can be open` });
      const me = await tx.user.findUniqueOrThrow({ where: { id: auth().userId }, select: { email: true } });
      const now = new Date();
      const ym = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
      const tail = () => randomToken(6).toUpperCase().replace(/[^A-Z0-9]/g, 'X').slice(0, 6);
      const bill = money.payUbosPaise > 0 ? await tx.tenantOrder.create({
        data: {
          tenantId: tenantId(), number: `UB-${ym}-${tail()}`, cycle: 'one_time', purpose: 'service', createdById: auth().userId,
          items: [{ productCode: 'partner_service', name: `Service charge: ${o.title}`, kind: 'service', planCode: null, quantity: 1, unitPaise: money.chargePaise, amountPaise: money.chargePaise }],
          subtotalPaise: money.chargePaise, gstPaise: money.gstPaise, totalPaise: money.payUbosPaise,
        },
      }) : null;
      const r = await tx.serviceRequest.create({
        data: {
          tenantId: tenantId(), number: `SR-${ym}-${tail()}`, offerId: o.id, partnerId: p.id, partnerKind: p.kind, partnerName: p.name, stepKey: o.stepKey, title: o.title,
          feePaise: money.feePaise, chargePaise: money.chargePaise, gstPaise: money.gstPaise, commissionPaise: money.commissionPaise, orderId: bill?.id ?? null,
          status: bill ? 'awaiting_payment' : 'new', contactName: input.contactName, contactMobile: input.contactMobile, contactEmail: me.email, note: input.note || null, createdById: auth().userId,
        },
      });
      const shared = input.documentIds.length ? await this.share(tx, r.id, input.documentIds) : [];
      await this.db.audit(tx, { entity: 'service_request', entityId: r.id, action: 'business.service_ordered', newValue: { number: r.number, title: r.title, partner: r.partnerName, feePaise: r.feePaise, payUbosPaise: money.payUbosPaise, shared } });
      return { id: r.id, number: r.number, status: r.status, payUbosPaise: money.payUbosPaise };
    });
  }

  /** Opens the gateway's page for the service charge (no billing permission needed: it can only pay this order). */
  async pay(id: string) {
    const r = await this.db.tenant((tx) => this.row(tx, id));
    if (r.status !== 'awaiting_payment' || !r.orderId) throw new ConflictException({ code: 'NOTHING_TO_PAY', message: 'This order has nothing to pay to UBOS' });
    const o = await this.db.platform.tenantOrder.findFirstOrThrow({ where: { id: r.orderId, tenantId: tenantId() } });
    const link = await openPayLink(this.db.platform, o, { name: r.contactName, email: r.contactEmail, phone: r.contactMobile }, `${appBase()}/app/business-setup`);
    await this.db.tenant((tx) => this.db.audit(tx, { entity: 'service_request', entityId: id, action: 'business.service_pay_opened', newValue: { number: r.number, gateway: link.gateway } }));
    return { url: link.url };
  }

  async cancel(id: string, body: unknown) {
    const { reason } = parse(Cancel, body ?? {});
    const r = await this.db.tenant(async (tx) => {
      const before = await this.row(tx, id);
      const n = customerMayCancel(before.status) ? await tx.serviceRequest.updateMany({ where: { id, status: before.status }, data: { status: 'cancelled', closedAt: new Date(), closedNote: reason || null } }) : { count: 0 };
      if (!n.count) throw new ConflictException({ code: 'CANNOT_CANCEL', message: 'The partner has started. Write to the partner instead.' });
      if (before.orderId) await tx.tenantOrder.updateMany({ where: { id: before.orderId, status: 'pending' }, data: { status: 'cancelled' } });
      await this.db.audit(tx, { entity: 'service_request', entityId: id, action: 'business.service_cancelled', oldValue: { status: before.status }, newValue: { status: 'cancelled', reason: reason || null } });
      return before;
    });
    await mailPartner(this.db, this.mailer, r, ctx().tenant!.name, 'the customer cancelled this work');
    return { ok: true };
  }

  private async openRow(tx: Tx, id: string) {
    const r = await this.row(tx, id);
    if (!serviceOpen(r.status) && r.status !== 'awaiting_payment') throw new ConflictException({ code: 'REQUEST_CLOSED', message: 'This order is closed' });
    return r;
  }

  async say(id: string, body: unknown) {
    const input = parse(Say, body);
    rateLimit(`service-say:${tenantId()}`, 20);
    const r = await this.db.tenant(async (tx) => {
      const x = await this.openRow(tx, id);
      await tx.serviceMessage.create({ data: { tenantId: tenantId(), requestId: id, by: 'customer', author: auth().name, body: input.body } });
      return x;
    });
    await mailPartner(this.db, this.mailer, r, ctx().tenant!.name, 'new message from the customer');
    return { ok: true };
  }

  async sharePapers(id: string, body: unknown) {
    const { documentIds } = parse(Share, body);
    const r = await this.db.tenant(async (tx) => {
      const x = await this.openRow(tx, id);
      const shared = await this.share(tx, id, documentIds);
      await this.db.audit(tx, { entity: 'service_request', entityId: id, action: 'business.service_papers_shared', newValue: { number: x.number, partner: x.partnerName, shared } });
      return x;
    });
    await mailPartner(this.db, this.mailer, r, ctx().tenant!.name, 'the customer shared papers');
    return { ok: true };
  }

  unshare(id: string, paperId: string) {
    return this.db.tenant(async (tx) => {
      const r = await this.row(tx, id);
      const p = await tx.servicePaper.findFirst({ where: { id: paperId, requestId: id, by: 'customer' } });
      if (!p) throw new NotFoundException({ code: 'PAPER_NOT_FOUND', message: 'Paper not found' });
      await tx.servicePaper.delete({ where: { id: p.id } });
      await this.db.audit(tx, { entity: 'service_request', entityId: id, action: 'business.service_paper_unshared', newValue: { number: r.number, title: p.title } });
      return { ok: true };
    });
  }

  async file(id: string, paperId: string, res: Response) {
    const f = await this.db.tenant(async (tx) => {
      const x = await paperFile(tx, id, paperId);
      if (!x) throw new NotFoundException({ code: 'PAPER_NOT_FOUND', message: 'Paper not found' });
      await this.db.audit(tx, { entity: 'service_request', entityId: id, action: 'business.service_paper_opened', newValue: { title: x.paper.title } });
      return x.file;
    });
    return sendPaper(res, f);
  }

  /** Puts the partner's file (a certificate, say) in the locker. The locker and the order then share one stored file. */
  save(id: string, paperId: string) {
    return this.db.tenant(async (tx) => {
      const p = await tx.servicePaper.findFirst({ where: { id: paperId, requestId: id, by: 'partner', savedAt: null, fileKey: { not: null } } });
      if (!p) throw new NotFoundException({ code: 'PAPER_NOT_FOUND', message: 'This paper is already in your papers' });
      const d = await tx.businessDocument.create({ data: { tenantId: tenantId(), docType: 'other', title: p.title, fileKey: p.fileKey!, fileName: p.fileName!, mimeType: p.mimeType!, sizeBytes: p.sizeBytes!, sha256: p.sha256!, uploadedById: auth().userId } });
      // From now on the paper points to the locker, so removing or replacing it there never leaves a broken copy here.
      await tx.servicePaper.update({ where: { id: p.id }, data: { savedAt: new Date(), documentId: d.id, fileKey: null } });
      await this.db.audit(tx, { entity: 'business_document', entityId: d.id, action: 'business.document_added', newValue: { title: d.title, fileName: d.fileName, sha256: d.sha256, from: 'partner' } });
      return { id: d.id };
    });
  }

  feePaid(id: string) {
    return this.db.tenant(async (tx) => {
      const r = await this.row(tx, id);
      if (!r.startedAt || r.feePaidAt) throw new ConflictException({ code: 'NOT_NOW', message: r.feePaidAt ? 'The fee is already marked as paid' : 'The partner has not taken the work yet' });
      await tx.serviceRequest.update({ where: { id }, data: { feePaidAt: new Date(), feePaidBy: 'customer' } });
      await this.db.audit(tx, { entity: 'service_request', entityId: id, action: 'business.service_fee_paid', newValue: { number: r.number, feePaise: r.feePaise } });
      return { ok: true };
    });
  }
}

/** Routes of ServicesController (Express). Seeing needs business.view, everything else business.manage, organization-wide. */
export const ServicesRoutes = controller({ prefix: 'api/v1/business/services', create: (get) => new ServicesController(get(DbService), get(Mailer)) }, (r, c) => {
  const see = { perm: 'business.view', minScope: 'ORGANIZATION' } as const;
  const edit = { perm: 'business.manage', minScope: 'ORGANIZATION', status: 200 } as const;
  r.get('offers', see, () => c.offers());
  r.get('', see, () => c.list());
  r.post('', { ...edit, status: 201 }, (req) => c.order(req.body));
  r.get(':id', see, (req) => c.one(param(req, 'id')));
  r.post(':id/pay', edit, (req) => c.pay(param(req, 'id')));
  r.post(':id/cancel', edit, (req) => c.cancel(param(req, 'id'), req.body));
  r.post(':id/messages', edit, (req) => c.say(param(req, 'id'), req.body));
  r.post(':id/papers', edit, (req) => c.sharePapers(param(req, 'id'), req.body));
  r.delete(':id/papers/:paper', edit, (req) => c.unshare(param(req, 'id'), param(req, 'paper')));
  r.get(':id/papers/:paper/file', see, (req, res) => c.file(param(req, 'id'), param(req, 'paper'), res));
  r.post(':id/papers/:paper/save', edit, (req) => c.save(param(req, 'id'), param(req, 'paper')));
  r.post(':id/fee-paid', edit, (req) => c.feePaid(param(req, 'id')));
});
