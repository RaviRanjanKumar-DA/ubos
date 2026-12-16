'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { Badge, Card, DataTable, Stat, StatRow } from '@/components/ui';
import { AGENT_TONE, DIALER_POLL_MS, agentStatusLabel, hoursText, waited, type DialerLive } from '@/lib/dialer';

/** Managers' live view of a predictive campaign: who is waiting or talking, lines ringing, answer and abandon rates today. */
export function DialerLivePanel({ campaignId }: { campaignId: string }) {
  const [d, setD] = useState<DialerLive | null>(null);
  useEffect(() => {
    let on = true;
    const load = () => api<DialerLive>(`/api/v1/call-campaigns/${campaignId}/dialer`).then((r) => on && setD(r)).catch(() => {});
    load();
    const t = setInterval(load, DIALER_POLL_MS * 2);
    return () => { on = false; clearInterval(t); };
  }, [campaignId]);
  if (!d || d.mode !== 'predictive') return null;
  const t = d.today;
  return (
    <Card title="Predictive dialer, live" actions={<Badge tone={d.hoursOpen ? 'ok' : 'grey'}>{d.hoursOpen ? 'Calling hours' : `Closed · ${hoursText(d.callFrom, d.callTo)}`}</Badge>}>
      <StatRow>
        <Stat label="Lines ringing" value={t.dialing} note={`${d.linesPerCaller} per waiting caller (max ${d.pacing})`} />
        <Stat label="Answered today" value={t.answered} note={`${t.answerPct}% of ${t.attempts} calls`} />
        <Stat label="Connected" value={t.connected} />
        <Stat label="Abandoned" value={<span className={d.safe ? undefined : 'text-bad'}>{t.abandonPct}%</span>} note={d.safe ? `Limit ${d.maxAbandonPct}%` : `Over the ${d.maxAbandonPct}% limit: one line per caller`} />
      </StatRow>
      <DataTable rows={d.agents} rowKey={(a) => a.name + a.since} empty="Nobody has pressed Start yet." columns={[
        { key: 'n', label: 'Caller', render: (a) => a.name },
        { key: 's', label: 'Status', render: (a) => <span className="inline-flex"><Badge tone={AGENT_TONE[a.status]}>{agentStatusLabel(a.status)}</Badge></span> },
        { key: 't', label: 'For', align: 'right', render: (a) => waited(a.since) },
      ]} />
    </Card>
  );
}
