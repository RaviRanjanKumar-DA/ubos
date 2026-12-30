import { computeInvoice, financialYear } from './gst';
import { tierPrice, type PriceTier } from './pricing';

// Slice 8.32: the shop counter. The browser and the server work a bill out with the same code, so the amount on the
// screen is the amount on the bill, also when there was no internet.

export const POS_MODES = { cash: 'Cash', upi: 'UPI', card: 'Card', bank: 'Bank transfer' } as const;
export type PosMode = keyof typeof POS_MODES;
export const POS_PAPERS = { '58': '58 mm roll', '80': '80 mm roll', a4: 'A4 sheet' } as const;
export type PosPaper = keyof typeof POS_PAPERS;
/** Why somebody should look at a sale again. */
export const POS_FLAGS = {
  stock: 'Sold more than was in stock', price: 'Sold at another price', discount: 'More discount than allowed', number: 'Bill number was already used', late: 'Arrived after the shift was closed', clock: 'The clock of the device was wrong',
} as const;
export type PosFlag = keyof typeof POS_FLAGS;
export const POS_LIMITS = { lines: 100, qty: 10_000, products: 5000, offlineDays: 7 } as const;

/** What the customer pays for one piece, GST included. The product's own price is before GST unless the counter says otherwise. */
export function shelfPrice(p: { mrpPaise: number; offerPaise: number | null; tiers?: PriceTier[]; gstBp: number }, o: { withGst: boolean; registered: boolean }, qty = 1) {
  const tier = tierPrice(p.mrpPaise, p.tiers, qty).pricePaise, own = Math.min(p.offerPaise ?? p.mrpPaise, tier);
  return o.withGst || !o.registered ? own : Math.round((own * (10_000 + p.gstBp)) / 10_000);
}

export interface PosLine { unitPaise: number; qty: number; offPaise: number; gstBp: number }

/** One discount on the whole bill, shared over the lines by their value; the last paise go to the biggest line. */
export function shareOff(lines: PosLine[], billOffPaise: number): number[] {
  const worth = lines.map((l) => Math.max(0, l.qty * l.unitPaise - l.offPaise)), all = worth.reduce((a, b) => a + b, 0);
  const off = Math.min(Math.max(0, billOffPaise), all);
  if (!off) return lines.map(() => 0);
  const parts = worth.map((w) => Math.floor((w * off) / all));
  let left = off - parts.reduce((a, b) => a + b, 0);
  for (const i of worth.map((_, k) => k).sort((a, b) => worth[b] - worth[a])) { const more = Math.min(left, worth[i] - parts[i]); parts[i] += more; left -= more; }
  return parts;
}

/**
 * The bill: prices with GST taken apart into the value before GST, as an invoice needs it. Rounding one piece and
 * multiplying would make 100 pieces of ₹10 cost ₹999, so the whole line is taken apart and the rest shown as discount.
 */
export function posBill(lines: PosLine[], billOffPaise: number, registered: boolean, intraState = true) {
  const share = shareOff(lines, billOffPaise);
  const net = (paise: number, gstBp: number) => (registered ? (paise * 10_000) / (10_000 + gstBp) : paise);
  const items = lines.map((l, i) => {
    const taxable = Math.round(net(Math.max(0, l.qty * l.unitPaise - l.offPaise - share[i]), l.gstBp)), unitPaise = Math.max(Math.round(net(l.unitPaise, l.gstBp)), Math.ceil(taxable / l.qty));
    return { qty: l.qty, unitPaise, discountPaise: l.qty * unitPaise - taxable, gstBp: l.gstBp };
  });
  const calc = computeInvoice(items, { intraState, registered });
  const shelfPaise = lines.reduce((n, l) => n + l.qty * l.unitPaise, 0), offPaise = lines.reduce((n, l, i) => n + Math.min(l.offPaise, l.qty * l.unitPaise) + share[i], 0);
  return { items, share, shelfPaise, offPaise, ...calc };
}
/** How much was taken off the shelf price, in percent with two places. */
export const offPct = (shelfPaise: number, offPaise: number) => (shelfPaise ? Math.round((offPaise / shelfPaise) * 10_000) / 100 : 0);

