import type { EinvoiceGap, TaxDocType, TaxParty, TransportMode } from '@ubos/shared';
import { api } from './api';

/** E-invoices and e-way bills (8.22): the API paths and what comes back. */
export const EINV = '/api/v1/e-invoices';
export const EWAY = '/api/v1/eway-bills';
export const send = <T>(path: string, body: unknown, method = 'POST') => api<T>(path, { method, body });

export type Turnover = 'none' | 'over5' | 'over10';
export interface GstinSetting { gstin: string; eInvoice: Turnover; from: string | null }
export interface GstinAddress { gstin: string; address: string; place: string; pincode: string }
export interface WaitingDoc { type: TaxDocType; id: string; invoiceId: string; number: string; day: string; name: string; totalPaise: number; isExport: boolean; seller: TaxParty; buyer: TaxParty; gaps: EinvoiceGap[]; daysLeft: number | null; sentAt: string | null }
export interface DoneDoc { id: string; docType: TaxDocType; invoiceId: string; number: string; status: 'registered' | 'cancelled'; irn: string; ackNo: string | null; ackAt: string | null; hasQr: boolean; cancelReason: string | null; name: string }
export interface EinvoiceStart { settings: GstinSetting[]; today: string; addresses: GstinAddress[]; waiting: WaitingDoc[]; done: DoneDoc[] }
export interface AnswerResult { registered: string[]; already: string[]; unknown: string[] }

export type Stop = Omit<TaxParty, 'gstin'>;
export interface EwayDetails { from: Stop; to: Stop; mode: TransportMode; km: number; vehicleNo: string | null; oversized: boolean; transporterId: string | null; transporterName: string | null; transDocNo: string | null; transDocDay: string | null }
export interface EwayWaiting { invoiceId: string; number: string; day: string; name: string; totalPaise: number }
export interface EwayRow { id: string; invoiceId: string; invoice: string; name: string; totalPaise: number; status: 'ready' | 'active' | 'cancelled'; number: string | null; madeOn: string | null; validTo: string | null; cancelReason: string | null; to: string; km: number; vehicleNo: string | null; suggestTo: string | null }
export interface EwayList { today: string; waiting: EwayWaiting[]; rows: EwayRow[] }
export interface EwayStart { invoiceId: string; number: string; id: string | null; status: string | null; details: EwayDetails }
/** What the invoice and note pages get for printing. */
export interface PrintedTaxDocs { eInvoice: { irn: string; ackNo: string | null; ackAt: string | null; qrSvg: string | null } | null; ewayBill: { number: string; validTo: string | null } | null }

/** Saves something made in the page as a file. */
export function saveJson(data: unknown, name: string) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' })), a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  URL.revokeObjectURL(url);
}
