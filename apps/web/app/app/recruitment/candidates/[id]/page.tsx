'use client';

import { useState } from 'react';
import { useParams } from 'next/navigation';
import { CandidateFacts, CandidateSteps } from '@/components/recruitment/CandidateHead';
import { CandidateNotes } from '@/components/recruitment/CandidateNotes';
import { Interviews } from '@/components/recruitment/Interviews';
import { OfferPanel } from '@/components/recruitment/OfferPanel';
import { Message, PageHeader } from '@/components/ui';
import { t } from '@/lib/i18n';
import { useApi } from '@/lib/query';
import { RECRUIT_API, type CandidateView, type RecruitHome, type Say } from '@/lib/recruitment';

/** One candidate, from the application to the offer. */
export default function CandidatePage() {
  const { id } = useParams<{ id: string }>(), one = useApi<CandidateView>(`${RECRUIT_API}/candidates/${id}`), home = useApi<RecruitHome>(RECRUIT_API), [msg, setMsg] = useState<Parameters<Say>[0] | null>(null);
  const done: Say = (m) => { setMsg(m); void one.refetch(); }, d = one.data;
  if (!d) return <Message kind="error">{one.error?.message}</Message>;
  return (
    <>
      <PageHeader title={d.candidate.name} note={d.candidate.job.title} actions={<a className="btn ghost" href={`/app/recruitment/jobs/${d.candidate.job.id}`}>{t('All candidates')}</a>} />
      {msg && <Message kind={msg.kind}>{msg.text}</Message>}
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
          <CandidateSteps key={d.candidate.stage + d.offers.length} d={d} canHire={!!home.data?.canHire} onDone={done} />
          <Interviews d={d} people={home.data?.people ?? []} onDone={done} />
          <OfferPanel d={d} onDone={done} />
          <CandidateNotes d={d} onDone={done} />
        </div>
        <CandidateFacts d={d} onDone={done} />
      </div>
    </>
  );
}
