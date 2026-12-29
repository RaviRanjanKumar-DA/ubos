'use client';

import { CreditNotes, type CreditNote } from '@/components/finance/CreditNotes';
import { InvoicePoints } from '@/components/loyalty/InvoicePoints';
import { Instalments } from '@/components/finance/Instalments';
import { PaymentLinks } from '@/components/finance/PaymentLinks';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { computeInvoice } from '@ubos/shared';
import { api, ApiError } from '@/lib/api';
import { askConfirm, askText } from '@/components/Dialogs';
import { BillLines, BillTotals } from '@/components/finance/BillLines';
import { readLines, type BillLine } from '@/lib/bill-lines';
import { fromIstInput, toIstInput } from '@/lib/ist';
import { inr, toPaise } from '@/lib/money';
import type { PrintedTaxDocs } from '@/lib/tax-docs';

interface Item { id: string; taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number; description: string; hsnSac: string | null; qty: number; unitPaise: number; discountPaise: number; gstBp: number }
interface Pay { id: string; receiptNumber: string | null; amountPaise: number; mode: string; reference: string | null; receivedAt: string; isVoided: boolean; voidReason: string | null }
interface Inv extends PrintedTaxDocs {
  id: string; number: string | null; status: string; leadId: string | null; issuedAt: string | null; dueAt: string | null; placeOfSupply: string; customerName: string; customerGstin: string | null; customerAddress: string | null; notes: string | null; terms: string | null;
  subtotalPaise: number; discountPaise: number; taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number; roundOffPaise: number; totalPaise: number; paidPaise: number; creditedPaise: number; debitedPaise: number; refundedPaise: number; duePaise: number; creditNotes: CreditNote[]; cancelReason: string | null;
  items: Item[]; payments: Pay[]; customer: { id: string; mobile: string | null; isWalkIn: boolean }; sellerNow: { stateCode: string; gstin: string | null; legalName: string } | null; states: Record<string, string>; rates: number[]; canEdit: boolean; canIssue: boolean;
}
const when = (d: string) => new Date(d).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium' });
const toLine = (i: Item): BillLine => ({ description: i.description, hsnSac: i.hsnSac ?? '', qty: String(i.qty), unit: String(i.unitPaise / 100), discount: i.discountPaise ? String(i.discountPaise / 100) : '', gstBp: i.gstBp });

