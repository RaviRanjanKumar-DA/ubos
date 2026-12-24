'use client';

import { useCallback, useEffect, useState } from 'react';
import { Empty, Message, PageHeader, Tabs } from '@/components/ui';
import { useShell } from '@/components/AppShell';
import { DatesTab } from '@/components/business/DatesTab';
import { DocumentsTab } from '@/components/business/DocumentsTab';
import { OrdersTab } from '@/components/business/OrdersTab';
import { StepsTab } from '@/components/business/StepsTab';
import { biz, type DatesView, type Overview, type Paper } from '@/lib/business';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { services, type Offers, type ServiceOrder } from '@/lib/services';

const TABS = ['steps', 'orders', 'documents', 'dates'] as const;
type TabKey = (typeof TABS)[number];

/** Start a business (8.1): registrations to do, a locker for the papers, and filing dates with reminders. */
export default function BusinessSetupPage() {
  const { me, can, version } = useShell();
  const canManage = can('business.manage');
  const [tab, setTab] = useState<TabKey>('steps');
  const [overview, setOverview] = useState<Overview | null>(null);
  const [papers, setPapers] = useState<Paper[] | null>(null);
  const [dates, setDates] = useState<DatesView | null>(null);
  const [sale, setSale] = useState<Offers | null>(null);
  const [orders, setOrders] = useState<ServiceOrder[]>([]);
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  // Back from the payment page: the order is confirmed by the gateway a moment later.
  useEffect(() => { if (new URLSearchParams(window.location.search).get('paid')) { setTab('orders'); setNote(t('Thank you. The work goes to the partner as soon as the payment is confirmed.')); } }, []);
  // Reminder links open a tab directly: /app/business-setup?tab=dates
  useEffect(() => { const q = new URLSearchParams(window.location.search).get('tab') as TabKey; if (TABS.includes(q)) setTab(q); }, []);
  const load = useCallback(() => {
    Promise.all([biz<Overview>('').then(setOverview), biz<Paper[]>('/documents').then(setPapers), biz<DatesView>('/dates').then(setDates), services<Offers>('/offers').then(setSale), services<ServiceOrder[]>('').then(setOrders)]).then(() => setErr('')).catch((e) => setErr(errorText(e)));
  }, []);
  useEffect(load, [load, version]);
  // Partners are shown only once the platform sells their services.
  const withPartners = !!sale?.offers.length || !!orders.length;
  const contact = { name: me.user.name, mobile: '' };
  return (
    <>
      <PageHeader title={t('Start a business')} note={t('What to register, a safe place for your papers, and every filing date with a reminder.')} />
      <Message kind="error">{err}</Message>
      <Message>{note}</Message>
      <Tabs value={tab} onChange={setTab} items={[['steps', t('Registrations')], ...(withPartners ? [['orders', t('Orders')] as [TabKey, string]] : []), ['documents', t('Papers')], ['dates', t('Filing dates')]]} />
      {tab === 'steps' && (overview ? <StepsTab data={overview} canManage={canManage} reload={load} sale={sale} orders={orders} papers={papers ?? []} contact={contact} onOrdered={(n) => { setNote(t('Order {number} placed.', { number: n })); setTab('orders'); load(); }} /> : !err && <Empty>{t('Loading…')}</Empty>)}
      {tab === 'orders' && sale && <OrdersTab data={sale} orders={orders} papers={papers ?? []} stepKeys={overview?.steps.map((s) => s.key) ?? []} canManage={canManage} contact={contact} reload={load} />}
      {tab === 'documents' && <DocumentsTab rows={papers} canManage={canManage} reload={load} />}
      {tab === 'dates' && <DatesTab data={dates} hasProfile={!!overview?.profile} canManage={canManage} reload={load} />}
    </>
  );
}
