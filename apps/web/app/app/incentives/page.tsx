'use client';

import { useState } from 'react';
import { PageHeader, Tabs } from '@/components/ui';
import { useShell } from '@/components/AppShell';
import { PlansTab } from '@/components/incentives/PlansTab';
import { IncentiveRunsTab } from '@/components/incentives/IncentiveRunsTab';

/** Sales incentives (6.14): plans with slabs and targets, monthly runs, approval into payroll. */
export default function IncentivesPage() {
  const { me, version } = useShell();
  const [tab, setTab] = useState<'plans' | 'runs'>('plans');
  return (
    <>
      <PageHeader title="Sales incentives" note="Pay salespeople on won deals, collections or deal count, by slabs of their monthly target. One person prepares, another approves." />
      <Tabs value={tab} onChange={setTab} items={[['plans', 'Plans'], ['runs', 'Monthly runs']]} />
      {tab === 'plans' ? <PlansTab meId={me.user.id} version={version} /> : <IncentiveRunsTab version={version} />}
    </>
  );
}
