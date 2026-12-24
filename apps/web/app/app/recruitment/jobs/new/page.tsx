'use client';

import { useRouter } from 'next/navigation';
import { JobForm } from '@/components/recruitment/JobForm';
import { Message, PageHeader } from '@/components/ui';
import { t } from '@/lib/i18n';
import { useApi } from '@/lib/query';
import { RECRUIT_API, type RecruitHome } from '@/lib/recruitment';

export default function NewJobPage() {
  const router = useRouter(), { data, error } = useApi<RecruitHome>(RECRUIT_API);
  return <><PageHeader title={t('New job')} note={t('Saved as a draft first. You publish it on the next page.')} /><Message kind="error">{error?.message}</Message>{data && <JobForm home={data} onSaved={(id) => router.push(`/app/recruitment/jobs/${id}`)} />}</>;
}
