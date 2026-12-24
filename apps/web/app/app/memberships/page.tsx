'use client';

import Link from 'next/link';
import { useState } from 'react';
import { t } from '@/lib/i18n';
import { useApi } from '@/lib/query';
import type { PlanList } from '@/lib/memberships';
import { useShell } from '@/components/AppShell';
import { PickWorkspace } from '@/components/PickWorkspace';
import { Members } from '@/components/memberships/Members';
import { Plans } from '@/components/memberships/Plans';
import { Message, PageHeader, Tabs } from '@/components/ui';

/** Memberships of this business line: what is collected by itself, and from whom (8.14). */
export default function MembershipsPage() {
  const { me, version } = useShell();
  const [tab, setTab] = useState<'members' | 'plans' | null>(null);
  const { data, error, refetch } = useApi<PlanList>(me.currentWorkspaceId ? '/api/v1/memberships/plans' : null, { deps: [version] });
  const head = <PageHeader title={t('Memberships')} note={t('The customer approves once. After that the money comes in by itself, with a GST bill each time.')} />;
  if (!me.currentWorkspaceId) return <>{head}<PickWorkspace text={t('Memberships belong to a business line.')} /></>;
  const now = tab ?? (data && !data.plans.length ? 'plans' : 'members');
  return (
    <>
      {head}
      <Message kind="error">{error?.message}</Message>
      {data && !data.connected && <Message kind="notice">{t('Connect Razorpay to collect payments, with Subscriptions switched on in your Razorpay account.')} <Link href="/app/integrations">{t('Integrations')}</Link></Message>}
      <Tabs value={now} onChange={setTab} items={[['members', t('Members')], ['plans', t('Plans')]]} />
      {data && (now === 'plans' ? <Plans data={data} reload={() => { setTab('plans'); refetch(); }} /> : <Members data={data} />)}
    </>
  );
}
