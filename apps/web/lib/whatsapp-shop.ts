import type { FeedGap, ShopGoods } from '@ubos/shared';
import type { Tone } from '@/components/ui';

/** The shop inside WhatsApp (8.25): the API path and what comes back. */
export const WA_SHOP = '/api/v1/whatsapp-shop';

export interface ShopSettings {
  connected: boolean; razorpay: boolean; canSetUp: boolean; saved: boolean; line: { id: string; name: string } | null; elsewhere: boolean;
  catalogId: string; payConfig: string; goods: ShopGoods; autoReply: boolean; gallery: { isActive: boolean; url: string; feedUrl: string } | null;
  products: { id: string; name: string; category: string | null; pricePaise: number; gap: FeedGap | null }[]; newOrders: number; allOrders: number;
}
export interface ShopProduct { id: string; name: string; category: string | null; pricePaise: number; ready: boolean }
export interface ChatOrder {
  id: string; items: { name: string; qty: number }[]; unknownLines: number; note: string | null; totalPaise: number; askedPaise: number;
  status: 'new' | 'ordered' | 'billed' | 'closed'; salesOrderId: string | null; invoiceId: string | null; invoiceNumber: string | null; createdAt: string;
}
export type PayStatus = 'pending' | 'paid' | 'failed' | 'expired';
export interface ChatPayment { id: string; invoiceId: string; invoice: string | null; amountPaise: number; status: PayStatus; problem: string | null; expiresAt: string }
export interface ChatShopData {
  whatsapp: boolean; catalogue: boolean; inChatPay: boolean; orders: ChatOrder[]; payments: ChatPayment[]; bills: { id: string; number: string; duePaise: number }[];
  can: { order: boolean; bill: boolean; issue: boolean };
}

export const PAY_TONE: Record<PayStatus, Tone> = { pending: 'brand', paid: 'ok', failed: 'bad', expired: 'grey' };
