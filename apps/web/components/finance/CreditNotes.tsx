'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { computeCredit, computeDebit, creditedByItem, CREDIT_REASONS, creditNoteLastDay, DEBIT_REASONS, noteReason, type CreditItem, type CreditLine } from '@ubos/shared';
import { Badge, Button, Card, DataTable, Field, Input, Message, Select } from '@/components/ui';
import { askText } from '@/components/Dialogs';
import { api, ApiError } from '@/lib/api';
import { inr, toPaise } from '@/lib/money';

type Kind = 'credit' | 'debit';
export interface CreditNote { id: string; kind: Kind; number: string; status: string; reason: string; note: string | null; issuedAt: string; totalPaise: number; refundPaise: number; refundMode: string | null; refundedAt: string | null; cancelReason: string | null; items: CreditLine[] }
interface Invoice { id: string; number: string | null; status: string; issuedAt: string | null; customerGstin: string | null; totalPaise: number; igstPaise: number; creditedPaise: number; duePaise: number; items: (CreditItem & { description: string; qty: number; gstBp: number })[]; creditNotes: CreditNote[]; canIssue: boolean }

const MODES: [string, string][] = [['upi', 'UPI'], ['bank', 'Bank transfer'], ['card', 'Card'], ['cash', 'Cash'], ['cheque', 'Cheque'], ['online', 'Online']];
const istDay = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const day = (d: string) => new Date(d).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });
const word = (k: Kind) => (k === 'debit' ? 'debit note' : 'credit note');
const failed = (e: unknown) => (e instanceof ApiError ? e.message : 'Failed');

function NoteForm({ kind, inv, onDone, onClose }: { kind: Kind; inv: Invoice; onDone: () => void; onClose: () => void }) {
  const debit = kind === 'debit';
  const live = inv.creditNotes.filter((n) => n.status === 'issued' && n.kind === 'credit').flatMap((n) => n.items);
  const done = creditedByItem(live);
  const left = (i: CreditItem) => i.taxablePaise - (done.get(i.id)?.taxablePaise ?? 0);
  const hasGst = inv.items.some((i) => i.cgstPaise + i.igstPaise > 0);
  const lastDay = creditNoteLastDay(istDay(new Date(inv.issuedAt!)));
  const late = istDay(new Date()) > lastDay;
  const [reason, setReason] = useState(debit ? 'short' : 'return');
  const [note, setNote] = useState('');
  const [withGst, setWithGst] = useState(hasGst && !late);
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [pieces, setPieces] = useState<Record<string, string>>({});
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const lines = inv.items.map((i) => ({ itemId: i.id, taxablePaise: toPaise(amounts[i.id] || '0') ?? 0, qty: Number(pieces[i.id]) || null })).filter((l) => l.taxablePaise > 0);
  const calc = debit ? computeDebit(inv.items, lines, { intraState: !inv.igstPaise, registered: hasGst }) : computeCredit(inv, live, lines, withGst);
  const setQty = (i: Invoice['items'][number], v: string) => {
    const q = Math.min(i.qty, Number(v.replace(/\D/g, '')) || 0);
    setPieces({ ...pieces, [i.id]: q ? String(q) : '' });
    setAmounts({ ...amounts, [i.id]: q ? String(Math.min(left(i), Math.round((i.taxablePaise * q) / i.qty)) / 100) : '' });
  };
  const all = () => { setPieces({}); setAmounts(Object.fromEntries(inv.items.map((i) => [i.id, String(left(i) / 100)]))); };
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(''); setBusy(true);
    try { await api(`/api/v1/invoices/${inv.id}/credit-notes`, { method: 'POST', body: { kind, reason, note: note.trim() || null, ...(debit ? {} : { withGst }), lines } }); onDone(); } catch (x) { setErr(failed(x)); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={save} className="grid gap-3 rounded-lg border border-border p-4">
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Reason"><Select value={reason} onChange={(e) => setReason(e.target.value)} options={Object.entries(debit ? DEBIT_REASONS : CREDIT_REASONS)} /></Field>
        <Field label={reason === 'other' ? 'Write the reason' : 'Note (optional)'}><Input required={reason === 'other'} minLength={reason === 'other' ? 3 : undefined} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
      {inv.items.map((i) => (
        <div key={i.id} className="grid grid-cols-2 items-end gap-3 border-b border-border pb-3 md:grid-cols-[minmax(0,1fr)_7rem_10rem]">
          <div className="col-span-2 md:col-span-1"><b>{i.description}</b><div className="text-xs text-muted-foreground">{debit ? `${inr(i.taxablePaise, 2)} billed, before GST` : `${inr(left(i), 2)} left to credit, before GST`}</div></div>
          {debit ? <span className="hidden md:block" /> : <Field label="Pieces"><Input inputMode="numeric" disabled={!left(i)} placeholder={`of ${i.qty}`} value={pieces[i.id] ?? ''} onChange={(e) => setQty(i, e.target.value)} /></Field>}
          <Field label={debit ? 'Extra ₹ before GST' : 'Amount ₹ before GST'}><Input inputMode="decimal" disabled={!debit && !left(i)} value={amounts[i.id] ?? ''} onChange={(e) => setAmounts({ ...amounts, [i.id]: e.target.value })} /></Field>
        </div>
      ))}
      {!debit && <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" size="sm" onClick={all}>Credit everything that is left</Button>
        {hasGst && <label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={late} checked={withGst} onChange={(e) => setWithGst(e.target.checked)} />Give GST back too</label>}
      </div>}
      {!debit && hasGst && <p className="m-0 text-xs text-muted-foreground">{late ? `The last day to reduce GST on this invoice was ${day(lastDay)}, so this note is without GST.` : `GST can be reduced until ${day(lastDay)}, or until you file the annual return if that is earlier.`}{withGst && inv.customerGstin ? ' Your customer must also reverse the input tax they claimed: ask them to confirm.' : ''}</p>}
      <div className="text-sm">
        {calc.ok ? <><b>{debit ? 'Debit' : 'Credit'} note total: {inr(calc.totalPaise, 2)}</b> <span className="text-muted-foreground">({inr(calc.taxablePaise, 2)} + GST {inr(calc.cgstPaise + calc.sgstPaise + calc.igstPaise, 2)})</span>{!debit && calc.totalPaise > Math.max(0, inv.duePaise) && <div>{inr(calc.totalPaise - Math.max(0, inv.duePaise), 2)} of it is already paid, so you will owe it to the customer.</div>}</>
          : calc.code === 'TOO_MUCH' ? <span className="text-destructive">One amount is more than what is left on that line.</span> : <span className="text-muted-foreground">{debit ? 'Enter how much more to charge.' : 'Enter the pieces or the amount to credit.'}</span>}
      </div>
      <Message kind="error">{err}</Message>
      <div className="flex gap-2"><Button type="submit" disabled={busy || !calc.ok}>Issue {word(kind)}</Button><Button variant="ghost" onClick={onClose}>Go back</Button></div>
    </form>
  );
}

