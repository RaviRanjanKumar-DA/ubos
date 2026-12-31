'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { BULK_AUDIENCES, BULK_CHANNELS, BULK_LEFT, BULK_REPEATS, BULK_STATUS, pct, type BulkLeft } from '@ubos/shared';
import { askConfirm } from '@/components/Dialogs';
import { StackCard } from '@/components/StackCard';
import { Badge, Button, DataTable, Message, Stat, StatRow, Tabs } from '@/components/ui';
import { BULK_API, bulkApi, PERSON_STATUS, STATUS_TONE, type BulkDetail, type BulkPerson } from '@/lib/bulk-messages';
import { downloadFile, errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { istWhen } from '@/lib/ist';
import { useApi } from '@/lib/query';
import { BulkTable } from './BulkList';

type Show = 'all' | 'sent' | 'replied' | 'failed' | 'skipped' | 'queued';

/** How a bulk message went: numbers, reasons, every person, and the buttons to stop, go on or try again. */
export function BulkReport({ d, reload, onOpen, onClose }: { d: BulkDetail; reload: () => void; onOpen: (id: string) => void; onClose: () => void }) {
  const [show, setShow] = useState<Show>('all'), [page, setPage] = useState(0), [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ kind: 'notice' | 'error'; text: string } | null>(null);
  const c = d.counts, live = d.status === 'sending' || (d.status === 'scheduled' && !!d.sendAt && new Date(d.sendAt).getTime() < Date.now() + 60_000), parent = d.repeat !== 'none' && !d.parentId;
  const people = useApi<{ rows: BulkPerson[] }>(parent ? null : `${BULK_API}/${d.id}/people?page=${page}${show === 'all' ? '' : `&status=${show}`}`, { deps: [c.sent, c.failed, c.read, c.replied, d.status] });
  useEffect(() => { if (!live) return; const timer = setInterval(reload, 4000); return () => clearInterval(timer); }, [live, reload]);
  const run = async (job: () => Promise<unknown>, ok?: string) => { setBusy(true); setMsg(null); try { await job(); if (ok) setMsg({ kind: 'notice', text: ok }); reload(); } catch (x) { setMsg({ kind: 'error', text: errorText(x) }); } setBusy(false); };
  const act = (path: string, ok: string) => void run(() => bulkApi(`/${d.id}/${path}`), ok);
  const left = Object.entries(d.left ?? {}).filter(([, n]) => n > 0);
  return (
    <StackCard title={<span className="flex flex-wrap items-center gap-2">{d.name}<Badge tone={STATUS_TONE[d.status]}>{t(BULK_STATUS[d.status])}</Badge></span>} actions={<Button variant="ghost" size="sm" onClick={onClose}>{t('Back to the list')}</Button>}>
      <p className="m-0 text-sm text-muted-foreground">{BULK_CHANNELS[d.channel]} · {t(BULK_AUDIENCES[d.audience])}{d.template ? ` · ${d.template}` : ''}{d.by ? ` · ${d.by}` : ''}{d.sendAt && ['scheduled', 'repeating'].includes(d.status) ? ` · ${t('goes out')} ${istWhen(d.sendAt)}` : ''}{parent ? ` · ${t(BULK_REPEATS[d.repeat])}` : ''}{d.startedAt && !parent ? ` · ${istWhen(d.startedAt)}` : ''}</p>
      {msg && <Message kind={msg.kind}>{msg.text}</Message>}
      <Message kind="error">{d.note ? t(d.note) : undefined}</Message>
      <div className="flex flex-wrap gap-2">
        {['sending', 'scheduled', 'repeating'].includes(d.status) && <Button size="sm" variant="outline" disabled={busy} onClick={() => act('pause', t('Paused.'))}>{t('Pause')}</Button>}
        {d.status === 'paused' && <Button size="sm" disabled={busy} onClick={() => act('resume', t('It goes on.'))}>{t('Continue')}</Button>}
        {['sending', 'scheduled', 'repeating', 'paused'].includes(d.status) && <Button size="sm" variant="outline" disabled={busy} onClick={() => void askConfirm(t('Stop this message for good? Who already got it keeps it.')).then((yes) => { if (yes) act('cancel', t('Stopped.')); })}>{t('Stop for good')}</Button>}
        {c.failed > 0 && ['sent', 'paused'].includes(d.status) && <Button size="sm" variant="outline" disabled={busy} onClick={() => act('retry', t('Trying again.'))}>{t('Try the failed ones again')}</Button>}
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(async () => onOpen((await bulkApi<{ id: string }>(`/${d.id}/copy`)).id))}>{t('Make a copy')}</Button>
        {d.canExport && !parent && c.total > 0 && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => downloadFile(`${BULK_API}/${d.id}/people.csv`, 'bulk-message.csv'))}>{t('Download CSV')}</Button>}
      </div>
      {parent ? <BulkTable path={`${BULK_API}?parent=${d.id}`} stamp={0} onOpen={onOpen} empty={t('It has not gone out yet.')} /> : (
        <>
          <StatRow>
            <Stat label={t('Sent')} value={c.sent.toLocaleString('en-IN')} note={c.waiting ? t('{n} still waiting', { n: c.waiting }) : undefined} />
            {d.channel !== 'email' && <Stat label={t('Delivered')} value={`${pct(c.delivered, c.sent)}%`} note={c.delivered.toLocaleString('en-IN')} />}
            {d.channel !== 'sms' && <Stat label={d.channel === 'email' ? t('Opened') : t('Read')} value={`${pct(c.read, c.sent)}%`} note={c.read.toLocaleString('en-IN')} />}
            {d.channel === 'whatsapp' && <Stat label={t('Answered')} value={`${pct(c.replied, c.sent)}%`} note={c.replied.toLocaleString('en-IN')} />}
            {(c.failed > 0 || c.skipped > 0) && <Stat label={t('Failed or left out')} value={(c.failed + c.skipped).toLocaleString('en-IN')} />}
          </StatRow>
          {(d.reasons.length > 0 || left.length > 0) && <div className="text-sm"><b>{t('Why some did not get it')}</b><ul className="mt-1 mb-0 list-disc pl-5">{d.reasons.map((r) => <li key={r.text}>{t(r.text)}: {r.count}</li>)}{left.map(([k, n]) => <li key={k}>{t(BULK_LEFT[k as BulkLeft] ?? k)}: {n}</li>)}</ul></div>}
          <Tabs value={show} onChange={(v) => { setShow(v); setPage(0); }} items={[['all', t('Everybody')], ['sent', t('Sent')], ...(d.channel === 'whatsapp' ? [['replied', t('Answered')] as [Show, string]] : []), ['failed', t('Failed')], ['skipped', t('Left out')], ['queued', t('Waiting')]]} />
          <Message kind="error">{people.error?.message}</Message>
          <DataTable rows={people.data?.rows} rowKey={(r) => r.id} empty={t('Nobody here.')} columns={[
            { key: 'name', label: t('Name'), render: (r) => (r.leadId ? <Link href={`/app/leads/${r.leadId}`}>{r.name ?? '—'}</Link> : r.name ?? '—') },
            { key: 'address', label: d.channel === 'email' ? t('Email') : t('Mobile'), render: (r) => r.address ?? '—' },
            { key: 'status', label: t('Status'), render: (r) => <><Badge tone={STATUS_TONE[r.status]}>{t(r.status === 'read' && d.channel === 'email' ? 'Opened' : PERSON_STATUS[r.status] ?? r.status)}</Badge>{r.repliedAt && <> <Badge tone="brand">{t('Answered')}</Badge></>}{r.error && <div className="text-xs text-muted-foreground">{t(r.error)}</div>}</> },
            { key: 'at', label: t('When'), render: (r) => (r.sentAt ? istWhen(r.sentAt) : '—') },
          ]} />
          {(page > 0 || people.data?.rows.length === 50) && <div className="flex items-center gap-2 text-sm"><Button size="sm" variant="outline" aria-label={t('Previous page')} disabled={!page} onClick={() => setPage(page - 1)}>‹</Button>{page + 1}<Button size="sm" variant="outline" aria-label={t('Next page')} disabled={people.data?.rows.length !== 50} onClick={() => setPage(page + 1)}>›</Button></div>}
        </>
      )}
    </StackCard>
  );
}
