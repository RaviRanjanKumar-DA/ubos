'use client';

import { useState } from 'react';
import Link from 'next/link';
import { pct, WA_CATEGORIES, waitText } from '@ubos/shared';
import { useShell } from '@/components/AppShell';
import { LineChart } from '@/components/dashboard/charts';
import { Card, DataTable, Message, Stat, StatRow, Tabs } from '@/components/ui';
import { t } from '@/lib/i18n';
import { istDay } from '@/lib/ist';
import { useApi } from '@/lib/query';
import { byDay, WA_API, type ReportView } from '@/lib/whatsapp-crm';

const wait = (sec: number | null) => (sec === null ? '—' : t(waitText(sec)));

/** What happened on WhatsApp: messages, answer times, people, Meta's prices, advertisements and links. */
export function Report() {
  const { version } = useShell(), [days, setDays] = useState<'7' | '30' | '90'>('30'), view = useApi<ReportView>(`${WA_API}/report?days=${days}`, { deps: [version] }), d = view.data;
  const series = d ? byDay(d.daily, d.days, istDay(new Date())) : [], total = d?.prices.reduce((n, p) => n + p.rupees, 0) ?? 0;
  return (
    <div className="flex flex-col gap-4">
      <Tabs value={days} onChange={setDays} items={[['7', t('{n} days', { n: 7 })], ['30', t('{n} days', { n: 30 })], ['90', t('{n} days', { n: 90 })]]} />
      <Message kind="error">{view.error?.message}</Message>
      {d && (
        <>
          <StatRow>
            <Stat label={t('Customers waiting for an answer')} value={<Link href="/app/inbox?filter=waiting">{d.waiting}</Link>} />
            <Stat label={t('Usual time to answer')} value={<span className="text-xl">{wait(d.answer)}</span>} />
            <Stat label={t('New chats')} value={d.newChats.toLocaleString('en-IN')} />
            <Stat label={t('Open chats')} value={d.open.toLocaleString('en-IN')} />
            <Stat label={t('Messages from customers')} value={d.received.toLocaleString('en-IN')} />
            <Stat label={t('Messages from us')} value={d.sent.toLocaleString('en-IN')} note={d.failed ? t('{n} failed', { n: d.failed }) : undefined} />
            <Stat label={t('Read by customers')} value={`${pct(d.read, d.sent)}%`} />
            <Stat label={t('Said stop')} value={d.optOuts.toLocaleString('en-IN')} />
          </StatRow>
          <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-2">
            <Card title={t('Messages from customers')}><LineChart format="number" points={series.map((x) => ({ key: x.day, label: x.day.slice(8), value: x.in }))} /></Card>
            <Card title={t('Messages from us')}><LineChart format="number" points={series.map((x) => ({ key: x.day, label: x.day.slice(8), value: x.out }))} /></Card>
            <Card title={t('Who answers')}><DataTable rows={d.people} rowKey={(r) => r.id} empty={t('Nobody has answered yet.')} columns={[{ key: 'n', label: t('Name'), render: (r) => r.name }, { key: 'r', label: t('Messages'), align: 'right', render: (r) => r.replies.toLocaleString('en-IN') }, { key: 'a', label: t('Usual time to answer'), align: 'right', render: (r) => wait(r.answer) }]} /></Card>
            <Card title={t('What Meta charges, about')}>
              <DataTable rows={d.prices} rowKey={(r) => r.category} empty={t('No messages with a price yet.')} columns={[{ key: 'c', label: t('Kind'), render: (r) => t(r.category === 'service' ? 'Answers to customers' : WA_CATEGORIES[r.category as keyof typeof WA_CATEGORIES] ?? r.category) }, { key: 'f', label: t('Free'), align: 'right', render: (r) => r.free.toLocaleString('en-IN') }, { key: 'b', label: t('Paid'), align: 'right', render: (r) => r.billable.toLocaleString('en-IN') }, { key: 'x', label: t('Rupees'), align: 'right', render: (r) => `₹${r.rupees.toLocaleString('en-IN')}` }]} />
              <p className="m-0 text-sm text-muted-foreground">{total > 0 && <b>₹{total.toLocaleString('en-IN')} </b>}{t('Worked out from Meta’s prices for India with 18% GST. {n} answers to customers are free each month. Your bill comes from Meta.', { n: d.freeService.toLocaleString('en-IN') })}</p>
            </Card>
            <Card title={t('Chats from advertisements')}><DataTable rows={d.ads} rowKey={(r) => r.id} empty={t('No chat came from a “Send message” advertisement yet.')} columns={[{ key: 'n', label: t('Advertisement'), render: (r) => r.name }, { key: 'c', label: t('Chats'), align: 'right', render: (r) => r.chats }, { key: 'l', label: t('Leads'), align: 'right', render: (r) => r.leads }]} /></Card>
            <Card title={t('Chats from links and QR codes')}><DataTable rows={d.links} rowKey={(r) => r.id} empty={t('No chat came through a link yet.')} columns={[{ key: 'n', label: t('Link'), render: (r) => r.name }, { key: 'c', label: t('Chats'), align: 'right', render: (r) => r.chats }]} /></Card>
          </div>
        </>
      )}
    </div>
  );
}
