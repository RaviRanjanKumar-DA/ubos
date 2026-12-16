'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { Badge, Button, Card, Message } from '@/components/ui';
import { AGENT_TONE, DIALER_POLL_MS, hoursText, waited, type DialerMe } from '@/lib/dialer';

/**
 * The caller's side of a predictive campaign: Start, then wait. When a customer picks up, the call rings the caller's
 * phone and `onConnected` opens the lead (with the usual outcome form) on the campaign screen.
 */
export function PredictiveDialer({ campaignId, onConnected }: { campaignId: string; onConnected: () => void }) {
  const [me, setMe] = useState<DialerMe | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [, tick] = useState(0);
  const last = useRef<string | null>(null);

  const poll = useCallback(async () => {
    try {
      const r = await api<DialerMe>('/api/v1/dialer/me');
      setMe(r);
      const mine = r.campaign?.id === campaignId;
      if (mine && (r.status === 'on_call' || r.status === 'wrap') && last.current !== r.status) onConnected();
      last.current = mine ? r.status : null;
    } catch (e) { setErr(e instanceof ApiError ? e.message : 'Lost touch with the dialer'); }
  }, [campaignId, onConnected]);
  useEffect(() => {
    poll();
    const t = setInterval(() => { poll(); tick((n) => n + 1); }, DIALER_POLL_MS);
    return () => clearInterval(t);
  }, [poll]);

  const start = async () => {
    setBusy(true); setErr('');
    try { await api(`/api/v1/call-campaigns/${campaignId}/dialer/start`, { method: 'POST' }); await poll(); }
    catch (e) { setErr(e instanceof ApiError ? e.message : 'Could not start'); }
    setBusy(false);
  };
  const pause = async () => {
    setBusy(true);
    try { await api('/api/v1/dialer/pause', { method: 'POST' }); await poll(); } catch (e) { setErr(e instanceof ApiError ? e.message : 'Failed'); }
    setBusy(false);
  };

  const here = me?.campaign?.id === campaignId ? me : null;
  const elsewhere = me?.status && me.status !== 'paused' && me.campaign && me.campaign.id !== campaignId;
  const ready = here?.status === 'ready';
  return (
    <Card title="Predictive dialing" actions={here?.status && <Badge tone={AGENT_TONE[here.status]}>{here.label}</Badge>}>
      <Message kind="error">{err}</Message>
      {elsewhere && <Message>You are waiting for calls in “{me!.campaign!.name}”. Starting here moves you to this campaign.</Message>}
      {ready ? (
        <div className="flex flex-col gap-2">
          <p className="m-0">Waiting for a customer to pick up… <span className="muted">({waited(here!.since!)})</span></p>
          <p className="small muted m-0">Keep this tab open and your phone free. When someone answers, your phone rings and the lead opens here.</p>
          <p className="small muted m-0">{here!.waiting} caller(s) waiting · {here!.ringing} line(s) ringing{here!.campaign && !here!.campaign.hoursOpen ? ` · outside calling hours (${hoursText(here!.campaign.callFrom, here!.campaign.callTo)})` : ''}</p>
          <div><Button variant="outline" onClick={pause} disabled={busy}>Pause</Button></div>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <p className="m-0">The dialer calls several customers for you and connects only the ones who answer. You save the outcome after each call, then the next one comes.</p>
          <div><Button onClick={start} disabled={busy}>{busy ? 'Starting…' : 'Start taking calls'}</Button></div>
        </div>
      )}
    </Card>
  );
}
