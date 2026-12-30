'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { useApi } from '@/lib/query';
import { useShell } from '@/components/AppShell';
import { PickWorkspace } from '@/components/PickWorkspace';
import { Badge, Button, Card, DataTable, Message, PageHeader } from '@/components/ui';

interface Row { packageId: string; name: string; videos: number; students: number; course: { id: string; isPublished: boolean; forStaff: boolean; chapters: number; lessons: number } | null }

/** Course products of this business line, and which of them are built (8.11). */
export default function CoursesPage() {
  const { me, version } = useShell();
  const router = useRouter();
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const { data, error } = useApi<Row[]>(me.currentWorkspaceId ? '/api/v1/courses' : null, { deps: [version] });
  const head = <PageHeader title={t('Courses')} note={t('Build a course from chapters and lessons: videos, reading and PDF files. Students study it in the customer portal, and you choose how much opens each day.')} actions={<Link className="btn outline" href="/app/products">{t('Add a course product')}</Link>} />;
  if (!me.currentWorkspaceId) return <>{head}<PickWorkspace text={t('Courses belong to a business line.')} /></>;
  const start = async (r: Row) => {
    setBusy(r.packageId); setErr('');
    try { router.push(`/app/courses/${(await api<{ id: string }>('/api/v1/courses', { method: 'POST', body: { packageId: r.packageId, withVideos: true } })).id}`); }
    catch (e) { setErr(errorText(e)); setBusy(''); }
  };
  return (
    <>
      {head}
      <Message kind="error">{err || error?.message}</Message>
      <Card>
        <DataTable rows={data ?? (error ? [] : null)} rowKey={(r) => r.packageId} empty={t('No course products yet. Add a product and set “Gives access to” to Course, then build it here.')} columns={[
          { key: 'name', label: t('Course'), render: (r) => (r.course ? <><Link className="font-medium" href={`/app/courses/${r.course.id}`}>{r.name}</Link>{r.course.forStaff && <> <Badge tone="brand">{t('For staff')}</Badge></>}</> : <b>{r.name}</b>) },
          { key: 'state', label: t('Status'), render: (r) => (!r.course ? <Badge tone="grey">{t('Not built yet')}</Badge> : r.course.isPublished ? <Badge tone="ok">{t('Published')}</Badge> : <Badge tone="warn">{t('Draft')}</Badge>) },
          { key: 'in', label: t('Inside'), render: (r) => (r.course ? t('Chapters: {c}, lessons: {l}', { c: r.course.chapters, l: r.course.lessons }) : t('Class videos: {n}', { n: r.videos })) },
          { key: 'st', label: t('Students'), align: 'right', render: (r) => r.students },
          { key: 'go', label: '', align: 'right', render: (r) => (r.course ? <Link className="btn sm outline" href={`/app/courses/${r.course.id}`}>{t('Open')}</Link> : <Button size="sm" disabled={!!busy} onClick={() => start(r)}>{t('Build')}</Button>) },
        ]} />
      </Card>
    </>
  );
}
