'use client';

import Link from 'next/link';
import { t } from '@/lib/i18n';
import { istWhen } from '@/lib/ist';
import { useApi } from '@/lib/query';
import { Badge, Card, DataTable, Message } from '@/components/ui';

interface Student { id: string; code: string; name: string; startsAt: string; active: boolean; done: number; of: number; percent: number; finished: boolean; next: string | null; lastAt: string | null }

/** Everyone with access to the course and how far they are. */
export function Students({ path }: { path: string }) {
  const { data, error } = useApi<Student[]>(`${path}/students`);
  return (
    <Card actions={<><Link className="btn sm outline" href="/app/access">{t('Give access')}</Link><Link className="btn sm outline" href="/app/certificates">{t('Certificates')}</Link></>} title={t('Students')}>
      <Message kind="error">{error?.message}</Message>
      <DataTable rows={data ?? (error ? [] : null)} rowKey={(s) => s.id} empty={t('Nobody has access yet. A customer gets it when they buy the course, or from Access & renewals.')} columns={[
        { key: 'name', label: t('Student'), render: (s) => <><Link href={`/app/customers/${s.id}`}>{s.name}</Link><div className="text-xs text-muted-foreground">{s.code}</div></> },
        { key: 'done', label: t('Finished'), render: (s) => (s.finished ? <Badge tone="ok">{t('Course finished')}</Badge> : t('{done} of {of} lessons', { done: s.done, of: s.of })) },
        { key: 'next', label: t('Next lesson'), render: (s) => (s.active ? s.next ?? '—' : <Badge tone="grey">{t('Access ended')}</Badge>) },
        { key: 'start', label: t('Started'), render: (s) => new Date(s.startsAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' }) },
        { key: 'last', label: t('Last studied'), render: (s) => (s.lastAt ? istWhen(s.lastAt) : '—') },
      ]} />
    </Card>
  );
}
