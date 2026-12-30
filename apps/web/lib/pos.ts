import { posBill, POS_FLAGS, shelfPrice, type PosFlag, type PosMode, type PosPaper, type PriceTier } from '@ubos/shared';
import { api, ApiError } from './api';
import { inr } from './money';

/** The shop counter (8.32): paths, shapes and the little sums that both the counter and its back office use. */
export const POS = '/api/v1/pos';
export const send = <T,>(path: string, body: unknown = {}, method = 'POST', workspace?: string) => api<T>(path, { method, body, ...(workspace ? { workspace } : {}) });
/** Rupees; paise only when there are any. */
export const rs = (paise: number) => inr(paise, paise % 100 ? 2 : 0);
export const when = (d: string | Date) => new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
export const flagText = (f: string) => POS_FLAGS[f as PosFlag] ?? f;

export interface CounterRow { id: string; name: string; code: string; locationId: string | null; paper: PosPaper; pricesWithGst: boolean; upiVpa: string | null; footer: string | null; maxDiscountPct: number; allowCredit: boolean; sellShort: boolean; isArchived: boolean; open: { id: string; openedAt: string; by: string } | null }
export interface CounterList { ready: boolean; canManage: boolean; canReturn: boolean; locations: { id: string; name: string }[]; counters: CounterRow[] }
export interface Item { id: string; name: string; code: string | null; barcode: string | null; category: string | null; unit: string; mrpPaise: number; offerPaise: number | null; tiers: PriceTier[]; gstBp: number; trackStock: boolean; lotKind: string; hsnSac: string | null; left: number | null }
export interface Seller { legalName: string; address: string; gstin: string | null; phone: string | null }
export interface StartData {
  counter: { id: string; name: string; code: string; paper: PosPaper; pricesWithGst: boolean; upiVpa: string | null; footer: string | null; maxDiscountPct: number; allowCredit: boolean; sellShort: boolean };
  seller: Seller | null; cashier: string; canManage: boolean; canReturn: boolean; shift: { id: string; openedAt: string; by: string; mine: boolean; canTake: boolean } | null; series: { fy: string; next: number }; products: Item[];
}
export interface Paid { mode: PosMode; amountPaise: number; reference?: string | null }
export interface Buyer { name: string; mobile: string; gstin: string; address: string }
export interface SaleBody {
  clientId: string; shiftId: string; device: string; soldAt: string; offline: { fy: string; n: number } | null; billOffPaise: number; totalPaise: number; given: Paid[]; buyer: Buyer | null;
  lines: { packageId: string | null; name: string; qty: number; unitPaise: number; offPaise: number; gstBp: number; serials: string[] }[];
}
export interface Receipt {
  id: string | null; number: string; soldAt: string; seller: Seller; counter: { name: string; paper: string; footer: string | null }; cashier: string; customer: { name: string; mobile: string | null; gstin: string | null; address: string | null } | null;
  lines: { id: string; name: string; qty: number; returnedQty: number; unitPaise: number; offPaise: number; serials: string[]; serial: boolean; hsnSac: string | null }[];
  shelfPaise: number; offPaise: number; byRate: { gstBp: number; taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number }[]; roundOffPaise: number; totalPaise: number; paid: Paid[]; changePaise: number; duePaise: number;
  returns: { number: string; at: string; totalPaise: number; refundPaise: number; refundMode: string | null; items: { name: string; qty: number }[] }[]; flags: string[]; flagNote: string | null; checked: boolean; invoiceId: string | null;
}
export interface SaleRow { id: string; number: string; soldAt: string; customer: string; totalPaise: number; duePaise: number; returnedPaise: number; counter: string; cashier: string; lines: number; offline: boolean; flags: string[]; checked: boolean }
export interface SaleList { canManage: boolean; toCheck: number; rows: SaleRow[] }
export interface ShiftReport {
  id: string; status: 'open' | 'closed'; counter: { id: string; name: string; paper: string }; openedAt: string; openedBy: string | null; closedAt: string | null; closedBy: string | null; note: string | null; bills: number; billedPaise: number; taken: Record<PosMode, number>; laterPaise: number;
  returns: number; returnedPaise: number; paidBack: Record<PosMode, number>; openingPaise: number; inPaise: number; outPaise: number; moves: { id: string; kind: 'in' | 'out'; amountPaise: number; reason: string; at: string }[]; drawerPaise: number; countedPaise: number | null; expectedPaise: number | null; flagged: number;
}

/** One line of the cart. The price is worked out from the product, so it follows the quantity and a new price list. */
export interface CartLine { key: string; packageId: string | null; name: string; qty: number; offPaise: number; serials: string[]; unitPaise: number; gstBp: number }
export interface Cart { lines: CartLine[]; billOffPaise: number }
export const EMPTY_CART: Cart = { lines: [], billOffPaise: 0 };

/** The cart with today's prices, and what it comes to. */
export function priced(cart: Cart, data: StartData) {
  const registered = !!data.seller?.gstin, byId = new Map(data.products.map((p) => [p.id, p])), qty = new Map<string, number>();
  for (const l of cart.lines) if (l.packageId) qty.set(l.packageId, (qty.get(l.packageId) ?? 0) + l.qty);
  const lines = cart.lines.map((l) => {
    const p = l.packageId ? byId.get(l.packageId) : null, unitPaise = p ? shelfPrice(p, { withGst: data.counter.pricesWithGst, registered }, qty.get(p.id)) : l.unitPaise;
    return { ...l, unitPaise, gstBp: p?.gstBp ?? l.gstBp, offPaise: Math.min(l.offPaise, l.qty * unitPaise), product: p ?? null };
  });
  return { lines, registered, bill: posBill(lines, cart.billOffPaise, registered) };
}
/** "10" is rupees, "10%" is a share of the amount. Null when it is neither. */
export function readOff(text: string, ofPaise: number): number | null {
  const m = /^\s*₹?\s*(\d+(?:\.\d{1,2})?)\s*(%)?\s*$/.exec(text);
  if (!m) return null;
  const n = Number(m[1]), paise = m[2] ? Math.round((ofPaise * Math.min(100, n)) / 100) : Math.round(n * 100);
  return Math.min(paise, ofPaise);
}

/** True when the server was not reached or is being restarted, so the counter has to carry on by itself. */
export const noAnswer = (e: unknown) => !(e instanceof ApiError) || e.status >= 500 || e.status === 0;
/** A call that gives up after some seconds, because a bad connection often neither works nor fails. */
export function inTime<T>(p: Promise<T>, seconds: number): Promise<T> {
  return new Promise((ok, no) => { const id = setTimeout(() => no(new Error('No answer')), seconds * 1000); p.then((v) => { clearTimeout(id); ok(v); }, (e) => { clearTimeout(id); no(e); }); });
}
