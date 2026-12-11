'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { hoursLabel } from '@ubos/shared';
import { api, ApiError } from '@/lib/api';
import { useShell } from '@/components/AppShell';

interface Entry { id: string; projectId: string; taskId: string | null; workDate: string; minutes: number; note: string | null; billable: boolean; status: 'draft' | 'submitted' | 'approved' | 'rejected'; rejectReason: string | null; project: { code: string; name: string } | null }
interface Week { start: string; days: string[]; today: string; projects: { id: string; code: string; name: string; billable: boolean; tasks: { id: string; title: string }[] }[]; entries: Entry[] }
interface Pending extends Entry { user: string | null; task: string | null; project: { id: string; code: string; name: string } | null; userId: string }
const TONE: Record<string, string> = { draft: 'grey', submitted: 'warn', approved: 'ok', rejected: 'bad' };
const dayName = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const shift = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Timesheet (6.12): log hours on your projects, submit the week; approvers see the hours waiting for them. */
function TimesheetInner() {
  const { can, version } = useShell();
  const params = useSearchParams();
  const [tab, setTab] = useState(params.get('tab') === 'approve' ? 'approve' : 'mine');
  const [start, setStart] = useState('');
  const [w, setW] = useState<Week | null>(null);
  const [pending, setPending] = useState<Pending[] | null>(null);
  const [pick, setPick] = useState<Set<string>>(new Set());
  const [f, setF] = useState({ projectId: '', taskId: '', workDate: '', hours: '', note: '' });
  const [msg, setMsg] = useState<{ kind: 'notice' | 'error'; text: string } | null>(null);
  const load = useCallback(() => {
    if (tab === 'mine') api<Week>(`/api/v1/time/week${start ? `?start=${start}` : ''}`, {}).then((r) => { setW(r); setF((x) => ({ ...x, workDate: x.workDate || r.today })); }).catch((e) => setMsg({ kind: 'error', text: e instanceof ApiError ? e.message : 'Failed' }));
    else api<Pending[]>('/api/v1/time/approvals').then((r) => { setPending(r); setPick(new Set()); }).catch((e) => setMsg({ kind: 'error', text: e instanceof ApiError ? e.message : 'Failed' }));
  }, [tab, start]);
  useEffect(() => { load(); }, [load, version]);
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setMsg(null);
    try { await fn(); setMsg({ kind: 'notice', text: ok }); load(); } catch (e) { setMsg({ kind: 'error', text: e instanceof ApiError ? e.message : 'Failed' }); }
  };
  const total = (d: string) => (w?.entries ?? []).filter((e) => e.workDate === d && e.status !== 'rejected').reduce((n, e) => n + e.minutes, 0);
  const project = w?.projects.find((p) => p.id === f.projectId);

  return (
    <>
      <div className="page-head"><div><h1>Timesheet</h1><p className="small muted page-note">Log your hours on the projects you are on, then submit the week for approval.</p></div></div>
      {msg && <div className={msg.kind}>{msg.text}</div>}
      {can('project.time.approve') && <div className="chips" style={{ marginBottom: 12 }}>{[['mine', 'My hours'], ['approve', 'To approve']].map(([k, l]) => <button key={k} type="button" className={`chip${tab === k ? ' on' : ''}`} onClick={() => setTab(k)}>{l}</button>)}</div>}

      {tab === 'mine' && w && (
        <>
          <div className="card">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <div className="row"><button className="btn sm ghost" onClick={() => setStart(shift(w.start, -7))}>‹ Previous</button><b>Week of {dayName(w.start)}</b><button className="btn sm ghost" disabled={shift(w.start, 7) > w.today} onClick={() => setStart(shift(w.start, 7))}>Next ›</button></div>
              <button className="btn" disabled={!w.entries.some((e) => e.status === 'draft' || e.status === 'rejected')} onClick={() => act(() => api('/api/v1/time/submit', { method: 'POST', body: { weekStart: w.start } }), 'Week submitted for approval.')}>Submit week</button>
            </div>
            <table className="table ts-grid"><thead><tr><th>Day</th>{w.days.map((d) => <th key={d}>{dayName(d)}</th>)}</tr></thead>
              <tbody><tr><td>Total</td>{w.days.map((d) => <td key={d}>{total(d) ? hoursLabel(total(d)) : '—'}</td>)}</tr></tbody></table>
          </div>
          {w.projects.length > 0 ? (
            <form className="card" onSubmit={(e) => { e.preventDefault(); act(async () => { await api('/api/v1/time', { method: 'POST', body: { projectId: f.projectId, taskId: f.taskId || null, workDate: f.workDate, minutes: Math.round(Number(f.hours) * 60), note: f.note || null } }); setF({ ...f, hours: '', note: '' }); }, 'Hours logged.'); }}>
              <h2 className="form-head">Log hours</h2>
              <div className="grid cols-3">
                <label>Project<select className="input" required value={f.projectId} onChange={(e) => setF({ ...f, projectId: e.target.value, taskId: '' })}><option value="">Choose…</option>{w.projects.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}</select></label>
                <label>Task<select className="input" value={f.taskId} onChange={(e) => setF({ ...f, taskId: e.target.value })}><option value="">General</option>{project?.tasks.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}</select></label>
                <label>Date<input className="input" type="date" required max={w.today} value={f.workDate} onChange={(e) => setF({ ...f, workDate: e.target.value })} /></label>
                <label>Hours<input className="input" type="number" min={0.25} max={24} step={0.25} required value={f.hours} onChange={(e) => setF({ ...f, hours: e.target.value })} /></label>
                <label style={{ gridColumn: 'span 2' }}>What did you do?<input className="input" maxLength={1000} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
              </div>
              <div className="row"><button className="btn">Log</button></div>
            </form>
          ) : <div className="notice">You are not on any open project yet.</div>}
          <div className="card table-wrap">
            {!w.entries.length ? <p className="small muted">No hours this week.</p> : (
              <table className="table"><thead><tr><th>Day</th><th>Project</th><th>Hours</th><th>Note</th><th>Status</th><th /></tr></thead>
                <tbody>{w.entries.map((e) => (
                  <tr key={e.id}>
                    <td className="small">{dayName(e.workDate)}</td><td className="small">{e.project?.code} · {e.project?.name}</td><td>{hoursLabel(e.minutes)}{!e.billable && <div className="small muted">not billable</div>}</td>
                    <td className="small">{e.note}</td>
                    <td><span className={`badge ${TONE[e.status]}`}>{e.status === 'rejected' ? 'Sent back' : e.status[0].toUpperCase() + e.status.slice(1)}</span>{e.rejectReason && <div className="small bad-text">{e.rejectReason}</div>}</td>
                    <td>{(e.status === 'draft' || e.status === 'rejected') && <button className="btn sm ghost" onClick={() => act(() => api(`/api/v1/time/${e.id}`, { method: 'DELETE' }), 'Removed.')}>Delete</button>}</td>
                  </tr>
                ))}</tbody></table>
            )}
          </div>
        </>
      )}

      {tab === 'approve' && (
        <div className="card table-wrap">
          {!pending ? <p className="muted">Loading…</p> : !pending.length ? <p className="small muted">Nothing is waiting for you.</p> : (
            <>
              <table className="table"><thead><tr><th><input type="checkbox" checked={pick.size === pending.length} onChange={(e) => setPick(e.target.checked ? new Set(pending.map((x) => x.id)) : new Set())} /></th><th>Person</th><th>Day</th><th>Project</th><th>Hours</th><th>Note</th></tr></thead>
                <tbody>{pending.map((e) => (
                  <tr key={e.id}><td><input type="checkbox" checked={pick.has(e.id)} onChange={(x) => { const n = new Set(pick); if (x.target.checked) n.add(e.id); else n.delete(e.id); setPick(n); }} /></td>
                    <td>{e.user}</td><td className="small">{dayName(e.workDate)}</td><td className="small">{e.project?.code} · {e.project?.name}{e.task && <div className="muted">{e.task}</div>}</td><td>{hoursLabel(e.minutes)}{!e.billable && <div className="small muted">not billable</div>}</td><td className="small">{e.note}</td></tr>
                ))}</tbody></table>
              <div className="row">
                <button className="btn" disabled={!pick.size} onClick={() => act(() => api('/api/v1/time/approve', { method: 'POST', body: { ids: [...pick] } }), 'Approved.')}>Approve {pick.size || ''}</button>
                <button className="btn ghost" disabled={!pick.size} onClick={() => { const r = window.prompt('Why are these hours sent back? (at least 3 letters)'); if (r && r.trim().length >= 3) act(() => api('/api/v1/time/reject', { method: 'POST', body: { ids: [...pick], reason: r.trim() } }), 'Sent back.'); }}>Send back</button>
              </div>
            </>
          )}
        </div>
      )}
    </>
  );
}

export default function TimesheetPage() {
  return <Suspense fallback={null}><TimesheetInner /></Suspense>;
}
