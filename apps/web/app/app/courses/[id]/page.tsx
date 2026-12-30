'use client';

import Link from 'next/link';
import { use, useState } from 'react';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { apiKey, useApi, useQueryClient } from '@/lib/query';
import { useShell } from '@/components/AppShell';
import { askConfirm } from '@/components/Dialogs';
import { Lessons } from '@/components/courses/Lessons';
import { CourseSettings } from '@/components/courses/CourseSettings';
import { Students } from '@/components/courses/Students';
import type { CourseData } from '@/components/courses/types';
import { Badge, Button, Message, PageHeader, Tabs } from '@/components/ui';

type Tab = 'lessons' | 'settings' | 'students';

export default function CoursePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const path = `/api/v1/courses/${id}`;
  const { me, can } = useShell();
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>('lessons');
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const { data: c, error } = useApi<CourseData>(path);
  if (!c) return <><PageHeader title={t('Course')} /><Message kind={error ? 'error' : 'notice'}>{error?.message ?? t('Loading…')}</Message></>;

  /** Runs one change, then shows the course as the server has it. */
  const run = async (fn: () => Promise<unknown>, done?: string) => {
    setMsg(null);
    let ok = true;
    try { await fn(); if (done) setMsg({ kind: 'notice', text: done }); } catch (e) { ok = false; setMsg({ kind: 'error', text: errorText(e) }); }
    await Promise.all([path, '/api/v1/courses', `${path}/students`].map((p) => qc.invalidateQueries({ queryKey: apiKey(p) })));
    return ok;
  };
  const publish = async () => {
    const text = c.forStaff ? (c.isPublished ? t('Take this course back to draft? Your people stop seeing it. Their progress is kept.') : t('Publish this course? Whoever you give it to sees it under Training.')) : c.isPublished
      ? t('Take this course back to draft? Students stop seeing its lessons, and see only the plain class videos again. Their progress is kept.')
      : t('Publish this course? Students with access see it in the customer portal. Their plain class videos of this course are replaced by the lessons.');
    if (await askConfirm(text, c.isPublished ? t('Back to draft') : t('Publish'))) await run(() => api(path, { method: 'PATCH', body: { isPublished: !c.isPublished } }), c.isPublished ? t('The course is a draft again.') : t('The course is published.'));
  };
  return (
    <>
      <PageHeader title={c.name} note={<Link href="/app/courses">{t('All courses')}</Link>}
        actions={<>{c.forStaff && <Badge tone="brand">{t('For staff')}</Badge>}{me.features.includes('svc.training') && can('training.manage') && <Link className="btn outline" href={`/app/training/${c.id}`}>{t('Give to staff')}</Link>}{c.isPublished ? <Badge tone="ok">{t('Published')}</Badge> : <Badge tone="warn">{t('Draft')}</Badge>}<Button variant={c.isPublished ? 'outline' : 'primary'} onClick={publish}>{c.isPublished ? t('Back to draft') : t('Publish')}</Button></>} />
      <Tabs<Tab> value={tab} onChange={setTab} items={[['lessons', t('Lessons')], ['settings', t('When lessons open')], ...(c.forStaff ? [] : [['students', t('Students')] as [Tab, string]])]} />
      <Message kind={msg?.kind}>{msg?.text}</Message>
      {tab === 'lessons' && <Lessons course={c} path={path} run={run} />}
      {tab === 'settings' && <CourseSettings key={c.id} course={c} path={path} run={run} />}
      {tab === 'students' && <Students path={path} />}
    </>
  );
}
