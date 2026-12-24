import type { ServiceStatus, SetupPartnerKind } from '@ubos/shared';
import { api } from '@/lib/api';

export interface Offer {
  id: string; stepKey: string; title: string; details: string | null; papers: string | null; days: number; partnerKind: SetupPartnerKind; partner: string | null; city: string | null;
  feePaise: number; chargePaise: number; gstPaise: number; payUbosPaise: number;
}
export interface Offers { onlinePay: boolean; offers: Offer[] }
export interface ServiceOrder {
  id: string; number: string; stepKey: string; title: string; status: ServiceStatus; partner: string; partnerKind: SetupPartnerKind; feePaise: number; payUbosPaise: number; createdAt: string; doneAt: string | null;
  reference: string | null; closedNote: string | null; feePaid: boolean; refunded: boolean; orderId: string | null; mayCancel: boolean;
}
export interface ThreadMessage { id: string; by: 'customer' | 'partner'; author: string; body: string; createdAt: string }
export interface ThreadPaper { id: string; by: 'customer' | 'partner'; title: string; fileName: string; saved: boolean; createdAt: string }
export interface ServiceOrderDetail extends ServiceOrder {
  note: string | null; messages: ThreadMessage[]; papers: ThreadPaper[];
  partnerContact: { name: string; person: string | null; email: string; mobile: string | null; city: string | null; membershipNo: string | null; payTo: string | null } | null;
}

export const services = <T,>(path: string, method = 'GET', body?: unknown) => api<T>(`/api/v1/business/services${path}`, { method, body, noWorkspace: true });

/** Opens the secure payment page for the service charge. */
export async function payService(id: string) { window.location.href = (await services<{ url: string }>(`/${id}/pay`, 'POST')).url; }

export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  URL.revokeObjectURL(url);
}
