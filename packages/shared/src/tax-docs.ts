import { dayGap } from './business-setup';
import { validGstin } from './gst';

/** E-invoices and e-way bills (8.22): the files for the government's free bulk upload, and reading back what the portals answer. Money is whole paise until it goes into a file. */

export type TaxDocType = 'INV' | 'CRN' | 'DBN';
export interface TaxLine { description: string; hsn: string | null; qty: number | null; unitPaise: number | null; discountPaise: number; gstBp: number; taxablePaise: number; igstPaise: number; cgstPaise: number; sgstPaise: number; totalPaise: number }
export interface TaxParty { gstin: string | null; name: string; address: string; place: string; pincode: string; stateCode: string }
export interface TaxDoc {
  type: TaxDocType; number: string; day: string; seller: TaxParty; buyer: TaxParty; pos: string; isExport: boolean; items: TaxLine[];
  taxablePaise: number; igstPaise: number; cgstPaise: number; sgstPaise: number; roundOffPaise: number; totalPaise: number; against?: { number: string; day: string };
}

const rs = (paise: number) => Math.round(paise) / 100;
const dmy = (day: string) => day.split('-').reverse().join('/');
export const isService = (hsn: string | null) => !!hsn?.startsWith('99');
export const PINCODE = /^[1-9]\d{5}$/;
/** The PIN code written at the end of an address, if there is one. */
export const pinIn = (address: string | null | undefined) => address?.match(/(?<!\d)[1-9]\d{2}\s?\d{3}(?!\d)/g)?.pop()?.replace(/\s/, '') ?? '';
/** An address in the two lines of at most 100 characters that the portals take. */
export function addressLines(address: string): [string, string] {
  const all = address.replace(/\s+/g, ' ').trim();
  if (all.length <= 100) return [all, ''];
  const cut = all.lastIndexOf(' ', 100), at = cut > 50 ? cut : 100;
  return [all.slice(0, at).trim(), all.slice(at).trim().slice(0, 100)];
}

// ---------- E-invoice ----------

export type EinvoiceGap = 'SELLER_ADDRESS' | 'BUYER_ADDRESS' | 'HSN' | 'NUMBER' | 'TOO_OLD';
/** From ₹10 crore turnover the portal refuses documents older than 30 days. */
export const IRN_DAYS = 30;
const usable = (p: TaxParty) => p.address.trim().length >= 3 && p.place.trim().length >= 3 && PINCODE.test(p.pincode);
export function einvoiceGaps(d: TaxDoc, o: { today: string; limited: boolean }): EinvoiceGap[] {
  const out: EinvoiceGap[] = [];
  if (!usable(d.seller)) out.push('SELLER_ADDRESS');
  if (d.isExport ? d.buyer.address.trim().length < 3 || d.buyer.place.trim().length < 3 : !usable(d.buyer)) out.push('BUYER_ADDRESS');
  if (d.items.some((i) => !i.hsn || i.hsn.length < 6)) out.push('HSN'); // six digits above ₹5 crore, and only those businesses make e-invoices
  if (!/^[A-Z1-9][A-Z0-9/-]{0,15}$/i.test(d.number)) out.push('NUMBER');
  if (o.limited && dayGap(d.day, o.today) > IRN_DAYS) out.push('TOO_OLD');
  return out;
}
const party = (p: TaxParty) => { const [Addr1, Addr2] = addressLines(p.address); return { LglNm: p.name.slice(0, 100), Addr1, ...(Addr2.length >= 3 ? { Addr2 } : {}), Loc: p.place.slice(0, 50), Pin: Number(p.pincode), Stcd: p.stateCode }; };