function RefundForm({ n, mostPaise, onDone, onClose }: { n: CreditNote; mostPaise: number; onDone: () => void; onClose: () => void }) {
  const today = istDay(new Date());
  const [f, setF] = useState({ amount: String(mostPaise / 100), mode: 'upi', reference: '', date: today });
  const [err, setErr] = useState('');
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('');
    try { await api(`/api/v1/credit-notes/${n.id}/refund`, { method: 'POST', body: { amountPaise: toPaise(f.amount) ?? 0, mode: f.mode, reference: f.reference.trim() || null, refundedAt: f.date === today ? undefined : `${f.date}T12:00:00+05:30` } }); onDone(); } catch (x) { setErr(failed(x)); }
  };
  return (
    <form onSubmit={save} className="grid gap-3 rounded-lg border border-border p-4">
      <p className="m-0 text-sm">Pay the customer from your bank or UPI app first, then note it here. At most {inr(mostPaise, 2)}.</p>
      <div className="grid gap-3 md:grid-cols-4">
        <Field label="Amount ₹"><Input required inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
        <Field label="Mode"><Select value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })} options={MODES} /></Field>
        <Field label="Date"><Input required type="date" max={today} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        <Field label="Reference (optional)"><Input maxLength={80} value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></Field>
      </div>
      <Message kind="error">{err}</Message>
      <div className="flex gap-2"><Button type="submit">Save</Button><Button variant="ghost" onClick={onClose}>Go back</Button></div>
    </form>
  );
}

