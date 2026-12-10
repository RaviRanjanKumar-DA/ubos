'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { istDay } from '@/lib/ist';
import { hm, km } from './net';

interface Row { userId: string; name: string; days: number; dutyMinutes: number; km: number; visits: number; completed: number; avgVisitMinutes: number; awayCheckIns: number; plannedStops: number; coveredStops: number; coverage: number | null; outcomes: Record<string, number> }

/** Field activity report: per person duty time, distance, visits, beat coverage and outcomes, with a CSV download. */
export function Report({ version, outcomes }: { version: number; outcomes: Record<string, string> }) {
  const today = istDay(new Date());
  const [from, setFrom] = useState(istDay(new Date(Date.now() - 6 * 86_400_000)));
  const [to, setTo] = useState(today);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => { setRows(null); setErr(''); api<{ rows: Row[] }>(`/api/v1/field/report?from=${from}&to=${to}`).then((r) => setRows(r.rows)).catch((e) => { setRows([]); setErr(e instanceof ApiError ? e.message : 'Failed'); }); }, [from, to]);
  useEffect(() => { load(); }, [load, version]);
  const csv = async () => {
    try { const b = await api<Blob>(`/api/v1/field/report?from=${from}&to=${to}&format=csv`); const u = URL.createObjectURL(new Blob([b], { type: 'text/csv' })); Object.assign(document.createElement('a'), { href: u, download: `field-report-${from}-to-${to}.csv` }).click(); URL.revokeObjectURL(u); }
    catch (e) { setErr(e instanceof ApiError ? e.message : 'Failed'); }
  };
  const total = (rows ?? []).reduce((s, r) => ({ visits: s.visits + r.visits, km: s.km + r.km, min: s.min + r.dutyMinutes }), { visits: 0, km: 0, min: 0 });
  return (
    <>
      <div className="row between" style={{ marginBottom: 12 }}>
        <div className="row">
          <input className="input" style={{ width: 'auto' }} type="date" aria-label="From" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} />
          <span className="muted">to</span>
          <input className="input" style={{ width: 'auto' }} type="date" aria-label="To" value={to} min={from} max={today} onChange={(e) => e.target.value && setTo(e.target.value)} />
        </div>
        <button className="btn outline" disabled={!rows?.length} onClick={csv}>Download CSV</button>
      </div>
      {err && <div className="error">{err}</div>}
      {!rows ? <div className="card muted">Loading…</div> : !rows.length ? <div className="card empty">No field activity in these dates.</div> : (
        <>
          <div className="field-stats card"><div><b>{total.visits}</b><span>visits</span></div><div><b>{km(Math.round(total.km * 10) / 10)}</b><span>travelled</span></div><div><b>{hm(total.min)}</b><span>on duty</span></div></div>
          <div className="card" style={{ padding: 0 }}>
            <div className="table-wrap">
              <table className="table" data-cards>
                <thead><tr><th>Person</th><th className="num">Days</th><th className="num">On duty</th><th className="num">Km</th><th className="num">Visits</th><th className="num">Avg visit</th><th className="num">Beat coverage</th><th className="num">Away from place</th><th>Outcomes</th></tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.userId}>
                      <td data-label="Person"><b>{r.name}</b></td>
                      <td data-label="Days" className="num">{r.days}</td>
                      <td data-label="On duty" className="num">{hm(r.dutyMinutes)}</td>
                      <td data-label="Km" className="num">{km(r.km)}</td>
                      <td data-label="Visits" className="num">{r.visits}{r.completed < r.visits ? <span className="small muted"> ({r.visits - r.completed} open)</span> : null}</td>
                      <td data-label="Avg visit" className="num">{r.avgVisitMinutes ? hm(r.avgVisitMinutes) : '—'}</td>
                      <td data-label="Beat coverage" className="num">{r.coverage === null ? '—' : `${r.coverage}% (${Math.min(r.coveredStops, r.plannedStops)}/${r.plannedStops})`}</td>
                      <td data-label="Away from place" className="num">{r.awayCheckIns || '—'}</td>
                      <td data-label="Outcomes">{Object.entries(r.outcomes).map(([k, n]) => `${outcomes[k] ?? k}: ${n}`).join(', ') || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </>
  );
}
