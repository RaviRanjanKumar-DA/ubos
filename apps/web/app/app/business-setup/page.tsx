'use client';

import { useCallback, useEffect, useState } from 'react';
import { Empty, Message, PageHeader, Tabs } from '@/components/ui';
import { useShell } from '@/components/AppShell';
import { DatesTab } from '@/components/business/DatesTab';
import { DocumentsTab } from '@/components/business/DocumentsTab';
import { StepsTab } from '@/components/business/StepsTab';
import { biz, type DatesView, type Overview, type Paper } from '@/lib/business';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';

const TABS = ['steps', 'documents', 'dates'] as const;
type TabKey = (typeof TABS)[number];

/** Start a business (8.1): registrations to do, a locker for the papers, and filing dates with reminders. */
export default function BusinessSetupPage() {
  const { can, version } = useShell();
  const canManage = can('business.manage');
  const [tab, setTab] = useState<TabKey>('steps');
  const [overview, setOverview] = useState<Overview | null>(null);
  const [papers, setPapers] = useState<Paper[] | null>(null);
  const [dates, setDates] = useState<DatesView | null>(null);
  const [err, setErr] = useState('');
  // Reminder links open a tab directly: /app/business-setup?tab=dates
  useEffect(() => { const q = new URLSearchParams(window.location.search).get('tab') as TabKey; if (TABS.includes(q)) setTab(q); }, []);
  const load = useCallback(() => {
    Promise.all([biz<Overview>('').then(setOverview), biz<Paper[]>('/documents').then(setPapers), biz<DatesView>('/dates').then(setDates)]).then(() => setErr('')).catch((e) => setErr(errorText(e)));
  }, []);
  useEffect(load, [load, version]);
  return (
    <>
      <PageHeader title={t('Start a business')} note={t('What to register, a safe place for your papers, and every filing date with a reminder.')} />
      <Message kind="error">{err}</Message>
      <Tabs value={tab} onChange={setTab} items={[['steps', t('Registrations')], ['documents', t('Papers')], ['dates', t('Filing dates')]]} />
      {tab === 'steps' && (overview ? <StepsTab data={overview} canManage={canManage} reload={load} /> : !err && <Empty>{t('Loading…')}</Empty>)}
      {tab === 'documents' && <DocumentsTab rows={papers} canManage={canManage} reload={load} />}
      {tab === 'dates' && <DatesTab data={dates} hasProfile={!!overview?.profile} canManage={canManage} reload={load} />}
    </>
  );
}
