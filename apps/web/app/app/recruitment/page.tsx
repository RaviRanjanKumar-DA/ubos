'use client';

import { useState } from 'react';
import { JobList } from '@/components/recruitment/JobList';
import { RecruitSettings } from '@/components/recruitment/RecruitSettings';
import { ShareJob } from '@/components/recruitment/ShareJob';
import { Card, Message, PageHeader, Stat, StatRow, Tabs } from '@/components/ui';
import { t } from '@/lib/i18n';
import { useApi } from '@/lib/query';
import { RECRUIT_API, type RecruitHome } from '@/lib/recruitment';

/** Hiring (8.28): the jobs, their public page and the settings. */
export default function RecruitmentPage() {
  const { data: d, error, refetch } = useApi<RecruitHome>(RECRUIT_API), [tab, setTab] = useState<'jobs' | 'settings'>('jobs'), [msg, setMsg] = useState<{ kind: 'notice' | 'error'; text: string } | null>(null);
  const sum = (s: 'applied' | 'interview') => d?.jobs.reduce((n, j) => n + (j.counts[s] ?? 0), 0) ?? 0;
  return (
    <>
      <PageHeader title={t('Hiring')} note={t('From the job to the first day: applications, interviews and offer letters in one place.')} actions={<a className="btn" href="/app/recruitment/jobs/new">{t('New job')}</a>} />
      <Message kind="error">{error?.message}</Message>
      {msg && <Message kind={msg.kind}>{msg.text}</Message>}
      {d && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
          <StatRow><Stat label={t('Open jobs')} value={d.jobs.filter((j) => j.status === 'open' && !j.late).length} /><Stat label={t('New applications')} value={sum('applied')} /><Stat label={t('In interviews')} value={sum('interview')} /><Stat label={t('Offers without an answer')} value={d.waitingOffers} /></StatRow>
          <Tabs value={tab} onChange={setTab} items={[['jobs', t('Jobs')], ['settings', t('Settings')]]} />
          {tab === 'jobs' && <><JobList jobs={d.jobs} />{d.jobs.some((j) => j.status === 'open') && <Card title={t('Your jobs page')}><p className="mt-0 text-sm text-muted-foreground">{t('All open jobs on one page. Put this link on your website, or share it.')}</p><ShareJob url={d.url} text={t('We are hiring! See our open jobs:')} /></Card>}</>}
          {tab === 'settings' && <RecruitSettings home={d} onDone={(m) => { setMsg(m); void refetch(); }} />}
        </div>
      )}
    </>
  );
}
