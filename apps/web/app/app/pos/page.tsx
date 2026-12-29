'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useShell } from '@/components/AppShell';
import { PickWorkspace } from '@/components/PickWorkspace';
import { CountersTab } from '@/components/pos/CountersTab';
import { LabelsTab } from '@/components/pos/LabelsTab';
import { SalesTab } from '@/components/pos/SalesTab';
import { ShiftsTab } from '@/components/pos/ShiftsTab';
import { SummaryTab } from '@/components/pos/SummaryTab';
import { Message, PageHeader, Tabs } from '@/components/ui';
import { t } from '@/lib/i18n';
import { POS, type CounterList } from '@/lib/pos';
import { useApi } from '@/lib/query';

type Tab = 'counters' | 'sales' | 'shifts' | 'summary' | 'labels';

/** Shop counter (8.32): open a counter, and everything around it. */
export default function PosPage() {
  const { me, version } = useShell(), [tab, setTab] = useState<Tab>('counters'), ws = me.currentWorkspaceId;
  const { data: d, error, refetch } = useApi<CounterList>(ws ? `${POS}/counters` : null, { deps: [version] });
  const head = <PageHeader title={t('Shop counter (POS)')} note={t('Scan, take the money, print the bill. The counter goes on when the internet does not.')} />;
  if (!ws) return <>{head}<PickWorkspace text={t('Counters belong to a business line.')} /></>;
  const tabs: [Tab, string][] = [['counters', t('Counters')], ['sales', t('Sales')], ['shifts', t('Shifts')], ...(d?.canManage ? [['summary', t('Totals')], ['labels', t('Barcodes & labels')]] as [Tab, string][] : [])];
  return (
    <>
      {head}
      <Message kind="error">{error?.message}</Message>
      {d && !d.ready && <Message kind="error">{t('Bills need your billing details first.')} <Link href="/app/invoices">{t('Fill them in')}</Link></Message>}
      <Tabs value={tab} onChange={setTab} items={tabs} />
      {tab === 'counters' && d && <CountersTab d={d} reload={() => refetch()} />}
      {tab === 'sales' && <SalesTab key={ws} />}
      {tab === 'shifts' && <ShiftsTab key={ws} />}
      {tab === 'summary' && <SummaryTab key={ws} />}
      {tab === 'labels' && <LabelsTab key={ws} />}
    </>
  );
}
