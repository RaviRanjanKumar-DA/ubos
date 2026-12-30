'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useShell } from '@/components/AppShell';
import { PickWorkspace } from '@/components/PickWorkspace';
import { OrdersTab } from '@/components/store/OrdersTab';
import { ProductsTab } from '@/components/store/ProductsTab';
import { SettingsTab } from '@/components/store/SettingsTab';
import { Badge, Button, Message, PageHeader, Tabs } from '@/components/ui';
import { t } from '@/lib/i18n';
import { useApi } from '@/lib/query';
import { STORE, type StoreHome } from '@/lib/store';

type Tab = 'orders' | 'products' | 'settings';

/** Online store (8.33): its orders, what is in it, and its settings. */
function StorePage() {
  const { me, version } = useShell(), ws = me.currentWorkspaceId, first = useSearchParams().get('order');
  const { data: d, error, refetch } = useApi<StoreHome>(ws ? STORE : null, { deps: [version] }), [picked, setTab] = useState<Tab | null>(first ? 'orders' : null), [copied, setCopied] = useState(false);
  const head = (more?: React.ReactNode) => <PageHeader title={t('Online store')} note={t('Your own shop on the internet: customers fill a cart, pay online or on delivery, and the order comes here by itself.')} actions={more} />;
  if (!ws) return <>{head()}<PickWorkspace text={t('Every business line has its own online store.')} /></>;
  if (!d) return <>{head()}<Message kind="error">{error?.message}</Message></>;
  const tab = picked ?? (d.store ? 'orders' : 'settings'), open = !!d.store?.isOpen;
  return (
    <>
      {head(d.url && open && <><Badge tone="ok">{t('The store is open')}</Badge><Button variant="outline" onClick={() => { void navigator.clipboard.writeText(d.url!); setCopied(true); }}>{copied ? t('Copied') : t('Copy the link')}</Button><a className="btn" href={d.url} target="_blank" rel="noreferrer">{t('See the store')}</a></>)}
      {!d.orders && <Message kind="error">{t('The online store needs sales orders in your licence.')}</Message>}
      {!d.billing && <Message kind="error">{t('Bills need your billing details first.')} <Link href="/app/invoices">{t('Fill them in')}</Link></Message>}
      {d.store && !open && <Message kind="notice">{t('The store is closed. Nobody can order until you open it in the settings.')}</Message>}
      {open && !d.products && <Message kind="notice">{t('There is nothing in the store yet. Choose products in the tab “Products”.')}</Message>}
      <Tabs value={tab} onChange={setTab} items={[['orders', t('Orders')], ['products', t('Products')], ['settings', t('Settings')]]} />
      {tab === 'orders' && <OrdersTab key={ws} home={d} first={first} reload={() => refetch()} />}
      {tab === 'products' && <ProductsTab key={ws} home={d} reload={() => refetch()} />}
      {tab === 'settings' && <SettingsTab key={`${ws}${d.store ? 1 : 0}`} home={d} reload={() => refetch()} />}
    </>
  );
}
export default function Page() { return <Suspense><StorePage /></Suspense>; }
