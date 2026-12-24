// Slice 8.20: buying. Suppliers, purchase orders and bills, goods sent back, and what is owed to whom. Whole paise, IST days as YYYY-MM-DD.
import { addDays } from './attendance';
import { dayGap } from './business-setup';
import { computeInvoice, type GstLineInput } from './gst';

export const PURCHASE_ORDER_STATUSES = { draft: 'Draft', sent: 'Sent', part: 'Partly arrived', received: 'All arrived', closed: 'Closed', cancelled: 'Cancelled' } as const;
export type PurchaseOrderStatus = keyof typeof PURCHASE_ORDER_STATUSES;
/** Goods can still arrive on these. */
export const ORDER_OPEN: PurchaseOrderStatus[] = ['draft', 'sent', 'part'];
export const MSME_KINDS = { no: 'No, or not known', micro: 'Micro enterprise', small: 'Small enterprise' } as const;
export type MsmeKind = keyof typeof MSME_KINDS;

/** MSMED Act s.15: a micro or small supplier is paid within the agreed days, at most 45, and within 15 when nothing is agreed. */
export const MSME_MAX_DAYS = 45, MSME_PLAIN_DAYS = 15;
/** CGST s.16(2): input tax credit is reversed when the supplier is not paid within 180 days of the bill. */
export const ITC_PAY_DAYS = 180;

export const msmePayBy = (from: string, msme: string, payDays: number | null) =>
  msme === 'micro' || msme === 'small' ? addDays(from, payDays === null ? MSME_PLAIN_DAYS : Math.min(payDays, MSME_MAX_DAYS)) : null;
/** When a bill is due if nobody types a day: the agreed days, or the day the law sets. */
export const billDueOn = (billedOn: string, s: { msme: string; payDays: number | null }) => (s.payDays === null ? msmePayBy(billedOn, s.msme, null) : addDays(billedOn, s.payDays));

/** What to watch out for on an unpaid bill: the day by law for a small supplier, and the GST credit. */
export function billWarning(b: { payBy: string | null; billedOn: string; gstClaimable: boolean; reverseCharge: boolean; gstPaise: number }, today: string): { kind: 'msme' | 'itc'; day: string; late: boolean } | null {
  if (b.payBy && dayGap(today, b.payBy) <= 7) return { kind: 'msme', day: b.payBy, late: b.payBy < today };
  const last = addDays(b.billedOn, ITC_PAY_DAYS);
  if (b.gstClaimable && !b.reverseCharge && b.gstPaise > 0 && dayGap(today, last) <= 30) return { kind: 'itc', day: last, late: last < today };
  return null;
}

/** How far the supplier's own rounding of the total may be from ours. */
export const MAX_ROUND_PAISE = 1000;

/** The sums of a purchase bill. On reverse charge the GST is worked out but not paid to the supplier. Null when the typed total cannot be right. */
export function computePurchase(items: GstLineInput[], o: { intraState: boolean; reverseCharge?: boolean; typedTotalPaise?: number | null }) {
  const c = computeInvoice(items, { intraState: o.intraState, registered: true });
  const tax = c.cgstPaise + c.sgstPaise + c.igstPaise;
  const exact = o.reverseCharge ? c.taxablePaise : c.taxablePaise + tax;
  const totalPaise = o.typedTotalPaise ?? Math.round(exact / 100) * 100;
  const roundOffPaise = totalPaise - exact;
  return Math.abs(roundOffPaise) > MAX_ROUND_PAISE ? null : { ...c, roundOffPaise, totalPaise };
}

