import type { ReturnReason, StoreReturnStatus, StoreState } from '@ubos/shared';
import type { ShopInfo } from './shop';

/** The team's side of the online store (8.33). */
export const STORE = '/api/v1/store';
export type StoreView = 'todo' | 'sent' | 'delivered' | 'cod' | 'returns' | 'refund' | 'left' | 'all';
export interface StoreHome {
  store: (Omit<ShopInfo, 'ink' | 'everywhere'> & { isOpen: boolean; pricesWithGst: boolean; locationId: string | null; areas: string }) | null; url: string | null; suggest: { name: string; slug: string; careMobile: string | null; careEmail: string | null };
  billing: boolean; registered: boolean; online: boolean; orders: boolean; locations: { id: string; name: string }[]; products: number; counts: { todo: number; returns: number; refund: number; cod: number }; canManage: boolean; canProducts: boolean; canDispatch: boolean;
}
export interface StoreRow { id: string; number: string | null; state: StoreState; createdAt: string; name: string; mobile: string | null; city: string | null; way: 'ship' | 'pickup'; pay: 'online' | 'cod'; pieces: number; what: string; totalPaise: number; duePaise: number; owedPaise: number; problem: string | null; asked: boolean; leadId: string }
export interface StoreReturnRow { id: string; status: StoreReturnStatus; reason: ReturnReason; note: string | null; reply: string | null; items: { line: number; qty: number }[]; creditPaise: number; createdAt: string }
export interface StoreOne extends StoreRow {
  email: string | null; address: string | null; pincode: string | null; stateName: string; gstin: string | null; note: string | null; lines: { name: string; qty: number; unitPaise: number; offPaise: number; back: number; canComeBack: number }[]; goodsPaise: number; offPaise: number; coupon: string | null; shipPaise: number; codPaise: number; paidPaise: number;
  paymentRef: string | null; refundRef: string | null; cancelledBy: string | null; cancelReason: string | null; link: string; order: { id: string; number: string; status: string } | null; invoice: { id: string; number: string } | null; canCancel: boolean; returns: StoreReturnRow[]; canManage: boolean;
}
export interface StoreItem { id: string; name: string; description: string | null; category: string | null; mrpPaise: number; offerPaise: number | null; trackStock: boolean; inStore: boolean; variantGroup: string | null; variantName: string | null; madeIn: string | null; photos: string[]; accessKind: string | null }
