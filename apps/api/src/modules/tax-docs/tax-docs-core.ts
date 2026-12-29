import QRCode from 'qrcode';
import { pinIn, type EwayInput, type TaxDoc, type TaxDocType, type TaxParty, type TransportMode } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { auth } from '../../common/context';
import { istDate } from '../../common/ist';
import { perWorkspace } from '../../common/per-workspace';
import { BadRequestException } from '../../http/exceptions';

export const MANAGE = 'taxdoc.manage';
export const today = () => istDate(new Date());

/** The business lines this person may prepare tax papers for: the chosen one, or every one where they have the right. */
export async function taxLines() {
  const mine = await perWorkspace(auth(), MANAGE, async (ws) => ws), one = auth().workspaceId;
  return one ? mine.filter((w) => w === one) : mine;
}

export const WITH = { items: { orderBy: { position: 'asc' } } } satisfies Prisma.InvoiceInclude;
export const NOTE_WITH = { items: { orderBy: { position: 'asc' } }, invoice: { include: WITH } } satisfies Prisma.CreditNoteInclude;
type Bill = Prisma.InvoiceGetPayload<{ include: typeof WITH }>;
type Note = Prisma.CreditNoteGetPayload<{ include: typeof NOTE_WITH }>;
interface Seller { legalName: string; gstin: string | null; stateCode: string; address: string }
export const sellerOf = (i: { seller: Prisma.JsonValue }) => i.seller as unknown as Seller;

export type Places = Map<string, { address: string; place: string; pincode: string }>;
/** What is known about each GSTIN: the address, place and PIN code somebody confirmed once. */
export async function placesOf(tx: Tx, gstins: (string | null | undefined)[]): Promise<Places> {
  const want = [...new Set(gstins.filter((g): g is string => !!g))];
  return new Map((want.length ? await tx.gstAddress.findMany({ where: { gstin: { in: want } } }) : []).map((a) => [a.gstin, a]));
}
/** Bills made from a quote in another currency are exports (6.5). */
export async function exportsOf(tx: Tx, bills: { id: string; quoteId: string | null }[]) {
  const ids = [...new Set(bills.map((b) => b.quoteId).filter((q): q is string => !!q))];
  const abroad = new Set((ids.length ? await tx.quote.findMany({ where: { id: { in: ids }, currency: { not: 'INR' } }, select: { id: true } }) : []).map((q) => q.id));
  return new Set(bills.filter((b) => b.quoteId && abroad.has(b.quoteId)).map((b) => b.id));
}

const party = (gstin: string | null, name: string, address: string | null, stateCode: string, places: Places): TaxParty => {
  const known = gstin ? places.get(gstin) : undefined;
  return { gstin, name, stateCode, address: known?.address ?? address ?? '', place: known?.place ?? '', pincode: known?.pincode ?? pinIn(address) };
};
const sums = (d: Pick<TaxDoc, 'taxablePaise' | 'igstPaise' | 'cgstPaise' | 'sgstPaise' | 'roundOffPaise' | 'totalPaise'>) => ({ taxablePaise: d.taxablePaise, igstPaise: d.igstPaise, cgstPaise: d.cgstPaise, sgstPaise: d.sgstPaise, roundOffPaise: d.roundOffPaise, totalPaise: d.totalPaise });
export function billDoc(i: Bill, places: Places, isExport: boolean): TaxDoc {
  const s = sellerOf(i);
  return {
    type: 'INV', number: i.number!, day: istDate(i.issuedAt!), pos: i.placeOfSupply, isExport, ...sums(i),
    seller: party(s.gstin, s.legalName, s.address, s.stateCode, places), buyer: party(i.customerGstin, i.customerName, i.customerAddress, i.customerGstin?.slice(0, 2) ?? i.placeOfSupply, places),
    items: i.items.map((x) => ({ description: x.description, hsn: x.hsnSac, qty: x.qty, unitPaise: x.unitPaise, discountPaise: x.discountPaise, gstBp: x.gstBp, taxablePaise: x.taxablePaise, igstPaise: x.igstPaise, cgstPaise: x.cgstPaise, sgstPaise: x.sgstPaise, totalPaise: x.totalPaise })),
  };
}
export function noteDoc(n: Note, places: Places, isExport: boolean): TaxDoc {
  return {
    ...billDoc(n.invoice, places, isExport), type: n.kind === 'debit' ? 'DBN' : 'CRN', number: n.number, day: istDate(n.issuedAt), ...sums(n), against: { number: n.invoice.number!, day: istDate(n.invoice.issuedAt!) },
    items: n.items.map((x) => ({ description: x.description, hsn: x.hsnSac, qty: x.qty, unitPaise: null, discountPaise: 0, gstBp: x.gstBp, taxablePaise: x.taxablePaise, igstPaise: x.igstPaise, cgstPaise: x.cgstPaise, sgstPaise: x.sgstPaise, totalPaise: x.totalPaise })),
  };
}

/** What is typed for moving goods. Kept as it was entered, so the file can be made again. */
export interface EwayDetails { from: Omit<TaxParty, 'gstin'>; to: Omit<TaxParty, 'gstin'>; mode: TransportMode; km: number; vehicleNo: string | null; oversized: boolean; transporterId: string | null; transporterName: string | null; transDocNo: string | null; transDocDay: string | null }
export const ewayInput = (doc: TaxDoc, d: EwayDetails): EwayInput => ({ ...d, doc, from: { ...d.from, gstin: doc.seller.gstin }, to: { ...d.to, gstin: doc.buyer.gstin } });

/** A document that is registered with the government is cancelled there first (within 24 hours), or corrected with a note. */
export async function refuseIfRegistered(tx: Tx, type: TaxDocType, docId: string) {
  if (await tx.eInvoice.count({ where: { docType: type, docId, status: 'registered' } })) throw new BadRequestException({ code: 'HAS_IRN', message: 'This has an e-invoice number. Cancel it on the e-invoice portal within 24 hours and mark that under E-invoices; after that, make a credit note instead.' });
  if (type === 'INV' && await tx.ewayBill.count({ where: { invoiceId: docId, status: 'active' } })) throw new BadRequestException({ code: 'HAS_EWAY', message: 'This has an e-way bill. Cancel it on the e-way bill portal first and mark that under E-way bills.' });
}

/** What the printed bill shows: number, acknowledgement and the portal's QR code, which the law wants on the paper. */
export async function printedTaxDocs(tx: Tx, invoiceId: string, type: TaxDocType = 'INV', docId = invoiceId) {
  const [e, w] = await Promise.all([
    tx.eInvoice.findFirst({ where: { docType: type, docId, status: 'registered' }, select: { irn: true, ackNo: true, ackAt: true, signedQr: true } }),
    type === 'INV' ? tx.ewayBill.findFirst({ where: { invoiceId, status: 'active' }, select: { number: true, validTo: true } }) : null,
  ]);
  return { eInvoice: e && { irn: e.irn, ackNo: e.ackNo, ackAt: e.ackAt, qrSvg: e.signedQr ? await QRCode.toString(e.signedQr, { type: 'svg', margin: 0, errorCorrectionLevel: 'L' }) : null }, ewayBill: w };
}
