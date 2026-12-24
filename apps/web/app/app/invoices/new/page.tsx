'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { buyerGap, computeInvoice, WALK_IN_NAME } from '@ubos/shared';
import { useShell } from '@/components/AppShell';
import { BillLines, BillTotals, type BillProduct } from '@/components/finance/BillLines';
import { BuyerPicker, type KnownBuyer, type TypedBuyer } from '@/components/finance/BuyerPicker';
import { PickWorkspace } from '@/components/PickWorkspace';
import { Button, Card, Field, Input, Message, PageHeader, Select } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { emptyLine, readLines, type BillLine } from '@/lib/bill-lines';
import { t } from '@/lib/i18n';
import { fromIstInput } from '@/lib/ist';
import { inr, toPaise } from '@/lib/money';
import { useApi } from '@/lib/query';

interface Options { states: Record<string, string>; rates: number[]; seller: { stateCode: string; registered: boolean } | null; canIssue: boolean; products: BillProduct[] }
const NOBODY: TypedBuyer = { name: '', mobile: '', email: '' };
const MODES: [string, string][] = [['cash', 'Cash'], ['upi', 'UPI'], ['card', 'Card'], ['bank', 'Bank transfer'], ['cheque', 'Cheque'], ['online', 'Online'], ['', 'Not paid yet']];

