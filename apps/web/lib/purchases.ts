import type { AgeBucket, LotKind } from '@ubos/shared';
import { billDueOn } from '@ubos/shared';
import type { Tone } from '@/components/ui';
import type { BillProduct } from '@/components/finance/BillLines';
import { api, apiUpload } from './api';
import { emptyLine, readLines, type BillLine } from './bill-lines';
import { dayText as longDay } from './business';
import { istDay } from './ist';
import type { LotsHere } from './lots';
import { saveBlob } from './services';

/** Buying (8.20): the API paths, what comes back, and the small sums the pages share. */
export const BUY = '/api/v1/purchases';
export const buy = <T>(path: string, method = 'GET', body?: unknown) => api<T>(BUY + path, { method, ...(body === undefined ? {} : { body }) });

export interface SupplierRow { id: string; name: string; contactName: string | null; mobile: string | null; gstin: string | null; stateCode: string | null; payDays: number | null; msme: string; isArchived: boolean; duePaise: number; advancePaise: number }
export interface Warning { kind: 'msme' | 'itc'; day: string; late: boolean }
export interface OwedRow { id: string; number: string; kind: string; supplierId: string; supplier: string; billedOn: string; dueOn: string | null; totalPaise: number; duePaise: number; late: number; bucket: AgeBucket; warning: Warning | null }
export interface OwedSupplier { supplierId: string; name: string; duePaise: number; latePaise: number; bills: number; nextDue: string | null; advancePaise: number }
export interface Payables { rows: OwedRow[]; ageing: Record<AgeBucket, number>; totalPaise: number; latePaise: number; weekPaise: number; advancePaise: number; suppliers: OwedSupplier[]; canPay: boolean; canManage: boolean }
export interface BillRow { id: string; kind: string; number: string; status: string; supplier: string; billedOn: string; dueOn: string | null; late: boolean; totalPaise: number; duePaise: number; hasFile: boolean }
export interface OrderRow { id: string; number: string; status: string; supplier: string; orderedOn: string; expectedOn: string | null; late: boolean; totalPaise: number; qty: number; arrived: number }
export interface Money { id: string; billId?: string | null; kind?: string; amountPaise: number; tdsPaise: number; mode: string; reference: string | null; paidOn: string; note?: string | null; isVoided?: boolean; voidReason?: string | null; by?: string | null }
export interface SupplierView extends Omit<SupplierRow, 'duePaise' | 'advancePaise'> {
  email: string | null; address: string | null; udyam: string | null; upiId: string | null; ifsc: string | null; accountLast4: string | null; hasAccount: boolean; note: string | null; canManage: boolean; canPay: boolean; duePaise: number; advancePaise: number;
  bills: { id: string; kind: string; number: string; status: string; billedOn: string; dueOn: string | null; totalPaise: number; returnedPaise: number; duePaise: number }[]; orders: { id: string; number: string; status: string; orderedOn: string; totalPaise: number }[]; payments: Money[];
}
export interface Sums { subtotalPaise: number; discountPaise: number; taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number; roundOffPaise: number; totalPaise: number }
export interface Item { id: string; packageId: string | null; description: string; hsnSac: string | null; qty: number; unitPaise: number; discountPaise: number; gstBp: number }
export interface OrderItem extends Item { receivedQty: number; billedQty: number; lotKind: LotKind }
export interface OrderView extends Sums {
  id: string; number: string; status: string; orderedOn: string; expectedOn: string | null; note: string | null; sentAt: string | null; closeReason: string | null; items: OrderItem[]; text: string; words: string; canManage: boolean; canStock: boolean;
  buyer: { legalName: string; gstin: string | null; address: string | null; stateCode: string | null; phone: string | null; email: string | null };
  supplier: { id: string; name: string; contactName: string | null; mobile: string | null; email: string | null; gstin: string | null; address: string | null; stateCode: string | null };
  bills: { id: string; number: string; status: string; billedOn: string; totalPaise: number; duePaise: number }[];
}
export interface BillView extends Sums {
  id: string; kind: string; number: string; status: string; billedOn: string; dueOn: string | null; payBy: string | null; reverseCharge: boolean; gstClaimable: boolean; returnedPaise: number; paidPaise: number; duePaise: number; note: string | null; hasFile: boolean; fileName: string | null; cancelReason: string | null;
  items: (Item & { returnedQty: number; lotKind: LotKind; lots: LotsHere | null })[]; supplier: { id: string; name: string; gstin: string | null; msme: string }; returns: { id: string; number: string; returnedOn: string; reason: string; totalPaise: number }[]; payments: Money[]; order: { id: string; number: string } | null; location: string | null; by: string | null; canManage: boolean; canPay: boolean;
}
export interface BuyOptions { states: Record<string, string>; rates: number[]; own: { stateCode: string | null; registered: boolean }; locations: { id: string; name: string }[]; canPay: boolean; products: (BillProduct & { counted: boolean; lotKind: LotKind; lowQty: number })[] }

export const PAY_MODES: [string, string][] = [['bank', 'Bank transfer'], ['upi', 'UPI'], ['cash', 'Cash'], ['cheque', 'Cheque'], ['card', 'Card'], ['online', 'Online']];
export const modeName = (m: string) => PAY_MODES.find(([k]) => k === m)?.[1] ?? m;
export const ORDER_TONE: Record<string, Tone> = { draft: 'grey', sent: 'brand', part: 'warn', received: 'ok', closed: 'grey', cancelled: 'bad' };
export const today = () => istDay(new Date());
/** 9 Nov 2026 from 2026-11-09. */
export const dayText = (d: string | null) => (d ? longDay(d) : '—');

/** GST rates this supplier can charge: none without a GSTIN, unless the buyer pays the GST. */
export const ratesFor = (o: { rates: number[] }, s: { gstin: string | null } | null, reverseCharge = false) => (s && !s.gstin && !reverseCharge ? [0] : o.rates);
export const sameState = (own: string | null, s: { stateCode: string | null } | null) => !own || !s?.stateCode || own === s.stateCode;
export const toLine = (i: Item, qty = i.qty): BillLine => ({ description: i.description, hsnSac: i.hsnSac ?? '', qty: String(qty), unit: String(i.unitPaise / 100), discount: i.discountPaise ? String(i.discountPaise / 100) : '', gstBp: i.gstBp, packageId: i.packageId });
/** Typed lines as the server takes them; a rate the supplier cannot charge counts as none. */
export const readBuyLines = (lines: BillLine[], rates: number[], gstInside: boolean) => readLines(lines.map((l) => (rates.includes(l.gstBp) ? l : { ...l, gstBp: 0 })), gstInside).map((l, i) => ({ ...l, packageId: lines[i].packageId ?? null }));
export const lowLines = (products: BuyOptions['products']): BillLine[] => products.filter((p) => p.lowQty > 0).map((p) => ({ ...emptyLine(p.gstBp), description: p.name, packageId: p.id, qty: String(p.lowQty), unit: p.unitPaise === null ? '' : String(p.unitPaise / 100) }));
export const defaultDue = (billedOn: string, s: SupplierRow | null) => (billedOn && s ? billDueOn(billedOn, s) ?? '' : '');

/** The supplier's bill as a photo or PDF. */
export const attachBill = (id: string, file: File) => apiUpload(`${BUY}/bills/${id}/file?name=${encodeURIComponent(file.name)}`, new Blob([file], { type: 'application/octet-stream' }));
export const openBillFile = async (b: { id: string; fileName: string | null }) => saveBlob(await api<Blob>(`${BUY}/bills/${b.id}/file`), b.fileName ?? 'bill');
