'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ORDER_OPEN } from '@ubos/shared';
import type { PurchaseOrderStatus } from '@ubos/shared';
import { useShell } from '@/components/AppShell';
import { askText } from '@/components/Dialogs';
import { BillTotals } from '@/components/finance/BillLines';
import { ArrivedForm } from '@/components/purchases/ArrivedForm';
import { orderBadge } from '@/components/purchases/Tabs';
import { Button, Card, DataTable, Message, PageHeader } from '@/components/ui';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { inr } from '@/lib/money';
import { BUY, buy, dayText, type OrderView } from '@/lib/purchases';
import { useApi } from '@/lib/query';

/** One purchase order: send it, take in what arrives, enter its bill. */
export default function PurchaseOrderPage() {
  const { id } = useParams<{ id: string }>();
  const { version } = useShell();
  const { data: o, error, refetch } = useApi<OrderView>(`${BUY}/orders/${id}`, { deps: [version] });
  const { data: locations } = useApi<{ id: string; name: string; isArchived: boolean }[]>(o?.canStock && o.canManage ? '/api/v1/inventory/locations' : null, { deps: [version] });
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  if (!o) return error ? <Message kind="error">{error.message}</Message> : <div className="muted">{t('Loading…')}</div>;
  const run = async (path: string, text: string, body?: unknown) => { setBusy(true); setMsg(null); try { await buy(`/orders/${id}${path}`, 'POST', body ?? {}); setMsg({ kind: 'notice', text }); await refetch(); } catch (e) { setMsg({ kind: 'error', text: errorText(e) }); } finally { setBusy(false); } };
  const open = o.canManage && ORDER_OPEN.includes(o.status as PurchaseOrderStatus), s = o.supplier;
  const stop = async () => { const reason = await askText(t('Why will nothing more come on this order?')); if (reason) run('/stop', t('Order closed.'), { reason }); };
  return (
    <>
      <PageHeader title={<>{o.number} {orderBadge(o.status)}</>} note={<><Link href="/app/purchases?tab=orders">{t('Orders')}</Link> / <Link href={`/app/purchases/suppliers/${s.id}`}>{s.name}</Link>{o.closeReason && ` · ${o.closeReason}`}</>} actions={<>
        <Link className="btn outline" href={`/print/purchase-order/${id}`} target="_blank">{t('Print / PDF')}</Link>
        {open && o.status === 'draft' && <Link className="btn outline" href={`/app/purchases/orders/new?edit=${id}`}>{t('Change')}</Link>}
        {o.canManage && o.status !== 'cancelled' && o.items.some((i) => i.billedQty < i.qty) && <Link className="btn" href={`/app/purchases/new?order=${id}`}>{t('Enter its bill')}</Link>}
      </>} />
      <Message kind={msg?.kind}>{msg?.text}</Message>
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-4">
          <Card title={t('Items')}>
            <DataTable rows={o.items} rowKey={(i) => i.id} columns={[
              { key: 'd', label: t('Item'), render: (i) => i.description },
              { key: 'q', label: t('Ordered'), align: 'right', render: (i) => i.qty },
              { key: 'a', label: t('Arrived'), align: 'right', render: (i) => i.receivedQty },
              { key: 'b', label: t('Billed'), align: 'right', render: (i) => i.billedQty },
              { key: 'r', label: t('Rate'), align: 'right', render: (i) => inr(i.unitPaise, 2) },
            ]} />
            <BillTotals b={o} />
          </Card>
          {open && o.items.some((i) => i.receivedQty < i.qty) && (!o.canStock || locations) && <Card title={t('Goods arrived?')}><ArrivedForm key={o.items.map((i) => i.receivedQty).join()} items={o.items} locations={(locations ?? []).filter((l) => !l.isArchived)} send={(body) => buy(`/orders/${id}/received`, 'POST', body)} onDone={() => { setMsg({ kind: 'notice', text: t('Saved.') }); refetch(); }} /></Card>}
          {o.bills.length > 0 && <Card title={t('Bills of this order')}><DataTable rows={o.bills} rowKey={(b) => b.id} columns={[{ key: 'n', label: t('Bill'), render: (b) => <Link href={`/app/purchases/bills/${b.id}`}>{b.number}</Link> }, { key: 'd', label: t('Date'), render: (b) => dayText(b.billedOn) }, { key: 't', label: t('Total'), align: 'right', render: (b) => inr(b.totalPaise, 2) }, { key: 'l', label: t('To pay'), align: 'right', render: (b) => (b.status === 'cancelled' ? t('Cancelled') : inr(b.duePaise, 2)) }]} /></Card>}
        </div>
        <Card title={t('Send it to the supplier')}>
          <div className="flex flex-col gap-2 text-sm">
            <div>{t('Ordered on')}: {dayText(o.orderedOn)}</div>
            <div>{t('Needed by')}: {dayText(o.expectedOn)}</div>
            {o.note && <div className="text-muted-foreground">{o.note}</div>}
            {open && <>
              {s.email && <Button disabled={busy} onClick={() => run('/email', t('Emailed to {email}.', { email: s.email! }))}>{t('Email to {email}', { email: s.email })}</Button>}
              <a className="btn outline" target="_blank" rel="noreferrer" href={`https://wa.me/${(s.mobile ?? '').replace(/\D/g, '')}?text=${encodeURIComponent(o.text)}`} onClick={() => { if (o.status === 'draft') run('/sent', t('Marked as sent.')); }}>{t('Send on WhatsApp')}</a>
              {o.status === 'draft' && <Button variant="ghost" disabled={busy} onClick={() => run('/sent', t('Marked as sent.'))}>{t('I told them already')}</Button>}
              <Button variant="ghost" disabled={busy} onClick={stop}>{o.items.some((i) => i.receivedQty) ? t('Nothing more will come') : t('Cancel order')}</Button>
            </>}
          </div>
        </Card>
      </div>
    </>
  );
}