/** One document in the INV-1 format, version 1.1. The portal's bulk upload takes a list of these. */
export function einvoiceJson(d: TaxDoc) {
  const withTax = d.igstPaise > 0;
  return {
    Version: '1.1',
    TranDtls: { TaxSch: 'GST', SupTyp: d.isExport ? (withTax ? 'EXPWP' : 'EXPWOP') : 'B2B', RegRev: 'N', IgstOnIntra: 'N' },
    DocDtls: { Typ: d.type, No: d.number, Dt: dmy(d.day) },
    SellerDtls: { Gstin: d.seller.gstin, ...party(d.seller) },
    BuyerDtls: d.isExport ? { Gstin: 'URP', Pos: '96', ...party(d.buyer), Pin: 999999, Stcd: '96' } : { Gstin: d.buyer.gstin, Pos: d.pos, ...party(d.buyer) },
    ItemList: d.items.map((i, n) => {
      const qty = i.qty || 1, gross = i.unitPaise === null ? i.taxablePaise + i.discountPaise : qty * i.unitPaise;
      return {
        SlNo: String(n + 1), PrdDesc: i.description.slice(0, 300), IsServc: isService(i.hsn) ? 'Y' : 'N', HsnCd: i.hsn, Qty: qty, Unit: 'OTH', UnitPrice: Math.round((gross / qty) * 10) / 1000, TotAmt: rs(gross), Discount: rs(i.discountPaise), AssAmt: rs(i.taxablePaise),
        GstRt: i.gstBp / 100, IgstAmt: rs(i.igstPaise), CgstAmt: rs(i.cgstPaise), SgstAmt: rs(i.sgstPaise), CesRt: 0, CesAmt: 0, TotItemVal: rs(i.totalPaise),
      };
    }),
    ValDtls: { AssVal: rs(d.taxablePaise), CgstVal: rs(d.cgstPaise), SgstVal: rs(d.sgstPaise), IgstVal: rs(d.igstPaise), CesVal: 0, RndOffAmt: rs(d.roundOffPaise), TotInvVal: rs(d.totalPaise) },
    ...(d.against ? { RefDtls: { PrecDocDtls: [{ InvNo: d.against.number, InvDt: dmy(d.against.day) }] } } : {}),
  };
}

export interface IrnAnswer { irn: string; ackNo: string | null; ackAt: string | null; signedQr: string }
/** Finds every registered document in the file the portal gives back, however deep it is nested. */
export function readIrnFile(text: string): IrnAnswer[] {
  let root: unknown;
  try { root = JSON.parse(text.replace(/^\ufeff/, '')); } catch { return []; }
  const out = new Map<string, IrnAnswer>();
  const walk = (v: unknown, depth: number) => {
    if (depth > 8 || typeof v !== 'object' || v === null) return;
    if (Array.isArray(v)) { for (const x of v) walk(x, depth + 1); return; }
    const o = v as Record<string, unknown>, at = (k: string) => o[k] ?? o[k.toLowerCase()] ?? o[k[0].toLowerCase() + k.slice(1)];
    const irn = at('Irn'), qr = at('SignedQRCode');
    if (typeof irn === 'string' && typeof qr === 'string') out.set(irn, { irn, ackNo: at('AckNo') ? String(at('AckNo')) : null, ackAt: typeof at('AckDt') === 'string' ? String(at('AckDt')) : null, signedQr: qr });
    else for (const x of Object.values(o)) walk(x, depth + 1);
  };
  walk(root, 0);
  return [...out.values()];
}

export interface QrFacts { sellerGstin: string; buyerGstin: string; number: string; type: string; totalPaise: number; irn: string }
/** What the signed QR code of the portal says. The signature itself is checked by whoever scans it, not here. */
export function readSignedQr(jwt: string): QrFacts | null {
  try {
    const part = jwt.trim().split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const bytes = Uint8Array.from(atob(part), (c) => c.charCodeAt(0)), body = JSON.parse(new TextDecoder().decode(bytes)) as { data?: unknown };
    const d = (typeof body.data === 'string' ? JSON.parse(body.data) : body.data ?? body) as Record<string, unknown>;
    const s = (k: string) => (d[k] === undefined || d[k] === null ? '' : String(d[k]));
    const f = { sellerGstin: s('SellerGstin'), buyerGstin: s('BuyerGstin'), number: s('DocNo'), type: s('DocTyp'), totalPaise: Math.round(Number(s('TotInvVal')) * 100), irn: s('Irn') };
    return f.number && f.sellerGstin && /^[0-9a-f]{64}$/i.test(f.irn) && Number.isFinite(f.totalPaise) ? f : null;
  } catch { return null; }
}

// ---------- E-way bill ----------

/** Within a state the limit differs; between states it is ₹50,000 everywhere. States often change theirs, so this only decides what is listed as waiting. */
const LAKH_STATES = new Set(['03', '07', '08', '10', '20', '23', '27', '33']);
export const ewayLimitPaise = (from: string, to: string) => (from === to && LAKH_STATES.has(from) ? 1_00_000_00 : 50_000_00);
/** Goods only: services need no e-way bill. */
export const goodsOf = <T extends { hsn: string | null }>(items: T[]) => items.filter((i) => i.hsn && !isService(i.hsn));
export const TRANSPORT = { '1': 'Road', '2': 'Rail', '3': 'Air', '4': 'Ship' } as const;
export type TransportMode = keyof typeof TRANSPORT;
export const VEHICLE = /^[A-Z0-9]{7,15}$/;
export const validTransporter = (id: string) => validGstin(id) || /^[0-9]{2}[A-Z0-9]{13}$/.test(id);

