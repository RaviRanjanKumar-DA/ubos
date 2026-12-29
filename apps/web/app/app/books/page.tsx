'use client';

import { Suspense, useCallback, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useShell } from '@/components/AppShell';
import { BankTab } from '@/components/books/BankTab';
import { EntriesTab } from '@/components/books/EntriesTab';
import { LedgerTab } from '@/components/books/LedgerTab';
import { OverviewTab, type Go } from '@/components/books/OverviewTab';
import { ReportsTab } from '@/components/books/ReportsTab';
import { SettingsTab } from '@/components/books/SettingsTab';
import { StartCard } from '@/components/books/StartCard';
import { Message, PageHeader, Tabs } from '@/components/ui';
import { BOOKS, type BooksHome } from '@/lib/books';
import { t } from '@/lib/i18n';
import { useApi, useQueryClient } from '@/lib/query';

const TABS = ['overview', 'reports', 'ledger', 'bank', 'entries', 'settings'] as const;
function Books() {
  const { version } = useShell(), q = useSearchParams(), router = useRouter();
  const qc = useQueryClient();
  const { data: home, error } = useApi<BooksHome>(BOOKS, { deps: [version] });
  // One entry changes every report, so nothing kept from before is shown again.
  const refetch = useCallback(() => {
    const ours = (q: { queryKey: readonly unknown[] }) => String(q.queryKey[3]).startsWith(BOOKS);
    qc.removeQueries({ type: 'inactive', predicate: ours }); void qc.invalidateQueries({ predicate: ours });
  }, [qc]);
  useEffect(() => () => qc.removeQueries({ predicate: (q) => String(q.queryKey[3]).startsWith(BOOKS) }), [qc]);
  const tab = TABS.find((x) => x === q.get('tab')) ?? 'overview';
  const go: Go = (to, extra) => router.replace(`/app/books?${new URLSearchParams({ tab: to, ...extra })}`, { scroll: true });
  return (
    <>
      <PageHeader title={t('Books & balance sheet')} note={t('The whole business in numbers: what it has, what it owes and what it earned. For all business lines together.')} />
      <Message kind="error">{error?.message}</Message>
      {home && !home.started && <StartCard startsOn={home.startsOn} today={home.today} mayManage={home.mayManage} reload={refetch} />}
      {home?.started && (
        <div className="flex flex-col gap-4">
          <Tabs value={tab} onChange={(x) => go(x)} items={[['overview', t('Overview')], ['reports', t('Balance sheet & reports')], ['ledger', t('Ledger')], ['bank', t('Bank statement')], ['entries', t('Entries')], ['settings', t('Settings')]]} />
          {tab === 'overview' && <OverviewTab home={home} go={go} />}
          {tab === 'reports' && <ReportsTab home={home} go={go} />}
          {tab === 'ledger' && <LedgerTab key={q.toString()} home={home} account={q.get('account') ?? undefined} from={q.get('from') ?? undefined} to={q.get('to') ?? undefined} />}
          {tab === 'bank' && <BankTab home={home} reload={refetch} />}
          {tab === 'entries' && <EntriesTab key={q.get('new') ?? ''} home={home} reload={refetch} first={q.get('new') ?? undefined} />}
          {tab === 'settings' && <SettingsTab home={home} reload={refetch} />}
        </div>
      )}
    </>
  );
}
export default function BooksPage() { return <Suspense><Books /></Suspense>; }
