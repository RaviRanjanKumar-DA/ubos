'use client';

import { Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useShell } from '@/components/AppShell';
import { MyTraining } from '@/components/training/MyTraining';
import { TrainingList } from '@/components/training/TrainingList';
import { PageHeader, Tabs } from '@/components/ui';
import { t } from '@/lib/i18n';

type Tab = 'courses' | 'tests' | 'manage';

/** Staff training (8.30): what I have to learn, and for whoever manages it, who learns what. */
function Training() {
  const { can } = useShell(), router = useRouter(), manage = can('training.manage');
  const asked = useSearchParams().get('tab'), tab: Tab = asked === 'tests' ? 'tests' : asked === 'manage' && manage ? 'manage' : 'courses';
  return (
    <>
      <PageHeader title={t('Training')} note={t('Learn what your work needs, at your own speed: lessons, videos and tests.')} />
      <Tabs<Tab> value={tab} onChange={(v) => router.replace(v === 'courses' ? '/app/training' : `/app/training?tab=${v}`)} items={[['courses', t('My courses')], ['tests', t('My tests')], ...(manage ? [['manage', t('Train the team')] as [Tab, string]] : [])]} />
      {tab === 'manage' ? <TrainingList /> : <MyTraining key={tab} show={tab} />}
    </>
  );
}
export default function TrainingPage() { return <Suspense><Training /></Suspense>; }
