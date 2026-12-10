'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { fromIstInput, istAt, istWhen, toIstInput } from '@/lib/ist';
import { FieldMap } from './FieldMap';
import { getFix, hm, km, PLACE, putVoice, sendFix, type Fix } from './net';
import { VoicePlay } from './VoicePlay';

interface Cust { name: string; mobile: string | null; city: string | null }
export interface Visit { id: string; userId: string; userName: string; leadId: string; customer: Cust | null; purpose: string; outcome: string | null; notes: string | null; checkInAt: string; checkOutAt: string | null; minutes: number; placeState: string | null; placeMetres: number | null; inLat: number | null; inLng: number | null; hasVoice: boolean }
interface Stop { stopId: string; beatName: string; leadId: string; note: string | null; customer: Cust | null; place: { lat: number; lng: number } | null; visit: { id: string; done: boolean; outcome: string | null } | null }
interface Me {
  today: string; pingIntervalSec: number; purposes: Record<string, string>; outcomes: Record<string, string>; canManage: boolean;
  duty: { id: string; startedAt: string; km: number; fixes: number; lastFix: { lat: number; lng: number; at: string } | null } | null;
  openVisit: Visit | null; visits: Visit[]; stops: Stop[];
}
interface Near { leadId: string; customer: Cust; stage: string | null; lat: number; lng: number; metres: number }
const time = (d: string) => new Date(d).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
const dist = (m: number) => (m < 1000 ? `${m} m` : km(Math.round(m / 100) / 10));

