'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { GST_STATES } from '@ubos/shared';
import { TaxDocsPrint } from '@/components/tax-docs/TaxDocsPrint';
import { api } from '@/lib/api';
import { inr } from '@/lib/money';
import { portalApi } from '@/lib/portal';
import type { PrintedTaxDocs } from '@/lib/tax-docs';

interface Item { id: string; description: string; hsnSac: string | null; qty: number | null; gstBp: number; taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number; totalPaise: number }
interface Note extends PrintedTaxDocs {
  id: string; kind: string; number: string; status: string; issuedAt: string; reasonText: string; note: string | null; withGst: boolean; words: string; placeOfSupply: string; stateName: string; customerName: string; customerGstin: string | null; customerAddress: string | null;
  taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number; roundOffPaise: number; totalPaise: number; items: Item[]; invoice: { id: string; number: string; issuedAt: string };
  seller: { legalName: string; gstin: string | null; stateCode: string; address: string; email: string | null; phone: string | null }; customer: { code: string; mobile: string | null; email: string | null };
}
const day = (d: string) => new Date(d).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' });

/** Printable credit or debit note with the particulars GST rule 53 asks for. */
export default function CreditNotePrint() {
  const { id } = useParams<{ id: string }>();
  const [v, setV] = useState<Note | null>(null);
  const [err, setErr] = useState('');
  const [portal, setPortal] = useState<string | null>(null);
  useEffect(() => {
    const org = new URLSearchParams(window.location.search).get('portal');
    setPortal(org);
    (org ? portalApi<Note>(org, `/credit-notes/${id}`) : api<Note>(`/api/v1/credit-notes/${id}`)).then(setV).catch((e) => setErr(e instanceof Error ? e.message : 'Could not load the note'));
  }, [id]);
  if (err) return <div className="error m-6">{err}</div>;
  if (!v) return <div className="muted m-6">Loading…</div>;
  const s = v.seller;
  const Total = ({ label, paise }: { label: string; paise: number }) => <div><span>{label}</span><b>{inr(paise, 2)}</b></div>;
  return (
    <div className="min-h-screen p-6">
      <div className="no-print mx-auto mb-3 flex max-w-[820px] justify-between">
        <a className="btn ghost sm" href={portal ? `/portal/${portal}` : `/app/invoices/${v.invoice.id}`}>{portal ? 'Back to the portal' : 'Back to the invoice'}</a>
        <button className="btn sm" onClick={() => window.print()}>Print / Save as PDF</button>
      </div>
      <div className="print-sheet">
        {v.status === 'cancelled' && <div className="text-right font-bold text-destructive">CANCELLED</div>}
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="m-0 text-xl">{s.legalName}</h1>
            <div className="small whitespace-pre-wrap">{s.address}</div>
            <div className="small">{[s.phone, s.email].filter(Boolean).join(' · ')}</div>
            {s.gstin && <div className="small"><b>GSTIN:</b> {s.gstin}</div>}
            <div className="small"><b>State:</b> {GST_STATES[s.stateCode]} ({s.stateCode})</div>
          </div>
          <div className="text-right">
            <div className="text-xl font-bold tracking-wide">{v.kind === 'debit' ? 'DEBIT NOTE' : 'CREDIT NOTE'}</div>
            <div><b>{v.number}</b></div>
            <div className="small">Date: {day(v.issuedAt)}</div>
            <div className="small">Against invoice <b>{v.invoice.number}</b> of {day(v.invoice.issuedAt)}</div>
          </div>
        </div>
        <TaxDocsPrint v={v} />
        <div className="print-parties">
          <div>
            <div className="small muted">Issued to</div>
            <b>{v.customerName}</b> <span className="small muted">({v.customer.code})</span>
            {v.customerAddress && <div className="small whitespace-pre-wrap">{v.customerAddress}</div>}
            <div className="small">{[v.customer.mobile, v.customer.email].filter(Boolean).join(' · ')}</div>
            {v.customerGstin && <div className="small"><b>GSTIN:</b> {v.customerGstin}</div>}
          </div>
          <div className="text-right"><div className="small muted">Place of supply</div><b>{v.stateName} ({v.placeOfSupply})</b></div>
        </div>
        <p className="small"><b>Reason:</b> {v.reasonText}{v.note ? `: ${v.note}` : ''}</p>
        <div className="table-wrap"><table>
          <thead><tr><th>#</th><th>Description</th><th>HSN / SAC</th><th className="num">Pieces</th><th className="num">Value</th><th className="num">GST</th><th className="num">Total</th></tr></thead>
          <tbody>
            {v.items.map((i, n) => <tr key={i.id}><td>{n + 1}</td><td>{i.description}</td><td>{i.hsnSac ?? ''}</td><td className="num">{i.qty ?? ''}</td><td className="num">{inr(i.taxablePaise, 2)}</td><td className="num">{v.withGst ? `${i.gstBp / 100}%` : '—'}</td><td className="num">{inr(i.totalPaise, 2)}</td></tr>)}
          </tbody>
        </table></div>
        <div className="quote-totals mt-3">
          <Total label="Taxable value" paise={v.taxablePaise} />
          {v.withGst && (v.igstPaise > 0 ? <Total label="IGST" paise={v.igstPaise} /> : <><Total label="CGST" paise={v.cgstPaise} /><Total label="SGST" paise={v.sgstPaise} /></>)}
          {v.roundOffPaise !== 0 && <Total label="Round off" paise={v.roundOffPaise} />}
          <div className="grand"><span>{v.kind === 'debit' ? 'Total to add' : 'Total credit'}</span><b>{inr(v.totalPaise, 2)}</b></div>
        </div>
        <p className="small"><b>Amount in words:</b> {v.words}</p>
        {!v.withGst && s.gstin && <p className="small muted">No GST is reduced by this credit note.</p>}
        <p className="small mt-7 text-right">For {s.legalName}<br /><br />Authorised signatory</p>
      </div>
    </div>
  );
}
