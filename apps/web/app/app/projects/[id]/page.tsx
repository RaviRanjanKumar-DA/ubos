'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { hoursLabel, PROJECT_STATUS_LABELS, PROJECT_TASK_LABELS, type ProjectStatus, type ProjectTaskStatus } from '@ubos/shared';
import { api, ApiError } from '@/lib/api';
import { inr } from '@/lib/money';
import { useShell } from '@/components/AppShell';

interface Task { id: string; title: string; status: ProjectTaskStatus; assigneeId: string | null; assignee: string | null; dueOn: string | null; estimateHours: number | null; milestoneId: string | null }
interface Milestone { id: string; name: string; dueOn: string | null; doneAt: string | null }
interface Project {
  id: string; code: string; name: string; description: string | null; status: ProjectStatus; owner: string | null; ownerId: string; workspaceId: string; startOn: string | null; dueOn: string | null; budgetHours: number | null; billable: boolean; hourlyRatePaise?: number | null;
  lead: { id: string; name: string } | null; members: { userId: string; name: string | null; hourlyRatePaise?: number | null }[]; milestones: Milestone[]; tasks: Task[];
  time: { minutes: number; budgetPct: number | null; byPerson: { name: string | null; minutes: number }[] };
  can: { manage: boolean; approve: boolean; log: boolean; invoice: boolean };
}
interface Billing { lines: { description: string; minutes: number; ratePaise: number; amountPaise: number; entries: number }[]; unpriced: string[] }
const STATUSES: ProjectTaskStatus[] = ['todo', 'doing', 'review', 'done'];

