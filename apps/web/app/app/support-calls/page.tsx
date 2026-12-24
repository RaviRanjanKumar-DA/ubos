'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { supportCallCounts, SupportCallView } from '@ubos/shared';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { useLive } from '@/lib/live';
import { useApi } from '@/lib/query';
import { useShell } from '@/components/AppShell';
import { dur, RecordingPlayer } from '@/components/calls/Player';
import { NewTicket, type TicketOptions } from '@/components/support/NewTicket';
import { CallWay, Talk, type SupportCallInfo } from '@/components/support/TicketCalls';
import { STATUS, when } from '@/components/support/ticket-ui';
import { Button, Card, DataTable, Message, PageHeader, Select, Stat, StatRow, Tabs } from '@/components/ui';

interface Brief { id: string; number: number; subject: string; status: string }
interface Row extends SupportCallInfo { customerId: string; customerName: string; onTicket: boolean; ticket: Brief | null; openTickets: Brief[] }
interface Data { canWork: boolean; canOpenCustomer: boolean; counts: ReturnType<typeof supportCallCounts>; rows: Row[] }

/** Help desk → Support calls: every call about a customer's query, until it is on a ticket. */
export default function SupportCallsPage() {
  const { version } = useShell();
  const router = useRouter();
  const [view, setView] = useState<SupportCallView>('waiting');
  const [days, setDays] = useState('30');
  const [raising, setRaising] = useState<Row | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const [busy, setBusy] = useState('');
  const { data, error, refetch } = useApi<Data>(`/api/v1/support-calls?view=${view}&days=${days}`, { deps: [version] });
  const { data: opts } = useApi<TicketOptions>('/api/v1/tickets/options', { deps: [version] });

  // New calls appear by themselves (at most every 2 seconds).
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  useLive(useCallback((e: { type: string }) => {
    if (!e.type.startsWith('call.')) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { refetch(); }, 2000);
  }, [refetch]));

  const act = async (r: Row, path: string, body: object, text: string) => {
    setBusy(r.id); setMsg(null);
    try { await api(`/api/v1/support-calls/${r.id}/${path}`, { method: 'POST', body }); setMsg({ kind: 'notice', text }); } catch (e) { setMsg({ kind: 'error', text: errorText(e) }); }
    await refetch(); setBusy('');
  };
  const c = data?.counts;
  const tab = (v: SupportCallView, label: string): [SupportCallView, string] => [v, c ? `${t(label)} (${c[v]})` : t(label)];

  return (
    <>
      <PageHeader title={t('Support calls')} note={t('Calls from your customers with a question or a problem. Put each one on a ticket so nobody is forgotten.')}
        actions={<Select className="w-auto" aria-label={t('Period')} value={days} onChange={(e) => setDays(e.target.value)} options={[['7', t('Last 7 days')], ['30', t('Last 30 days')], ['90', t('Last 90 days')]]} />} />
      <Message kind="error">{error?.message}</Message>
      <Message kind={msg?.kind}>{msg?.text}</Message>
      {c && <StatRow><Stat label={t('Needs a ticket')} value={c.waiting} /><Stat label={t('Missed')} value={c.missed} /><Stat label={t('All support calls')} value={c.all} /><Stat label={t('Average talk time')} value={dur(c.avgTalkSec)} /></StatRow>}
      <Tabs value={view} onChange={setView} items={[tab('waiting', 'Needs a ticket'), tab('missed', 'Missed'), tab('tickets', 'On a ticket'), tab('all', 'All support calls')]} />
      <Card>
        <DataTable rows={error ? [] : data?.rows} rowKey={(r) => r.id} empty={view === 'waiting' ? t('Every support call is on a ticket.') : t('No support calls in this period.')} columns={[
          { key: 'when', label: t('When'), render: (r) => <span className="whitespace-nowrap"><CallWay direction={r.direction} /> {when(r.startedAt)}</span> },
          { key: 'who', label: t('Customer'), render: (r) => <>{data?.canOpenCustomer ? <Link href={`/app/customers/${r.customerId}`}><b>{r.customerName}</b></Link> : <b>{r.customerName}</b>}<div className="text-xs text-muted-foreground">{r.phone}</div></> },
          { key: 'by', label: t('Taken by'), render: (r) => r.userName ?? '–' },
          { key: 'talk', label: t('Talk'), render: (r) => <><Talk call={r} />{(r.aiSummary ?? r.remark) && <div className="max-w-64 text-xs text-muted-foreground">{r.aiSummary ?? r.remark}</div>}</> },
          { key: 'rec', label: t('Recording'), render: (r) => (r.canListen ? <RecordingPlayer callId={r.id} /> : '–') },
          { key: 'ticket', label: t('Ticket'), render: (r) => (r.onTicket
            ? (r.ticket ? <><Link href={`/app/tickets/${r.ticket.id}`}><b>#{r.ticket.number}</b> {r.ticket.subject}</Link><div className="text-xs text-muted-foreground">{STATUS[r.ticket.status]}</div></> : t('On a ticket'))
            : data?.canWork ? (
              <div className="flex flex-wrap gap-1.5">
                {r.openTickets.map((o) => <Button key={o.id} size="sm" disabled={!!busy} title={o.subject} onClick={() => act(r, 'ticket', { ticketId: o.id }, t('Call added to ticket #{n}.', { n: o.number }))}>{t('Put on #{n}', { n: o.number })}</Button>)}
                <Button size="sm" variant={r.openTickets.length ? 'outline' : 'primary'} disabled={!!busy || !opts} onClick={() => setRaising(r)}>{t('Make a ticket')}</Button>
                <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => act(r, 'dismiss', {}, t('Removed from this list. The call stays in Calls.'))}>{t('Not a support call')}</Button>
              </div>
            ) : '–') },
        ]} />
      </Card>
      <details className="mt-3 text-sm text-muted-foreground">
        <summary className="cursor-pointer">{t('How calls get here')}</summary>
        <p className="mt-1 mb-0">{t('A call comes here by itself when someone who has bought from you, or has raised a ticket before, calls in. Calls you make to the customer of your open ticket come here too. For any other caller, press “Send to support” on the Calls page.')}</p>
      </details>
      {raising && opts && <NewTicket opts={opts} preset={{ id: raising.customerId, name: raising.customerName }} call={{ id: raising.id, note: raising.aiSummary ?? raising.remark }} onClose={() => setRaising(null)} onDone={(id) => router.push(`/app/tickets/${id}`)} />}
    </>
  );
}
