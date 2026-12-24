'use client';

import Link from 'next/link';
import { JOB_PLACES } from '@ubos/shared';
import { Badge, DataTable } from '@/components/ui';
import { dayText } from '@/lib/business';
import { t } from '@/lib/i18n';
import { JOB_STATUS, type JobRow } from '@/lib/recruitment';

const live = (j: JobRow) => (j.counts.applied ?? 0) + (j.counts.shortlisted ?? 0) + (j.counts.interview ?? 0) + (j.counts.offer ?? 0);

export function JobList({ jobs }: { jobs: JobRow[] }) {
  return (
    <DataTable rows={jobs} rowKey={(j) => j.id} empty={t('No job yet. Write your first one, it gets a page of its own to share.')} columns={[
      { key: 'title', label: t('Job'), render: (j) => <><Link href={`/app/recruitment/jobs/${j.id}`} className="font-medium">{j.title}</Link><div className="text-xs text-muted-foreground">{[j.city, t(JOB_PLACES[j.place])].filter(Boolean).join(' · ')}</div></> },
      { key: 'status', label: t('Status'), render: (j) => <Badge tone={j.late && j.status === 'open' ? 'warn' : JOB_STATUS[j.status][1]}>{j.late && j.status === 'open' ? t('Last day is over') : t(JOB_STATUS[j.status][0])}</Badge> },
      { key: 'new', label: t('New'), align: 'right', render: (j) => j.counts.applied ?? 0 },
      { key: 'live', label: t('In progress'), align: 'right', render: (j) => live(j) },
      { key: 'hired', label: t('Hired'), align: 'right', render: (j) => `${j.counts.hired ?? 0} / ${j.openings}` },
      { key: 'until', label: t('Last day'), render: (j) => (j.closesOn ? dayText(j.closesOn) : '—') },
    ]} />
  );
}
