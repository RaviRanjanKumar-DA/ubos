'use client';

import { useState } from 'react';
import { BULK_AUDIENCES, BULK_CHANNELS, BULK_PURPOSES, BULK_REPEATS, BULK_STATUS, pct } from '@ubos/shared';
import { Badge, Button, Card, DataTable, Message, Tabs } from '@/components/ui';
import { BULK_API, STATUS_TONE, type BulkRow } from '@/lib/bulk-messages';
import { t } from '@/lib/i18n';
import { istWhen } from '@/lib/ist';
import { useApi } from '@/lib/query';

const share = (n: number, of: number) => (of ? `${n.toLocaleString('en-IN')} (${pct(n, of)}%)` : '—');

/** The table of bulk messages with their results; also the rounds of a repeating one (`parent`). */
export function BulkTable({ path, stamp, onOpen, empty }: { path: string; stamp: number; onOpen: (id: string) => void; empty: string }) {
  const list = useApi<{ rows: BulkRow[] }>(path, { deps: [stamp] });
  return (
    <>
      <Message kind="error">{list.error?.message}</Message>
      <DataTable rows={list.data?.rows} rowKey={(r) => r.id} empty={empty} columns={[
        { key: 'name', label: t('Message'), render: (r) => <div className="min-w-40"><Button size="sm" variant="ghost" className="h-auto px-0 py-0 text-left whitespace-normal" onClick={() => onOpen(r.id)}><b>{r.name}</b></Button><div className="text-xs text-muted-foreground">{BULK_CHANNELS[r.channel]} · {t(BULK_PURPOSES[r.purpose].label)} · {t(BULK_AUDIENCES[r.audience])}</div></div> },
        { key: 'status', label: t('Status'), render: (r) => <div><Badge tone={STATUS_TONE[r.status]}>{t(BULK_STATUS[r.status])}</Badge><div className="text-xs text-muted-foreground">{r.status === 'repeating' ? `${t(BULK_REPEATS[r.repeat])}${r.sendAt ? `, ${t('next:')} ${istWhen(r.sendAt)}` : ''}` : r.status === 'scheduled' && r.sendAt ? istWhen(r.sendAt) : r.finishedAt || r.startedAt ? istWhen((r.finishedAt ?? r.startedAt)!) : ''}</div></div> },
        { key: 'sent', label: t('Sent'), align: 'right', render: (r) => (r.counts.total ? `${r.counts.sent.toLocaleString('en-IN')} / ${r.counts.total.toLocaleString('en-IN')}` : '—') },
        { key: 'read', label: t('Read'), align: 'right', render: (r) => share(r.counts.read, r.counts.sent) },
        { key: 'replied', label: t('Answered'), align: 'right', render: (r) => share(r.counts.replied, r.counts.sent) },
        { key: 'by', label: t('By'), render: (r) => r.by ?? '—' },
      ]} />
    </>
  );
}

export function BulkList({ stamp, onOpen }: { stamp: number; onOpen: (id: string) => void }) {
  const [view, setView] = useState<'all' | 'plan' | 'done'>('all');
  return <Card title={t('Messages')}><Tabs value={view} onChange={setView} items={[['all', t('All')], ['plan', t('Drafts and planned')], ['done', t('Finished')]]} /><BulkTable path={`${BULK_API}?view=${view}`} stamp={stamp} onOpen={onOpen} empty={t('No bulk message yet. Press “New message”.')} /></Card>;
}