/** A bill without a lead (8.18): items, who it is for (or nobody), paid or not, done. */
export default function NewBill() {
  const { me, version } = useShell();
  const router = useRouter();
  const { data: o, error } = useApi<Options>(me.currentWorkspaceId ? '/api/v1/direct-bills/options' : null, { deps: [version] });
  const [known, setKnown] = useState<KnownBuyer | null>(null);
  const [typed, setTyped] = useState(NOBODY);
  const [lines, setLines] = useState<BillLine[]>([emptyLine()]);
  const [gstInside, setGstInside] = useState(false);
  const [f, setF] = useState({ gstin: '', address: '', place: '', due: '', notes: '' });
  const [pay, setPay] = useState({ mode: 'cash', amount: '', reference: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const pick = (c: KnownBuyer | null) => { setKnown(c); setTyped(NOBODY); setF({ ...f, gstin: c?.gstin ?? '', address: c?.billingAddress ?? '', place: c?.gstin?.slice(0, 2) ?? c?.stateCode ?? '' }); };
  // Opened from a customer's page: that customer is already chosen.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('customer');
    if (id && me.currentWorkspaceId) api<KnownBuyer[]>(`/api/v1/direct-bills/customers?id=${encodeURIComponent(id)}`).then(([c]) => { if (c) pick(c); }).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me.currentWorkspaceId]);

  const back = <Link href="/app/invoices">{t('Invoices')}</Link>;
  if (!me.currentWorkspaceId) return <><PageHeader title={t('New bill')} /><PickWorkspace text={t('Invoices belong to a business line.')} /></>;
  if (!o) return <><PageHeader title={t('New bill')} /><Message kind="error">{error?.message}</Message></>;
  if (!o.seller) return <><PageHeader title={t('New bill')} /><Message kind="error">{t('Add your billing details first.')} {back}</Message></>;

  const place = f.place || o.seller.stateCode;
  const items = readLines(lines, gstInside && o.seller.registered);
  const bill = computeInvoice(items, { intraState: place === o.seller.stateCode, registered: o.seller.registered });
  const name = known?.name ?? (typed.name.trim() || WALK_IN_NAME);
  const gap = buyerGap({ registered: o.seller.registered, name, address: f.address, gstin: f.gstin || null, taxablePaise: bill.taxablePaise });
  const paid = pay.mode ? (pay.amount ? toPaise(pay.amount) ?? 0 : bill.totalPaise) : 0;

  const save = async (issue: boolean) => {
    setBusy(true); setErr('');
    try {
      const r = await api<{ id: string }>('/api/v1/direct-bills', { method: 'POST', body: {
        customerId: known?.id ?? null, buyer: known ? null : typed, items, placeOfSupply: place, customerGstin: f.gstin.trim().toUpperCase() || null, customerAddress: f.address.trim() || null, notes: f.notes.trim() || null,
        dueAt: f.due && paid < bill.totalPaise ? fromIstInput(`${f.due}T23:59`).toISOString() : null, issue, pay: issue && paid > 0 ? { amountPaise: paid, mode: pay.mode, reference: pay.reference.trim() || null } : null,
      } });
      router.push(`/app/invoices/${r.id}`);
    } catch (e) { setErr(e instanceof ApiError ? e.message : t('Could not save')); setBusy(false); }
  };

  return (
    <form onSubmit={(e) => { e.preventDefault(); save(o.canIssue); }}>
      <PageHeader title={t('New bill')} note={t('For anybody: no lead is needed.')} />
      <Message kind="error">{err}</Message>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <Card title={t('Items')}>
          <BillLines lines={lines} rates={o.rates} products={o.products} onChange={setLines} />
          {o.seller.registered && <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={gstInside} onChange={(e) => setGstInside(e.target.checked)} />{t('These prices already include GST')}</label>}
          <BillTotals b={bill} />
        </Card>
        <div className="flex flex-col gap-4">
          <Card title={t('Customer')}>
            <BuyerPicker known={known} typed={typed} onKnown={pick} onTyped={setTyped} />
            <details className="mt-3" open={!!gap || !!known?.gstin || undefined}>
              <summary className="cursor-pointer text-sm font-medium">{t('GSTIN and address')}</summary>
              <div className="mt-3 flex flex-col gap-3">
                <Field label={t('Customer GSTIN (optional)')}><Input maxLength={15} className="uppercase" value={f.gstin} onChange={(e) => { const g = e.target.value.toUpperCase(); setF({ ...f, gstin: g, place: o.states[g.slice(0, 2)] ? g.slice(0, 2) : f.place }); }} /></Field>
                <Field label={t('Address')}><Input maxLength={500} value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
                <Field label={t('Place of supply')}><Select value={place} options={Object.entries(o.states)} onChange={(e) => setF({ ...f, place: e.target.value })} /></Field>
              </div>
            </details>
            {gap && <div className="mt-3"><Message kind="error">{t(gap)}</Message></div>}
          </Card>
          <Card title={t('Payment')}>
            <div className="flex flex-col gap-3">
              {o.canIssue ? <>
                <Field label={t('Paid by')}><Select value={pay.mode} options={MODES.map(([k, l]) => [k, t(l)])} onChange={(e) => setPay({ ...pay, mode: e.target.value })} /></Field>
                {pay.mode && <div className="grid grid-cols-2 gap-3">
                  <Field label={t('Amount ₹')}><Input inputMode="decimal" placeholder={String(bill.totalPaise / 100)} value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} /></Field>
                  <Field label={t('Reference (optional)')}><Input maxLength={80} value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} /></Field>
                </div>}
                {paid < bill.totalPaise && <Field label={t('Rest due on (optional)')}><Input type="date" value={f.due} onChange={(e) => setF({ ...f, due: e.target.value })} /></Field>}
              </> : <Message>{t('You can save a draft. Someone who may issue invoices gives it its number.')}</Message>}
              <Field label={t('Note on the bill (optional)')}><Input maxLength={2000} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
              {o.canIssue && <Button type="submit" disabled={busy || bill.totalPaise <= 0 || !!gap || paid > bill.totalPaise}>{busy ? t('Saving…') : `${t('Issue bill')} · ${inr(bill.totalPaise)}`}</Button>}
              <Button type={o.canIssue ? 'button' : 'submit'} variant="outline" disabled={busy || !items.every((i) => i.description && i.qty)} onClick={o.canIssue ? () => save(false) : undefined}>{t('Save as draft')}</Button>
              {o.canIssue && <p className="m-0 text-xs text-muted-foreground">{t('An issued bill has its number and cannot be changed any more, only cancelled or corrected with a credit note.')}</p>}
            </div>
          </Card>
        </div>
      </div>
    </form>
  );
}
