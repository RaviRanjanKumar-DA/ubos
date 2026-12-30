'use client';

import { PickWorkspace } from '@/components/PickWorkspace';
import { askConfirm } from '@/components/Dialogs';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { api, ApiError } from '@/lib/api';
import { useShell } from '@/components/AppShell';
import { AddCustomers, EditCallers, NewCampaign } from '@/components/calling/CampaignForms';
import { DialerSettingsCard } from '@/components/dialer/DialerSettingsCard';
import { ASSIGN_BADGE, AUDIENCE_BADGE, MODE_BADGE, type CallOptions, type Campaign } from '@/lib/calling';
import { hoursText } from '@/lib/dialer';

type Open = { form: 'new' } | { form: 'edit' | 'add'; c: Campaign } | null;
const TONE: Record<string, string> = { active: 'ok', paused: 'warn', completed: 'grey' };
const LABEL: Record<string, string> = { active: 'Running', paused: 'Paused', completed: 'Complete' };

const lastDay = (d: string) => new Date(new Date(d).getTime() - 1).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' });

/** Bulk calling: callers open their list; managers build lists and read the results. */
export default function CampaignsPage() {
  const { me, version } = useShell();
  const ws = me.currentWorkspaceId;
  const [rows, setRows] = useState<Campaign[] | null>(null);
  const [opts, setOpts] = useState<CallOptions | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const [msg, setMsg] = useState<{ type: 'error' | 'notice'; text: string } | null>(null);

  const load = useCallback(() => api<Campaign[]>('/api/v1/call-campaigns').then(setRows).catch(() => setRows([])), []);
  useEffect(() => {
    if (!ws) return;
    setRows(null);
    load();
    api<CallOptions>('/api/v1/call-campaigns/options').then(setOpts).catch(() => setOpts(null));
  }, [ws, version, load]);

  if (!ws) return <><div className="page-head"><h1>Bulk calling</h1></div><PickWorkspace text="Campaigns belong to a business line." /></>;

  const act = async (id: string, body: object, done: string) => {
    try { await api(`/api/v1/call-campaigns/${id}`, { method: 'PATCH', body }); setMsg({ type: 'notice', text: done }); load(); }
    catch (e) { setMsg({ type: 'error', text: e instanceof ApiError ? e.message : 'Failed' }); }
  };
  const done = (text: string) => { setOpen(null); setMsg({ type: 'notice', text }); load(); };
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Bulk calling</h1>
          <p className="muted small page-note">Work through a list of new or existing customers, by hand, with automatic cloud calls or with an AI caller.</p>
        </div>
        {opts?.canManage && <button className="btn" onClick={() => setOpen({ form: 'new' })}>+ New campaign</button>}
      </div>
      {msg && <div className={msg.type}>{msg.text}</div>}
      {!rows ? <div className="card muted">Loading…</div> : !rows.length ? (
        <div className="card empty">{opts?.canManage ? 'No campaigns yet. Create one to give your callers a list.' : 'You are not on any campaign yet.'}</div>
      ) : (
        <div className="camp-grid">
          {rows.map((c) => {
            const total = c.pending + c.active + c.done + c.closed;
            const finished = c.done + c.closed;
            return (
              <div className="card camp-card" key={c.id}>
                <div className="camp-top"><h2>{c.name}</h2><span className="flex gap-1"><span className={`badge ${TONE[c.status] ?? ''}`}>{LABEL[c.status] ?? c.status}</span></span></div>
                <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={finished} aria-label="Leads finished"><span style={{ width: `${total ? Math.round((finished / total) * 100) : 0}%` }} /></div>
                <p className="small muted camp-meta">{finished} of {total} leads finished · {c.pending} waiting{c.active ? ` · ${c.active} ${c.mode === 'predictive' || c.mode === 'ai' ? 'ringing or on a call' : 'on a call'}` : ''}</p>
                <p className="camp-meta flex flex-wrap gap-1">{[MODE_BADGE[c.mode], AUDIENCE_BADGE[c.audience], ...(c.mode === 'ai' ? [] : [ASSIGN_BADGE[c.assignMode]]), ...(c.purpose === 'service' ? ['Service calls'] : [])].map((b) => <span className="badge" key={b}>{b}</span>)}</p>
                <p className="small muted camp-meta">Up to {c.maxAttempts} tries, {c.retryAfterMin} minutes apart · {hoursText(c.callFrom, c.callTo)} · {c.mode === 'ai' ? c.aiCaller : c.agents.join(', ')}{c.tempAgentIds.length ? ` (${c.tempAgentIds.length} temporary${c.tempUntil ? ` until ${lastDay(c.tempUntil)}` : ''})` : ''}</p>
                {c.myTurnOver && <p className="small camp-meta">Your time as a temporary caller here is over.</p>}
                <div className="row camp-actions">
                  {c.isAgent && c.status !== 'completed' && (!c.myTurnOver || c.hasMyOpenCall) && <Link className="btn sm" href={`/app/campaigns/${c.id}`}>{c.hasMyOpenCall ? 'Resume call' : c.mode === 'predictive' ? 'Take calls' : 'Start calling'}</Link>}
                  {c.canManage && <Link className="btn sm outline" href={`/app/campaigns/${c.id}/report`}>Report</Link>}
                  {c.canManage && opts?.canManage && <button className="btn sm ghost" onClick={() => setOpen({ form: 'edit', c })}>{c.mode === 'ai' ? 'Message' : 'Callers'}</button>}
                  {c.canManage && opts?.canManage && <button className="btn sm ghost" onClick={() => setOpen({ form: 'add', c })}>Add customers</button>}
                  {c.canManage && c.status === 'active' && <button className="btn sm ghost" onClick={() => act(c.id, { status: 'paused' }, `${c.name} paused.`)}>Pause</button>}
                  {c.canManage && c.status === 'paused' && <button className="btn sm ghost" onClick={() => act(c.id, { status: 'active' }, `${c.name} resumed.`)}>Resume</button>}
                  {c.canManage && <button className="btn sm ghost" onClick={async () => { if (await askConfirm(`Archive ${c.name}? Its calls stay in the call log.`)) act(c.id, { archived: true }, `${c.name} archived.`); }}>Archive</button>}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {opts?.canManage && <div className="mt-4"><DialerSettingsCard /></div>}
      {open && opts && (open.form === 'new' ? <NewCampaign opts={opts} onClose={() => setOpen(null)} onDone={done} />
        : open.form === 'edit' ? <EditCallers c={open.c} opts={opts} onClose={() => setOpen(null)} onDone={done} />
        : <AddCustomers c={open.c} opts={opts} onClose={() => setOpen(null)} onDone={done} />)}
    </>
  );
}
