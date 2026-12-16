'use client';

import { useCallback, useEffect, useState } from 'react';
import { Badge, Button, Card, DataTable, Field, Input, Message, PageHeader, Stat, StatRow, Tabs } from '@/components/ui';
import { askConfirm } from '@/components/Dialogs';
import { useShell } from '@/components/AppShell';
import { AgentEditor } from '@/components/agents/AgentEditor';
import { RunCard } from '@/components/agents/RunCard';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { emptyAgent, formFrom, triggerText, voiceText, when, type Agent, type AgentForm, type AgentsData, type Approval, type Run, type VoiceCall } from '@/lib/agents';

type View = 'agents' | 'approvals' | 'runs' | 'calls';

/** AI agents (7.2): set up agents, approve what they ask for, see their runs and AI phone calls. */
export default function AiAgentsPage() {
  const { me, version } = useShell();
  const [view, setView] = useState<View>(() => (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('tab') === 'approvals' ? 'approvals' : 'agents'));
  const [d, setD] = useState<AgentsData | null>(null);
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [asks, setAsks] = useState<Approval[] | null>(null);
  const [calls, setCalls] = useState<VoiceCall[] | null>(null);
  const [edit, setEdit] = useState<{ id: string | null; form: AgentForm } | null>(null);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const load = useCallback(() => Promise.all([
    api<AgentsData>('/api/v1/ai-agents').then(setD),
    api<Run[]>('/api/v1/ai-agents/runs').then(setRuns),
    api<Approval[]>('/api/v1/ai-agents/approvals').then(setAsks),
    api<VoiceCall[]>('/api/v1/ai-agents/calls').then(setCalls),
  ]).catch((e) => setErr(errorText(e))), []);
  useEffect(() => { load(); }, [load, version]);
  useEffect(() => {
    if (!runs?.some((r) => r.status === 'queued' || r.status === 'running')) return;
    const t = setTimeout(load, 3000);
    return () => clearTimeout(t);
  }, [runs, load]);

  const act = async (fn: () => Promise<unknown>, done: string) => { setErr(''); setNote(''); try { await fn(); setNote(done); await load(); } catch (e) { setErr(errorText(e)); } };
  const firstLine = d?.businessLines.find((b) => b.canManage)?.id ?? '';
  const totalRuns = runs?.length ?? 0;

  return (
    <>
      <PageHeader
        title="AI agents"
        note="Agents work on one lead at a time with the tools and limits you choose. Anything you mark “ask first” waits here for a person."
        actions={d?.canManage && !edit ? <Button onClick={() => setEdit({ id: null, form: emptyAgent(firstLine, me.user.id) })}>New agent</Button> : undefined}
      />
      {d && !d.aiReady && <Message kind="error">The AI assistant is off. An admin can add the Claude key in Settings → AI assistant; agents need it.</Message>}
      <Tabs value={view} onChange={(v) => { setView(v); setNote(''); }} items={[['agents', 'Agents'], ['approvals', <>Waiting for OK{asks?.length ? ` (${asks.length})` : ''}</>], ['runs', 'Runs'], ['calls', 'AI calls']]} />
      <Message kind="error">{err}</Message>
      <Message>{note}</Message>
      {edit && d && <AgentEditor id={edit.id} initial={edit.form} data={d} onCancel={() => setEdit(null)} onSaved={async () => { setEdit(null); setNote('Agent saved.'); await load(); }} />}

      {view === 'agents' && !edit && d && (
        <>
          <StatRow>
            <Stat label="Agents on" value={d.agents.filter((a) => a.isActive).length} />
            <Stat label="Runs (latest 50)" value={totalRuns} />
            <Stat label="Waiting for OK" value={asks?.length ?? 0} />
          </StatRow>
          <DataTable<Agent>
            rows={d.agents}
            rowKey={(a) => a.id}
            empty={d.canManage ? 'No agents yet. Press “New agent” to make one.' : 'No agents yet. Ask an admin to set one up.'}
            columns={[
              { key: 'n', label: 'Agent', render: (a) => <span><b>{a.name}</b>{!a.isActive && <> <Badge tone="grey">Off</Badge></>}<br /><span className="small muted">{a.businessLine} · acts for {a.runAs}</span></span> },
              { key: 't', label: 'Runs', render: (a) => <span className="small">{triggerText(a.trigger)}{a.trigger === 'stale_lead' ? ` (${a.staleDays} days)` : ''}<br /><span className="muted">{a.maxSteps} steps, {a.runsPerDay}/day</span></span> },
              { key: 'k', label: 'Tools', render: (a) => <span className="small">{a.tools.length} tool{a.tools.length === 1 ? '' : 's'}{a.askFirst.length ? `, ${a.askFirst.length} ask first` : ''}{a.tools.includes('call_lead') ? ' · phones customers' : ''}</span> },
              { key: 'd', label: 'Last 24 h', render: (a) => <span className="small">{Object.entries(a.last24h).map(([k, v]) => `${v} ${k}`).join(', ') || '—'}</span> },
              { key: 'a', label: '', align: 'right', render: (a) => d.businessLines.find((b) => b.id === a.workspaceId)?.canManage ? (
                <span className="flex justify-end gap-1">
                  <Button size="sm" variant="outline" onClick={() => setEdit({ id: a.id, form: formFrom(a) })}>Edit</Button>
                  <Button size="sm" variant="ghost" onClick={async () => { if (await askConfirm(`Remove ${a.name}? Waiting runs and requests are cancelled; past runs stay in the log.`)) await act(() => api(`/api/v1/ai-agents/${a.id}`, { method: 'DELETE' }), `${a.name} removed.`); }}>Remove</Button>
                </span>) : null },
            ]}
          />
          <p className="small muted">To run an agent on a lead, open the lead and use the “AI agents” card.</p>
          {d.canManage && <VoiceAccount onSaved={load} />}
        </>
      )}

      {view === 'approvals' && (
        <DataTable<Approval>
          rows={asks}
          rowKey={(a) => a.id}
          empty="Nothing is waiting. When an agent wants to do something that needs a person, it shows here."
          columns={[
            { key: 'l', label: 'Lead', render: (a) => <span><a href={`/app/leads/${a.leadId}`}>{a.lead}</a><br /><span className="small muted">{a.agent} · {when(a.at)}</span></span> },
            { key: 'w', label: 'Wants to', render: (a) => <span className="small break-words">{a.text}<br /><span className="muted">{a.why}</span></span> },
            { key: 'b', label: '', align: 'right', render: (a) => (
              <span className="flex justify-end gap-1">
                <Button size="sm" onClick={() => act(async () => { const r = await api<{ ok: boolean; error: string | null }>(`/api/v1/ai-agents/actions/${a.id}/approve`, { method: 'POST' }); if (!r.ok) throw new Error(r.error ?? 'It could not be done'); }, 'Approved and done.')}>Approve</Button>
                <Button size="sm" variant="ghost" onClick={() => act(() => api(`/api/v1/ai-agents/actions/${a.id}/reject`, { method: 'POST', body: {} }), 'Rejected.')}>Reject</Button>
              </span>) },
          ]}
        />
      )}

      {view === 'runs' && (
        <div className="grid gap-2">
          {runs?.map((r) => <RunCard key={r.id} run={r} onStop={(id) => act(() => api(`/api/v1/ai-agents/runs/${id}/stop`, { method: 'POST' }), 'Stopped.')} />)}
          {runs && !runs.length && <Card><p className="m-0 muted">No runs yet.</p></Card>}
        </div>
      )}

      {view === 'calls' && (
        <DataTable<VoiceCall>
          rows={calls}
          rowKey={(c) => c.id}
          empty="No AI calls yet."
          columns={[
            { key: 'l', label: 'Lead', render: (c) => <a href={`/app/leads/${c.leadId}`}>{c.lead}</a> },
            { key: 's', label: 'Status', render: (c) => <span className="small">{voiceText(c.status)}{c.status === 'queued' ? `, at ${when(c.callAt)}` : ''}{c.error && <><br /><span className="muted">{c.error}</span></>}</span> },
            { key: 'd', label: 'Length', align: 'right', render: (c) => (c.durationSec ? `${Math.round(c.durationSec / 6) / 10} min` : '—') },
            { key: 'a', label: 'Answers', render: (c) => <span className="small">{c.answers?.map((x) => <span key={x.question} className="block"><b>{x.question}</b> {x.answer}</span>) ?? '—'}</span> },
          ]}
        />
      )}
    </>
  );
}

