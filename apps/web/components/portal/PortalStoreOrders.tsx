'use client';

import { STORE_STATES, type StoreState } from '@ubos/shared';
import { inr } from '@/lib/money';

export interface PortalStoreOrder { id: string; store: string; number: string | null; state: StoreState; createdAt: string; what: string; totalPaise: number; link: string }

/** Customer portal: what the customer ordered in the online store. Each opens the page to follow, cancel or return it. */
export function PortalStoreOrders({ rows }: { rows: PortalStoreOrder[] }) {
  return (
    <ul className="portal-list mb-4">
      {rows.map((o) => <li key={o.id}><div><b>{o.what}</b><div className="small muted">{[o.number, new Date(o.createdAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' }), inr(o.totalPaise), STORE_STATES[o.state].label].filter(Boolean).join(' · ')}</div></div><a className="btn sm outline" href={o.link} target="_blank" rel="noreferrer">Open</a></li>)}
    </ul>
  );
}
