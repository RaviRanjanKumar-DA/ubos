'use client';

import { useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { AddCandidate } from '@/components/recruitment/AddCandidate';
import { CandidateList } from '@/components/recruitment/CandidateList';
import { JobForm } from '@/components/recruitment/JobForm';
import { ShareJob } from '@/components/recruitment/ShareJob';
import { Badge, Button, Card, Message, PageHeader, Tabs } from '@/components/ui';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { useApi } from '@/lib/query';
import { JOB_STATUS, RECRUIT_API, recruit, type CandidateRow, type Job, type RecruitHome } from '@/lib/recruitment';

/** One job: who applied, and the job itself. */
export default function JobPage() {
  const { id } = useParams<{ id: string }>(), router = useRouter();
  const one = useApi<{ job: Job; candidates: CandidateRow[] }>(`${RECRUIT_API}/jobs/${id}`), home = useApi<RecruitHome>(RECRUIT_API);
  const [tab, setTab] = useState<'people' | 'job'>('people'), [add, setAdd] = useState(false), [msg, setMsg] = useState<{ kind: 'notice' | 'error'; text: string } | null>(null), [busy, setBusy] = useState(false);
  const status = async (s: string) => { setBusy(true); setMsg(null); try { await recruit(`/jobs/${id}/status`, 'POST', { status: s }); setMsg({ kind: 'notice', text: s === 'open' ? t('The job is online.') : t('The job is closed. Nobody can apply any more.') }); void one.refetch(); } catch (e) { setMsg({ kind: 'error', text: errorText(e) }); } setBusy(false); };
  const d = one.data, j = d?.job;
  if (!d || !j) return <Message kind="error">{one.error?.message}</Message>;
  return (
    <>
      <PageHeader title={j.title} note={<Badge tone={JOB_STATUS[j.status][1]}>{t(JOB_STATUS[j.status][0])}</Badge>} actions={<>
        <a className="btn ghost" href="/app/recruitment">{t('All jobs')}</a>
        {j.status === 'open' ? <Button variant="outline" disabled={busy} onClick={() => void status('closed')}>{t('Close the job')}</Button> : <Button disabled={busy} onClick={() => void status('open')}>{t('Put it online')}</Button>}
      </>} />
      {msg && <Message kind={msg.kind}>{msg.text}</Message>}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        {j.status === 'open' && <Card title={t('Page of this job')}><ShareJob url={j.url} text={`${t('We are hiring:')} ${j.title}`} /></Card>}
        <Tabs value={tab} onChange={setTab} items={[['people', `${t('Candidates')} (${d.candidates.length})`], ['job', t('The job')]]} />
        {tab === 'people' && <>{add ? <AddCandidate jobId={j.id} onClose={() => setAdd(false)} onDone={(c) => router.push(`/app/recruitment/candidates/${c}`)} /> : <div><Button size="sm" variant="outline" onClick={() => setAdd(true)}>{t('Add a candidate')}</Button></div>}<CandidateList rows={d.candidates} /></>}
        {tab === 'job' && home.data && <JobForm job={j} home={home.data} onSaved={() => { setMsg({ kind: 'notice', text: t('Saved.') }); void one.refetch(); }} />}
      </div>
    </>
  );
}
