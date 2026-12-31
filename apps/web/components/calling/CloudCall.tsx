'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { Badge, Button, Card, Message } from '@/components/ui';
import { BULK_CALL_LIMITS } from '@/lib/calling';
import { hoursText } from '@/lib/dialer';

type State = 'waiting' | 'ringing' | 'answered' | 'unanswered';
const POLL_MS = 3000, SETTLE_SEC = 8;
const TEXT: Record<State, string> = { waiting: 'Next call', ringing: 'Calling', answered: 'Answered', unanswered: 'Not answered' };

/**
 * One automatic cloud call: counts down, asks the server to place it, and watches the provider's report. When nobody
 * answered, the outcome is saved by itself and the next customer comes; after an answered call the caller saves it.
 */
export function CloudCall({ item, wrapSec, hours, running, setRunning, missed, onDialed, onUnanswered, onTalk }: {
  item: { id: string; name: string; dialed: boolean }; wrapSec: number; hours: { open: boolean; from: number; to: number };
  running: boolean; setRunning: (v: boolean) => void; missed: number; onDialed: () => void; onUnanswered: () => void; onTalk: (sec: number) => void;
}) {
  const [state, setState] = useState<State>(item.dialed ? 'ringing' : 'waiting');
  const [left, setLeft] = useState(wrapSec);
  const [err, setErr] = useState('');
  const busy = useRef(false);

  const place = useCallback(async () => {
    if (busy.current) return;
    busy.current = true; setErr('');
    try { await api(`/api/v1/call-campaigns/items/${item.id}/call`, { method: 'POST' }); setState('ringing'); onDialed(); }
    catch (e) { setErr(e instanceof ApiError ? e.message : 'The call could not start'); setRunning(false); }
    busy.current = false;
  }, [item.id, onDialed, setRunning]);

  // Countdown before a call, and before "not answered" is saved: the caller can stop either one.
  const counting = running && hours.open && !err && (state === 'waiting' || state === 'unanswered');
  useEffect(() => { setLeft(state === 'unanswered' ? SETTLE_SEC : wrapSec); }, [state, wrapSec]);
  useEffect(() => {
    if (!counting) return;
    if (left <= 0) { if (state === 'waiting') void place(); else onUnanswered(); return; }
    const t = setTimeout(() => setLeft((n) => n - 1), 1000);
    return () => clearTimeout(t);
  }, [counting, left, state, place, onUnanswered]);

  useEffect(() => {
    if (state !== 'ringing') return;
    const t = setInterval(() => {
      api<{ state: State; talkSec?: number }>(`/api/v1/call-campaigns/items/${item.id}/call`).then((r) => {
        if (r.state !== 'answered' && r.state !== 'unanswered') return;
        setState(r.state);
        if (r.state === 'answered') onTalk(r.talkSec ?? 0);
      }).catch(() => undefined);
    }, POLL_MS);
    return () => clearInterval(t);
  }, [state, item.id, onTalk]);

  const away = !running && missed >= BULK_CALL_LIMITS.unansweredInRow;
  return (
    <Card title="Automatic calling" actions={<Badge tone={state === 'answered' ? 'ok' : state === 'unanswered' ? 'warn' : 'brand'}>{TEXT[state]}</Badge>} className="mb-4">
      <Message kind="error">{err}</Message>
      {!hours.open ? <p className="m-0">It is outside the calling hours of this campaign ({hoursText(hours.from, hours.to)}).</p> : (
        <div className="flex flex-col gap-2" aria-live="polite">
          <p className="m-0">
            {state === 'ringing' ? `Your phone rings first. Pick up and you are connected to ${item.name}. The result shows here when the call is over.`
              : state === 'answered' ? 'Save the outcome. The next call starts by itself.'
              : state === 'unanswered' ? (counting ? `Saving “not answered” in ${left}s. Choose another outcome below to change it.` : 'Nobody answered. Save the outcome below.')
              : counting ? `Calling ${item.name} in ${left}s.` : away ? `${missed} calls in a row were not answered. Are you still there?` : `${item.name} is next.`}
          </p>
          <div className="flex flex-wrap gap-2">
            {running ? <Button variant="outline" onClick={() => setRunning(false)}>Stop automatic calls</Button> : <Button onClick={() => { setErr(''); setRunning(true); }}>{away ? 'Yes, go on' : 'Start automatic calls'}</Button>}
            {state === 'waiting' && running && counting && <Button variant="ghost" onClick={() => void place()}>Call now</Button>}
            {state === 'ringing' && <Button variant="ghost" onClick={() => void place()}>Call again</Button>}
          </div>
        </div>
      )}
    </Card>
  );
}
