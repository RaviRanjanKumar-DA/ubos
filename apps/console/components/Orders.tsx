'use client';

import { useCallback, useEffect, useState } from 'react';
import { ApiError, platformApi, rupees } from '@ubos/ui/api';
import { useCan } from './Access';
import { invoiceUrl } from '../lib/paths';
import { customerHref } from '../lib/nav';

interface PlatformOrder {
  id: string; number: string; cycle: string; status: 'pending' | 'paid' | 'cancelled'; totalPaise: number; createdAt: string; paidAt: string | null; paymentRef: string | null; paidVia?: string | null; invoiceId?: string | null;
  items: { name: string; quantity: number; kind: string }[]; tenant: { id: string; name: string; slug: string } | null;
}

/** Orders placed by organizations; the Platform Owner confirms the payment, which applies the licences. */
export function Orders({ onChanged }: { onChanged: () => void }) {
  const canPay = useCan('billing.manage');
  const [orders, setOrders] = useState<PlatformOrder[] | null>(null);
  const [status, setStatus] = useState<'' | 'pending' | 'paid' | 'cancelled'>('pending');
  const [paying, setPaying] = useState<PlatformOrder | null>(null);
  const [ref, setRef] = useState('');
  const [error, setError] = useState('');
  const load = useCallback(() => {
    platformApi<PlatformOrder[]>('/platform/v1/orders').then(setOrders).catch((e) => setError(e.message));
  }, []);
  useEffect(() => { load(); }, [load]);
  const shown = orders?.filter((o) => !status || o.status === status) ?? [];

  async function markPaid(e: React.FormEvent) {
    e.preventDefault();
    if (!paying) return;
    try {
      await platformApi(`/platform/v1/orders/${paying.id}/mark-paid`, { method: 'POST', body: { paymentRef: ref } });
      setPaying(null); setRef(''); load(); onChanged();
    } catch (err) { setError(err instanceof ApiError ? err.message : 'Failed'); }
  }

  return (
    <>
      <div className="row" style={{ marginBottom: 10 }}>
        {(['pending', 'paid', 'cancelled', ''] as const).map((s) => (
          <button key={s || 'all'} className={`chip ${status === s ? 'on' : ''}`} onClick={() => setStatus(s)}>
            {s === '' ? 'All' : s === 'pending' ? 'Waiting for payment' : s === 'paid' ? 'Paid' : 'Cancelled'}
            {s && orders && <span className="count">{orders.filter((o) => o.status === s).length}</span>}
          </button>
        ))}
      </div>
      {error && <div className="error">{error}</div>}
      <div className="card" style={{ padding: 0, marginBottom: 14 }}>
        <div className="table-wrap">
          <table className="table" style={{ minWidth: 760 }}>
            <thead><tr><th>Order</th><th>Organization</th><th>Items</th><th>Total</th><th>Status</th><th /></tr></thead>
            <tbody>
              {shown.map((o) => (
                <tr key={o.id}>
                  <td><b>{o.number}</b><div className="small muted">{new Date(o.createdAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })} · {o.cycle.replace('_', '-')}</div></td>
                  <td>{o.tenant ? <a href={customerHref(o.tenant.id)}>{o.tenant.name}</a> : '—'}<div className="small muted">{o.tenant?.slug}</div></td>
                  <td className="small">{o.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')}</td>
                  <td>{rupees(o.totalPaise)}</td>
                  <td>
                    <span className={`badge ${o.status === 'paid' ? 'ok' : o.status === 'pending' ? 'warn' : 'grey'}`}>{o.status}</span>
                    {o.paymentRef && <div className="small muted">ref {o.paymentRef}{o.paidVia === 'online' ? ' · paid online' : ''}</div>}
                    {o.invoiceId && <a className="small" href={invoiceUrl(o.invoiceId)} target="_blank" rel="noreferrer">Invoice</a>}
                  </td>
                  <td style={{ textAlign: 'right' }}>{o.status === 'pending' && canPay && <button className="btn sm" onClick={() => setPaying(o)}>Mark paid</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {orders && !shown.length && <div className="empty">No orders here.</div>}
        </div>
      </div>
      {paying && (
        <div className="modal-bg" onClick={() => setPaying(null)}>
          <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={markPaid}>
            <h2>Confirm payment · {paying.number}</h2>
            <p className="small">{paying.tenant?.name} · {rupees(paying.totalPaise)}. Licence lines switch the plan, add the licences and extend validity by the billing cycle.</p>
            <div className="field"><label>Payment reference (UTR / UPI / receipt no.)</label><input className="input" value={ref} onChange={(e) => setRef(e.target.value)} required minLength={2} autoFocus /></div>
            <div className="row end">
              <button type="button" className="btn ghost" onClick={() => setPaying(null)}>Cancel</button>
              <button className="btn">Mark paid</button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
