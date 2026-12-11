'use client';

import { useCallback, useEffect, useState } from 'react';
import { Message, PageHeader, Tabs } from '@/components/ui';
import { useShell } from '@/components/AppShell';
import { RunsTab } from '@/components/payroll/RunsTab';
import { SalariesTab } from '@/components/payroll/SalariesTab';
import { OneOffTab } from '@/components/payroll/OneOffTab';
import { SettingsTab, type PayrollSettings } from '@/components/payroll/SettingsTab';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';

type TabKey = 'runs' | 'salaries' | 'oneoff' | 'settings';
interface SettingsResponse { settings: PayrollSettings; ptStates: { code: string; name: string }[] }

/** Payroll (6.13): monthly salary runs, salary structures, one-off pay and statutory settings. */
export default function PayrollPage() {
  const { can, version } = useShell();
  const canManage = can('payroll.manage');
  const [tab, setTab] = useState<TabKey>('runs');
  const [s, setS] = useState<SettingsResponse | null>(null);
  const [err, setErr] = useState('');
  const loadSettings = useCallback(() => { api<SettingsResponse>('/api/v1/payroll/settings').then(setS).catch((e) => setErr(errorText(e))); }, []);
  useEffect(loadSettings, [loadSettings, version]);
  const tabs: [TabKey, string][] = [['runs', 'Payroll runs'], ...(canManage ? ([['salaries', 'Salaries'], ['oneoff', 'One-off pay']] as [TabKey, string][]) : []), ['settings', 'Settings']];
  return (
    <>
      <PageHeader title="Payroll" note="Salaries from attendance and leave, with PF, ESI, professional tax and TDS. One person prepares, another approves." />
      <Message kind="error">{err}</Message>
      <Tabs value={tab} onChange={setTab} items={tabs} />
      {tab === 'runs' && <RunsTab canManage={canManage} version={version} />}
      {tab === 'salaries' && s && <SalariesTab ptStates={s.ptStates} defaultPt={s.settings.ptState} version={version} />}
      {tab === 'oneoff' && <OneOffTab version={version} />}
      {tab === 'settings' && s && <SettingsTab key={JSON.stringify(s.settings)} initial={s.settings} ptStates={s.ptStates} canManage={canManage} onSaved={loadSettings} />}
    </>
  );
}
