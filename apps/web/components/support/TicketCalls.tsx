'use client';

import { useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { dur, RecordingPlayer } from '@/components/calls/Player';
import { Badge, Button, Message } from '@/components/ui';
import { when } from './ticket-ui';

export interface SupportCallInfo {
  id: string; direction: string; phone: string | null; startedAt: string; talkSec: number; answered: boolean; isVoicemail: boolean; remark: string | null; aiSummary: string | null; userName: string | null; canListen: boolean;
}

/** How long they talked, or that nobody picked up. */
export function Talk({ call }: { call: SupportCallInfo }) {
  if (call.answered) return <>{dur(call.talkSec)}</>;
  return call.isVoicemail ? <Badge tone="warn">{t('Voicemail')}</Badge> : <Badge tone="bad">{t('Missed / no answer')}</Badge>;
}
export const CallWay = ({ direction }: { direction: string }) => <span title={direction === 'inbound' ? t('Incoming') : t('Outgoing')}>{direction === 'inbound' ? '↙' : '↗'}</span>;

/** On a ticket: its calls with recordings, and calling the customer (through the lead this person may call). */
export function TicketCalls({ calls, leadId }: { calls: SupportCallInfo[]; leadId: string | null }) {
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  if (!calls.length && !leadId) return null;
  const dial = async () => {
    setBusy(true); setMsg(null);
    try { setMsg({ kind: 'notice', text: `${(await api<{ message: string }>(`/api/v1/leads/${leadId}/dial`, { method: 'POST', body: {} })).message}. ${t('After the call, put it on this ticket from Support calls.')}` }); } catch (e) { setMsg({ kind: 'error', text: errorText(e) }); }
    setBusy(false);
  };
  return (
    <div className="card">
      <h2 className="form-head">{t('Calls on this ticket')}</h2>
      <Message kind={msg?.kind}>{msg?.text}</Message>
      {!calls.length && <p className="small muted">{t('No calls on this ticket yet.')}</p>}
      <ul className="m-0 mb-3 list-none p-0">
        {calls.map((c) => (
          <li key={c.id} className="border-0 border-b border-solid border-line py-2 text-sm last:border-b-0">
            <div className="flex flex-wrap items-center gap-2"><CallWay direction={c.direction} /> {when(c.startedAt)} · <Talk call={c} /></div>
            {c.userName && <div className="text-xs text-muted-foreground">{c.userName}</div>}
            {(c.aiSummary ?? c.remark) && <div className="text-xs">{c.aiSummary ?? c.remark}</div>}
            {c.canListen && <RecordingPlayer callId={c.id} />}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        {leadId && <Button size="sm" variant="outline" disabled={busy} onClick={dial}>{busy ? t('Calling…') : t('Call the customer')}</Button>}
        <Link className="small" href="/app/support-calls">{t('Support calls')}</Link>
      </div>
    </div>
  );
}
