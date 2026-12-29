'use client';

import { PortalCourses, type StudentCourse } from '@/components/portal/PortalCourses';
import { PortalTests, type StudentTest } from '@/components/portal/PortalTests';
import { Card, Empty, Message } from '@/components/ui';
import { t } from '@/lib/i18n';
import { STAFF } from '@/lib/portal';
import { apiKey, useApi, useQueryClient } from '@/lib/query';
import { TRAINING_API } from './types';

/** What was given to me: the same course and test screens as in the customer portal. */
export function MyTraining({ show }: { show: 'courses' | 'tests' }) {
  const qc = useQueryClient(), path = `${TRAINING_API}/my/${show}`;
  const { data, error } = useApi<unknown[]>(path);
  const reload = async () => { await Promise.all(['courses', 'tests'].map((p) => qc.invalidateQueries({ queryKey: apiKey(`${TRAINING_API}/my/${p}`) }))); };
  if (!data) return <Message kind={error ? 'error' : 'notice'}>{error?.message ?? t('Loading…')}</Message>;
  if (!data.length) return <Card><Empty>{show === 'courses' ? t('No training was given to you yet.') : t('No tests for you now.')}</Empty></Card>;
  return <Card>{show === 'courses' ? <PortalCourses org={STAFF} courses={data as StudentCourse[]} reload={reload} /> : <PortalTests org={STAFF} tests={data as StudentTest[]} reload={reload} />}</Card>;
}