/** One day for every 200 km, or 20 km for over-sized cargo, counted from midnight after the day it was made. */
export function ewayValidTo(day: string, km: number, oversized = false) {
  const days = Math.max(1, Math.ceil(km / (oversized ? 20 : 200)));
  return new Date(Date.parse(day) + days * 86_400_000).toISOString().slice(0, 10);
}

export interface EwayInput {
  doc: Omit<TaxDoc, 'type' | 'against'>; from: TaxParty; to: TaxParty; mode: TransportMode; km: number; vehicleNo: string | null; oversized: boolean; transporterId: string | null; transporterName: string | null; transDocNo: string | null; transDocDay: string | null;
}
export function ewayJson({ doc: d, from, to, ...e }: EwayInput) {
  const goods = goodsOf(d.items), sum = (k: 'taxablePaise' | 'igstPaise' | 'cgstPaise' | 'sgstPaise') => goods.reduce((n, i) => n + i[k], 0);
  const totals = { t: sum('taxablePaise'), i: sum('igstPaise'), c: sum('cgstPaise'), s: sum('sgstPaise') };
  const [fromAddr1, fromAddr2] = addressLines(from.address), [toAddr1, toAddr2] = addressLines(to.address);
  const elsewhere = { from: from.pincode !== d.seller.pincode || from.stateCode !== d.seller.stateCode, to: !!d.buyer.pincode && to.pincode !== d.buyer.pincode };
  return {
    userGstin: d.seller.gstin, supplyType: 'O', subSupplyType: d.isExport ? 3 : 1, subSupplyDesc: '', docType: 'INV', docNo: d.number, docDate: dmy(d.day), transType: elsewhere.from ? (elsewhere.to ? 4 : 3) : elsewhere.to ? 2 : 1,
    fromGstin: d.seller.gstin, fromTrdName: d.seller.name.slice(0, 100), fromAddr1, fromAddr2, fromPlace: from.place.slice(0, 50), fromPincode: Number(from.pincode), fromStateCode: Number(d.seller.stateCode), actualFromStateCode: Number(from.stateCode),
    toGstin: d.buyer.gstin ?? 'URP', toTrdName: d.buyer.name.slice(0, 100), toAddr1, toAddr2, toPlace: to.place.slice(0, 50), toPincode: Number(to.pincode), toStateCode: d.isExport ? 99 : Number(d.pos), actualToStateCode: Number(to.stateCode),
    totalValue: rs(totals.t), cgstValue: rs(totals.c), sgstValue: rs(totals.s), igstValue: rs(totals.i), cessValue: 0, TotNonAdvolVal: 0, OthValue: rs(d.totalPaise - totals.t - totals.c - totals.s - totals.i), totInvValue: rs(d.totalPaise),
    transMode: Number(e.mode), transDistance: String(e.km), transporterName: e.transporterName ?? '', transporterId: e.transporterId ?? '', transDocNo: e.transDocNo ?? '', transDocDate: e.transDocDay ? dmy(e.transDocDay) : '', vehicleNo: e.vehicleNo ?? '', vehicleType: e.oversized ? 'O' : 'R',
    mainHsnCode: Number(goods[0]?.hsn ?? 0),
    itemList: goods.map((i, n) => ({
      itemNo: n + 1, productName: i.description.slice(0, 100), productDesc: i.description.slice(0, 100), hsnCode: Number(i.hsn), quantity: i.qty ?? 1, qtyUnit: 'OTH', taxableAmount: rs(i.taxablePaise),
      sgstRate: i.igstPaise || d.pos !== d.seller.stateCode ? 0 : i.gstBp / 200, cgstRate: i.igstPaise || d.pos !== d.seller.stateCode ? 0 : i.gstBp / 200, igstRate: i.igstPaise ? i.gstBp / 100 : 0, cessRate: 0, cessNonAdvol: 0,
    })),
  };
}
export const ewayFile = (bills: EwayInput[]) => ({ version: '1.0.0621', billLists: bills.map(ewayJson) });