export default function InvoiceDetail() {
  const { id } = useParams<{ id: string }>();
  const [inv, setInv] = useState<Inv | null>(null);
  const [lines, setLines] = useState<BillLine[]>([]);
  const [f, setF] = useState({ place: '', gstin: '', address: '', due: '', notes: '', terms: '' });
  const [pay, setPay] = useState<{ amount: string; mode: string; reference: string } | null>(null);
  const [msg, setMsg] = useState<{ type: 'error' | 'notice'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api<Inv>(`/api/v1/invoices/${id}`).then((d) => {
    setInv(d); setLines(d.items.map(toLine));
    setF({ place: d.placeOfSupply, gstin: d.customerGstin ?? '', address: d.customerAddress ?? '', due: d.dueAt ? toIstInput(new Date(d.dueAt)).slice(0, 10) : '', notes: d.notes ?? '', terms: d.terms ?? '' });
  }).catch((e) => setMsg({ type: 'error', text: e instanceof ApiError ? e.message : 'Could not load the invoice' })), [id]);
  useEffect(() => { load(); }, [load]);
  if (!inv) return msg ? <div className={msg.type}>{msg.text}</div> : <div className="muted">Loading…</div>;

  const draft = inv.status === 'draft' && inv.canEdit;
  const parsed = readLines(lines);
  const seller = inv.sellerNow;
  const live = draft ? computeInvoice(parsed, { intraState: f.place === seller?.stateCode, registered: !!seller?.gstin }) : inv;
  const due = Math.max(0, inv.duePaise);
  const payload = () => ({ items: parsed, placeOfSupply: f.place, customerGstin: f.gstin.trim().toUpperCase() || null, customerAddress: f.address.trim() || null, dueAt: f.due ? fromIstInput(`${f.due}T23:59`).toISOString() : null, notes: f.notes.trim() || null, terms: f.terms.trim() || null });
  const run = async (fn: () => Promise<unknown>, text: string) => { setBusy(true); setMsg(null); try { await fn(); setMsg({ type: 'notice', text }); await load(); return true; } catch (e) { setMsg({ type: 'error', text: e instanceof ApiError ? e.message : 'Failed' }); return false; } finally { setBusy(false); } };
  const save = () => run(() => api(`/api/v1/invoices/${id}`, { method: 'PUT', body: payload() }), 'Draft saved.');
  const issue = async () => { if (!(await askConfirm('Issue this invoice? It gets its number and can no longer be changed.', 'Issue'))) return; run(async () => { await api(`/api/v1/invoices/${id}`, { method: 'PUT', body: payload() }); await api(`/api/v1/invoices/${id}/issue`, { method: 'POST' }); }, 'Invoice issued.'); };
  const cancel = async () => { const reason = await askText('Why is this invoice being cancelled?'); if (reason) run(() => api(`/api/v1/invoices/${id}/cancel`, { method: 'POST', body: { reason } }), 'Invoice cancelled.'); };
  const record = async (e: React.FormEvent) => { e.preventDefault(); if (!pay) return; if (await run(() => api(`/api/v1/invoices/${id}/payments`, { method: 'POST', body: { amountPaise: toPaise(pay.amount), mode: pay.mode, reference: pay.reference.trim() || null } }), 'Payment recorded.')) setPay(null); };

  return (
    <>
      <div className="page-head">
        <div>
          <div className="small muted"><Link href="/app/invoices">Invoices</Link> / {inv.leadId ? <Link href={`/app/leads/${inv.leadId}`}>{inv.customerName}</Link> : inv.customer.isWalkIn ? inv.customerName : <Link href={`/app/customers/${inv.customer.id}`}>{inv.customerName}</Link>}{!inv.leadId && ' · Direct bill'}</div>
          <h1>{inv.number ?? 'Draft invoice'}</h1>
          {inv.eInvoice && <div className="small muted">E-invoice {inv.eInvoice.irn.slice(0, 12)}…{inv.eInvoice.ackNo ? ` · Ack. no. ${inv.eInvoice.ackNo}` : ''}</div>}
          {inv.ewayBill && <div className="small muted">E-way bill {inv.ewayBill.number}</div>}
          {inv.cancelReason && <div className="small muted">Cancelled: {inv.cancelReason}</div>}
        </div>
        <div className="row">
          {inv.status !== 'draft' && <Link className="btn outline" href={`/print/invoice/${id}`} target="_blank">Print / PDF</Link>}
          {draft && <button className="btn outline" disabled={busy} onClick={save}>Save draft</button>}
          {draft && inv.canIssue && <button className="btn" disabled={busy} onClick={issue}>Issue invoice</button>}
          {inv.status === 'issued' && inv.canEdit && due > 0 && <button className="btn outline" disabled={busy} onClick={() => run(() => api(`/api/v1/invoices/${id}/remind`, { method: 'POST' }), 'Reminder emailed.')}>Remind</button>}
          {inv.status === 'issued' && inv.canEdit && due > 0 && <button className="btn" onClick={() => setPay({ amount: String(due / 100), mode: 'upi', reference: '' })}>Record payment</button>}
          {inv.status !== 'cancelled' && inv.canIssue && inv.paidPaise === 0 && inv.creditedPaise === 0 && inv.debitedPaise === 0 && <button className="btn ghost" disabled={busy} onClick={cancel}>Cancel invoice</button>}
        </div>
      </div>
      {msg && <div className={msg.type}>{msg.text}</div>}
      {draft && !seller && <div className="error">Add your billing details first (Invoices → Billing details).</div>}
      <div className="inv-grid">
        <div className="card">
          <h2>Items</h2>
          <BillLines lines={lines} rates={inv.rates} disabled={!draft} onChange={setLines} />
          <BillTotals b={live}>
            {inv.status === 'issued' && <><div><span>Paid</span><span>{inr(inv.paidPaise, 2)}</span></div>{inv.creditedPaise > 0 && <div><span>Credit notes</span><span>−{inr(inv.creditedPaise, 2)}</span></div>}{inv.debitedPaise > 0 && <div><span>Debit notes</span><span>+{inr(inv.debitedPaise, 2)}</span></div>}{inv.refundedPaise > 0 && <div><span>Paid back</span><span>{inr(inv.refundedPaise, 2)}</span></div>}<div><b>{inv.duePaise < 0 ? 'To pay back' : 'Due'}</b><b>{inr(Math.abs(inv.duePaise), 2)}</b></div></>}
          </BillTotals>
        </div>
        <div className="card">
          <h2>Billed to</h2>
          <div className="small"><b>{inv.customerName}</b></div>
          <div className="field" style={{ marginTop: 10 }}><label htmlFor="i-g">Customer GSTIN (optional)</label><input id="i-g" className="input" disabled={!draft} maxLength={15} style={{ textTransform: 'uppercase' }} value={f.gstin} onChange={(e) => { const g = e.target.value.toUpperCase(); setF({ ...f, gstin: g, place: inv.states[g.slice(0, 2)] && g.length >= 2 ? g.slice(0, 2) : f.place }); }} /></div>
          <div className="field"><label htmlFor="i-a">Address</label><textarea id="i-a" className="input" rows={2} disabled={!draft} value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></div>
          <div className="field"><label htmlFor="i-p">Place of supply</label><select id="i-p" className="input" disabled={!draft} value={f.place} onChange={(e) => setF({ ...f, place: e.target.value })}>{Object.entries(inv.states).map(([c, n]) => <option key={c} value={c}>{n}</option>)}</select></div>
          <div className="field"><label htmlFor="i-d">Due date</label><input id="i-d" className="input" type="date" disabled={!draft} value={f.due} onChange={(e) => setF({ ...f, due: e.target.value })} /></div>
          <div className="field"><label htmlFor="i-n">Notes</label><textarea id="i-n" className="input" rows={2} disabled={!draft} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></div>
          <div className="field" style={{ marginBottom: 0 }}><label htmlFor="i-t">Terms</label><textarea id="i-t" className="input" rows={2} disabled={!draft} value={f.terms} onChange={(e) => setF({ ...f, terms: e.target.value })} /></div>
        </div>
      </div>
      {inv.status === 'issued' && <Instalments invoiceId={inv.id} totalPaise={inv.totalPaise} paidPaise={inv.paidPaise + inv.creditedPaise - inv.refundedPaise} canEdit={inv.canEdit} onChange={load} />}
      {inv.status === 'issued' && <PaymentLinks invoiceId={inv.id} duePaise={due} canEdit={inv.canEdit} mobile={inv.customer.mobile} number={inv.number ?? ''} onPaid={() => undefined} />}
      {inv.status === 'issued' && <InvoicePoints invoiceId={inv.id} version={`${inv.duePaise}:${inv.paidPaise}`} onUsed={load} />}
      <CreditNotes inv={inv} onChange={load} />
      {inv.payments.length > 0 && (
        <div className="card" style={{ marginTop: 16 }}>
          <h2>Payments</h2>
          {inv.payments.map((p) => (
            <div key={p.id} className="org-head" style={{ padding: '6px 0', borderBottom: '1px solid var(--line)', opacity: p.isVoided ? 0.55 : 1 }}>
              <span><b>{inr(p.amountPaise, 2)}</b> <span className="small muted">{p.mode}{p.reference ? ` · ${p.reference}` : ''} · {when(p.receivedAt)}{p.isVoided ? ` · voided: ${p.voidReason}` : ''}</span></span>
              <span className="row">{p.receiptNumber && <Link className="btn sm ghost" href={`/print/receipt/${p.id}`} target="_blank">Receipt</Link>}
              {!p.isVoided && inv.canEdit && <button className="btn sm ghost" onClick={async () => { const reason = await askText('Why is this payment being voided?'); if (reason) run(() => api(`/api/v1/payments/${p.id}/void`, { method: 'POST', body: { reason } }), 'Payment voided.'); }}>Void</button>}</span>
            </div>
          ))}
        </div>
      )}
      {pay && (
        <div className="modal-bg">
          <form className="modal" onSubmit={record}>
            <h2>Record payment</h2>
            <p className="small muted">{inr(due, 2)} is due.</p>
            <div className="field"><label htmlFor="p-a">Amount ₹</label><input id="p-a" className="input" required inputMode="decimal" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} /></div>
            <div className="field"><label htmlFor="p-m">Mode</label><select id="p-m" className="input" value={pay.mode} onChange={(e) => setPay({ ...pay, mode: e.target.value })}>{[['upi', 'UPI'], ['bank', 'Bank transfer'], ['card', 'Card'], ['cash', 'Cash'], ['cheque', 'Cheque'], ['online', 'Online']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
            <div className="field"><label htmlFor="p-r">Reference (optional)</label><input id="p-r" className="input" maxLength={80} value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} /></div>
            <div className="row end"><button type="button" className="btn ghost" onClick={() => setPay(null)}>Go back</button><button className="btn" disabled={busy}>Save</button></div>
          </form>
        </div>
      )}
    </>
  );
}