/** The voice provider account (org admins). The key is write-only. */
function VoiceAccount({ onSaved }: { onSaved: () => void }) {
  const [v, setV] = useState<{ url: string; key: string; from: string; hasKey: boolean } | null>(null);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => { api<{ url: string | null; hasKey: boolean; from: string | null }>('/api/v1/ai-agents/settings/voice').then((r) => setV({ url: r.url ?? '', key: '', from: r.from ?? '', hasKey: r.hasKey })).catch(() => setV(null)); }, []);
  if (!v) return null;
  async function save() {
    setErr(''); setNote('');
    try {
      const r = await api<{ hasKey: boolean }>('/api/v1/ai-agents/settings/voice', { method: 'PUT', body: { url: v!.url.trim() || null, from: v!.from.trim() || null, ...(v!.key.trim() ? { key: v!.key.trim() } : {}) } });
      setV({ ...v!, key: '', hasKey: r.hasKey }); setNote('Saved.'); onSaved();
    } catch (e) { setErr(errorText(e)); }
  }
  return (
    <Card title="AI voice calling account">
      <p className="small muted mt-0">The voice provider places the calls and speaks with customers. UBOS sends it the number, greeting and questions, signed with this key; it sends the answers back to UBOS, signed with the same key.</p>
      <div className="grid gap-3 md:grid-cols-3">
        <Field label="Provider endpoint (https)"><Input value={v.url} onChange={(e) => setV({ ...v, url: e.target.value })} placeholder="https://voice.example.com/ubos/calls" /></Field>
        <Field label="API key" hint={v.hasKey ? 'Saved. Type a new one to change it.' : 'Not set'}><Input type="password" autoComplete="off" value={v.key} onChange={(e) => setV({ ...v, key: e.target.value })} /></Field>
        <Field label="Caller number"><Input value={v.from} onChange={(e) => setV({ ...v, from: e.target.value })} placeholder="+9180…" /></Field>
      </div>
      <Message kind="error">{err}</Message>
      <Message>{note}</Message>
      <Button className="mt-2" onClick={save}>Save voice account</Button>
    </Card>
  );
}