/** One project: tasks by status, milestones, members and rates, hours against budget, and billing approved hours. */
export default function ProjectPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { me } = useShell();
  const [p, setP] = useState<Project | null>(null);
  const [people, setPeople] = useState<{ id: string; name: string }[]>([]);
  const [billing, setBilling] = useState<Billing | null>(null);
  const [msg, setMsg] = useState<{ kind: 'notice' | 'error'; text: string } | null>(null);
  const [task, setTask] = useState({ title: '', assigneeId: '', milestoneId: '', dueOn: '', estimate: '' });
  const [ms, setMs] = useState({ name: '', dueOn: '' });
  const [member, setMember] = useState({ userId: '', rate: '' });
  const load = useCallback(() => {
    api<Project>(`/api/v1/projects/${id}`).then((r) => {
      setP(r);
      if (r.can.manage) api<{ id: string; name: string }[]>('/api/v1/project-people', { workspace: r.workspaceId }).then(setPeople).catch(() => setPeople([]));
      if (r.can.approve) api<Billing>(`/api/v1/projects/${id}/billing`).then(setBilling).catch(() => setBilling(null));
    }).catch((e) => setMsg({ kind: 'error', text: e instanceof ApiError ? e.message : 'Failed' }));
  }, [id]);
  useEffect(() => { load(); }, [load]);
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setMsg(null);
    try { await fn(); setMsg({ kind: 'notice', text: ok }); load(); } catch (e) { setMsg({ kind: 'error', text: e instanceof ApiError ? e.message : 'Failed' }); }
  };
  if (!p) return <>{msg ? <div className="error">{msg.text}</div> : <p className="muted">Loading…</p>}</>;
  const call = (path: string, method: string, body?: unknown) => api(path, { method, body, workspace: p.workspaceId });
  const rupees = (v: string) => (v ? Math.round(Number(v) * 100) : null);

  return (
    <>
      <div className="page-head">
        <div>
          <div className="row" style={{ alignItems: 'center' }}><h1>{p.name}</h1><span className="badge">{PROJECT_STATUS_LABELS[p.status]}</span></div>
          <p className="small muted page-note">{p.code} · owner {p.owner}{p.lead && <> · for <Link href={`/app/leads/${p.lead.id}`}>{p.lead.name}</Link></>}{p.dueOn && <> · due {p.dueOn}</>}</p>
        </div>
        <div className="row">
          {p.can.log && <Link className="btn outline" href="/app/timesheet">Log hours</Link>}
          {p.can.manage && <select className="input" value={p.status} onChange={(e) => act(() => call(`/api/v1/projects/${p.id}`, 'PUT', { status: e.target.value }), 'Status saved.')}>{Object.entries(PROJECT_STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}
        </div>
      </div>
      {msg && <div className={msg.kind}>{msg.text}</div>}

      <div className="grid cols-3">
        <div className="card"><div className="small muted">Hours logged</div><h2>{hoursLabel(p.time.minutes)}</h2>{p.budgetHours && <div className={`small ${p.time.budgetPct && p.time.budgetPct > 100 ? 'bad-text' : 'muted'}`}>{p.time.budgetPct}% of {p.budgetHours}h budget</div>}</div>
        <div className="card"><div className="small muted">Tasks</div><h2>{p.tasks.filter((t) => t.status === 'done').length} / {p.tasks.length}</h2><div className="small muted">done</div></div>
        <div className="card"><div className="small muted">Milestones</div><h2>{p.milestones.filter((m) => m.doneAt).length} / {p.milestones.length}</h2><div className="small muted">reached</div></div>
      </div>

      <div className="card">
        <h2 className="form-head">Tasks</h2>
        <div className="grid cols-4">
          {STATUSES.map((st) => (
            <div key={st}>
              <h3 className="small">{PROJECT_TASK_LABELS[st]}</h3>
              {p.tasks.filter((t) => t.status === st).map((t) => (
                <div key={t.id} className="card" style={{ padding: 10, marginBottom: 8 }}>
                  <b className="small">{t.title}</b>
                  <div className="small muted">{[t.assignee, t.dueOn && `due ${t.dueOn}`, t.estimateHours && `${t.estimateHours}h est.`].filter(Boolean).join(' · ')}</div>
                  {p.can.manage || t.assigneeId === me.user.id ? (
                    <select className="input" style={{ marginTop: 6 }} value={t.status} onChange={(e) => act(() => call(`/api/v1/project-tasks/${t.id}`, 'PUT', { status: e.target.value }), 'Task moved.')}>
                      {STATUSES.map((s) => <option key={s} value={s}>{PROJECT_TASK_LABELS[s]}</option>)}
                    </select>
                  ) : null}
                </div>
              ))}
            </div>
          ))}
        </div>
        {p.can.manage && (
          <form className="row" style={{ flexWrap: 'wrap', marginTop: 8 }} onSubmit={(e) => { e.preventDefault(); act(async () => { await call(`/api/v1/projects/${p.id}/tasks`, 'POST', { title: task.title, assigneeId: task.assigneeId || null, milestoneId: task.milestoneId || null, dueOn: task.dueOn || null, estimateHours: task.estimate ? Number(task.estimate) : null }); setTask({ title: '', assigneeId: '', milestoneId: '', dueOn: '', estimate: '' }); }, 'Task added.'); }}>
            <input className="input" style={{ flex: 2, minWidth: 200 }} placeholder="New task" minLength={2} maxLength={200} required value={task.title} onChange={(e) => setTask({ ...task, title: e.target.value })} />
            <select className="input" value={task.assigneeId} onChange={(e) => setTask({ ...task, assigneeId: e.target.value })}><option value="">Nobody yet</option>{p.members.map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}</select>
            <select className="input" value={task.milestoneId} onChange={(e) => setTask({ ...task, milestoneId: e.target.value })}><option value="">No milestone</option>{p.milestones.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
            <input className="input" type="date" value={task.dueOn} onChange={(e) => setTask({ ...task, dueOn: e.target.value })} />
            <input className="input" type="number" min={0} step="0.5" placeholder="Est. h" style={{ width: 90 }} value={task.estimate} onChange={(e) => setTask({ ...task, estimate: e.target.value })} />
            <button className="btn">Add</button>
          </form>
        )}
      </div>

      <div className="grid cols-2">
        <div className="card">
          <h2 className="form-head">Milestones</h2>
          {!p.milestones.length && <p className="small muted">None yet.</p>}
          {p.milestones.map((m) => (
            <label key={m.id} className="row small"><input type="checkbox" checked={!!m.doneAt} disabled={!p.can.manage} onChange={(e) => act(() => call(`/api/v1/milestones/${m.id}`, 'PUT', { done: e.target.checked }), 'Milestone saved.')} /> <span>{m.name}{m.dueOn && <span className="muted"> · due {m.dueOn}</span>}</span></label>
          ))}
          {p.can.manage && (
            <form className="row" onSubmit={(e) => { e.preventDefault(); act(async () => { await call(`/api/v1/projects/${p.id}/milestones`, 'POST', { name: ms.name, dueOn: ms.dueOn || null }); setMs({ name: '', dueOn: '' }); }, 'Milestone added.'); }}>
              <input className="input" placeholder="New milestone" minLength={2} maxLength={120} required value={ms.name} onChange={(e) => setMs({ ...ms, name: e.target.value })} />
              <input className="input" type="date" value={ms.dueOn} onChange={(e) => setMs({ ...ms, dueOn: e.target.value })} />
              <button className="btn sm">Add</button>
            </form>
          )}
        </div>
        <div className="card">
          <h2 className="form-head">People and hours</h2>
          <table className="table"><tbody>{p.members.map((m) => (
            <tr key={m.userId}>
              <td>{m.name}{m.userId === p.ownerId && <span className="badge grey" style={{ marginLeft: 6 }}>Owner</span>}</td>
              <td className="small">{hoursLabel(p.time.byPerson.find((b) => b.name === m.name)?.minutes ?? 0)}</td>
              {m.hourlyRatePaise !== undefined && <td className="small muted">{m.hourlyRatePaise != null ? `${inr(m.hourlyRatePaise)}/h` : p.hourlyRatePaise != null ? `${inr(p.hourlyRatePaise)}/h (project)` : 'no rate'}</td>}
              {p.can.manage && <td style={{ textAlign: 'right' }}>{m.userId !== p.ownerId && <button className="btn sm ghost" onClick={() => act(() => call(`/api/v1/projects/${p.id}/members/${m.userId}`, 'DELETE'), 'Removed from the project.')}>Remove</button>}</td>}
            </tr>
          ))}</tbody></table>
          {p.can.manage && (
            <form className="row" onSubmit={(e) => { e.preventDefault(); act(async () => { await call(`/api/v1/projects/${p.id}/members`, 'POST', { userId: member.userId, hourlyRatePaise: rupees(member.rate) }); setMember({ userId: '', rate: '' }); }, 'Saved.'); }}>
              <select className="input" required value={member.userId} onChange={(e) => setMember({ ...member, userId: e.target.value })}><option value="">Add or change a person…</option>{people.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>
              <input className="input" type="number" min={0} placeholder="₹/hour" style={{ width: 110 }} value={member.rate} onChange={(e) => setMember({ ...member, rate: e.target.value })} />
              <button className="btn sm">Save</button>
            </form>
          )}
        </div>
      </div>

      {p.can.approve && billing && (
        <div className="card">
          <h2 className="form-head">Billing</h2>
          {!billing.lines.length ? <p className="small muted">No approved billable hours are waiting.</p> : (
            <table className="table">
              <thead><tr><th>Line</th><th>Hours</th><th style={{ textAlign: 'right' }}>Amount</th></tr></thead>
              <tbody>{billing.lines.map((l) => <tr key={l.description}><td>{l.description}</td><td className="small">{hoursLabel(l.minutes)} ({l.entries} entries)</td><td style={{ textAlign: 'right' }}>{inr(l.amountPaise)}</td></tr>)}</tbody>
            </table>
          )}
          {billing.unpriced.length > 0 && <p className="small muted">{billing.unpriced.length} approved entries have no rate and are left out. Set a rate for the person or the project.</p>}
          {p.can.invoice && billing.lines.length > 0 && <button className="btn" onClick={() => act(async () => { const inv = await call(`/api/v1/projects/${p.id}/invoice`, 'POST', {}) as { id: string }; router.push(`/app/invoices/${inv.id}`); }, 'Draft invoice made.')}>Make invoice</button>}
          {!p.lead && <p className="small muted">This project has no lead, so its hours cannot be invoiced.</p>}
        </div>
      )}
    </>
  );
}
