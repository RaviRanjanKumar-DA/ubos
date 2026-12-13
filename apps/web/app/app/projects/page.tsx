'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { hoursLabel, PROJECT_STATUS_LABELS, type ProjectStatus } from '@ubos/shared';
import { api, ApiError } from '@/lib/api';
import { useShell } from '@/components/AppShell';

interface Row { id: string; code: string; name: string; status: ProjectStatus; dueOn: string | null; owner: string | null; minutes: number; budgetHours: number | null; budgetPct: number | null; tasksOpen: number; tasksDone: number }
const TONE: Record<string, string> = { planning: 'grey', active: 'brand', on_hold: 'warn', done: 'ok', cancelled: 'grey' };
const VIEWS: [string, string][] = [['open', 'Open'], ['done', 'Done'], ['all', 'All']];

/** Projects (6.12): delivery work after a lead is won, with tasks, milestones and hours. */
export default function ProjectsPage() {
  const { me, version, can } = useShell();
  const router = useRouter();
  const [view, setView] = useState('open');
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState({ name: '', dueOn: '', budgetHours: '', rate: '' });
  const [msg, setMsg] = useState('');
  const load = useCallback(() => {
    api<Row[]>(`/api/v1/projects?${new URLSearchParams({ status: view, ...(q.trim() ? { q: q.trim() } : {}) })}`).then(setRows).catch((e) => setMsg(e instanceof ApiError ? e.message : 'Failed'));
  }, [view, q]);
  useEffect(() => { const t = setTimeout(load, q ? 250 : 0); return () => clearTimeout(t); }, [load, q, version]);
  const create = async (e: React.FormEvent) => {
    e.preventDefault(); setMsg('');
    try {
      const p = await api<{ id: string }>('/api/v1/projects', { method: 'POST', body: { name: f.name, dueOn: f.dueOn || null, budgetHours: f.budgetHours ? Number(f.budgetHours) : null, hourlyRatePaise: f.rate ? Math.round(Number(f.rate) * 100) : null } });
      router.push(`/app/projects/${p.id}`);
    } catch (err) { setMsg(err instanceof ApiError ? err.message : 'Failed'); }
  };
  return (
    <>
      <div className="page-head">
        <div><h1>Projects</h1><p className="small muted page-note">Start a project from a won lead (lead → Quotes → Project) or here. Members log hours in Timesheet.</p></div>
        {can('project.manage') && me.currentWorkspaceId && <button className="btn" onClick={() => setAdding(!adding)}>+ New project</button>}
      </div>
      {msg && <div className="error">{msg}</div>}
      {adding && (
        <form className="card" onSubmit={create}>
          <div className="grid cols-2">
            <label>Name<input className="input" minLength={2} maxLength={120} required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
            <label>Due on<input className="input" type="date" value={f.dueOn} onChange={(e) => setF({ ...f, dueOn: e.target.value })} /></label>
            <label>Budget (hours)<input className="input" type="number" min={1} value={f.budgetHours} onChange={(e) => setF({ ...f, budgetHours: e.target.value })} /></label>
            <label>Billing rate (₹ per hour)<input className="input" type="number" min={0} value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} /></label>
          </div>
          <div className="row"><button className="btn">Create</button><button type="button" className="btn ghost" onClick={() => setAdding(false)}>Close</button></div>
        </form>
      )}
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
        <div className="chips">{VIEWS.map(([k, label]) => <button key={k} type="button" className={`chip${view === k ? ' on' : ''}`} onClick={() => setView(k)}>{label}</button>)}</div>
        <input className="input" style={{ maxWidth: 260 }} placeholder="Name or code" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="card table-wrap">
        {!rows ? <p className="muted">Loading…</p> : !rows.length ? <p className="small muted">No projects here.</p> : (
          <table className="table">
            <thead><tr><th>Project</th><th>Status</th><th>Owner</th><th>Tasks</th><th>Hours</th><th>Due</th></tr></thead>
            <tbody>{rows.map((p) => (
              <tr key={p.id}>
                <td><Link href={`/app/projects/${p.id}`}><b>{p.name}</b></Link><div className="small muted">{p.code}</div></td>
                <td><span className={`badge ${TONE[p.status] ?? 'grey'}`}>{PROJECT_STATUS_LABELS[p.status] ?? p.status}</span></td>
                <td className="small">{p.owner}</td>
                <td className="small">{p.tasksDone} done · {p.tasksOpen} open</td>
                <td className="small">{hoursLabel(p.minutes)}{p.budgetHours ? <span className={p.budgetPct && p.budgetPct > 100 ? 'bad-text' : 'muted'}> of {p.budgetHours}h ({p.budgetPct}%)</span> : null}</td>
                <td className="small">{p.dueOn ?? '—'}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </div>
    </>
  );
}