export interface ReturnedLine { itemId: string; qty: number; taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number }
/** The value of pieces sent back: their share of the bill line. The last pieces take what is left, so paise never go missing. */
export function computeReturn(items: { id: string; qty: number; returnedQty: number; taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number }[], lines: { itemId: string; qty: number }[], o: { reverseCharge: boolean; leftPaise: number }) {
  const out: ReturnedLine[] = [];
  for (const l of lines) {
    const i = items.find((x) => x.id === l.itemId);
    if (!i || l.qty < 1 || i.returnedQty + l.qty > i.qty) return null;
    const share = (paise: number) => Math.round((paise * (i.returnedQty + l.qty)) / i.qty) - Math.round((paise * i.returnedQty) / i.qty);
    out.push({ itemId: i.id, qty: l.qty, taxablePaise: share(i.taxablePaise), cgstPaise: share(i.cgstPaise), sgstPaise: share(i.sgstPaise), igstPaise: share(i.igstPaise) });
  }
  const sum = (f: (l: ReturnedLine) => number) => out.reduce((n, l) => n + f(l), 0);
  const head = { taxablePaise: sum((l) => l.taxablePaise), cgstPaise: sum((l) => l.cgstPaise), sgstPaise: sum((l) => l.sgstPaise), igstPaise: sum((l) => l.igstPaise) };
  const exact = head.taxablePaise + (o.reverseCharge ? 0 : head.cgstPaise + head.sgstPaise + head.igstPaise);
  const all = items.every((i) => i.returnedQty + (lines.find((l) => l.itemId === i.id)?.qty ?? 0) === i.qty);
  const totalPaise = all ? o.leftPaise : Math.min(o.leftPaise, Math.round(exact / 100) * 100);
  return { lines: out, ...head, roundOffPaise: totalPaise - exact, totalPaise };
}

export interface OwedBill { id: string; billedOn: string; owedPaise: number }
export interface GivenMoney { billId: string | null; kind: string; paise: number }
/**
 * Shares a supplier's money out over their bills: money meant for a bill goes there first, everything else pays the
 * oldest bills. What is left is an advance. Null when more came back from the supplier than was ever left over.
 * Always worked out from the start, so a voided payment, a cancelled bill or a return needs no special case.
 */
export function shareMoney(bills: OwedBill[], money: GivenMoney[]): { paid: Map<string, number>; advancePaise: number } | null {
  const paid = new Map(bills.map((b) => [b.id, 0]));
  const give = (b: OwedBill, paise: number) => { const n = Math.min(paise, b.owedPaise - paid.get(b.id)!); paid.set(b.id, paid.get(b.id)! + n); return paise - n; };
  let pool = 0;
  for (const m of money) {
    const b = m.billId ? bills.find((x) => x.id === m.billId) : undefined;
    pool += m.kind === 'refund' ? -m.paise : b ? give(b, m.paise) : m.paise;
  }
  if (pool < 0) return null;
  for (const b of [...bills].sort((x, y) => x.billedOn.localeCompare(y.billedOn))) pool = give(b, pool);
  return { paid, advancePaise: pool };
}

/** The status an order has from what has arrived. */
export const arrivedStatus = (items: { qty: number; receivedQty: number }[], before: PurchaseOrderStatus): PurchaseOrderStatus =>
  items.every((i) => i.receivedQty >= i.qty) ? 'received' : items.some((i) => i.receivedQty > 0) ? 'part' : before === 'draft' ? 'draft' : 'sent';

/** How many to order of something that ran low: back up to twice the reorder level. */
export const reorderQty = (available: number, reorderLevel: number) => Math.max(1, reorderLevel * 2 - available);

/** The order as a message for WhatsApp or email. */
export function orderText(o: { number: string; buyer: string; supplier: string; expected: string | null; address: string | null; note: string | null; total: string; items: { description: string; qty: number; rate: string }[] }) {
  return [`Hello ${o.supplier},`, '', `Please send us the following. Purchase order ${o.number}:`, '', ...o.items.map((i, n) => `${n + 1}. ${i.description}: ${i.qty} x ${i.rate}`), '', `Total with GST: ${o.total}`, ...(o.expected ? [`Needed by: ${o.expected}`] : []), ...(o.address ? [`Deliver to: ${o.address}`] : []), ...(o.note ? ['', o.note] : []), '', 'Please write the order number on your bill.', '', o.buyer].join('\n');
}
