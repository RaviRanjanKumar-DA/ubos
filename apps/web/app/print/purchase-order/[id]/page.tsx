'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { GST_STATES } from '@ubos/shared';
import { Message } from '@/components/ui';
import { api } from '@/lib/api';
import { inr } from '@/lib/money';
import { BUY, dayText, type OrderView } from '@/lib/purchases';

/** Printable purchase order. */
export default function PurchaseOrderPrint() {
  const { id } = useParams<{ id: string }>();
  const [o, setO] = useState<OrderView | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { api<OrderView>(`${BUY}/orders/${id}`).then(setO).catch((e) => setError(e instanceof Error ? e.message : 'Could not load the order')); }, [id]);
  if (!o) return <div className="m-6">{error ? <Message kind="error">{error}</Message> : 'Loading…'}</div>;
  const b = o.buyer, s = o.supplier;
  const Total = ({ label, paise }: { label: string; paise: number }) => <div><span>{label}</span><b>{inr(paise, 2)}</b></div>;
  return (
    <div className="min-h-screen p-6">
      <div className="no-print mx-auto mb-3 flex max-w-[820px] justify-between"><a className="btn ghost sm" href={`/app/purchases/orders/${id}`}>Back to the order</a><button className="btn sm" onClick={() => window.print()}>Print / Save as PDF</button></div>
      <div className="print-sheet">
        {o.status === 'cancelled' && <div className="text-right font-bold text-destructive">CANCELLED</div>}
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="m-0 text-xl">{b.legalName}</h1>
            <div className="small whitespace-pre-wrap">{b.address}</div>
            <div className="small">{[b.phone, b.email].filter(Boolean).join(' · ')}</div>
            {b.gstin && <div className="small"><b>GSTIN:</b> {b.gstin}</div>}
          </div>
          <div className="text-right">
            <div className="text-xl font-bold tracking-wide">PURCHASE ORDER</div>
            <div><b>{o.number}</b></div>
            <div className="small">Date: {dayText(o.orderedOn)}</div>
            {o.expectedOn && <div className="small">Needed by: <b>{dayText(o.expectedOn)}</b></div>}
          </div>
        </div>
        <div className="print-parties">
          <div>
            <div className="small muted">To</div>
            <b>{s.name}</b>
            {s.address && <div className="small whitespace-pre-wrap">{s.address}</div>}
            <div className="small">{[s.contactName, s.mobile, s.email].filter(Boolean).join(' · ')}</div>
            {s.gstin && <div className="small"><b>GSTIN:</b> {s.gstin}</div>}
          </div>
          <div className="text-right"><div className="small muted">Deliver to</div><div className="small whitespace-pre-wrap">{b.address ?? b.legalName}</div>{b.stateCode && <b>{GST_STATES[b.stateCode]}</b>}</div>
        </div>
        <div className="table-wrap"><table>
          <thead><tr><th>#</th><th>Item</th><th>HSN / SAC</th><th className="num">Qty</th><th className="num">Rate</th><th className="num">Discount</th><th className="num">GST</th></tr></thead>
          <tbody>{o.items.map((i, n) => <tr key={i.id}><td>{n + 1}</td><td>{i.description}</td><td>{i.hsnSac ?? ''}</td><td className="num">{i.qty}</td><td className="num">{inr(i.unitPaise, 2)}</td><td className="num">{i.discountPaise ? inr(i.discountPaise, 2) : ''}</td><td className="num">{i.gstBp / 100}%</td></tr>)}</tbody>
        </table></div>
        <div className="quote-totals mt-3">
          <Total label="Taxable value" paise={o.taxablePaise} />
          {o.igstPaise > 0 ? <Total label="IGST" paise={o.igstPaise} /> : o.cgstPaise > 0 && <><Total label="CGST" paise={o.cgstPaise} /><Total label="SGST" paise={o.sgstPaise} /></>}
          {o.roundOffPaise !== 0 && <Total label="Round off" paise={o.roundOffPaise} />}
          <div className="grand"><span>Total</span><b>{inr(o.totalPaise, 2)}</b></div>
        </div>
        <p className="small"><b>Amount in words:</b> {o.words}</p>
        {o.note && <p className="small whitespace-pre-wrap">{o.note}</p>}
        <p className="small">Please write the order number on your bill.</p>
        <p className="small mt-7 text-right">For {b.legalName}<br /><br />Authorised signatory</p>
      </div>
    </div>
  );
}
