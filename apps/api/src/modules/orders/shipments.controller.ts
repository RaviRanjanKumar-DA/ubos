import { randomBytes } from 'crypto';
import { z } from 'zod';
import { BASE_CURRENCY, courierPhone, GST_STATES, parcelValue, pinIn, safeTrackingUrl, SHIPMENT_PROBLEMS, trackAgainHours, type ParcelBox } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { Mailer } from '../../auth/mailer';
import { auth, tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { parse } from '../../common/errors';
import { scopeFilter } from '../../common/scope';
import { BadRequestException, ConflictException, NotFoundException } from '../../http/exceptions';
import { controller, param, query } from '../../http/router';
import { applyTracking, courierAccount, freeDispatch, trackingPage, type Shipment } from './shipment-core';
import { storeParcel } from '../store/store-core';
import { CourierError, type Receiver, type Shiprocket } from './shiprocket';

const VIEW = 'crm.order.view', DISPATCH = 'crm.order.dispatch';
const Id = z.string().uuid(), Pin = z.string().regex(/^[1-9]\d{5}$/, 'A PIN code has 6 digits');
const Box = z.object({ weightG: z.number().int().min(10).max(500_000), lengthCm: z.number().int().min(1).max(500), breadthCm: z.number().int().min(1).max(500), heightCm: z.number().int().min(1).max(500) }).strict();
const Prices = z.object({ dispatchId: Id, fromPincode: Pin, pincode: Pin, box: Box, cod: z.boolean().default(false) }).strict();
const Book = z.object({
  dispatchId: Id, pickup: z.string().trim().min(1).max(100), courierId: z.number().int().positive(), ratePaise: z.number().int().min(0).max(10_000_000).nullable().default(null), cod: z.boolean().default(false), tell: z.boolean().default(false), box: Box,
  to: z.object({
    name: z.string().trim().min(2).max(80), phone: z.string().trim().max(20).transform((v, c) => { const p = courierPhone(v); if (!p) c.addIssue({ code: 'custom', message: 'The courier needs an Indian mobile number' }); return p ?? ''; }),
    email: z.string().trim().toLowerCase().email().max(200).nullable().default(null), address: z.string().trim().min(10, 'Write the full address').max(180), city: z.string().trim().min(2).max(50), state: z.string().refine((s) => Object.values(GST_STATES).includes(s), 'Choose the state'), pincode: Pin,
  }).strict(),
}).strict();
const ListQ = z.object({ view: z.enum(['open', 'problem', 'delivered', 'all']).default('open'), q: z.string().trim().max(60).default('') }).strict();
const BUSY_MS = 120_000;

/**
 * Courier booking and tracking (8.24) with the organization's own Shiprocket account: compare prices, book the parcel of
 * a dispatch, print the label, follow it. No database transaction is open while Shiprocket is asked; every step it
 * confirms is saved at once, so a booking that breaks off can be taken up again without paying twice.
 */
export class ShipmentsController {
  constructor(private db: DbService, private mailer: Mailer) {}

  private async dispatch(tx: Tx, id: string) {
    const d = await tx.dispatch.findFirst({ where: { id, order: { lead: await scopeFilter(tx, DISPATCH as never) } }, include: { order: { include: { items: true, lead: { select: { customer: true } } } } } });
    if (!d) throw new NotFoundException({ code: 'DISPATCH_NOT_FOUND', message: 'Dispatch not found' });
    const lines = (d.items as { itemId: string; qty: number }[]).flatMap((t) => { const i = d.order.items.find((x) => x.id === t.itemId); return i && t.qty > 0 ? [{ name: i.name, sku: (i.packageId ?? i.id).slice(0, 36), qty: t.qty, pricePaise: i.pricePaise, gstRate: Number(i.gstRate) }] : []; });
    const store = await storeParcel(tx, d);
    return { d, o: d.order, customer: d.order.lead.customer, lines, store, valuePaise: store?.valuePaise ?? parcelValue(lines) };
  }
  private async own(tx: Tx, id: string, perm = DISPATCH) {
    const s = Id.safeParse(id).success ? await tx.shipment.findFirst({ where: { id, dispatch: { order: { lead: await scopeFilter(tx, perm as never) } } } }) : null;
    if (!s) throw new NotFoundException({ code: 'SHIPMENT_NOT_FOUND', message: 'Courier booking not found' });
    return s;
  }
  private async account(tx: Tx) {
    const a = await courierAccount(tx);
    if (!a) throw new BadRequestException({ code: 'COURIER_OFF', message: 'Connect your Shiprocket account under Integrations first' });
    return a;
  }
  /** What the courier refuses is told in its own words. */
  private async ask<T>(job: () => Promise<T>): Promise<T> {
    try { return await job(); } catch (e) { if (e instanceof CourierError) throw new BadRequestException({ code: 'COURIER_REFUSED', message: e.message }); throw e; }
  }
  /** One person at a time works on a booking. */
  private async claim(tx: Tx, id: string) {
    const now = new Date();
    if (!(await tx.shipment.updateMany({ where: { id, OR: [{ busyUntil: null }, { busyUntil: { lt: now } }] }, data: { busyUntil: new Date(now.getTime() + BUSY_MS) } })).count) throw new ConflictException({ code: 'BUSY', message: 'Somebody is working on this booking right now. Try again in two minutes.' });
  }
  private save(id: string, data: Prisma.ShipmentUpdateInput) { return this.db.tenant((tx) => tx.shipment.update({ where: { id }, data })); }

  list(q: unknown) {
    const f = parse(ListQ, q), workspaceId = auth().workspaceId;
    return this.db.tenant(async (tx) => {
      const mine: Prisma.ShipmentWhereInput = { ...(workspaceId ? { workspaceId } : {}), dispatch: { order: { lead: await scopeFilter(tx, VIEW as never) } } };
      const views = { open: { status: { in: ['new', 'booked', 'moving', 'out', 'failed', 'returning'] } }, problem: { status: { in: SHIPMENT_PROBLEMS as string[] } }, delivered: { status: 'delivered' }, all: {} } satisfies Record<string, Prisma.ShipmentWhereInput>;
      const has = { contains: f.q, mode: 'insensitive' as const };
      const rows = await tx.shipment.findMany({ where: { AND: [mine, views[f.view], f.q ? { OR: [{ awb: has }, { courier: has }, { dispatch: { number: has } }, { dispatch: { order: { number: has } } }, { dispatch: { order: { lead: { customer: { name: has } } } } }] } : {}] }, orderBy: { createdAt: 'desc' }, take: 200, include: { dispatch: { select: { number: true, status: true, order: { select: { id: true, number: true, lead: { select: { customer: { select: { name: true } } } } } } } } } });
      const [cod, spent] = await Promise.all([
        tx.shipment.aggregate({ where: { AND: [mine, { isCod: true, status: { in: ['booked', 'moving', 'out', 'failed'] } }] }, _sum: { valuePaise: true } }),
        tx.shipment.aggregate({ where: { AND: [mine, { awb: { not: null }, status: { not: 'cancelled' }, createdAt: { gte: new Date(Date.now() - 30 * 86_400_000) } }] }, _sum: { ratePaise: true }, _count: true }),
      ]);
      return {
        connected: !!(await courierAccount(tx)), problems: await tx.shipment.count({ where: { AND: [mine, views.problem] } }), codPaise: cod._sum.valuePaise ?? 0, spentPaise: spent._sum.ratePaise ?? 0, booked: spent._count,
        rows: rows.map((s) => ({ ...this.view(s), dispatch: s.dispatch.number, dispatchStatus: s.dispatch.status, order: { id: s.dispatch.order.id, number: s.dispatch.order.number }, customer: s.dispatch.order.lead.customer.name })),
      };
    });
  }

  private view(s: Shipment) {
    const to = s.to as Partial<Receiver>;
    return { id: s.id, dispatchId: s.dispatchId, status: s.status, statusText: s.statusText, awb: s.awb, courier: s.courier, ratePaise: s.ratePaise, valuePaise: s.valuePaise, isCod: s.isCod, pickupAsked: s.pickupAsked, expectedOn: s.expectedOn, city: to.city ?? null, steps: s.steps, error: s.error, createdAt: s.createdAt, checkedAt: s.checkedAt, deliveredAt: s.deliveredAt, link: s.awb ? trackingPage(s.awb) : null };
  }

  /** The bookings of one order, newest first. */
  forOrder(orderId: string) {
    return this.db.tenant(async (tx) => (Id.safeParse(orderId).success ? await tx.shipment.findMany({ where: { dispatch: { orderId, order: { lead: await scopeFilter(tx, VIEW as never) } } }, orderBy: { createdAt: 'desc' }, take: 100 }) : []).map((s) => this.view(s)));
  }

  /** What the form starts with: the customer's address, the last box used and the pickup addresses at Shiprocket. */
  async start(dispatchId: string) {
    const { account, ...form } = await this.db.tenant(async (tx) => {
      const { d, o, customer: c, valuePaise, store } = await this.dispatch(tx, parse(Id, dispatchId));
      const last = await tx.shipment.findFirst({ where: { workspaceId: o.workspaceId }, orderBy: { createdAt: 'desc' }, select: { box: true, pickup: true } }), open = await tx.shipment.findFirst({ where: { dispatchId: d.id, status: 'new' } });
      const address = o.shipTo ?? c.billingAddress ?? '';
      const to: Receiver = open ? (open.to as unknown as Receiver) : store?.to ? store.to : { name: c.name, phone: courierPhone(c.mobile) ?? '', email: c.email, address: address.replace(/\s+/g, ' ').slice(0, 180), city: c.city ?? '', state: GST_STATES[c.stateCode ?? ''] ?? '', pincode: pinIn(address) };
      return { account: await courierAccount(tx), number: d.number, valuePaise, foreign: o.currency !== BASE_CURRENCY, to, cod: open?.isCod ?? store?.cod ?? false, box: ((open ?? last)?.box ?? null) as ParcelBox | null, pickup: (open ?? last)?.pickup ?? null };
    });
    const base = { ...form, states: Object.values(GST_STATES), connected: !!account, pickups: [] as Awaited<ReturnType<Shiprocket['pickups']>>, problem: null as string | null };
    if (!account) return base;
    try { return { ...base, pickups: await account.pickups() }; } catch (e) { if (e instanceof CourierError) return { ...base, problem: e.message }; throw e; }
  }

  async prices(body: unknown) {
    const p = parse(Prices, body);
    const { account, valuePaise } = await this.db.tenant(async (tx) => ({ valuePaise: (await this.dispatch(tx, p.dispatchId)).valuePaise, account: await this.account(tx) }));
    return this.ask(() => account.rates({ from: p.fromPincode, to: p.pincode, box: p.box, cod: p.cod, valuePaise }));
  }

  async book(body: unknown) {
    const p = parse(Book, body);
    if (p.tell && !p.to.email) throw new BadRequestException({ code: 'EMAIL_REQUIRED', message: 'Write the customer\'s email, or do not send the tracking link' });
    const job = await this.db.tenant(async (tx) => {
      const { d, o, lines, valuePaise } = await this.dispatch(tx, p.dispatchId), account = await this.account(tx);
      if (d.status !== 'shipped') throw new BadRequestException({ code: 'NOT_SHIPPED', message: 'This dispatch has already ended' });
      if (o.currency !== BASE_CURRENCY) throw new BadRequestException({ code: 'INR_ONLY', message: 'Only orders in rupees can be booked, for delivery inside India' });
      if (!lines.length || valuePaise < 100) throw new BadRequestException({ code: 'NO_VALUE', message: 'The goods need a value of at least ₹1' });
      const live = await tx.shipment.findFirst({ where: { dispatchId: d.id, status: { not: 'cancelled' } } });
      if (live && live.status !== 'new') throw new ConflictException({ code: 'ALREADY_BOOKED', message: 'A courier is already booked for this dispatch' });
      const data = { reference: `${d.number}-${randomBytes(3).toString('hex').toUpperCase()}`, to: p.to, box: p.box, valuePaise, isCod: p.cod, pickup: p.pickup, ratePaise: p.ratePaise, error: null };
      if (live) { await this.claim(tx, live.id); await tx.shipment.update({ where: { id: live.id }, data }); }
      const s = live ?? (await tx.shipment.create({ data: { ...data, tenantId: tenantId(), workspaceId: o.workspaceId, dispatchId: d.id, createdById: auth().userId, busyUntil: new Date(Date.now() + BUSY_MS) } }));
      return { id: s.id, old: live?.providerOrder ?? null, reference: data.reference, account, lines, valuePaise, d, o };
    }).catch((e) => { if ((e as { code?: string }).code === 'P2002') throw new ConflictException({ code: 'BUSY', message: 'Somebody is booking this dispatch right now' }); throw e; });
    try {
      // An unfinished try may already hold a tracking number that costs money, so it is given back first.
      if (job.old) { await job.account.cancel(job.old); await this.save(job.id, { providerOrder: null, providerId: null }); }
      const made = await job.account.createOrder({ reference: job.reference, pickup: p.pickup, to: p.to, box: p.box, cod: p.cod, valuePaise: job.valuePaise, lines: job.lines.map((l) => ({ name: l.name, sku: l.sku, qty: l.qty, gstRate: l.gstRate, unitPaise: Math.round(l.pricePaise * (1 + l.gstRate / 100)) })) });
      await this.save(job.id, { providerOrder: made.orderId, providerId: made.shipmentId });
      const got = await job.account.assign(made.shipmentId, p.courierId);
      await this.db.tenant(async (tx) => {
        await tx.shipment.update({ where: { id: job.id }, data: { ...got, status: 'booked', nextCheckAt: new Date(Date.now() + trackAgainHours('booked') * 3_600_000) } });
        await tx.dispatch.update({ where: { id: job.d.id }, data: { carrier: got.courier, trackingNo: got.awb, trackingUrl: trackingPage(got.awb) } });
        await this.db.audit(tx, { workspaceId: job.o.workspaceId, entity: 'shipment', entityId: job.id, action: 'courier.booked', newValue: { dispatch: job.d.number, courier: got.courier, awb: got.awb, cod: p.cod, valuePaise: job.valuePaise } });
      });
      // The parcel is booked from here on; what goes wrong now is only told.
      let problem: string | null = null;
      try { await job.account.askPickup(made.shipmentId); await this.save(job.id, { pickupAsked: true, busyUntil: null }); } catch (e) { if (!(e instanceof CourierError)) throw e; problem = e.message; await this.save(job.id, { error: e.message, busyUntil: null }); }
      if (p.tell) await this.mailer.send(p.to.email!, `Your parcel is on its way: ${job.o.number}`, [`Hello ${p.to.name},`, '', `Your order ${job.o.number} goes with ${got.courier}. Tracking number: ${got.awb}`, `Follow it here: ${trackingPage(got.awb)}`, ...(p.cod ? ['', `Please keep ₹${(job.valuePaise / 100).toLocaleString('en-IN')} ready. You pay when it arrives.`] : [])].join('\n')).catch(() => undefined);
      return { id: job.id, ...got, problem };
    } catch (e) {
      await this.save(job.id, { busyUntil: null, ...(e instanceof CourierError ? { error: e.message } : {}) }).catch(() => undefined);
      if (e instanceof CourierError) throw new BadRequestException({ code: 'COURIER_REFUSED', message: e.message });
      throw e;
    }
  }

  async pickup(id: string) {
    const { s, account } = await this.db.tenant(async (tx) => ({ s: await this.own(tx, id), account: await this.account(tx) }));
    if (s.status !== 'booked') throw new BadRequestException({ code: 'NOT_WAITING', message: 'This parcel is not waiting for a pickup' });
    await this.ask(() => account.askPickup(s.providerId!));
    await this.save(s.id, { pickupAsked: true, error: null });
    return { ok: true };
  }

  async label(id: string) {
    const { s, account } = await this.db.tenant(async (tx) => ({ s: await this.own(tx, id), account: await this.account(tx) }));
    if (!s.awb || s.status === 'cancelled') throw new BadRequestException({ code: 'NOT_BOOKED', message: 'There is no label yet' });
    const url = safeTrackingUrl(await this.ask(() => account.label(s.providerId!)));
    if (!url) throw new BadRequestException({ code: 'COURIER_REFUSED', message: 'Shiprocket gave no label' });
    return { url };
  }

  async refresh(id: string) {
    const { s, account } = await this.db.tenant(async (tx) => ({ s: await this.own(tx, id, VIEW), account: await this.account(tx) }));
    if (!s.awb) throw new BadRequestException({ code: 'NOT_BOOKED', message: 'This booking is not finished' });
    const t = await this.ask(() => account.track(s.awb!));
    return this.view(await this.db.tenant((tx) => applyTracking(this.db, tx, s.id, t)));
  }

  /** Before the courier has the parcel. Shiprocket pays the charge back into the wallet. */
  async cancel(id: string) {
    const { s, account } = await this.db.tenant(async (tx) => {
      const s = await this.own(tx, id), account = await this.account(tx);
      if (s.status !== 'new' && s.status !== 'booked') throw new BadRequestException({ code: 'TOO_LATE', message: 'The courier already has this parcel. Ask Shiprocket to send it back.' });
      await this.claim(tx, s.id);
      return { s, account };
    });
    try { if (s.providerOrder) await account.cancel(s.providerOrder); } catch (e) {
      await this.save(s.id, { busyUntil: null });
      if (e instanceof CourierError) throw new BadRequestException({ code: 'COURIER_REFUSED', message: e.message });
      throw e;
    }
    return this.db.tenant(async (tx) => {
      await tx.shipment.update({ where: { id: s.id }, data: { status: 'cancelled', busyUntil: null, nextCheckAt: null } });
      if (s.awb) await freeDispatch(tx, s);
      await this.db.audit(tx, { workspaceId: s.workspaceId, entity: 'shipment', entityId: s.id, action: 'courier.cancelled', newValue: { awb: s.awb } });
      return { ok: true };
    });
  }
}

export const ShipmentsRoutes = controller({ prefix: 'api/v1/shipments', feature: 'svc.courier', create: (get) => new ShipmentsController(get(DbService), get(Mailer)) }, (r, c) => {
  r.get('', { perm: VIEW }, (req) => c.list(query(req)));
  r.get('order/:id', { perm: VIEW }, (req) => c.forOrder(param(req, 'id')));
  r.get('start/:id', { perm: DISPATCH }, (req) => c.start(param(req, 'id')));
  r.post('prices', { perm: DISPATCH, status: 200 }, (req) => c.prices(req.body));
  r.post('', { perm: DISPATCH }, (req) => c.book(req.body));
  r.post(':id/pickup', { perm: DISPATCH, status: 200 }, (req) => c.pickup(param(req, 'id')));
  r.get(':id/label', { perm: DISPATCH }, (req) => c.label(param(req, 'id')));
  r.post(':id/refresh', { perm: VIEW, status: 200 }, (req) => c.refresh(param(req, 'id')));
  r.post(':id/cancel', { perm: DISPATCH, status: 200 }, (req) => c.cancel(param(req, 'id')));
});
