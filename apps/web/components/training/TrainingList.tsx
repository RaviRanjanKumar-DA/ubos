'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useShell } from '@/components/AppShell';
import { Popup } from '@/components/files/Popup';
import { PickWorkspace } from '@/components/PickWorkspace';
import { Badge, Button, Card, DataTable, Field, Input, Message } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { useApi } from '@/lib/query';
import { TRAINING_API, type TrainingRow } from './types';

/** Every course of this business line and how its people are doing. */
export function TrainingList() {
  const { me, can, version } = useShell();
  const [making, setMaking] = useState(false);
  const { data, error } = useApi<TrainingRow[]>(me.currentWorkspaceId ? TRAINING_API : null, { deps: [version] });
  if (!me.currentWorkspaceId) return <PickWorkspace text={t('Courses belong to a business line.')} />;
  return (
    <Card title={t('Courses')} actions={can('events.manage') && <Button onClick={() => setMaking(true)}>{t('New course for staff')}</Button>}>
      <Message kind="error">{error?.message}</Message>
      <DataTable rows={data ?? (error ? [] : null)} rowKey={(r) => r.id} empty={t('No courses yet. Make a course for your staff; it is never sold to customers.')} columns={[
        { key: 'name', label: t('Course'), render: (r) => <><Link className="font-medium" href={`/app/training/${r.id}`}>{r.name}</Link>{r.forStaff && <> <Badge tone="brand">{t('For staff')}</Badge></>}</> },
        { key: 'state', label: t('Status'), render: (r) => (r.isPublished ? <Badge tone="ok">{t('Published')}</Badge> : <Badge tone="warn">{t('Draft')}</Badge>) },
        { key: 'lessons', label: t('Lessons'), align: 'right', render: (r) => r.lessons },
        { key: 'people', label: t('Learners'), align: 'right', render: (r) => r.people },
        { key: 'finished', label: t('Finished'), align: 'right', render: (r) => r.finished },
        { key: 'late', label: t('Late'), align: 'right', render: (r) => (r.late ? <Badge tone="bad">{r.late}</Badge> : 0) },
      ]} />
      {making && <NewCourse onClose={() => setMaking(false)} />}
    </Card>
  );
}

function NewCourse({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [name, setName] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { router.push(`/app/courses/${(await api<{ id: string }>(TRAINING_API, { method: 'POST', body: { name } })).id}`); } catch (x) { setErr(errorText(x)); setBusy(false); }
  };
  return (
    <Popup title={t('New course for staff')} onClose={onClose}>
      <form onSubmit={save} className="flex flex-col gap-3">
        <Message kind="error">{err}</Message>
        <Field label={t('Name of the course')} hint={t('Next you add its lessons and publish it. Customers never see it.')}><Input required minLength={2} maxLength={160} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <div><Button type="submit" disabled={busy}>{t('Make the course')}</Button></div>
      </form>
    </Popup>
  );
}
