'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Popup } from '@/components/files/Popup';
import { Badge, Button, Card, DataTable, Input, Message, Tabs } from '@/components/ui';
import { errorText } from '@/lib/download';
import { flagText, POS, rs, send, when, type Receipt, type SaleList } from '@/lib/pos';
import { useApi } from '@/lib/query';
import { t } from '@/lib/i18n';
import { usePrint } from './print';
import { ReceiptSheet, ReceiptView } from './ReceiptSheet';

/** Every sale, and the ones somebody should look at. */
export function SalesTab() {
  const [q, setQ] = useState(''), [asked, setAsked] = useState(''), [view, setView] = useState<'all' | 'check'>('all'), [open, setOpen] = useState<string | null>(null);
  const { data: d, error, refetch } = useApi<SaleList>(`${POS}/sales?view=${view}&q=${encodeURIComponent(asked)}`);
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <Tabs value={view} onChange={setView} items={[['all', t('All sales')], ['check', d?.toCheck ? t('To look at ({n})', { n: d.toCheck }) : t('To look at')]]} />
        <form className="mb-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); setAsked(q.trim()); }}><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Bill number, name or mobile number')} aria-label={t('Bill number, name or mobile number')} /><Button type="submit" variant="outline">{t('Find')}</Button></form>
      </div>
      <Message kind="error">{error?.message}</Message>
      <Card>
        <DataTable rows={d?.rows ?? (error ? [] : null)} rowKey={(r) => r.id} empty={view === 'check' ? t('Nothing to look at. Good.') : t('No sales yet.')} columns={[
          { key: 'n', label: t('Bill'), render: (r) => <button type="button" className="cursor-pointer border-0 bg-transparent p-0 font-medium text-brand [font-family:inherit]" onClick={() => setOpen(r.id)}>{r.number}</button> },
          { key: 'w', label: t('When'), render: (r) => when(r.soldAt) },
          { key: 'c', label: t('Customer'), render: (r) => r.customer },
          { key: 'k', label: t('Counter'), render: (r) => <>{r.counter}<br /><span className="muted text-xs">{r.cashier}</span></> },
          { key: 'f', label: '', render: (r) => <span className="flex flex-wrap gap-1">{r.offline && <Badge tone="grey">{t('Without internet')}</Badge>}{r.returnedPaise > 0 && <Badge tone="warn">{t('Goods back')}</Badge>}{r.duePaise > 0 && <Badge tone="bad">{t('{amount} open', { amount: rs(r.duePaise) })}</Badge>}{!r.checked && r.flags.map((f) => <Badge key={f} tone="warn">{t(flagText(f))}</Badge>)}</span> },
          { key: 'a', label: t('Amount'), align: 'right', render: (r) => <b>{rs(r.totalPaise)}</b> },
        ]} />
      </Card>
      {open && <SaleWindow id={open} canManage={!!d?.canManage} onClose={() => setOpen(null)} onChanged={() => refetch()} />}
    </>
  );
}

function SaleWindow({ id, canManage, onClose, onChanged }: { id: string; canManage: boolean; onClose: () => void; onChanged: () => void }) {
  const { data: r, error, refetch } = useApi<Receipt>(`${POS}/sales/${id}`), { print, area } = usePrint(), [err, setErr] = useState('');
  const check = async () => { try { await send(`${POS}/sales/${id}/checked`); await refetch(); onChanged(); } catch (e) { setErr(errorText(e)); } };
  return (
    <Popup title={r ? t('Bill {number}', { number: r.number }) : t('Bill')} onClose={onClose}>
      <Message kind="error">{err || error?.message}</Message>
      {r && (
        <>
          {!!r.flags.length && <div className="mb-3 rounded-md bg-warn-bg px-3 py-2 text-sm text-warn"><b>{r.flags.map((f) => t(flagText(f))).join(' · ')}</b>{r.flagNote && <div className="whitespace-pre-wrap">{r.flagNote}</div>}{r.checked ? <div>{t('Looked at.')}</div> : canManage && <Button size="sm" variant="outline" className="mt-2" onClick={check}>{t('I have looked at it')}</Button>}</div>}
          <ReceiptView r={r} />
          {r.returns.map((b) => <p key={b.number} className="text-sm">{t('Credit note {number}: {items} came back, {amount} paid back.', { number: b.number, items: b.items.map((i) => `${i.qty} × ${i.name}`).join(', '), amount: rs(b.refundPaise) })}</p>)}
          <div className="mt-3 flex flex-wrap gap-2"><Button onClick={() => print(<ReceiptSheet r={r} copy />, r.counter.paper)}>{t('Print again')}</Button><Link className="btn ghost" href={`/app/invoices/${r.invoiceId}`}>{t('Open the invoice')}</Link></div>
          <p className="muted text-xs">{t('Goods are taken back at the counter, so that the drawer stays right.')}</p>
        </>
      )}
      {area}
    </Popup>
  );
}
