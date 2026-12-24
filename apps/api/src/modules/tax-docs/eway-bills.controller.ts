import { z } from 'zod';
import { ewayFile, ewayLimitPaise, ewayValidTo, goodsOf, GST_STATES, PINCODE, TRANSPORT, validTransporter, VEHICLE, type TransportMode } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { auth, tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { parse } from '../../common/errors';
import { istDate } from '../../common/ist';
import { BadRequestException, ConflictException, NotFoundException } from '../../http/exceptions';
import { controller, param, query } from '../../http/router';
import { billDoc, ewayInput, exportsOf, MANAGE, placesOf, sellerOf, taxLines, today, WITH, type EwayDetails } from './tax-docs-core';

const Id = z.string().uuid();
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a day').refine((d) => !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d), 'Choose a day');
const Place = z.object({ name: z.string().trim().min(1).max(160), address: z.string().trim().min(3).max(200), place: z.string().trim().min(3).max(50), pincode: z.string().trim().regex(PINCODE, 'A PIN code has 6 digits'), stateCode: z.string().refine((s) => !!GST_STATES[s], 'Choose a state') }).strict();
const Text = (max: number) => z.string().trim().max(max).nullable().default(null).transform((v) => v || null);
const Code = (max: number) => z.string().max(max * 2).nullable().default(null).transform((v) => v?.replace(/[\s-]/g, '').toUpperCase() || null);
const Details = z.object({
  from: Place, to: Place, mode: z.enum(Object.keys(TRANSPORT) as [TransportMode, ...TransportMode[]]).default('1'), km: z.number().int().min(0).max(4000).default(0), oversized: z.boolean().default(false),
  vehicleNo: Code(15).refine((v) => !v || VEHICLE.test(v), 'Write the vehicle number like MH12AB1234'), transporterId: Code(15).refine((v) => !v || validTransporter(v), 'The transporter ID is a GSTIN or a 15-character TRANSIN'), transporterName: Text(100), transDocNo: Text(15), transDocDay: Day.nullable().default(null),
}).strict().superRefine((d, c) => {
  if (d.mode === '1' && !d.vehicleNo && !d.transporterId) c.addIssue({ code: 'custom', path: ['vehicleNo'], message: 'Give the vehicle number, or the transporter ID when the transporter fills it in' });
  if (d.mode !== '1' && !d.transDocNo) c.addIssue({ code: 'custom', path: ['transDocNo'], message: 'Give the number of the railway receipt, airway bill or bill of lading' });
});
const New = z.object({ invoiceId: Id, details: Details }).strict();
const Numbered = z.object({ number: z.string().transform((n) => n.replace(/\s/g, '')).refine((n) => /^\d{12}$/.test(n), 'An e-way bill number has 12 digits'), madeOn: Day, validTo: Day.nullable().default(null) }).strict();
const Reason = z.object({ reason: z.string().trim().min(3).max(300) }).strict();
const MONTH_MS = 30 * 86_400_000;
type Row = Prisma.EwayBillGetPayload<{ include: { invoice: { include: typeof WITH } } }>;

/** E-way bills (8.22): the details once, the file for the portal's free bulk upload, and the number and last day that come back. */
export class EwayBillsController {
  constructor(private db: DbService) {}

  private async invoice(tx: Tx, id: string) {
    const i = Id.safeParse(id).success ? await tx.invoice.findFirst({ where: { id, workspaceId: { in: await taxLines() }, status: 'issued' }, include: WITH }) : null;
    if (!i) throw new NotFoundException({ code: 'INVOICE_NOT_FOUND', message: 'Invoice not found, or it is not issued' });
    if (!sellerOf(i).gstin) throw new BadRequestException({ code: 'NO_GSTIN', message: 'This bill was made without a GSTIN of yours' });
    if (!goodsOf(i.items.map((x) => ({ hsn: x.hsnSac }))).length) throw new BadRequestException({ code: 'NO_GOODS', message: 'This bill has no goods with an HSN code. Services need no e-way bill.' });
    return i;
  }
  private async find(tx: Tx, id: string): Promise<Row> {
    const b = Id.safeParse(id).success ? await tx.ewayBill.findFirst({ where: { id, workspaceId: { in: await taxLines() } }, include: { invoice: { include: WITH } } }) : null;
    if (!b) throw new NotFoundException({ code: 'EWAY_NOT_FOUND', message: 'E-way bill not found' });
    return b;
  }

  /** Bills of the last 30 days with goods above the usual limit, and everything already prepared. */
  list() {
    return this.db.tenant(async (tx) => {
      const workspaceId = { in: await taxLines() };
      const [recent, rows] = await Promise.all([
        tx.invoice.findMany({ where: { workspaceId, status: 'issued', issuedAt: { gte: new Date(Date.now() - MONTH_MS) }, totalPaise: { gt: 50_000_00 }, ewayBills: { none: {} } }, orderBy: { issuedAt: 'desc' }, take: 1000, include: WITH }),
        tx.ewayBill.findMany({ where: { workspaceId }, orderBy: { createdAt: 'desc' }, take: 300, include: { invoice: { select: { number: true, customerName: true, totalPaise: true } } } }),
      ]);
      const waiting = recent.filter((i) => {
        const s = sellerOf(i), goods = goodsOf(i.items.map((x) => ({ hsn: x.hsnSac, totalPaise: x.totalPaise })));
        return s.gstin && goods.reduce((n, g) => n + g.totalPaise, 0) > ewayLimitPaise(s.stateCode, i.placeOfSupply);
      });
      return {
        today: today(), waiting: waiting.slice(0, 200).map((i) => ({ invoiceId: i.id, number: i.number, day: istDate(i.issuedAt!), name: i.customerName, totalPaise: i.totalPaise, pos: i.placeOfSupply })),
        rows: rows.map((b) => { const d = b.details as unknown as EwayDetails; return { id: b.id, invoiceId: b.invoiceId, invoice: b.invoice.number, name: b.invoice.customerName, totalPaise: b.invoice.totalPaise, status: b.status, number: b.number, madeOn: b.madeOn, validTo: b.validTo, cancelReason: b.cancelReason, to: d.to.place, km: d.km, vehicleNo: d.vehicleNo, suggestTo: d.km ? ewayValidTo(b.madeOn ?? today(), d.km, d.oversized) : null }; }),
      };
    });
  }

  /** What the form starts with: what was typed for this bill, or the addresses known for both sides. */
  start(q: unknown) {
    const { invoiceId } = parse(z.object({ invoiceId: Id }), q);
    return this.db.tenant(async (tx) => {
      const i = await this.invoice(tx, invoiceId), open = await tx.ewayBill.findFirst({ where: { invoiceId, status: { not: 'cancelled' } } });
      const doc = billDoc(i, await placesOf(tx, [sellerOf(i).gstin, i.customerGstin]), false), plain = ({ gstin: _g, ...p }: typeof doc.seller) => p;
      return { invoiceId, number: doc.number, id: open?.id ?? null, status: open?.status ?? null, details: open ? (open.details as unknown as EwayDetails) : { from: plain(doc.seller), to: plain(doc.buyer), mode: '1', km: 0, vehicleNo: null, oversized: false, transporterId: null, transporterName: null, transDocNo: null, transDocDay: null } };
    });
  }

  add(body: unknown) {
    const { invoiceId, details } = parse(New, body);
    return this.db.tenant(async (tx) => {
      const i = await this.invoice(tx, invoiceId);
      const b = await tx.ewayBill.create({ data: { tenantId: tenantId(), workspaceId: i.workspaceId, invoiceId, details: details as unknown as Prisma.InputJsonValue, createdById: auth().userId } });
      await this.db.audit(tx, { workspaceId: i.workspaceId, entity: 'eway_bill', entityId: b.id, action: 'eway_bill.prepared', newValue: { invoice: i.number, vehicleNo: details.vehicleNo, to: details.to.place } });
      return { id: b.id };
    }).catch((e) => { if ((e as { code?: string }).code === 'P2002') throw new ConflictException({ code: 'ALREADY_PREPARED', message: 'This bill already has its e-way bill papers' }); throw e; });
  }

  change(id: string, body: unknown) {
    const { details } = parse(z.object({ details: Details }).strict(), body);
    return this.db.tenant(async (tx) => {
      const b = await this.find(tx, id);
      if (!(await tx.ewayBill.updateMany({ where: { id, status: 'ready' }, data: { details: details as unknown as Prisma.InputJsonValue } })).count) throw new BadRequestException({ code: 'NOT_READY', message: 'It already has its number. Change the vehicle on the portal.' });
      await this.db.audit(tx, { workspaceId: b.workspaceId, entity: 'eway_bill', entityId: id, action: 'eway_bill.changed', newValue: { vehicleNo: details.vehicleNo, to: details.to.place } });
      return { ok: true };
    });
  }

  file(q: unknown) {
    const { ids } = parse(z.object({ ids: z.string().transform((s) => s.split(',')).pipe(z.array(Id).min(1).max(100)) }), q);
    return this.db.tenant(async (tx) => {
      const rows = await tx.ewayBill.findMany({ where: { id: { in: ids }, workspaceId: { in: await taxLines() }, status: 'ready' }, include: { invoice: { include: WITH } } });
      if (rows.length !== new Set(ids).size) throw new NotFoundException({ code: 'EWAY_NOT_FOUND', message: 'One of these already has its number, or is cancelled' });
      if (new Set(rows.map((r) => sellerOf(r.invoice).gstin)).size > 1) throw new BadRequestException({ code: 'TWO_GSTINS', message: 'Make a separate file for each of your GSTINs' });
      const bills = rows.map((r) => r.invoice), abroad = await exportsOf(tx, bills), places = await placesOf(tx, bills.flatMap((i) => [sellerOf(i).gstin, i.customerGstin]));
      return JSON.stringify(ewayFile(rows.map((r) => ewayInput(billDoc(r.invoice, places, abroad.has(r.invoiceId)), r.details as unknown as EwayDetails))));
    });
  }

  /** The number from the portal, or a new last day after it was extended there. */
  numbered(id: string, body: unknown) {
    const input = parse(Numbered, body);
    if (input.madeOn > today()) throw new BadRequestException({ code: 'FUTURE_DATE', message: 'The date cannot be in the future' });
    if (input.validTo && input.validTo < input.madeOn) throw new BadRequestException({ code: 'INVALID_RANGE', message: 'It cannot end before it was made' });
    return this.db.tenant(async (tx) => {
      const b = await this.find(tx, id);
      if (input.madeOn < istDate(b.invoice.issuedAt!)) throw new BadRequestException({ code: 'INVALID_RANGE', message: 'It cannot be older than the bill' });
      if (!(await tx.ewayBill.updateMany({ where: { id, status: { not: 'cancelled' } }, data: { ...input, status: 'active' } })).count) throw new BadRequestException({ code: 'CANCELLED', message: 'This e-way bill is cancelled' });
      await this.db.audit(tx, { workspaceId: b.workspaceId, entity: 'eway_bill', entityId: id, action: 'eway_bill.numbered', oldValue: { number: b.number, validTo: b.validTo }, newValue: input });
      return { ok: true };
    }).catch((e) => { if ((e as { code?: string }).code === 'P2002') throw new ConflictException({ code: 'NUMBER_TAKEN', message: 'This number is already on another bill' }); throw e; });
  }

  cancel(id: string, body: unknown) {
    const { reason } = parse(Reason, body);
    return this.db.tenant(async (tx) => {
      const b = await this.find(tx, id);
      if (!(await tx.ewayBill.updateMany({ where: { id, status: { not: 'cancelled' } }, data: { status: 'cancelled', cancelReason: reason } })).count) throw new BadRequestException({ code: 'CANCELLED', message: 'This e-way bill is already cancelled' });
      await this.db.audit(tx, { workspaceId: b.workspaceId, entity: 'eway_bill', entityId: id, action: 'eway_bill.cancelled', oldValue: { number: b.number }, newValue: { reason } });
      return { ok: true };
    });
  }
}

export const EwayBillsRoutes = controller({ prefix: 'api/v1/eway-bills', feature: 'svc.einvoice', create: (get) => new EwayBillsController(get(DbService)) }, (r, c) => {
  r.get('', { perm: MANAGE }, () => c.list());
  r.get('start', { perm: MANAGE }, (req) => c.start(query(req)));
  r.get('file.json', { perm: MANAGE, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': 'attachment; filename="eway-bills.json"', 'Cache-Control': 'no-store' } }, (req) => c.file(query(req)));
  r.post('', { perm: MANAGE }, (req) => c.add(req.body));
  r.put(':id', { perm: MANAGE }, (req) => c.change(param(req, 'id'), req.body));
  r.post(':id/number', { perm: MANAGE, status: 200 }, (req) => c.numbered(param(req, 'id'), req.body));
  r.post(':id/cancel', { perm: MANAGE, status: 200 }, (req) => c.cancel(param(req, 'id'), req.body));
});
