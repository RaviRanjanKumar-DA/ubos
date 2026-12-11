'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ORDER_STATUS_LABELS, type OrderStatus } from '@ubos/shared';
import { api, ApiError } from '@/lib/api';
import { useShell } from '@/components/AppShell';
import { money } from '@/lib/money';
import { ORDER_TONE } from '@/lib/orders';

interface Row { id: string; number: string; status: OrderStatus; customer: string; totalPaise: number; currency: string; units: number; sent: number; createdAt: string; expectedAt: string | null }
const VIEWS: [string, string][] = [['open', 'Open'], ['draft', 'Drafts'], ['delivered', 'Delivered'], ['cancelled', 'Cancelled'], ['all', 'All']];
const day = (d: string | null) => (d ? new Date(d).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' }) : '—');

/** Sales orders (6.11): made from quotes or products on a lead, confirmed to hold stock, then dispatched. */
export default function OrdersPage() {
  const { version } = useShell();
  const [view, setView] = useState('open');
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => {
    api<Row[]>(`/api/v1/orders?${new URLSearchParams({ status: view, ...(q.trim() ? { q: q.trim() } : {}) })}`).then(setRows).catch((e) => setErr(e instanceof ApiError ? e.message : 'Failed'));
  }, [view, q]);
  useEffect(() => { const t = setTimeout(load, q ? 250 : 0); return () => clearTimeout(t); }, [load, q, version]);
  return (
    <>
      <div className="page-head"><div><h1>Sales orders</h1><p className="small muted page-note">Make an order from a quote (lead → Quotes → Order) or from products. Confirming holds the stock; dispatch it in one or more parts.</p></div></div>
      {err && <div className="error">{err}</div>}
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
        <div className="chips">{VIEWS.map(([k, label]) => <button key={k} type="button" className={`chip${view === k ? ' on' : ''}`} onClick={() => setView(k)}>{label}</button>)}</div>
        <input className="input" style={{ maxWidth: 260 }} placeholder="Order number or customer" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="card table-wrap">
        {!rows ? <p className="muted">Loading…</p> : !rows.length ? <p className="muted small">No orders here.</p> : (
          <table className="table">
            <thead><tr><th>Order</th><th>Customer</th><th>Status</th><th>Sent</th><th>Expected</th><th style={{ textAlign: 'right' }}>Total</th></tr></thead>
            <tbody>{rows.map((o) => (
              <tr key={o.id}>
                <td><Link href={`/app/orders/${o.id}`}><b>{o.number}</b></Link><div className="small muted">{day(o.createdAt)}</div></td>
                <td>{o.customer}</td>
                <td><span className={`badge ${ORDER_TONE[o.status] ?? 'grey'}`}>{ORDER_STATUS_LABELS[o.status] ?? o.status}</span></td>
                <td className="small">{o.sent} / {o.units}</td>
                <td className="small">{day(o.expectedAt)}</td>
                <td style={{ textAlign: 'right' }}><b>{money(o.totalPaise, o.currency)}</b></td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </div>
    </>
  );
}
