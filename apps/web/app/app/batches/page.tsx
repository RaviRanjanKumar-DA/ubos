'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { dayText, timetableText, type BatchList } from '@/lib/batches';
import { t } from '@/lib/i18n';
import { useApi } from '@/lib/query';
import { useShell } from '@/components/AppShell';
import { PickWorkspace } from '@/components/PickWorkspace';
import { BatchForm } from '@/components/batches/BatchForm';
import { Badge, Button, Card, DataTable, Message, PageHeader } from '@/components/ui';

/** Batches of this business line (8.13). A teacher sees only their own. */
export default function BatchesPage() {
  const { me, version } = useShell();
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const { data, error } = useApi<BatchList>(me.currentWorkspaceId ? '/api/v1/batches' : null, { deps: [version] });
  const head = <PageHeader title={t('Batches & attendance')} note={t('Class groups with their timetable, attendance, fees and messages to parents.')} actions={data?.canManage && !!data.courses.length && !adding && <Button onClick={() => setAdding(true)}>{t('New batch')}</Button>} />;
  if (!me.currentWorkspaceId) return <>{head}<PickWorkspace text={t('Batches belong to a business line.')} /></>;
  return (
    <>
      {head}
      <Message kind="error">{error?.message}</Message>
      {adding && data && <Card title={t('New batch')} className="mb-4"><BatchForm courses={data.courses} teachers={data.teachers} today={data.today} onCancel={() => setAdding(false)} onSaved={(id) => router.push(`/app/batches/${id}?tab=students`)} /></Card>}
      <Card>
        {data?.canManage && !data.courses.length ? <p className="m-0 text-sm text-muted-foreground">{t('A batch belongs to a course. Add a product and set “Gives access to” to Course first.')} <Link href="/app/products">{t('Products & prices')}</Link></p> : (
          <DataTable rows={data?.rows ?? (error ? [] : null)} rowKey={(r) => r.id} empty={data?.canManage === false ? t('No batch has you as its teacher yet.') : t('No batches yet.')} columns={[
            { key: 'name', label: t('Batch'), render: (r) => <><Link className="font-medium" href={`/app/batches/${r.id}`}>{r.name}</Link><div className="text-xs text-muted-foreground">{r.course}</div></> },
            { key: 'when', label: t('Class'), render: (r) => <>{timetableText(r) || '—'}<div className="text-xs text-muted-foreground">{r.teacher ?? t('No teacher yet')}</div></> },
            { key: 'n', label: t('Students'), align: 'right', render: (r) => (r.capacity ? `${r.students} / ${r.capacity}` : r.students) },
            { key: 'today', label: t('Today'), render: (r) => (r.taken ? <Badge tone="ok">{t('Attendance taken')}</Badge> : r.classToday ? <Link href={`/app/batches/${r.id}`}><Badge tone="warn">{t('Take attendance')}</Badge></Link> : <span className="text-xs text-muted-foreground">{r.next ? t('Next class {date}', { date: dayText(r.next) }) : t('No class ahead')}</span>) },
          ]} />
        )}
      </Card>
    </>
  );
}
