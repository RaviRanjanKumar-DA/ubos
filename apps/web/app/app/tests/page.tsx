'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ASSESSMENT_KINDS } from '@ubos/shared';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { useApi } from '@/lib/query';
import { useShell } from '@/components/AppShell';
import { PickWorkspace } from '@/components/PickWorkspace';
import { Badge, Button, Card, DataTable, Field, Input, Message, PageHeader, Select } from '@/components/ui';

interface Row { id: string; title: string; kind: keyof typeof ASSESSMENT_KINDS; course: string; isPublished: boolean; closesAt: string | null; questions: number; handedIn: number; toCheck: number }
interface List { courses: { id: string; name: string }[]; rows: Row[] }

/** Tests, quizzes and assignments of this business line (8.12). */
export default function TestsPage() {
  const { me, version } = useShell();
  const [adding, setAdding] = useState(false);
  const { data, error } = useApi<List>(me.currentWorkspaceId ? '/api/v1/assessments' : null, { deps: [version] });
  const head = <PageHeader title={t('Tests & assignments')} note={t('Students take them in the customer portal. Choices, numbers and short answers are checked by themselves; you check long answers and files.')} actions={!!data?.courses.length && <Button onClick={() => setAdding(true)}>{t('New test')}</Button>} />;
  if (!me.currentWorkspaceId) return <>{head}<PickWorkspace text={t('Tests belong to a business line.')} /></>;
  return (
    <>
      {head}
      <Message kind="error">{error?.message}</Message>
      {adding && data && <NewTest courses={data.courses} onClose={() => setAdding(false)} />}
      <Card>
        {data && !data.courses.length ? <p className="m-0 text-sm text-muted-foreground">{t('A test belongs to a course. Add a product and set “Gives access to” to Course first.')} <Link href="/app/products">{t('Products & prices')}</Link></p> : (
          <DataTable rows={data?.rows ?? (error ? [] : null)} rowKey={(r) => r.id} empty={t('No tests yet.')} columns={[
            { key: 'title', label: t('Test'), render: (r) => <><Link className="font-medium" href={`/app/tests/${r.id}`}>{r.title}</Link><div className="text-xs text-muted-foreground">{t(ASSESSMENT_KINDS[r.kind])} · {r.course}</div></> },
            { key: 'state', label: t('Status'), render: (r) => (r.isPublished ? (r.closesAt && new Date(r.closesAt) < new Date() ? <Badge tone="grey">{t('Closed')}</Badge> : <Badge tone="ok">{t('Published')}</Badge>) : <Badge tone="warn">{t('Draft')}</Badge>) },
            { key: 'q', label: t('Questions'), align: 'right', render: (r) => r.questions },
            { key: 'in', label: t('Handed in'), align: 'right', render: (r) => r.handedIn },
            { key: 'todo', label: t('To check'), align: 'right', render: (r) => (r.toCheck ? <Link href={`/app/tests/${r.id}?tab=papers`}><Badge tone="warn">{r.toCheck}</Badge></Link> : '—') },
          ]} />
        )}
      </Card>
    </>
  );
}

function NewTest({ courses, onClose }: { courses: List['courses']; onClose: () => void }) {
  const router = useRouter();
  const [f, setF] = useState({ title: '', kind: 'test', packageId: courses[0].id });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { router.push(`/app/tests/${(await api<{ id: string }>('/api/v1/assessments', { method: 'POST', body: f })).id}`); } catch (x) { setErr(errorText(x)); setBusy(false); }
  };
  return (
    <div className="modal-bg" onClick={onClose}>
      <form className="modal flex flex-col gap-3" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()} onSubmit={save}>
        <h2 className="m-0">{t('New test')}</h2>
        <Message kind="error">{err}</Message>
        <Field label={t('Kind')}><Select value={f.kind} options={Object.entries(ASSESSMENT_KINDS).map(([k, l]) => [k, t(l)])} onChange={(e) => setF({ ...f, kind: e.target.value })} /></Field>
        <Field label={t('Title')}><Input required autoFocus minLength={2} maxLength={160} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <Field label={t('Course')}><Select value={f.packageId} options={courses.map((c) => [c.id, c.name])} onChange={(e) => setF({ ...f, packageId: e.target.value })} /></Field>
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button><Button type="submit" disabled={busy}>{busy ? t('Saving…') : t('Save')}</Button></div>
      </form>
    </div>
  );
}
