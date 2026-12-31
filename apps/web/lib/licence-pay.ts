import { askText } from '@ubos/ui/Dialogs';
import { api, ApiError } from './api';

import type { AddUserMode } from '@ubos/shared';

/** A licence price as the API quotes it (same numbers the order is placed with). */
export interface Quote {
  cycle: string; gstPct: number; lines: { productCode: string; name: string; kind: string; quantity: number; unitPaise: number; amountPaise: number }[];
  grossPaise: number; discountPaise: number; subtotalPaise: number; gstPaise: number; totalPaise: number;
  /** Users added to a running licence: the way that was priced, and the ways that are offered. */
  adding: { mode: AddUserMode; modes: AddUserMode[]; licences: number; endsAt: string } | null;
  offer: { code: string | null; name: string; label: string } | null; offerError: { code: string; message: string } | null;
}

/**
 * Sends the buyer to the payment gateway's own page for a pending UBOS order. When the gateway needs a mobile number
 * the profile does not have (Cashfree), asks for it once. The gateway brings the buyer back to Billing after paying,
 * or to the website's welcome page for a first purchase.
 */
export async function payLicenceOrder(orderId: string, phone?: string, fromWebsite = false) {
  try {
    const r = await api<{ url: string }>(`/api/v1/billing/orders/${orderId}/pay`, { method: 'POST', noWorkspace: true, body: { ...(phone ? { phone } : {}), ...(fromWebsite ? { fromWebsite } : {}) } });
    window.location.assign(r.url);
  } catch (e) {
    if (e instanceof ApiError && e.code === 'PHONE_NEEDED' && !phone) {
      const m = await askText('Mobile number for the payment page');
      if (m) return payLicenceOrder(orderId, m.replace(/\s+/g, ''), fromWebsite);
    }
    throw e;
  }
}