/** The field person's day: duty on/off (location only while on duty), check-in and check-out, today's beat, nearby customers. */
export function MyDay({ version }: { version: number }) {
  const [d, setD] = useState<Me | null>(null);
  const [msg, setMsg] = useState<{ type: 'error' | 'notice'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [fix, setFix] = useState<Fix | null>(null);
  const [checkIn, setCheckIn] = useState<{ leadId?: string; name?: string; stopId?: string } | null>(null);
  const [near, setNear] = useState<Near[] | null>(null);
  const load = useCallback(() => api<Me>('/api/v1/field/me').then(setD).catch((e) => setMsg({ type: 'error', text: e instanceof ApiError ? e.message : 'Failed' })), []);
  useEffect(() => { load(); }, [load, version]);
  const fail = (e: unknown) => setMsg({ type: 'error', text: e instanceof ApiError || e instanceof Error ? e.message : 'Failed' });

  // While on duty and this page is open, send the location every few minutes.
  const onDuty = !!d?.duty;
  const every = (d?.pingIntervalSec ?? 180) * 1000;
  useEffect(() => {
    if (!onDuty) return;
    const tick = async () => { const f = await getFix(); if (f) { setFix(f); await sendFix(f); } };
    const id = setInterval(tick, every);
    return () => clearInterval(id);
  }, [onDuty, every]);

  const duty = async (start: boolean) => {
    setBusy(true); setMsg(null);
    const f = await getFix();
    if (f) setFix(f);
    try {
      const r = await api<{ km?: number; minutes?: number }>(`/api/v1/field/duty/${start ? 'start' : 'end'}`, { method: 'POST', body: f ?? {} });
      setMsg({ type: 'notice', text: start ? (f ? 'You are on duty. Your location is recorded every few minutes while this page is open.' : 'You are on duty, but your location could not be read. Allow location for this site.') : `Duty ended: ${hm(r.minutes ?? 0)}, ${km(r.km ?? 0)}.` });
      await load();
    } catch (e) { fail(e); }
    setBusy(false);
  };
  const findNear = async () => {
    setBusy(true); setMsg(null);
    const f = await getFix();
    if (!f) { setMsg({ type: 'error', text: 'Your location could not be read. Allow location for this site and try again.' }); setBusy(false); return; }
    setFix(f);
    try { setNear(await api<Near[]>(`/api/v1/field/nearby?lat=${f.lat}&lng=${f.lng}&km=5`)); } catch (e) { fail(e); }
    setBusy(false);
  };

  if (!d) return <div className="card muted">{msg ? msg.text : 'Loading…'}</div>;
  const plannedDone = d.stops.filter((s) => s.visit?.done).length;
  return (
    <>
      {msg && <div className={msg.type}>{msg.text}</div>}
      <div className="field-top">
        <div className={`card field-duty${d.duty ? ' on' : ''}`}>
          {d.duty ? (
            <>
              <div><span className="badge ok">On duty</span> <span className="small muted">since {time(d.duty.startedAt)}</span></div>
              <div className="field-stats"><div><b>{km(d.duty.km)}</b><span>travelled</span></div><div><b>{d.visits.length}</b><span>visits</span></div><div><b>{plannedDone}/{d.stops.length}</b><span>beat stops</span></div></div>
              <p className="small muted">Location is recorded every {Math.round(d.pingIntervalSec / 60)} minutes while this page is open{d.duty.lastFix ? `; last at ${time(d.duty.lastFix.at)}` : ''}. It stops when you end duty.</p>
              <button className="btn outline" disabled={busy || !!d.openVisit} title={d.openVisit ? 'Check out of your visit first' : undefined} onClick={() => duty(false)}>End duty</button>
            </>
          ) : (
            <>
              <div><span className="badge grey">Off duty</span></div>
              <p className="small muted">Start duty when you leave for the field. Your location is recorded only while you are on duty.</p>
              <button className="btn" disabled={busy} onClick={() => duty(true)}>Start duty</button>
            </>
          )}
        </div>
        {d.openVisit ? <OpenVisit v={d.openVisit} outcomes={d.outcomes} onDone={(t) => { setMsg({ type: 'notice', text: t }); load(); }} />
          : d.duty && (
            <div className="card">
              <h3>Check in at a customer</h3>
              <p className="small muted">Pick a stop from today&apos;s beat or a nearby customer below, or search.</p>
              <button className="btn" onClick={() => setCheckIn({})}>Check in…</button>
            </div>
          )}
      </div>

      {!!d.stops.length && (
        <div className="card">
          <h3>Today&apos;s beat <span className="small muted">· {plannedDone} of {d.stops.length} visited</span></h3>
          <ul className="field-list">
            {d.stops.map((s, i) => (
              <li key={s.stopId}>
                <div><b>{i + 1}. {s.customer?.name ?? 'Customer'}</b><span className="small muted">{[s.customer?.city, s.beatName, s.note].filter(Boolean).join(' · ')}</span></div>
                <div className="row">
                  {s.visit ? <span className={`badge ${s.visit.done ? 'ok' : 'warn'}`}>{s.visit.done ? (d.outcomes[s.visit.outcome ?? ''] ?? 'Visited') : 'In visit'}</span>
                    : d.duty && !d.openVisit ? <button className="btn sm" onClick={() => setCheckIn({ leadId: s.leadId, name: s.customer?.name, stopId: s.stopId })}>Check in</button> : <span className="badge grey">Planned</span>}
                  {s.place && <a className="btn sm ghost" href={`https://www.google.com/maps/dir/?api=1&destination=${s.place.lat},${s.place.lng}`} target="_blank" rel="noopener">Directions</a>}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="card">
        <div className="row between"><h3>Nearby customers</h3><button className="btn sm outline" disabled={busy} onClick={findNear}>{near ? 'Refresh' : 'Show nearby'}</button></div>
        {near && (
          <>
            <FieldMap me={fix} pins={near.map((n) => ({ lat: n.lat, lng: n.lng, label: `${n.customer.name} · ${dist(n.metres)}` }))} height={260} />
            {!near.length ? <p className="muted small">No customers with a saved place within 5 km. A customer&apos;s place is saved on the first check-in there.</p> : (
              <ul className="field-list">
                {near.slice(0, 20).map((n) => (
                  <li key={n.leadId}>
                    <div><Link href={`/app/leads/${n.leadId}`}><b>{n.customer.name}</b></Link><span className="small muted">{[dist(n.metres), n.stage, n.customer.city].filter(Boolean).join(' · ')}</span></div>
                    <div className="row">
                      {d.duty && !d.openVisit && <button className="btn sm" onClick={() => setCheckIn({ leadId: n.leadId, name: n.customer.name })}>Check in</button>}
                      <a className="btn sm ghost" href={`https://www.google.com/maps/dir/?api=1&destination=${n.lat},${n.lng}`} target="_blank" rel="noopener">Directions</a>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>

      <div className="card">
        <h3>Today&apos;s visits</h3>
        {!d.visits.length ? <p className="muted small">No visits yet today.</p> : <VisitList rows={d.visits} outcomes={d.outcomes} purposes={d.purposes} mine onChange={load} />}
      </div>

      {checkIn && <CheckIn pre={checkIn} purposes={d.purposes} onClose={() => setCheckIn(null)} onDone={(t) => { setCheckIn(null); setMsg({ type: 'notice', text: t }); load(); }} />}
    </>
  );
}

export function VisitList({ rows, outcomes, purposes, mine, onChange }: { rows: Visit[]; outcomes: Record<string, string>; purposes: Record<string, string>; mine?: boolean; onChange?: () => void }) {
  const [err, setErr] = useState('');
  const save = async (id: string) => { try { await api(`/api/v1/field/visits/${id}/save-place`, { method: 'POST' }); onChange?.(); } catch (e) { setErr(e instanceof ApiError ? e.message : 'Failed'); } };
  return (
    <>
      {err && <div className="error">{err}</div>}
      <ul className="field-list">
        {rows.map((v) => (
          <li key={v.id}>
            <div>
              <Link href={`/app/leads/${v.leadId}`}><b>{v.customer?.name ?? 'Customer'}</b></Link>
              <span className="small muted">{[!mine && v.userName, `${time(v.checkInAt)}${v.checkOutAt ? `–${time(v.checkOutAt)} (${hm(v.minutes)})` : ' · in visit'}`, purposes[v.purpose] ?? v.purpose].filter(Boolean).join(' · ')}</span>
              {v.notes && <span className="small">{v.notes}</span>}
            </div>
            <div className="row">
              {v.outcome && <span className="badge brand">{outcomes[v.outcome] ?? v.outcome}</span>}
              {v.placeState && <span className={`badge ${PLACE[v.placeState]?.tone ?? 'grey'}`} title={v.placeMetres ? `${v.placeMetres} m from the saved place` : undefined}>{PLACE[v.placeState]?.label ?? v.placeState}{v.placeState === 'away' && v.placeMetres ? ` (${dist(v.placeMetres)})` : ''}</span>}
              {v.hasVoice && <VoicePlay visitId={v.id} />}
              {mine && v.placeState === 'no_place' && v.inLat !== null && <button className="btn sm ghost" onClick={() => save(v.id)} title="Use this check-in location as the customer's place">Save as their place</button>}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

function CheckIn({ pre, purposes, onClose, onDone }: { pre: { leadId?: string; name?: string; stopId?: string }; purposes: Record<string, string>; onClose: () => void; onDone: (text: string) => void }) {
  const [leadId, setLeadId] = useState(pre.leadId ?? '');
  const [picked, setPicked] = useState(pre.name ?? '');
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<{ id: string; name: string; mobile: string | null }[]>([]);
  const [isNew, setIsNew] = useState(false);
  const [nl, setNl] = useState({ name: '', mobile: '', city: '' });
  const [purpose, setPurpose] = useState('sales');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (q.trim().length < 2) { setHits([]); return; }
    const t = setTimeout(() => api<{ id: string; name: string; mobile: string | null }[]>(`/api/v1/leads?q=${encodeURIComponent(q.trim())}`).then((r) => setHits(r.slice(0, 8))).catch(() => setHits([])), 250);
    return () => clearTimeout(t);
  }, [q]);
  const go = async () => {
    setBusy(true); setErr('');
    const f = await getFix();
    try {
      const r = await api<{ placeState: string; placeMetres: number | null; customer: { name: string } }>('/api/v1/field/visits', { method: 'POST', body: {
        ...(isNew ? { newLead: { name: nl.name, mobile: nl.mobile, ...(nl.city ? { city: nl.city } : {}) } } : { leadId }), purpose, ...(pre.stopId ? { beatStopId: pre.stopId } : {}), ...(f ?? {}),
      } });
      onDone(`Checked in at ${r.customer.name}${r.placeState === 'away' ? ` — ${r.placeMetres} m from their saved place` : r.placeState === 'no_location' ? ' — your location could not be read' : ''}.`);
    } catch (e) { setErr(e instanceof ApiError ? e.message : 'Failed'); setBusy(false); }
  };
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>Check in</h2>
        {err && <div className="error">{err}</div>}
        {pre.leadId ? <p><b>{picked}</b></p> : (
          <>
            <div className="dash-tabs" role="tablist">
              <button role="tab" aria-selected={!isNew} className={`dash-tab${!isNew ? ' on' : ''}`} onClick={() => setIsNew(false)}>Existing customer</button>
              <button role="tab" aria-selected={isNew} className={`dash-tab${isNew ? ' on' : ''}`} onClick={() => setIsNew(true)}>New customer</button>
            </div>
            {!isNew ? (
              <label className="field">Customer
                {leadId ? <div className="row between"><b>{picked}</b><button className="link-btn small" onClick={() => { setLeadId(''); setPicked(''); }}>Change</button></div>
                  : <input autoFocus placeholder="Name or mobile" value={q} onChange={(e) => setQ(e.target.value)} />}
                {!leadId && !!hits.length && <ul className="pick-list">{hits.map((h) => <li key={h.id}><button type="button" onClick={() => { setLeadId(h.id); setPicked(h.name); setHits([]); }}>{h.name} <span className="small muted">{h.mobile}</span></button></li>)}</ul>}
              </label>
            ) : (
              <>
                <label className="field">Name<input value={nl.name} onChange={(e) => setNl({ ...nl, name: e.target.value })} /></label>
                <label className="field">Mobile<input inputMode="tel" value={nl.mobile} onChange={(e) => setNl({ ...nl, mobile: e.target.value })} /></label>
                <label className="field">City (optional)<input value={nl.city} onChange={(e) => setNl({ ...nl, city: e.target.value })} /></label>
              </>
            )}
          </>
        )}
        <label className="field">Purpose<select value={purpose} onChange={(e) => setPurpose(e.target.value)}>{Object.entries(purposes).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <p className="small muted">Your location is taken now and compared with the customer&apos;s saved place.</p>
        <div className="row end">
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn" disabled={busy || (isNew ? nl.name.trim().length < 2 || nl.mobile.trim().length < 8 : !leadId)} onClick={go}>{busy ? 'Checking in…' : 'Check in'}</button>
        </div>
      </div>
    </div>
  );
}

function OpenVisit({ v, outcomes, onDone }: { v: Visit; outcomes: Record<string, string>; onDone: (text: string) => void }) {
  const [f, setF] = useState({ outcome: 'met', notes: '', follow: false, at: toIstInput(istAt(11, 1)) });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [rec, setRec] = useState<'idle' | 'recording' | 'saving' | 'saved'>(v.hasVoice ? 'saved' : 'idle');
  const media = useRef<MediaRecorder | null>(null);
  const started = useRef(0);
  const record = async () => {
    setErr('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      const parts: Blob[] = [];
      mr.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        setRec('saving');
        try { await putVoice(v.id, new Blob(parts, { type: mr.mimeType || 'audio/webm' }), (Date.now() - started.current) / 1000); setRec('saved'); }
        catch (e) { setErr(e instanceof Error ? e.message : 'Failed'); setRec('idle'); }
      };
      media.current = mr; started.current = Date.now(); mr.start(); setRec('recording');
    } catch { setErr('The microphone could not be used. Allow it for this site.'); }
  };
  const out = async () => {
    if (rec === 'recording') media.current?.stop();
    setBusy(true); setErr('');
    const g = await getFix(8000);
    try {
      const r = await api<{ minutes: number }>(`/api/v1/field/visits/${v.id}/check-out`, { method: 'POST', body: { outcome: f.outcome, ...(f.notes.trim() ? { notes: f.notes.trim() } : {}), ...(f.follow ? { nextFollowUpAt: fromIstInput(f.at).toISOString() } : {}), ...(g ? { lat: g.lat, lng: g.lng } : {}) } });
      onDone(`Checked out of ${v.customer?.name ?? 'the visit'} after ${hm(r.minutes)}.`);
    } catch (e) { setErr(e instanceof ApiError ? e.message : 'Failed'); setBusy(false); }
  };
  return (
    <div className="card field-open">
      <div className="row between"><h3>In visit: {v.customer?.name ?? 'Customer'}</h3><span className="small muted">since {time(v.checkInAt)}</span></div>
      {v.placeState && <span className={`badge ${PLACE[v.placeState]?.tone ?? 'grey'}`}>{PLACE[v.placeState]?.label}{v.placeState === 'away' && v.placeMetres ? ` (${dist(v.placeMetres)})` : ''}</span>}
      {err && <div className="error">{err}</div>}
      <label className="field">Outcome<select value={f.outcome} onChange={(e) => setF({ ...f, outcome: e.target.value })}>{Object.entries(outcomes).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      <label className="field">Notes<textarea rows={3} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="What was discussed, what was ordered…" /></label>
      <div className="row">
        {rec === 'recording' ? <button className="btn sm danger" onClick={() => media.current?.stop()}>■ Stop recording</button>
          : <button className="btn sm outline" disabled={rec === 'saving'} onClick={record}>{rec === 'saving' ? 'Saving…' : rec === 'saved' ? '● Record again' : '● Voice note'}</button>}
        {rec === 'saved' && <span className="badge ok">Voice note saved</span>}
      </div>
      <label className="check"><input type="checkbox" checked={f.follow} onChange={(e) => setF({ ...f, follow: e.target.checked })} /> Add a follow-up</label>
      {f.follow && <label className="field">Follow-up (India time)<input type="datetime-local" value={f.at} onChange={(e) => setF({ ...f, at: e.target.value })} /></label>}
      <div className="row end"><button className="btn" disabled={busy || rec === 'saving'} onClick={out}>{busy ? 'Checking out…' : 'Check out'}</button></div>
      <p className="small muted">Started {istWhen(v.checkInAt)}</p>
    </div>
  );
}
