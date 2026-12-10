'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';

const WEEK = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
interface StopRow { id?: string; leadId: string; note: string | null; customer: { name: string; city: string | null } | null }
interface Beat { id: string; name: string; assigneeId: string; assigneeName: string; weekdays: number[]; dayLabels: string[]; notes: string | null; isArchived: boolean; stops: StopRow[] }

/** Beat plans: which customers a person visits on which weekdays. Managers create and assign them. */
export function Beats({ version, canManage }: { version: number; canManage: boolean }) {
  const [rows, setRows] = useState<Beat[] | null>(null);
  const [edit, setEdit] = useState<Beat | 'new' | null>(null);
  const [showOld, setShowOld] = useState(false);
  const [err, setErr] = useState('');
  const load = useCallback(() => api<Beat[]>('/api/v1/field/beats').then(setRows).catch((e) => { setRows([]); setErr(e instanceof ApiError ? e.message : 'Failed'); }), []);
  useEffect(() => { load(); }, [load, version]);
  const archive = async (b: Beat) => {
    if (!confirm(`Archive the beat “${b.name}”? It stops appearing in the day plan; past visits stay.`)) return;
    try { await api(`/api/v1/field/beats/${b.id}/archive`, { method: 'POST' }); load(); } catch (e) { setErr(e instanceof ApiError ? e.message : 'Failed'); }
  };
  const list = (rows ?? []).filter((b) => showOld || !b.isArchived);
  return (
    <>
      {err && <div className="error">{err}</div>}
      <div className="row between" style={{ marginBottom: 12 }}>
        <label className="check"><input type="checkbox" checked={showOld} onChange={(e) => setShowOld(e.target.checked)} /> Show archived</label>
        {canManage && <button className="btn" onClick={() => setEdit('new')}>+ New beat</button>}
      </div>
      {!rows ? <div className="card muted">Loading…</div> : !list.length ? <div className="card empty">{canManage ? 'No beat plans yet. A beat is a list of customers one person visits on given weekdays.' : 'No beat plan is assigned to you.'}</div> : list.map((b) => (
        <div className="card" key={b.id}>
          <div className="row between">
            <div><h3 style={{ margin: 0 }}>{b.name} {b.isArchived && <span className="badge grey">Archived</span>}</h3><span className="small muted">{b.assigneeName} · {b.dayLabels.join(', ') || 'no days set'} · {b.stops.length} stops</span></div>
            {canManage && !b.isArchived && <div className="row"><button className="btn sm outline" onClick={() => setEdit(b)}>Edit</button><button className="btn sm ghost" onClick={() => archive(b)}>Archive</button></div>}
          </div>
          {b.notes && <p className="small">{b.notes}</p>}
          {!!b.stops.length && <ol className="field-stops">{b.stops.map((s) => <li key={s.leadId}>{s.customer?.name ?? 'Customer'}{s.customer?.city ? <span className="small muted"> · {s.customer.city}</span> : null}{s.note ? <span className="small muted"> · {s.note}</span> : null}</li>)}</ol>}
        </div>
      ))}
      {edit && <BeatForm beat={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); load(); }} />}
    </>
  );
}

function BeatForm({ beat, onClose, onDone }: { beat: Beat | null; onClose: () => void; onDone: () => void }) {
  const [people, setPeople] = useState<{ id: string; name: string }[]>([]);
  const [f, setF] = useState({ name: beat?.name ?? '', assigneeId: beat?.assigneeId ?? '', weekdays: beat?.weekdays ?? [1], notes: beat?.notes ?? '' });
  const [stops, setStops] = useState<StopRow[]>(beat?.stops ?? []);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<{ id: string; name: string; mobile: string | null }[]>([]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { api<{ id: string; name: string }[]>('/api/v1/field/assignees').then((p) => { setPeople(p); setF((x) => (x.assigneeId ? x : { ...x, assigneeId: p[0]?.id ?? '' })); }).catch(() => undefined); }, []);
  useEffect(() => {
    if (q.trim().length < 2) { setHits([]); return; }
    const t = setTimeout(() => api<{ id: string; name: string; mobile: string | null }[]>(`/api/v1/leads?q=${encodeURIComponent(q.trim())}`).then((r) => setHits(r.slice(0, 8))).catch(() => setHits([])), 250);
    return () => clearTimeout(t);
  }, [q]);
  const move = (i: number, by: number) => setStops((s) => { const n = [...s], j = i + by; if (j < 0 || j >= n.length) return s; [n[i], n[j]] = [n[j], n[i]]; return n; });
  const save = async () => {
    setBusy(true); setErr('');
    const body = { ...f, notes: f.notes.trim() || null, stops: stops.map((s) => ({ leadId: s.leadId, note: s.note || null })) };
    try { await api(beat ? `/api/v1/field/beats/${beat.id}` : '/api/v1/field/beats', { method: beat ? 'PATCH' : 'POST', body }); onDone(); }
    catch (e) { setErr(e instanceof ApiError ? e.message : 'Failed'); setBusy(false); }
  };
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
        <h2>{beat ? 'Edit beat' : 'New beat'}</h2>
        {err && <div className="error">{err}</div>}
        <label className="field">Name<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Monday – Karol Bagh" /></label>
        <label className="field">Person<select value={f.assigneeId} onChange={(e) => setF({ ...f, assigneeId: e.target.value })}>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <div className="field-days" role="group" aria-label="Weekdays">
          {WEEK.map((w, i) => <label key={w} className={`chip${f.weekdays.includes(i) ? ' on' : ''}`}><input type="checkbox" checked={f.weekdays.includes(i)} onChange={(e) => setF({ ...f, weekdays: e.target.checked ? [...f.weekdays, i] : f.weekdays.filter((d) => d !== i) })} />{w}</label>)}
        </div>
        <label className="field">Stops — add customers in visiting order
          <input placeholder="Search name or mobile" value={q} onChange={(e) => setQ(e.target.value)} />
          {!!hits.length && <ul className="pick-list">{hits.map((h) => <li key={h.id}><button type="button" disabled={stops.some((s) => s.leadId === h.id)} onClick={() => { setStops([...stops, { leadId: h.id, note: null, customer: { name: h.name, city: null } }]); setQ(''); setHits([]); }}>{h.name} <span className="small muted">{h.mobile}</span></button></li>)}</ul>}
        </label>
        {!!stops.length && (
          <ol className="field-stops edit">
            {stops.map((s, i) => (
              <li key={s.leadId}>
                <span>{s.customer?.name ?? 'Customer'}</span>
                <input className="input" placeholder="Note (optional)" aria-label="Stop note" value={s.note ?? ''} onChange={(e) => setStops(stops.map((x, j) => (j === i ? { ...x, note: e.target.value } : x)))} />
                <button className="btn sm ghost" aria-label="Move up" disabled={!i} onClick={() => move(i, -1)}>↑</button>
                <button className="btn sm ghost" aria-label="Move down" disabled={i === stops.length - 1} onClick={() => move(i, 1)}>↓</button>
                <button className="btn sm ghost" aria-label="Remove stop" onClick={() => setStops(stops.filter((_, j) => j !== i))}>✕</button>
              </li>
            ))}
          </ol>
        )}
        <label className="field">Notes (optional)<textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
        <div className="row end"><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn" disabled={busy || f.name.trim().length < 2 || !f.assigneeId} onClick={save}>{busy ? 'Saving…' : 'Save beat'}</button></div>
      </div>
    </div>
  );
}
