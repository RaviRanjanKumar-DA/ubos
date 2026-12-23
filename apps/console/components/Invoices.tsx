'use client';

import { useEffect, useState } from 'react';
import { platformApi, rupees } from '@ubos/ui/api';
import { Badge, Message } from '@ubos/ui/kit';
import { customerHref } from '../lib/nav';
import { istDate } from '../lib/owner';
import { invoiceUrl } from '../lib/paths';

interface Inv { id: string; number: string; totalPaise: number; gstPaise: number; issuedAt: string; status: string; tenant: { id: string; name: string; slug: string } | null }

/** UBOS's own tax invoices to customers; open one to print or save as PDF. */
export function Invoices() {
  const [rows, setRows] = useState<Inv[] | null>(null);
  const [q, setQ] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { platformApi<Inv[]>('/platform/v1/invoices').then(setRows).catch((e) => setError(e.message)); }, []);
  const term = q.trim().toLowerCase();
  const shown = rows?.filter((r) => !term || r.number.toLowerCase().includes(term) || (r.tenant?.name ?? '').toLowerCase().includes(term)) ?? null;
  const total = shown?.reduce((n, r) => n + r.totalPaise, 0) ?? 0;
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <input className="input max-w-xs" placeholder="Search number or organization" value={q} onChange={(e) => setQ(e.target.value)} />
        {shown && <span className="small muted">{shown.length} invoices · {rupees(total)} incl. GST</span>}
      </div>
      <Message kind="error">{error}</Message>
      <div className="card" style={{ padding: 0 }}>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Invoice</th><th>Date</th><th>Organization</th><th className="text-right">GST</th><th className="text-right">Total</th><th>Status</th><th /></tr></thead>
            <tbody>
              {shown?.map((r) => (
                <tr key={r.id}>
                  <td><b>{r.number}</b></td>
                  <td>{istDate(r.issuedAt)}</td>
                  <td>{r.tenant ? <a href={customerHref(r.tenant.id)}>{r.tenant.name}</a> : '—'}</td>
                  <td className="text-right tabular-nums">{rupees(r.gstPaise)}</td>
                  <td className="text-right tabular-nums">{rupees(r.totalPaise)}</td>
                  <td><Badge tone={r.status === 'paid' ? 'ok' : r.status === 'void' ? 'grey' : 'warn'}>{r.status}</Badge></td>
                  <td className="text-right"><a className="btn sm ghost" href={invoiceUrl(r.id)} target="_blank" rel="noreferrer">Open</a></td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows && !error && <div className="empty">Loading…</div>}
          {shown && !shown.length && <div className="empty">No invoices yet. An invoice is made when an order is paid.</div>}
        </div>
      </div>
      <p className="small muted mt-2">Invoices use your company profile (Settings → Company profile) at the time they are issued.</p>
    </>
  );
}
