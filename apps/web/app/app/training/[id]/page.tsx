'use client';

import Link from 'next/link';
import { use, useState } from 'react';
import { useShell } from '@/components/AppShell';
import { Groups } from '@/components/training/Groups';
import { Learners } from '@/components/training/Learners';
import { TRAINING_API, type TrainingData } from '@/components/training/types';
import { Badge, Message, PageHeader } from '@/components/ui';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { apiKey, useApi, useQueryClient } from '@/lib/query';

/** One course: its people, their progress and the groups that get it by themselves. */
export default function TrainingCoursePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params), path = `${TRAINING_API}/${id}`;
  const { can } = useShell(), qc = useQueryClient();
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const { data: d, error } = useApi<TrainingData>(path);
  const back = <Link href="/app/training?tab=manage">{t('All training')}</Link>;
  if (!d) return <><PageHeader title={t('Training')} note={back} /><Message kind={error ? 'error' : 'notice'}>{error?.message ?? t('Loading…')}</Message></>;
  const run = async (fn: () => Promise<unknown>, done?: string) => {
    setMsg(null);
    let ok = true;
    try { await fn(); if (done) setMsg({ kind: 'notice', text: done }); } catch (e) { ok = false; setMsg({ kind: 'error', text: errorText(e) }); }
    await Promise.all([path, TRAINING_API, `${TRAINING_API}/my/courses`, `${TRAINING_API}/my/tests`].map((p) => qc.invalidateQueries({ queryKey: apiKey(p) })));
    return ok;
  };
  return (
    <>
      <PageHeader title={d.name} note={back} actions={<>{d.isPublished ? <Badge tone="ok">{t('Published')}</Badge> : <Badge tone="warn">{t('Draft')}</Badge>}{can('events.manage') && <><Link className="btn outline" href={`/app/courses/${id}`}>{t('Lessons')}</Link><Link className="btn outline" href="/app/tests">{t('Tests')}</Link></>}</>} />
      <Message kind={msg?.kind}>{msg?.text}</Message>
      {!d.isPublished && <Message kind="notice">{t('This course is a draft. Add its lessons and publish it, then you can give it to people.')}</Message>}
      <Learners d={d} run={run} />
      {d.isPublished && <Groups key={JSON.stringify(d.rules)} d={d} run={run} />}
    </>
  );
}
