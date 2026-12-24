'use client';

import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { api } from '@/lib/api';
import { timetableText, type Batch } from '@/lib/batches';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { useApi } from '@/lib/query';
import { askConfirm } from '@/components/Dialogs';
import { Attendance } from '@/components/batches/Attendance';
import { BatchForm } from '@/components/batches/BatchForm';
import { Fees } from '@/components/batches/Fees';
import { Messages } from '@/components/batches/Messages';
import { Register } from '@/components/batches/Register';
import { Students } from '@/components/batches/Students';
import { Button, Card, Message, PageHeader, Tabs } from '@/components/ui';

type Tab = 'attendance' | 'register' | 'students' | 'fees' | 'messages' | 'settings';

export default function BatchPage() { return <Suspense fallback={null}><OneBatch /></Suspense>; }

function OneBatch() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const first = useSearchParams().get('tab') as Tab | null;
  const { data: b, error, refetch } = useApi<Batch>(`/api/v1/batches/${id}`);
  const [tab, setTab] = useState<Tab>(first ?? 'attendance');
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  if (!b) return <Message kind={error ? 'error' : 'notice'}>{error ? t(error.message) : t('Loading…')}</Message>;
  const tabs: [Tab, string, boolean][] = [['attendance', t('Attendance'), true], ['register', t('Month register'), true], ['students', t('Students'), true], ['fees', t('Fees'), b.canSeeFees], ['messages', t('Parents'), b.canManage], ['settings', t('Settings'), b.canManage]];
  const shown = tabs.filter((x) => x[2]);
  const now = shown.some(([k]) => k === tab) ? tab : 'attendance';
  const reload = () => { refetch(); };
  const archive = async () => {
    if (!(await askConfirm(t('Remove this batch? Its attendance and bills are kept, but the batch leaves every list.')))) return;
    try { await api(`/api/v1/batches/${id}/archive`, { method: 'POST' }); router.push('/app/batches'); } catch (x) { setMsg({ kind: 'error', text: t(errorText(x)) }); }
  };
  return (
    <>
      <div className="mb-2 text-sm"><Link href="/app/batches">← {t('All batches')}</Link></div>
      <PageHeader title={b.name} note={[b.course, timetableText(b), b.room, b.teacher].filter(Boolean).join(' · ')} />
      <Tabs<Tab> value={now} onChange={(k) => { setTab(k); setMsg(null); }} items={shown.map(([k, l]) => [k, l])} />
      <Message kind={msg?.kind}>{msg?.text}</Message>
      {now === 'attendance' && <Attendance batch={b} onSaved={reload} />}
      {now === 'register' && <Register batch={b} />}
      {now === 'students' && <Students batch={b} reload={reload} />}
      {now === 'fees' && <Fees batch={b} />}
      {now === 'messages' && <Messages batch={b} />}
      {now === 'settings' && (
        <Card title={t('Settings')} actions={<Button size="sm" variant="ghost" onClick={archive}>{t('Remove batch')}</Button>}>
          <BatchForm key={`${b.autoBill}`} batch={b} teachers={b.teachers} today={b.today} canBill={b.canBill} onSaved={() => { setMsg({ kind: 'notice', text: t('Saved.') }); reload(); }} />
        </Card>)}
    </>
  );
}