/** Credit and debit notes on one invoice: make one, note money paid back, cancel a wrong one. */
export function CreditNotes({ inv, onChange }: { inv: Invoice; onChange: () => void }) {
  const [making, setMaking] = useState<Kind | null>(null);
  const [refund, setRefund] = useState('');
  const [err, setErr] = useState('');
  if (inv.status !== 'issued' || (!inv.creditNotes.length && !inv.canIssue)) return null;
  const owed = Math.max(0, -inv.duePaise);
  const done = () => { setMaking(null); setRefund(''); onChange(); };
  const act = async (path: string, question: string) => {
    const reason = await askText(question);
    if (!reason) return;
    setErr('');
    try { await api(`/api/v1/credit-notes/${path}`, { method: 'POST', body: { reason } }); onChange(); } catch (x) { setErr(failed(x)); }
  };
  return (
    <Card className="mt-4" title="Credit and debit notes" actions={inv.canIssue && !making && <div className="flex flex-wrap gap-2">{inv.creditedPaise < inv.totalPaise && <Button size="sm" variant="outline" onClick={() => setMaking('credit')}>Make a credit note</Button>}<Button size="sm" variant="outline" onClick={() => setMaking('debit')}>Make a debit note</Button></div>}>
      <Message kind="error">{err}</Message>
      {!inv.creditNotes.length && !making && <p className="m-0 text-sm text-muted-foreground">Credit note: goods returned, a later discount, or billed too much. It reduces the invoice and its GST. Debit note: billed too little. It adds to them.</p>}
      {making && <NoteForm key={making} kind={making} inv={inv} onDone={done} onClose={() => setMaking(null)} />}
      {owed > 0 && <p className="text-sm"><Badge tone="warn">{inr(owed, 2)} to pay back to the customer</Badge></p>}
      {inv.creditNotes.map((n) => (
        <div key={n.id} className="border-b border-border py-2 last:border-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div><b>{n.number}</b> · {n.kind === 'debit' ? '+' : '−'}{inr(n.totalPaise, 2)} {n.status === 'cancelled' && <Badge tone="grey">Cancelled</Badge>}
              <div className="text-xs text-muted-foreground">{day(n.issuedAt)} · {noteReason(n.reason)}{n.note ? ` · ${n.note}` : ''}{n.cancelReason ? ` · cancelled: ${n.cancelReason}` : ''}{n.refundPaise > 0 ? ` · ${inr(n.refundPaise, 2)} paid back on ${day(n.refundedAt!)} (${n.refundMode})` : ''}</div>
            </div>
            <div className="flex flex-wrap gap-1">
              <Link className="btn sm ghost" href={`/print/credit-note/${n.id}`} target="_blank">Print / PDF</Link>
              {inv.canIssue && n.status === 'issued' && (n.refundPaise > 0
                ? <Button size="sm" variant="ghost" onClick={() => act(`${n.id}/refund/undo`, 'Why is this refund being removed?')}>Remove refund</Button>
                : <>{owed > 0 && n.kind === 'credit' && <Button size="sm" variant="outline" onClick={() => setRefund(n.id)}>Note refund</Button>}<Button size="sm" variant="ghost" onClick={() => act(`${n.id}/cancel`, `Why is this ${word(n.kind)} being cancelled?`)}>Cancel</Button></>)}
            </div>
          </div>
          {refund === n.id && <RefundForm n={n} mostPaise={Math.min(owed, n.totalPaise)} onDone={done} onClose={() => setRefund('')} />}
        </div>
      ))}
    </Card>
  );
}

interface ListRow { id: string; kind: Kind; number: string; status: string; reason: string; issuedAt: string; totalPaise: number; refundPaise: number; invoice: { id: string; number: string; customerName: string } }

/** Every credit and debit note the person may see (a tab on the Invoices page). */
export function CreditNoteList({ q }: { q: string }) {
  const [rows, setRows] = useState<ListRow[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { const h = setTimeout(() => api<{ rows: ListRow[] }>(`/api/v1/credit-notes?${new URLSearchParams(q.trim() ? { q: q.trim() } : {})}`).then((d) => { setRows(d.rows); setErr(''); }).catch((x) => setErr(failed(x))), q ? 250 : 0); return () => clearTimeout(h); }, [q]);
  return (
    <Card>
      <Message kind="error">{err}</Message>
      <DataTable rows={rows} rowKey={(r) => r.id} empty="No credit or debit notes yet. Open an issued invoice to make one." columns={[
        { key: 'n', label: 'Note', render: (r) => <><Link href={`/print/credit-note/${r.id}`} target="_blank"><b>{r.number}</b></Link><div className="text-xs text-muted-foreground">{day(r.issuedAt)}</div></> },
        { key: 'i', label: 'Invoice', render: (r) => <><Link href={`/app/invoices/${r.invoice.id}`}>{r.invoice.number}</Link><div className="text-xs text-muted-foreground">{r.invoice.customerName}</div></> },
        { key: 'r', label: 'Reason', render: (r) => <>{noteReason(r.reason)} {r.status === 'cancelled' && <Badge tone="grey">Cancelled</Badge>}</> },
        { key: 't', label: 'Total', align: 'right', render: (r) => <>{r.kind === 'debit' ? '+' : '−'}{inr(r.totalPaise, 2)}{r.refundPaise > 0 && <div className="text-xs text-muted-foreground">{inr(r.refundPaise, 2)} paid back</div>}</> },
      ]} />
    </Card>
  );
}
