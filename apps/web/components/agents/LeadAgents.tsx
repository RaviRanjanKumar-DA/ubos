'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, Message, Select } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import type { Run } from '@/lib/agents';
import { RunCard } from './RunCard';

interface Data { canUse: boolean; agents: { id: string; name: string; goal: string }[]; runs: Run[] }

/** AI agents card on the lead page (7.2): start an agent on this lead and see what agents did here. */
export function LeadAgents({ leadId, workspace }: { leadId: string; workspace: string }) {
  const [d, setD] = useState<Data | null>(null);
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const load = useCallback(() => api<Data>(`/api/v1/ai-agents/lead/${leadId}`, { workspace }).then((r) => { setD(r); setPick((p) => p || r.agents[0]?.id || ''); }).catch(() => setD(null)), [leadId, workspace]);
  useEffect(() => { load(); }, [load]);
  // While a run is waiting or working, refresh every few seconds.
  useEffect(() => {
    if (!d?.runs.some((r) => r.status === 'queued' || r.status === 'running')) return;
    const t = setTimeout(load, 3000);
    return () => clearTimeout(t);
  }, [d, load]);
  if (!d?.canUse || (!d.agents.length && !d.runs.length)) return null;
  async function start() {
    setBusy(true); setErr('');
    try { await api(`/api/v1/ai-agents/${pick}/run`, { method: 'POST', workspace, body: { leadId } }); await load(); }
    catch (e) { setErr(errorText(e)); } finally { setBusy(false); }
  }
  async function stop(id: string) { await api(`/api/v1/ai-agents/runs/${id}/stop`, { method: 'POST', workspace }).catch((e) => setErr(errorText(e))); await load(); }
  return (
    <div className="card mt-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="m-0">AI agents</h3>
        {!!d.agents.length && (
          <div className="flex items-center gap-2">
            <Select value={pick} onChange={(e) => setPick(e.target.value)} options={d.agents.map((a) => [a.id, a.name])} className="h-9 w-56" />
            <Button size="sm" className="shrink-0" disabled={busy || !pick} onClick={start}>{busy ? 'Starting…' : 'Run on this lead'}</Button>
          </div>
        )}
      </div>
      <Message kind="error">{err}</Message>
      <div className="grid gap-2">{d.runs.map((r) => <RunCard key={r.id} run={r} onStop={stop} showLead={false} />)}</div>
      {!d.runs.length && <p className="small muted m-0">No agent has worked on this lead yet.</p>}
    </div>
  );
}
