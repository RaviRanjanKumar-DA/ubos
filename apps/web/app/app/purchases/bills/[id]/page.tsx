'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useShell } from '@/components/AppShell';
import { askText } from '@/components/Dialogs';
import { BillTotals } from '@/components/finance/BillLines';
import { PayForm } from '@/components/purchases/PayForm';
import { LotPicker } from '@/components/stock/LotPicker';
import { Badge, Button, Card, DataTable, Field, Input, Message, PageHeader } from '@/components/ui';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import type { LotPick } from '@/lib/lots';
import { inr } from '@/lib/money';
import { attachBill, BUY, buy, dayText, modeName, openBillFile, type BillView } from '@/lib/purchases';
import { useApi } from '@/lib/query';

/** Which pieces go back, and why. */
function SendBack({ b, onDone, onClose }: { b: BillView; onDone: (text: string) => void; onClose: () => void }) {
  const [n, setN] = useState<Record<string, string>>({});
  const [picks, setPicks] = useState<Record<string, LotPick[]>>({});
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const lines = Object.entries(n).map(([itemId, q]) => ({ itemId, qty: Number(q) || 0, lots: picks[itemId] ?? [] })).filter((l) => l.qty > 0);
  const save = async (e: React.FormEvent) => { e.preventDefault(); setErr(''); try { const r = await buy<{ number: string; totalPaise: number }>(`/bills/${b.id}/returns`, 'POST', { reason, lines }); onDone(t('{number}: {amount} less to pay.', { number: r.number, amount: inr(r.totalPaise, 2) })); } catch (x) { setErr(errorText(x)); } };
  return (
    <Card title={t('Send goods back')}>
      <form className="flex flex-col gap-3" onSubmit={save}>
        <Message kind="error">{err}</Message>
        {b.items.filter((i) => i.qty > i.returnedQty).map((i) => <div key={i.id} className="flex flex-col gap-2"><Field label={i.description} hint={t('At most {n}', { n: i.qty - i.returnedQty })} className="max-w-md"><Input inputMode="numeric" value={n[i.id] ?? ''} onChange={(e) => setN({ ...n, [i.id]: e.target.value.replace(/\D/g, '') })} /></Field>{i.lots && Number(n[i.id]) > 0 && <LotPicker kind={i.lotKind} here={i.lots} need={Number(n[i.id])} value={picks[i.id] ?? []} onChange={(v) => setPicks({ ...picks, [i.id]: v })} />}</div>)}
        <Field label={t('Reason')} className="max-w-md"><Input required minLength={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        <p className="m-0 text-xs text-muted-foreground">{t('Goods that went into stock with this bill leave it again. Ask the supplier for their credit note.')}</p>
        <div className="flex gap-2"><Button type="submit" disabled={!lines.length}>{t('Save')}</Button><Button variant="ghost" onClick={onClose}>{t('Go back')}</Button></div>
      </form>
    </Card>
  );
}

export default function PurchaseBillPage() {
  const { id } = useParams<{ id: string }>();
  const { version } = useShell();
  const { data: b, error, refetch } = useApi<BillView>(`${BUY}/bills/${id}`, { deps: [version] });
  const [open, setOpen] = useState<'pay' | 'back' | ''>('');
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  useEffect(() => { if (new URLSearchParams(window.location.search).get('file')) setMsg({ kind: 'error', text: t('The bill is saved, but its photo was not. Choose a PDF, PNG or JPG again.') }); }, []);
  if (!b) return error ? <Message kind="error">{error.message}</Message> : <div className="muted">{t('Loading…')}</div>;
  const run = async (fn: () => Promise<unknown>, text: string) => { setMsg(null); try { await fn(); if (text) setMsg({ kind: 'notice', text }); await refetch(); } catch (e) { setMsg({ kind: 'error', text: errorText(e) }); } };
  const live = b.status === 'open', bill = b.kind === 'bill', gst = b.cgstPaise + b.sgstPaise + b.igstPaise > 0;
  const cancel = async () => { const reason = await askText(t('Why is this bill being cancelled?')); if (reason) run(() => buy(`/bills/${id}/cancel`, 'POST', { reason }), t('Bill cancelled. Money given for it now counts for the other bills.')); };
  const row = (label: string, value: React.ReactNode) => <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{label}</dt><dd className="m-0 text-right">{value}</dd></div>;
  return (
    <>
      <PageHeader title={<>{bill ? b.number : t('Old balance')} {!live ? <Badge tone="bad">{t('Cancelled')}</Badge> : b.duePaise > 0 ? <Badge tone="warn">{t('{amount} to pay', { amount: inr(b.duePaise, 2) })}</Badge> : <Badge tone="ok">{t('Paid')}</Badge>}</>} note={<><Link href="/app/purchases?tab=bills">{t('Bills')}</Link> / <Link href={`/app/purchases/suppliers/${b.supplier.id}`}>{b.supplier.name}</Link>{b.cancelReason && ` · ${b.cancelReason}`}</>} actions={<>
        {live && b.canManage && bill && b.items.some((i) => i.qty > i.returnedQty) && <Button variant="outline" onClick={() => setOpen('back')}>{t('Send goods back')}</Button>}
        {live && b.canManage && b.returns.length === 0 && <Button variant="ghost" onClick={cancel}>{t('Cancel bill')}</Button>}
        {!live && b.canManage && bill && <Link className="btn" href={`/app/purchases/new?copy=${id}`}>{t('Enter it again, corrected')}</Link>}
        {live && b.canPay && b.duePaise > 0 && <Button onClick={() => setOpen('pay')}>{t('Pay')}</Button>}
      </>} />
      <Message kind={msg?.kind}>{msg?.text}</Message>
      {open && <div className="mb-4">{open === 'pay' ? <PayForm supplier={b.supplier} bill={{ id, number: b.number }} duePaise={b.duePaise} onClose={() => setOpen('')} onDone={() => { setOpen(''); setMsg({ kind: 'notice', text: t('Payment saved.') }); refetch(); }} /> : <SendBack b={b} onClose={() => setOpen('')} onDone={(text) => { setOpen(''); setMsg({ kind: 'notice', text }); refetch(); }} />}</div>}
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Card title={bill ? t('Items') : t('Old balance')}>
          {bill && <DataTable rows={b.items} rowKey={(i) => i.id} columns={[
            { key: 'd', label: t('Item'), render: (i) => <>{i.description}{i.returnedQty > 0 && <div className="text-xs text-muted-foreground">{t('{n} sent back', { n: i.returnedQty })}</div>}</> },
            { key: 'q', label: t('Qty'), align: 'right', render: (i) => i.qty },
            { key: 'r', label: t('Rate'), align: 'right', render: (i) => inr(i.unitPaise, 2) },
            { key: 'g', label: 'GST', align: 'right', render: (i) => `${i.gstBp / 100}%` },
          ]} />}
          {bill ? <BillTotals b={b}>{b.returnedPaise > 0 && <div><span>{t('Sent back')}</span><span>−{inr(b.returnedPaise, 2)}</span></div>}<div><span>{t('Paid')}</span><span>{inr(b.paidPaise, 2)}</span></div><div><b>{t('To pay')}</b><b>{inr(live ? b.duePaise : 0, 2)}</b></div></BillTotals>
            : <p className="text-sm">{t('Owed from before UBOS: {total}. Still to pay: {due}.', { total: inr(b.totalPaise, 2), due: inr(live ? b.duePaise : 0, 2) })}</p>}
        </Card>
        <Card title={t('Details')}>
          <dl className="m-0 flex flex-col gap-2 text-sm">
            {row(t('Bill date'), dayText(b.billedOn))}{row(t('Due on'), dayText(b.dueOn))}
            {b.payBy && row(t('Last day by law'), dayText(b.payBy))}
            {b.order && row(t('Order'), <Link href={`/app/purchases/orders/${b.order.id}`}>{b.order.number}</Link>)}
            {b.location && row(t('Into stock at'), b.location)}
            {gst && row(t('Reverse charge'), b.reverseCharge ? t('Yes') : t('No'))}
            {gst && row(t('GST credit claimed'), b.gstClaimable ? t('Yes') : t('No'))}
            {b.by && row(t('Entered by'), b.by)}{b.note && row(t('Note'), b.note)}
          </dl>
          {bill && <div className="mt-3 flex flex-col gap-2">
            {b.hasFile && <Button size="sm" variant="outline" onClick={() => run(() => openBillFile(b), '')}>{t('Open the photo or PDF')}</Button>}
            {b.canManage && <Field label={b.hasFile ? t('Change the photo or PDF') : t('Add a photo or PDF')}><Input type="file" accept="image/png,image/jpeg,application/pdf" onChange={(e) => { const f = e.target.files?.[0]; if (f) run(() => attachBill(id, f), t('Saved.')); }} /></Field>}
          </div>}
        </Card>
      </div>
      {(b.payments.length > 0 || b.returns.length > 0) && <Card title={t('Payments and returns')} className="mt-4">
        <DataTable rows={[...b.payments.map((p) => ({ id: p.id, day: p.paidOn, what: `${t(modeName(p.mode))}${p.reference ? ` · ${p.reference}` : ''}${p.tdsPaise ? ` · TDS ${inr(p.tdsPaise, 2)}` : ''}`, paise: p.amountPaise })), ...b.returns.map((r) => ({ id: r.id, day: r.returnedOn, what: `${t('Sent back')} ${r.number}: ${r.reason}`, paise: r.totalPaise }))]} rowKey={(r) => r.id} columns={[{ key: 'd', label: t('Date'), render: (r) => dayText(r.day) }, { key: 'w', label: t('What'), render: (r) => r.what }, { key: 'a', label: t('Amount'), align: 'right', render: (r) => inr(r.paise, 2) }]} />
      </Card>}
      {live && b.paidPaise > 0 && <p className="text-xs text-muted-foreground">{t('Money given without naming a bill pays the oldest bills first. All payments are on the supplier’s page, where a wrong one can be removed.')}</p>}
    </>
  );
}
