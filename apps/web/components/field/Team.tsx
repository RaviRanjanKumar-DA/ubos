'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { istDay } from '@/lib/ist';
import { FieldMap } from './FieldMap';
import { VisitList, type Visit } from './MyDay';
import { km } from './net';

interface Person { userId: string; name: string; onDuty: boolean; km: number; visits: number; inVisit: boolean; last: { lat: number; lng: number; at: string } | null }
interface Route { day: string; name: string; km: number; duties: { startedAt: string; endedAt: string | null; endedBy: string | null }[]; points: { lat: number; lng: number; at: string }[]; visits: Visit[] }
const time = (d: string) => new Date(d).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });

/** Who is in the field today, where they last were, and any person's route for a day. */
export function Team({ version, outcomes, purposes, meId }: { version: number; outcomes: Record<string, string>; purposes: Record<string, string>; meId: string }) {
  const [rows, setRows] = useState<Person[] | null>(null);
  const [who, setWho] = useState(meId);
  const [day, setDay] = useState(istDay(new Date()));
  const [route, setRoute] = useState<Route | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { api<Person[]>('/api/v1/field/team').then(setRows).catch((e) => { setRows([]); setErr(e instanceof ApiError ? e.message : 'Failed'); }); }, [version]);
  const loadRoute = useCallback(() => { setRoute(null); api<Route>(`/api/v1/field/route?userId=${who}&day=${day}`).then(setRoute).catch((e) => setErr(e instanceof ApiError ? e.message : 'Failed')); }, [who, day]);
  useEffect(() => { loadRoute(); }, [loadRoute, version]);
  const live = (rows ?? []).filter((p) => p.last);
  return (
    <>
      {err && <div className="error">{err}</div>}
      <div className="card">
        <h3>Today</h3>
        {!rows ? <p className="muted">Loading…</p> : !rows.length ? <p className="muted small">Nobody has been on field duty today.</p> : (
          <>
            {!!live.length && <FieldMap height={260} pins={live.map((p) => ({ lat: p.last!.lat, lng: p.last!.lng, label: `${p.name} · ${time(p.last!.at)}`, tone: p.onDuty ? 'ok' : 'grey', big: true }))} />}
            <div className="table-wrap">
              <table className="table" data-cards>
                <thead><tr><th>Person</th><th>Status</th><th className="num">Km</th><th className="num">Visits</th><th>Last location</th><th /></tr></thead>
                <tbody>
                  {rows.map((p) => (
                    <tr key={p.userId}>
                      <td data-label="Person"><b>{p.name}</b></td>
                      <td data-label="Status"><span className={`badge ${p.inVisit ? 'warn' : p.onDuty ? 'ok' : 'grey'}`}>{p.inVisit ? 'In a visit' : p.onDuty ? 'On duty' : 'Off duty'}</span></td>
                      <td data-label="Km" className="num">{km(p.km)}</td>
                      <td data-label="Visits" className="num">{p.visits}</td>
                      <td data-label="Last location">{p.last ? time(p.last.at) : '—'}</td>
                      <td><button className="btn sm ghost" onClick={() => { setWho(p.userId); setDay(istDay(new Date())); }}>Route</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
      <div className="card">
        <div className="row between">
          <h3>Route{route ? `: ${route.name}` : ''}</h3>
          <div className="row">
            {rows && rows.length > 0 && <select className="input" style={{ width: 'auto' }} aria-label="Person" value={who} onChange={(e) => setWho(e.target.value)}>{!rows.some((p) => p.userId === meId) && <option value={meId}>Me</option>}{rows.map((p) => <option key={p.userId} value={p.userId}>{p.name}</option>)}</select>}
            <input className="input" style={{ width: 'auto' }} type="date" aria-label="Day" value={day} max={istDay(new Date())} onChange={(e) => e.target.value && setDay(e.target.value)} />
          </div>
        </div>
        {!route ? <p className="muted">Loading…</p> : (
          <>
            <p className="small muted">{km(route.km)} travelled · {route.visits.length} visits · {route.duties.length ? route.duties.map((d) => `${time(d.startedAt)}–${d.endedAt ? time(d.endedAt) : 'now'}${d.endedBy === 'system' ? ' (closed by the system)' : ''}`).join(', ') : 'no duty this day'}</p>
            {(route.points.length > 0 || route.visits.some((v) => v.inLat !== null)) && (
              <FieldMap route={route.points} pins={route.visits.filter((v) => v.inLat !== null && v.inLng !== null).map((v, i) => ({ lat: v.inLat!, lng: v.inLng!, label: `${i + 1}. ${v.customer?.name ?? 'Visit'} · ${time(v.checkInAt)}`, tone: v.placeState === 'away' ? 'warn' : 'brand' }))} />
            )}
            {!!route.visits.length && <VisitList rows={route.visits} outcomes={outcomes} purposes={purposes} />}
          </>
        )}
      </div>
    </>
  );
}