/** GST by rate for the foot of the receipt. */
export function gstByRate(items: { gstBp: number }[], lines: { taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number }[]) {
  const by = new Map<number, { gstBp: number; taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number }>();
  items.forEach((it, i) => {
    const r = by.get(it.gstBp) ?? { gstBp: it.gstBp, taxablePaise: 0, cgstPaise: 0, sgstPaise: 0, igstPaise: 0 }, l = lines[i];
    r.taxablePaise += l.taxablePaise; r.cgstPaise += l.cgstPaise; r.sgstPaise += l.sgstPaise; r.igstPaise += l.igstPaise;
    by.set(it.gstBp, r);
  });
  return [...by.values()].sort((a, b) => a.gstBp - b.gstBp);
}

/** Bills made without internet have a number series of their own per counter, so that a real number can be printed at once. */
export const counterNumber = (code: string, fy: string, n: number) => `${code}/${fy}/${String(n).padStart(4, '0')}`;
export interface OfflineSeries { fy: string; next: number }
/** The next number of the counter; a new financial year begins at 1 again. */
export function takeOffline(s: OfflineSeries, at: Date): { fy: string; n: number; after: OfflineSeries } {
  const fy = financialYear(at), n = s.fy === fy ? s.next : 1;
  return { fy, n, after: { fy, next: n + 1 } };
}

export interface ShiftSums { openingPaise: number; cashPaise: number; cashBackPaise: number; inPaise: number; outPaise: number }
/** What should be in the drawer. */
export const drawerPaise = (s: ShiftSums) => s.openingPaise + s.cashPaise + s.inPaise - s.cashBackPaise - s.outPaise;

/**
 * Splits what was handed over: `paid` never comes to more than the bill, and change is given from cash only.
 * Null when it cannot be right (too much by card, for example).
 */
export function settle(totalPaise: number, given: { mode: PosMode; amountPaise: number }[]): { paid: { mode: PosMode; amountPaise: number }[]; changePaise: number; duePaise: number } | null {
  const other = given.filter((g) => g.mode !== 'cash' && g.amountPaise > 0), cash = given.filter((g) => g.mode === 'cash').reduce((n, g) => n + g.amountPaise, 0);
  const noncash = other.reduce((n, g) => n + g.amountPaise, 0);
  if (noncash > totalPaise) return null;
  const cashPaid = Math.min(cash, totalPaise - noncash);
  return { paid: [...other, ...(cashPaid ? [{ mode: 'cash' as const, amountPaise: cashPaid }] : [])], changePaise: cash - cashPaid, duePaise: totalPaise - noncash - cashPaid };
}

/** The value of some of a line's pieces that come back. The last pieces take whatever is left of the line. */
export function returnValue(line: { taxablePaise: number; qty: number; returnedQty: number; creditedPaise: number }, qty: number) {
  const left = line.qty - line.returnedQty, open = line.taxablePaise - line.creditedPaise;
  return qty >= left ? Math.max(0, open) : Math.min(open, Math.round((line.taxablePaise * qty) / line.qty));
}

/** The address behind a UPI QR code; the customer's app opens with the amount filled in. */
export function upiAddress(o: { vpa: string; name: string; amountPaise: number; note: string }) {
  const q = [['pa', o.vpa], ['pn', o.name.slice(0, 50)], ['am', (o.amountPaise / 100).toFixed(2)], ['cu', 'INR'], ['tn', o.note.slice(0, 50)]];
  return `upi://pay?${q.map(([k, v]) => `${k}=${encodeURIComponent(v).replace(/%40/g, '@')}`).join('&')}`;
}
export const isVpa = (v: string) => /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z][a-zA-Z0-9]{1,63}$/.test(v);

/** Finds what was scanned or typed: the exact barcode or code first, then every word somewhere in the name. */
export function findProducts<T extends { name: string; code: string | null; barcode: string | null; category?: string | null }>(list: T[], text: string, most = 40): { exact: T | null; rows: T[] } {
  const q = text.trim().toLowerCase();
  if (!q) return { exact: null, rows: list.slice(0, most) };
  const exact = list.find((p) => p.barcode?.toLowerCase() === q) ?? list.find((p) => p.code?.toLowerCase() === q) ?? null;
  const words = q.split(/\s+/), rows: T[] = [];
  for (const p of list) {
    const hay = `${p.name} ${p.code ?? ''} ${p.barcode ?? ''} ${p.category ?? ''}`.toLowerCase();
    if (words.every((w) => hay.includes(w))) { rows.push(p); if (rows.length >= most) break; }
  }
  return { exact, rows };
}
