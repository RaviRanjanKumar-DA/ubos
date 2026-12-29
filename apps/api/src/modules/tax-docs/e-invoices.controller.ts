import { z } from 'zod';
import { dayGap, einvoiceGaps, einvoiceJson, IRN_DAYS, PINCODE, readSignedQr, validGstin, type TaxDoc, type TaxDocType } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { auth, tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { parse } from '../../common/errors';
import { BadRequestException, ConflictException, NotFoundException } from '../../http/exceptions';
import { controller, param } from '../../http/router';
import { billDoc, exportsOf, MANAGE, NOTE_WITH, noteDoc, placesOf, sellerOf, taxLines, today, WITH } from './tax-docs-core';

const MOST = 500;
const Id = z.string().uuid();
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a day').refine((d) => !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d), 'Choose a day');
const Gstin = z.string().trim().toUpperCase().refine(validGstin, 'That GSTIN is not valid');
const Type = z.enum(['INV', 'CRN', 'DBN']);
const Ref = z.object({ type: Type, id: Id }).strict();
const Setting = z.object({ gstin: Gstin, eInvoice: z.enum(['none', 'over5', 'over10']), from: Day.nullable().default(null) }).strict();
const Address = z.object({ gstin: Gstin, address: z.string().trim().min(3).max(200), place: z.string().trim().min(3).max(50), pincode: z.string().trim().regex(PINCODE, 'A PIN code has 6 digits') }).strict();
const Irn = z.string().trim().toLowerCase().regex(/^[0-9a-f]{64}$/, 'An IRN has 64 letters and digits');
const AckNo = z.string().trim().regex(/^\d{10,20}$/, 'The acknowledgement number has only digits').nullable().default(null);
const Qr = z.string().trim().min(20).max(6000);
const Answers = z.object({ answers: z.array(z.object({ irn: Irn, ackNo: AckNo, ackAt: z.string().trim().max(30).nullable().default(null), signedQr: Qr }).strict()).min(1).max(40) }).strict();
const Typed = Ref.extend({ irn: Irn, ackNo: AckNo, ackAt: z.string().trim().max(30).nullable().default(null), signedQr: Qr.nullable().default(null) }).strict();
const Reason = z.object({ reason: z.string().trim().min(3).max(300) }).strict();

interface Found { doc: TaxDoc; type: TaxDocType; id: string; invoiceId: string; workspaceId: string }

/**
 * E-invoices (8.22) through the government's free bulk upload: UBOS makes the file, the person uploads it on
 * einvoice1.gst.gov.in, and the answer comes back here with the number and QR code that go on the printed bill.
 */
export class EInvoicesController {
  constructor(private db: DbService) {}

  private async settings(tx: Tx, lines: string[]) {
    const own = [...new Set((await tx.billingProfile.findMany({ where: { workspaceId: { in: lines }, gstin: { not: null } }, select: { gstin: true } })).map((p) => p.gstin!))];
    const rows = new Map((await tx.gstSetting.findMany({ where: { gstin: { in: own } } })).map((s) => [s.gstin, s]));
    return own.map((gstin) => ({ gstin, eInvoice: rows.get(gstin)?.eInvoice ?? 'none', from: rows.get(gstin)?.eInvoiceFrom ?? null }));
  }

  /** Bills and notes that need a number: sold to a GSTIN or abroad, by a GSTIN that makes e-invoices, since the day it started. */
  private async documents(tx: Tx, lines: string[], only?: { type: TaxDocType; id: string }[]): Promise<Found[]> {
    const on = (await this.settings(tx, lines)).filter((s) => s.eInvoice !== 'none');
    if (!on.length) return [];
    const ids = (t: TaxDocType[]) => only?.filter((o) => t.includes(o.type)).map((o) => o.id);
    const start = new Date(`${on.map((s) => s.from ?? '2000-01-01').sort()[0]}T00:00:00+05:30`), seller = { OR: on.map((s) => ({ seller: { path: ['gstin'], equals: s.gstin } })) } satisfies Prisma.InvoiceWhereInput;
    const buyer = { OR: [{ customerGstin: { not: null } }, { quoteId: { not: null } }] } satisfies Prisma.InvoiceWhereInput;
    const [bills, notes] = await Promise.all([
      tx.invoice.findMany({ where: { AND: [seller, buyer], workspaceId: { in: lines }, status: 'issued', issuedAt: { gte: start }, ...(only ? { id: { in: ids(['INV']) } } : { eInvoices: { none: { docType: 'INV', status: { not: 'sent' } } } }) }, orderBy: { issuedAt: 'asc' }, take: MOST, include: WITH }),
      tx.creditNote.findMany({ where: { workspaceId: { in: lines }, status: 'issued', withGst: true, issuedAt: { gte: start }, invoice: { AND: [seller, buyer] }, ...(only ? { id: { in: ids(['CRN', 'DBN']) } } : {}) }, orderBy: { issuedAt: 'asc' }, take: 2000, include: NOTE_WITH }),
    ]);
    const done = new Set((await tx.eInvoice.findMany({ where: { docId: { in: notes.map((n) => n.id) }, status: { not: 'sent' } }, select: { docId: true } })).map((e) => e.docId));
    const invoices = [...bills, ...notes.map((n) => n.invoice)], abroad = await exportsOf(tx, invoices), places = await placesOf(tx, invoices.flatMap((i) => [sellerOf(i).gstin, i.customerGstin]));
    const since = new Map(on.map((s) => [s.gstin, s.from ?? '2000-01-01']));
    return [
      ...bills.map((b): Found => ({ doc: billDoc(b, places, abroad.has(b.id)), type: 'INV', id: b.id, invoiceId: b.id, workspaceId: b.workspaceId })),
      ...notes.filter((n) => only || !done.has(n.id)).map((n): Found => { const doc = noteDoc(n, places, abroad.has(n.invoiceId)); return { doc, type: doc.type, id: n.id, invoiceId: n.invoiceId, workspaceId: n.workspaceId }; }),
    ].filter((f) => (f.doc.buyer.gstin || f.doc.isExport) && f.doc.day >= since.get(f.doc.seller.gstin!)!).slice(0, MOST);
  }

  list() {
    return this.db.tenant(async (tx) => {
      const lines = await taxLines(), settings = await this.settings(tx, lines), limited = new Set(settings.filter((s) => s.eInvoice === 'over10').map((s) => s.gstin));
      const docs = await this.documents(tx, lines), sent = new Map((await tx.eInvoice.findMany({ where: { docId: { in: docs.map((d) => d.id) }, status: 'sent' }, select: { docId: true, sentAt: true } })).map((e) => [e.docId, e.sentAt]));
      const done = await tx.eInvoice.findMany({ where: { workspaceId: { in: lines }, status: { not: 'sent' } }, orderBy: { updatedAt: 'desc' }, take: 200, select: { id: true, docType: true, invoiceId: true, number: true, status: true, irn: true, ackNo: true, ackAt: true, signedQr: true, cancelReason: true, invoice: { select: { customerName: true } } } });
      const addresses = [...await placesOf(tx, [...settings.map((s) => s.gstin), ...docs.map((d) => d.doc.buyer.gstin)])].map(([gstin, a]) => ({ gstin, address: a.address, place: a.place, pincode: a.pincode }));
      return {
        settings, today: today(), addresses,
        waiting: docs.map(({ doc: d, type, id, invoiceId }) => {
          const old = limited.has(d.seller.gstin!);
          return { type, id, invoiceId, number: d.number, day: d.day, name: d.buyer.name, totalPaise: d.totalPaise, isExport: d.isExport, seller: d.seller, buyer: d.buyer, gaps: einvoiceGaps(d, { today: today(), limited: old }), daysLeft: old ? IRN_DAYS - dayGap(d.day, today()) : null, sentAt: sent.get(id) ?? null };
        }),
        done: done.map(({ signedQr, invoice, ...e }) => ({ ...e, name: invoice.customerName, hasQr: !!signedQr })),
      };
    });
  }

  saveSetting(body: unknown) {
    const { gstin, eInvoice, from } = parse(Setting, body);
    return this.db.tenant(async (tx) => {
      const old = (await this.settings(tx, await taxLines())).find((s) => s.gstin === gstin);
      if (!old) throw new NotFoundException({ code: 'GSTIN_NOT_FOUND', message: 'None of your business lines bills with this GSTIN' });
      // Only businesses above ₹5 crore make e-invoices, and their HSN codes need six digits in GSTR-1 too.
      const data = { eInvoice, eInvoiceFrom: eInvoice === 'none' ? null : from ?? today(), ...(eInvoice === 'none' ? {} : { aboveFiveCrore: true }) };
      await tx.gstSetting.upsert({ where: { tenantId_gstin: { tenantId: tenantId(), gstin } }, create: { ...data, tenantId: tenantId(), gstin }, update: data });
      await this.db.audit(tx, { entity: 'gst_setting', entityId: gstin, action: 'gst_setting.e_invoice', oldValue: { eInvoice: old.eInvoice, from: old.from }, newValue: { eInvoice, from: data.eInvoiceFrom } });
      return { ok: true };
    });
  }

  /** The address the portals get for one GSTIN: ours, or a customer's that is on a bill of these business lines. */
  saveAddress(body: unknown) {
    const { gstin, ...data } = parse(Address, body);
    return this.db.tenant(async (tx) => {
      const lines = { workspaceId: { in: await taxLines() } };
      if (!(await tx.billingProfile.count({ where: { ...lines, gstin } })) && !(await tx.invoice.count({ where: { ...lines, customerGstin: gstin } }))) throw new NotFoundException({ code: 'GSTIN_NOT_FOUND', message: 'This GSTIN is on none of your bills' });
      const old = await tx.gstAddress.findUnique({ where: { tenantId_gstin: { tenantId: tenantId(), gstin } }, select: { address: true, place: true, pincode: true } });
      await tx.gstAddress.upsert({ where: { tenantId_gstin: { tenantId: tenantId(), gstin } }, create: { ...data, tenantId: tenantId(), gstin }, update: data });
      await this.db.audit(tx, { entity: 'gst_address', entityId: gstin, action: 'gst_address.saved', oldValue: old, newValue: data });
      return { ok: true };
    });
  }

  /** The list the portal's bulk upload takes. One file is for one GSTIN, because one signs in there per GSTIN. */
  file(body: unknown) {
    const { docs } = parse(z.object({ docs: z.array(Ref).min(1).max(MOST) }).strict(), body);
    return this.db.tenant(async (tx) => {
      const lines = await taxLines(), found = await this.documents(tx, lines, docs), limited = new Set((await this.settings(tx, lines)).filter((s) => s.eInvoice === 'over10').map((s) => s.gstin));
      if (found.length !== new Set(docs.map((d) => d.id)).size) throw new NotFoundException({ code: 'DOCUMENT_NOT_FOUND', message: 'One of these bills needs no e-invoice, or is cancelled' });
      if (new Set(found.map((f) => f.doc.seller.gstin)).size > 1) throw new BadRequestException({ code: 'TWO_GSTINS', message: 'Make a separate file for each of your GSTINs' });
      const bad = found.find((f) => einvoiceGaps(f.doc, { today: today(), limited: limited.has(f.doc.seller.gstin!) }).length);
      if (bad) throw new BadRequestException({ code: 'INCOMPLETE', message: `${bad.doc.number} is not ready yet` });
      if (await tx.eInvoice.count({ where: { docId: { in: found.map((f) => f.id) }, status: { not: 'sent' } } })) throw new ConflictException({ code: 'ALREADY_REGISTERED', message: 'One of these already has its number' });
      const now = new Date();
      for (const f of found) await tx.eInvoice.upsert({ where: { tenantId_docType_docId: { tenantId: tenantId(), docType: f.type, docId: f.id } }, create: { tenantId: tenantId(), workspaceId: f.workspaceId, docType: f.type, docId: f.id, invoiceId: f.invoiceId, number: f.doc.number, sentAt: now, createdById: auth().userId }, update: { sentAt: now } });
      await this.db.audit(tx, { entity: 'e_invoice', entityId: found[0].id, action: 'e_invoice.file_made', newValue: { documents: found.map((f) => f.doc.number) } });
      return found.map((f) => einvoiceJson(f.doc));
    });
  }

  private async register(tx: Tx, f: Found, a: { irn: string; ackNo: string | null; ackAt: string | null; signedQr: string | null }) {
    const key = { tenantId_docType_docId: { tenantId: tenantId(), docType: f.type, docId: f.id } }, old = await tx.eInvoice.findUnique({ where: key });
    if (old && old.status !== 'sent') return false;
    const data = { status: 'registered', irn: a.irn, ackNo: a.ackNo, ackAt: a.ackAt, signedQr: a.signedQr };
    await tx.eInvoice.upsert({ where: key, create: { ...data, tenantId: tenantId(), workspaceId: f.workspaceId, docType: f.type, docId: f.id, invoiceId: f.invoiceId, number: f.doc.number, createdById: auth().userId }, update: data });
    await this.db.audit(tx, { workspaceId: f.workspaceId, entity: 'e_invoice', entityId: f.id, action: 'e_invoice.registered', newValue: { number: f.doc.number, irn: a.irn, ackNo: a.ackNo } });
    return true;
  }
  /** The QR code has to speak of this very document. */
  private fits(f: Found, a: { irn: string; signedQr: string }) {
    const q = readSignedQr(a.signedQr);
    return !!q && q.irn.toLowerCase() === a.irn && q.number === f.doc.number && q.sellerGstin === f.doc.seller.gstin && q.type === f.type && Math.abs(q.totalPaise - f.doc.totalPaise) <= 100;
  }

  /** The portal's answer to a file: every document is found by what its QR code says. */
  answers(body: unknown) {
    const { answers } = parse(Answers, body);
    return this.db.tenant(async (tx) => {
      const lines = await taxLines(), waiting = await this.documents(tx, lines), result = { registered: [] as string[], already: [] as string[], unknown: [] as string[] };
      for (const a of answers) {
        const f = waiting.find((w) => this.fits(w, a));
        const known = await tx.eInvoice.findFirst({ where: { irn: a.irn, workspaceId: { in: lines } }, select: { number: true } });
        if (known) result.already.push(known.number);
        else if (f && await this.register(tx, f, a)) result.registered.push(f.doc.number);
        else result.unknown.push(readSignedQr(a.signedQr)?.number ?? a.irn.slice(0, 12));
      }
      return result;
    }).catch(this.twice);
  }

  /** One number typed by hand, for a bill registered on the portal itself. */
  typed(body: unknown) {
    const { type, id, ...a } = parse(Typed, body);
    return this.db.tenant(async (tx) => {
      const [f] = await this.documents(tx, await taxLines(), [{ type, id }]);
      if (!f || f.type !== type) throw new NotFoundException({ code: 'DOCUMENT_NOT_FOUND', message: 'This bill needs no e-invoice, or is cancelled' });
      if (a.signedQr && !this.fits(f, { irn: a.irn, signedQr: a.signedQr })) throw new BadRequestException({ code: 'WRONG_QR', message: 'That QR code belongs to another bill' });
      if (!(await this.register(tx, f, a))) throw new ConflictException({ code: 'ALREADY_REGISTERED', message: 'This already has its number' });
      return { ok: true };
    }).catch(this.twice);
  }
  private twice = (e: unknown): never => { if ((e as { code?: string }).code === 'P2002') throw new ConflictException({ code: 'ALREADY_REGISTERED', message: 'This number is already on another bill' }); throw e; };

  /** Cancelled on the portal (possible for 24 hours). The bill's own number cannot be registered again. */
  cancel(id: string, body: unknown) {
    const { reason } = parse(Reason, body);
    return this.db.tenant(async (tx) => {
      const e = Id.safeParse(id).success ? await tx.eInvoice.findFirst({ where: { id, workspaceId: { in: await taxLines() } } }) : null;
      if (!e) throw new NotFoundException({ code: 'EINVOICE_NOT_FOUND', message: 'E-invoice not found' });
      if (e.status !== 'registered') throw new BadRequestException({ code: 'NOT_REGISTERED', message: 'Only a registered e-invoice can be cancelled' });
      if (e.docType === 'INV' && await tx.ewayBill.count({ where: { invoiceId: e.invoiceId, status: 'active' } })) throw new BadRequestException({ code: 'HAS_EWAY', message: 'Cancel its e-way bill first' });
      await tx.eInvoice.update({ where: { id }, data: { status: 'cancelled', cancelReason: reason } });
      await this.db.audit(tx, { workspaceId: e.workspaceId, entity: 'e_invoice', entityId: e.docId, action: 'e_invoice.cancelled', oldValue: { number: e.number, irn: e.irn }, newValue: { reason } });
      return { ok: true };
    });
  }
}

export const EInvoicesRoutes = controller({ prefix: 'api/v1/e-invoices', feature: 'svc.einvoice', create: (get) => new EInvoicesController(get(DbService)) }, (r, c) => {
  r.get('', { perm: MANAGE }, () => c.list());
  r.put('settings', { perm: MANAGE }, (req) => c.saveSetting(req.body));
  r.put('addresses', { perm: MANAGE }, (req) => c.saveAddress(req.body));
  r.post('file', { perm: MANAGE, status: 200, headers: { 'Cache-Control': 'no-store' } }, (req) => c.file(req.body));
  r.post('answers', { perm: MANAGE, status: 200 }, (req) => c.answers(req.body));
  r.post('typed', { perm: MANAGE }, (req) => c.typed(req.body));
  r.post(':id/cancel', { perm: MANAGE, status: 200 }, (req) => c.cancel(param(req, 'id'), req.body));
});
