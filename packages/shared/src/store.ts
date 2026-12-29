import { applyCoupon, type CheckoutItem, type CouponRule } from './checkout-pages';
import { posBill, type PosLine } from './pos';

// Slice 8.33: the online store. The browser shows what the server answers; amounts are only ever worked out here.

export const STORE_LIMITS = { products: 2000, cartLines: 50, qty: 1000, photos: 6, holdMinutes: 30, openCod: 3, areas: 500, returnDays: 60, fewLeft: 5 } as const;
export const STORE_WAYS = { ship: 'Delivery', pickup: 'Collect from the shop' } as const;
export type StoreWay = keyof typeof STORE_WAYS;
export const STORE_PAYS = { online: 'Online payment', cod: 'Cash on delivery' } as const;
export type StorePay = keyof typeof STORE_PAYS;

/** Where an order stands, for the buyer and the team alike. */
export const STORE_STATES = {
  unpaid: { label: 'Not paid yet', tone: 'grey' }, left: { label: 'Left without paying', tone: 'grey' }, new: { label: 'To send', tone: 'warn' }, part: { label: 'Partly sent', tone: 'warn' }, sent: { label: 'On the way', tone: 'brand' },
  delivered: { label: 'Delivered', tone: 'ok' }, cancelled: { label: 'Cancelled', tone: 'bad' },
} as const;
export type StoreState = keyof typeof STORE_STATES;
export function storeState(o: { status: string; payExpiresAt: Date | string | null }, sales: string | null, now: Date): StoreState {
  if (o.status === 'cancelled') return 'cancelled';
  if (o.status !== 'placed') return o.status === 'pending' && o.payExpiresAt && new Date(o.payExpiresAt) > now ? 'unpaid' : 'left';
  return sales === 'partially_dispatched' ? 'part' : sales === 'dispatched' ? 'sent' : sales === 'delivered' ? 'delivered' : sales === 'cancelled' ? 'cancelled' : 'new';
}
export const RETURN_REASONS = { damaged: 'It is damaged or does not work', wrong: 'I got the wrong thing', different: 'It is not as described', size: 'It does not fit', mind: 'I do not want it any more' } as const;
export type ReturnReason = keyof typeof RETURN_REASONS;
export const STORE_RETURNS = { asked: { label: 'Asked', tone: 'warn' }, agreed: { label: 'Waiting for the goods', tone: 'brand' }, refused: { label: 'Refused', tone: 'bad' }, done: { label: 'Goods back', tone: 'ok' } } as const;
export type StoreReturnStatus = keyof typeof STORE_RETURNS;

// ── Delivery ──

/** PIN codes as typed: whole ones or beginnings ("4110"), separated by anything. Null when something else is in it. */
export function readAreas(text: string): string[] | null {
  const parts = text.split(/[\s,;]+/).filter(Boolean);
  return parts.every((p) => /^[1-9]\d{0,5}$/.test(p)) ? [...new Set(parts)] : null;
}
export const servesPin = (areas: string[], pin: string) => !areas.length || areas.some((a) => pin.startsWith(a));
export interface DeliveryRule { shipPaise: number; freeFromPaise: number | null }
export const deliveryFee = (goodsPaise: number, r: DeliveryRule, way: StoreWay) => (way === 'pickup' || (r.freeFromPaise !== null && goodsPaise >= r.freeFromPaise) ? 0 : r.shipPaise);

// ── Amounts ──

export interface StoreLine extends PosLine { packageId: string; name: string }
/**
 * A fee for delivery follows the goods: it is taxed at their rates, shared by value (composite supply). So 100 rupees
 * on a cart of half 5% and half 18% goods become two lines.
 */
export function feeLines(lines: PosLine[], feePaise: number, name: string): (PosLine & { name: string })[] {
  if (feePaise <= 0) return [];
  const by = new Map<number, number>();
  for (const l of lines) by.set(l.gstBp, (by.get(l.gstBp) ?? 0) + Math.max(0, l.qty * l.unitPaise - l.offPaise));
  const all = [...by.values()].reduce((a, b) => a + b, 0), rates = [...by].filter(([, v]) => v > 0 || !all).sort((a, b) => b[1] - a[1]);
  let left = feePaise;
  return rates.map(([gstBp, worth], i) => { const part = i === rates.length - 1 ? left : all ? Math.round((feePaise * worth) / all) : 0; left -= part; return { name, qty: 1, unitPaise: part, offPaise: 0, gstBp }; }).filter((l) => l.unitPaise > 0);
}

