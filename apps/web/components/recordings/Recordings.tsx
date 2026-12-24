'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useApi } from '@/lib/query';
import { useShell } from '@/components/AppShell';
import { Button, Card, Empty, Message } from '@/components/ui';
import { RecordingRow, type Course, type Recording } from './RecordingRow';
import { Rooms, type Room } from './Rooms';

interface Data { connected: boolean; rows: Recording[]; rooms: Room[]; courses: Course[] }

/** Classes recorded on Zoom, on their way into the courses. */
export function Recordings() {
  const { version, can } = useShell();
  const { data, error, refetch } = useApi<Data>('/api/v1/recordings', { deps: [version] });
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const moving = !!data?.rows.some((r) => r.status === 'copying' || (r.status === 'waiting' && !r.nextAttemptAt));
  useEffect(() => {
    if (!moving) return;
    const id = setInterval(() => refetch(), 5000);
    return () => clearInterval(id);
  }, [moving, refetch]);
  if (error) return <Message kind="error">{error.message}</Message>;
  if (!data) return <Card><span className="text-sm text-muted-foreground">{t('Loading…')}</span></Card>;
  const look = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await api<{ matched: number; unmatched: number }>('/api/v1/recordings/sync', { method: 'POST' });
      setMsg({ kind: 'notice', text: r.matched + r.unmatched ? `${t('{n} new recordings for your courses.', { n: r.matched })}${r.unmatched ? ` ${t('{n} have no course yet: choose one below.', { n: r.unmatched })}` : ''}` : t('No new recordings on Zoom in the last 30 days.') });
      await refetch();
    } catch (x) { setMsg({ kind: 'error', text: x instanceof ApiError ? x.message : t('Zoom could not be reached') }); }
    setBusy(false);
  };
  return (
    <div className="flex flex-col gap-4">
      {!data.connected && (
        <Card title={t('Connect Zoom once')}>
          <p className="m-0 text-sm">{t('After that, every class recorded in the Zoom cloud goes into its course by itself: nobody has to download or upload it. Cloud recording needs a paid Zoom plan.')}</p>
          <p className="m-0 pt-2 text-sm">{can('integrations.manage') ? <Link href="/app/integrations">{t('Open Integrations and choose Zoom')}</Link> : t('Ask your admin to connect Zoom under Integrations.')}</p>
        </Card>
      )}
      {!data.courses.length && <Message kind="notice">{t('No courses yet. Under Products & prices, set the access type of a package to Course.')}</Message>}
      <Rooms rooms={data.rooms} courses={data.courses} onChange={() => refetch()} />
      <Card title={t('Recordings')} actions={data.connected && <Button size="sm" variant="outline" disabled={busy} onClick={look}>{busy ? t('Looking…') : t('Look on Zoom for missing ones')}</Button>}>
        <Message kind={msg?.kind}>{msg?.text}</Message>
        {!data.rows.length ? <Empty>{t('No recordings yet. The first one appears some time after the class ends, when Zoom has it ready.')}</Empty>
          : <ul className="m-0 list-none divide-y divide-border p-0">{data.rows.map((r) => <RecordingRow key={`${r.id}-${r.status}`} r={r} courses={data.courses} onChange={() => refetch()} />)}</ul>}
      </Card>
      <p className="m-0 text-xs text-muted-foreground">{t('Tell students at the start that the class is recorded. Event pages say it by themselves when a course is chosen.')}</p>
    </div>
  );
}
