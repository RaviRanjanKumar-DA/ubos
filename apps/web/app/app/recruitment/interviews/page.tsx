'use client';

import Link from 'next/link';
import { INTERVIEW_MODES, type InterviewMode } from '@ubos/shared';
import { Badge, DataTable, Message, PageHeader } from '@/components/ui';
import { t } from '@/lib/i18n';
import { istWhen } from '@/lib/ist';
import { useApi } from '@/lib/query';
import { INTERVIEW_STATUS, RECRUIT_API } from '@/lib/recruitment';

interface Row { id: string; startsAt: string; minutes: number; mode: InterviewMode; place: string | null; status: string; name: string; job: string; rated: boolean }

/** The interviews of the signed-in person; no hiring right is needed. */
export default function MyInterviewsPage() {
  const { data, error } = useApi<Row[]>(`${RECRUIT_API}/interviews`);
  const table = (rows: Row[], empty: string) => (
    <DataTable rows={rows} rowKey={(r) => r.id} empty={empty} columns={[
      { key: 'when', label: t('When'), render: (r) => istWhen(r.startsAt) },
      { key: 'who', label: t('Candidate'), render: (r) => <><Link href={`/app/recruitment/interviews/${r.id}`} className="font-medium">{r.name}</Link><div className="text-xs text-muted-foreground">{r.job}</div></> },
      { key: 'how', label: t('How'), render: (r) => (r.mode === 'video' && r.place && r.status === 'planned' ? <a href={r.place} target="_blank" rel="noreferrer">{t('Join by video')}</a> : t(INTERVIEW_MODES[r.mode])) },
      { key: 'state', label: t('Status'), render: (r) => (r.rated ? <Badge tone="ok">{t('Feedback written')}</Badge> : <Badge tone={INTERVIEW_STATUS[r.status][1]}>{t(INTERVIEW_STATUS[r.status][0])}</Badge>) },
    ]} />
  );
  const soon = (data ?? []).filter((r) => r.status === 'planned' && new Date(r.startsAt).getTime() + r.minutes * 60_000 > Date.now()), past = (data ?? []).filter((r) => !soon.includes(r)).reverse();
  return (
    <>
      <PageHeader title={t('My interviews')} note={t('Candidates you are asked to meet. Write what you think after each one.')} />
      <Message kind="error">{error?.message}</Message>
      {data && <div className="grid grid-cols-[minmax(0,1fr)] gap-4">{table(soon, t('No interview is planned for you.'))}{past.length > 0 && <><h2 className="m-0 text-base">{t('Earlier')}</h2>{table(past, '')}</>}</div>}
    </>
  );
}