export interface StoreSum { lines: StoreLine[]; goodsPaise: number; offPaise: number; shipPaise: number; codPaise: number; totalPaise: number; bill: ReturnType<typeof posBill>; billLines: (PosLine & { name: string })[] }
/** Everything on one order: goods, coupon, delivery and the fee for cash on delivery, rounded to a rupee as the bill will be. */
export function storeSum(goods: StoreLine[], o: { coupon: Pick<CouponRule, 'kind' | 'value' | 'maxOffPaise' | 'packageIds'> | null; way: StoreWay; pay: StorePay; rule: DeliveryRule & { codFeePaise: number }; registered: boolean; intraState: boolean }): StoreSum {
  const priced = applyCoupon(couponItems(goods), o.coupon), lines = goods.map((l, i) => ({ ...l, offPaise: priced[i].offPaise }));
  const goodsPaise = lines.reduce((n, l) => n + l.qty * l.unitPaise, 0), offPaise = lines.reduce((n, l) => n + l.offPaise, 0);
  const shipPaise = deliveryFee(goodsPaise - offPaise, o.rule, o.way), codPaise = o.pay === 'cod' ? o.rule.codFeePaise : 0;
  const billLines = orderLines(lines, shipPaise, codPaise), bill = posBill(billLines, 0, o.registered, o.intraState);
  return { lines, goodsPaise, offPaise, shipPaise, codPaise, totalPaise: bill.totalPaise, bill, billLines };
}
/** What stands on the bill of an order: its goods, then the fees. */
export const orderLines = (lines: StoreLine[], shipPaise: number, codPaise: number): (PosLine & { name: string })[] => [...lines, ...feeLines(lines, shipPaise, 'Delivery'), ...feeLines(lines, codPaise, 'Cash on delivery fee')];
/** A coupon looks at whole lines, not at single pieces. */
export const couponItems = (lines: { packageId: string; name: string; qty: number; unitPaise: number }[]): CheckoutItem[] => lines.map((l) => ({ packageId: l.packageId, name: l.name, pricePaise: l.qty * l.unitPaise }));

/**
 * What one parcel is worth, and what a courier collects for it. The parcel that empties the order carries whatever is
 * left, so that all parcels together come to exactly the order's total.
 */
export function parcelPaise(o: { lines: { qty: number; unitPaise: number; offPaise: number }[]; totalPaise: number }, parcel: number[], before: number[]): number {
  const worth = (qty: number[]) => o.lines.reduce((n, l, i) => n + Math.round(((l.qty * l.unitPaise - l.offPaise) * (qty[i] ?? 0)) / l.qty), 0);
  const last = o.lines.every((l, i) => (parcel[i] ?? 0) + (before[i] ?? 0) >= l.qty);
  return last ? Math.max(0, o.totalPaise - worth(before)) : worth(parcel);
}

// ── What the shop shows ──

export interface StoreProduct { id: string; name: string; group: string | null; variant: string | null; category: string | null; unit: string; pricePaise: number; mrpPaise: number; left: number | null; photos: string[] }
/** Sizes and colours of one thing are products of their own and shown as one. The first that can be bought stands for all. */
export function groupProducts<T extends Pick<StoreProduct, 'id' | 'name' | 'group' | 'left'>>(list: T[]): { name: string; main: T; all: T[] }[] {
  const out = new Map<string, T[]>();
  for (const p of list) { const k = p.group ? `g:${p.group.toLowerCase()}` : p.id, had = out.get(k); if (had) had.push(p); else out.set(k, [p]); }
  return [...out.values()].map((all) => ({ name: all[0].group ?? all[0].name, main: all.find((p) => p.left !== 0) ?? all[0], all }));
}
export const productPath = (p: { id: string; name: string }) => `/p/${p.name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'product'}-${p.id}`;
export const productIdIn = (part: string): string | null => /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/.exec(part)?.[1] ?? null;
/** The last moment a return can be asked for; null when the shop takes nothing back or the goods are not there yet. */
export const returnUntil = (deliveredAt: Date | string | null, days: number): Date | null => (deliveredAt && days > 0 ? new Date(new Date(deliveredAt).getTime() + days * 86_400_000) : null);
