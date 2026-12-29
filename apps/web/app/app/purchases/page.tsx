'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useShell } from '@/components/AppShell';
import { SupplierForm } from '@/components/purchases/SupplierForm';
import { Bills, Orders, Suppliers, ToPay } from '@/components/purchases/Tabs';
import { Button, PageHeader, Tabs } from '@/components/ui';
import { t } from '@/lib/i18n';

const TABS = ['pay', 'bills', 'orders', 'suppliers'] as const;
type TabKey = (typeof TABS)[number];

/** Purchases (8.20): who is owed how much, bills, orders and suppliers. */
export default function PurchasesPage() {
  const { me, can, version } = useShell();
  const router = useRouter();
  const [tab, setTab] = useState<TabKey>('pay');
  const [adding, setAdding] = useState(false);
  useEffect(() => { const q = new URLSearchParams(window.location.search).get('tab') as TabKey; if (TABS.includes(q)) setTab(q); }, []);
  const go = (k: TabKey) => { setTab(k); setAdding(false); window.history.replaceState(null, '', `?tab=${k}`); };
  const write = can('purchase.manage') && !!me.currentWorkspaceId;
  return (
    <>
      <PageHeader title={t('Purchases & suppliers')} note={t('What you buy, from whom, and who is still to be paid.')} actions={write ? <><Button variant="outline" onClick={() => { go('suppliers'); setAdding(true); }}>{t('New supplier')}</Button><Link className="btn outline" href="/app/purchases/orders/new">{t('New order')}</Link><Link className="btn" href="/app/purchases/new">{t('Enter a bill')}</Link></> : undefined} />
      {can('purchase.manage') && !me.currentWorkspaceId && <p className="text-sm text-muted-foreground">{t('Choose a business line above to enter bills and orders.')}</p>}
      <Tabs value={tab} onChange={go} items={[['pay', t('To pay')], ['bills', t('Bills')], ['orders', t('Orders')], ['suppliers', t('Suppliers')]]} />
      {adding && <div className="mb-4"><SupplierForm canPay={can('purchase.pay')} onClose={() => setAdding(false)} onDone={(id) => router.push(`/app/purchases/suppliers/${id}`)} /></div>}
      {tab === 'pay' ? <ToPay version={version} /> : tab === 'bills' ? <Bills version={version} /> : tab === 'orders' ? <Orders version={version} /> : <Suppliers version={version} />}
    </>
  );
}
