'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import type { CheckoutData } from '@/lib/checkout';
import { t } from '@/lib/i18n';
import { useApi } from '@/lib/query';
import { useShell } from '@/components/AppShell';
import { PickWorkspace } from '@/components/PickWorkspace';
import { Coupons } from '@/components/checkout/Coupons';
import { Orders } from '@/components/checkout/Orders';
import { Pages } from '@/components/checkout/Pages';
import { Message, PageHeader, Tabs } from '@/components/ui';

/** Checkout pages of this business line, their coupons and what was sold (8.15). */
export default function CheckoutAdminPage() {
  const { me, version } = useShell();
  const first = useSearchParams().get('tab');
  const [tab, setTab] = useState<'pages' | 'coupons' | 'orders'>(first === 'orders' || first === 'coupons' ? first : 'pages');
  const { data, error, refetch } = useApi<CheckoutData>(me.currentWorkspaceId ? '/api/v1/checkout' : null, { deps: [version] });
  const head = <PageHeader title={t('Checkout & coupons')} note={t('Share a link, and people buy and pay by themselves. The bill, the access and the lead are made for you.')} />;
  if (!me.currentWorkspaceId) return <>{head}<PickWorkspace text={t('Checkout pages belong to a business line.')} /></>;
  return (
    <>
      {head}
      <Message kind="error">{error?.message}</Message>
      {data && !data.connected && <Message kind="notice">{t('Connect Razorpay to open a page and collect payments.')} <Link href="/app/integrations">{t('Integrations')}</Link></Message>}
      <Tabs value={tab} onChange={setTab} items={[['pages', t('Checkout pages')], ['coupons', t('Coupons')], ['orders', t('Orders')]]} />
      {data && (tab === 'pages' ? <Pages data={data} reload={refetch} /> : tab === 'coupons' ? <Coupons data={data} reload={refetch} /> : <Orders data={data} />)}
    </>
  );
}
