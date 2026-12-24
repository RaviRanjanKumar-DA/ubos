'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useShell } from '@/components/AppShell';
import { ParcelActions } from '@/components/courier/ParcelActions';
import { ParcelState } from '@/components/courier/ParcelState';
import { Card, DataTable, Input, Message, PageHeader, Stat, StatRow, Tabs } from '@/components/ui';
import { SHIPMENTS, type ParcelList } from '@/lib/courier';
import { t } from '@/lib/i18n';
import { inr } from '@/lib/money';
import { useApi } from '@/lib/query';

type View = 'open' | 'problem' | 'delivered' | 'all';

/** Every parcel sent by courier, and those that need somebody (8.24). */
export default function ShipmentsPage() {
  const { version, me } = useShell();
  const [view, setView] = useState<View>('open');
  const [text, setText] = useState(''), [q, setQ] = useState('');
  const [msg, setMsg] = useState<{ kind: 'notice' | 'error'; text: string } | null>(null);
  useEffect(() => { const h = setTimeout(() => setQ(text.trim()), 300); return () => clearTimeout(h); }, [text]);
  const list = useApi<ParcelList>(`${SHIPMENTS}?view=${view}&q=${encodeURIComponent(q)}`, { deps: [version] });
  const d = list.data;
  return (
    <>
      <PageHeader title={t('Courier')} note={t('Parcels booked from your sales orders, and where they are now.')} />
      <Message kind="error">{list.error?.message}</Message>
      {msg && <Message kind={msg.kind}>{msg.text}</Message>}
      {d && !d.connected && <Card title={t('Connect Shiprocket')}><p className="mt-0">{t('Connect your own Shiprocket account first. One account gives you the prices of many courier companies.')}</p><Link className="btn" href="/app/integrations">{t('Open Integrations')}</Link></Card>}
      {d && (
        <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-4">
          <StatRow>
            <Stat label={t('Need somebody')} value={d.problems} />
            <Stat label={t('Cash still with couriers')} value={inr(d.codPaise)} />
            <Stat label={t('Parcels in 30 days')} value={d.booked} />
            <Stat label={t('Courier charges in 30 days')} value={inr(d.spentPaise)} />
          </StatRow>
          <Card title={t('Parcels')} actions={<Input className="w-full sm:w-64" aria-label={t('Search')} placeholder={t('Tracking number, order or customer')} value={text} onChange={(e) => setText(e.target.value)} />}>
            <Tabs value={view} onChange={setView} items={[['open', t('On the road')], ['problem', t('Need somebody')], ['delivered', t('Delivered')], ['all', t('All')]]} />
            <DataTable rows={d.rows} rowKey={(p) => p.id} empty={t('No parcels here. Open a sales order, send the goods, then press Book courier.')} columns={[
              { key: 'order', label: t('Order'), render: (p) => <><Link href={`/app/orders/${p.order.id}`}>{p.order.number}</Link><div className="text-xs text-muted-foreground">{p.customer}{p.city && `, ${p.city}`}</div></> },
              { key: 'awb', label: t('Tracking number'), render: (p) => (p.link ? <><a href={p.link} target="_blank" rel="noopener noreferrer">{p.awb}</a><div className="text-xs text-muted-foreground">{p.courier}</div></> : '—') },
              { key: 'state', label: t('Status'), render: (p) => <ParcelState p={p} /> },
              { key: 'rate', label: t('Charge'), align: 'right', render: (p) => (p.awb && p.ratePaise != null ? inr(p.ratePaise, 2) : '—') },
              { key: 'do', label: '', align: 'right', render: (p) => <ParcelActions p={p} canSend={!!me?.permissions['crm.order.dispatch']} onDone={(m) => { setMsg(m); list.refetch(); }} /> },
            ]} />
          </Card>
        </div>
      )}
    </>
  );
}
