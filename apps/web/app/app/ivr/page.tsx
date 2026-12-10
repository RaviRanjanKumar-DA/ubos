'use client';

import { useCallback, useEffect, useState } from 'react';
import { useShell } from '@/components/AppShell';
import { askConfirm } from '@/components/Dialogs';
import { api, ApiError } from '@/lib/api';

type Opt = { value: string; label: string; hasMobile?: boolean };
interface Hours { day: number; open: string; close: string }
interface MenuOpt { digit: string; label: string; action: 'queue' | 'person' | 'voicemail'; workspaceId?: string | null; userId?: string | null }
interface Ivr {
  id?: string; name: string; number: string; provider: string; workspaceId: string; greeting: string | null; afterHoursText: string | null; hours: Hours[]; holidays: string[];
  menu: MenuOpt[]; strategy: string; ringSeconds: number; afterHoursAction: string; isActive: boolean; routingUrl?: string; exotelUrl?: string;
}
interface Report { days: number; inbound: number; missed: number; voicemails: number; answeredRate: number | null; numbers: { id: string; name: string; calls: number; afterHours: number; toVoicemail: number; byOption: { label: string; count: number }[] }[] }
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const OFFICE: Hours[] = [1, 2, 3, 4, 5, 6].map((day) => ({ day, open: '09:30', close: '19:00' }));

/** IVR numbers: business hours, holidays, the "press 1 for…" menu, who rings, and the IVR report. */
export default function IvrPage() {
  const { me, version } = useShell();
  const [tab, setTab] = useState<'numbers' | 'report'>('numbers');
  const [data, setData] = useState<{ numbers: Ivr[]; people: Opt[]; strategies: Opt[] } | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [edit, setEdit] = useState<Ivr | null>(null);
  const [msg, setMsg] = useState<{ type: 'error' | 'notice'; text: string } | null>(null);
  const load = useCallback(() => {
    api<NonNullable<typeof data>>('/api/v1/ivr').then(setData).catch((e) => setMsg({ type: 'error', text: e instanceof ApiError ? e.message : 'Failed' }));
    api<Report>('/api/v1/ivr/report?days=30').then(setReport).catch(() => setReport(null));
  }, []);
  useEffect(() => { load(); }, [load, version]);
  const blank = (): Ivr => ({ name: 'Main number', number: '', provider: 'callerdesk', workspaceId: me.currentWorkspaceId ?? me.workspaces[0]?.id ?? '', greeting: `Thank you for calling ${me.tenant.name}. Press 1 for sales, 2 for support.`, afterHoursText: 'We are closed now. Please leave a message after the tone and we will call you back.', hours: OFFICE, holidays: [], menu: [], strategy: 'owner_first', ringSeconds: 25, afterHoursAction: 'voicemail', isActive: true });
  return (
    <>
      <div className="page-head">
        <div><h1>IVR & call routing</h1><p className="muted small page-note">Your telephony provider (CallerDesk, Exotel or Knowlarity) plays the menu and asks UBOS who to ring. Known callers go to their lead’s owner; others go to the team in turn. Missed calls and voicemails become call-back tasks.</p></div>
        {tab === 'numbers' && <button className="btn" onClick={() => setEdit(blank())}>+ Add number</button>}
      </div>
      <div className="dash-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'numbers'} className={`dash-tab ${tab === 'numbers' ? 'on' : ''}`} onClick={() => setTab('numbers')}>Numbers</button>
        <button role="tab" aria-selected={tab === 'report'} className={`dash-tab ${tab === 'report' ? 'on' : ''}`} onClick={() => setTab('report')}>Report (30 days)</button>
      </div>
      {msg && <div className={msg.type}>{msg.text}</div>}
      {tab === 'numbers' ? (!data ? <div className="card muted">Loading…</div> : !data.numbers.length ? <div className="card empty">No IVR numbers yet. Add your published number, then paste its routing address into your provider.</div> : (
        <div className="ivr-list">
          {data.numbers.map((n) => (
            <div className="card" key={n.id}>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <div><h2 style={{ margin: 0 }}>{n.name} <span className="small muted">{n.number}</span></h2><div className="small muted">{n.provider} · {me.workspaces.find((w) => w.id === n.workspaceId)?.name} · {data.strategies.find((s) => s.value === n.strategy)?.label} · {n.menu.length ? `${n.menu.length} menu options` : 'no menu (straight to the team)'}</div></div>
                <span className={`badge ${n.isActive ? 'ok' : 'grey'}`}>{n.isActive ? 'On' : 'Off'}</span>
              </div>
              <div className="field" style={{ marginTop: 10 }}>
                <label>Routing address for your provider</label>
                <div className="row"><input className="input" readOnly value={n.provider === 'exotel' ? n.exotelUrl : n.routingUrl} onFocus={(e) => e.target.select()} aria-label="Routing address" /><button className="btn sm outline" onClick={() => navigator.clipboard?.writeText((n.provider === 'exotel' ? n.exotelUrl : n.routingUrl) ?? '')}>Copy</button></div>
                <span className="small muted">{n.provider === 'exotel' ? 'Paste into the Connect applet as the dynamic URL.' : 'Set it as the dynamic routing / call-forwarding URL. It receives the caller number and the key pressed.'} Keep it private.</span>
              </div>
              <div className="row"><button className="btn sm outline" onClick={() => setEdit(n)}>Edit</button><button className="btn sm ghost" onClick={async () => { if (await askConfirm(`Archive ${n.name}? Its routing address stops working.`)) { await api(`/api/v1/ivr/${n.id}/archive`, { method: 'POST' }); load(); } }}>Archive</button></div>
            </div>
          ))}
        </div>
      )) : !report ? <div className="card muted">Loading…</div> : (
        <>
          <div className="roi-tiles">
            <div className="card"><span className="small muted">Incoming cloud calls</span><b>{report.inbound}</b></div>
            <div className="card"><span className="small muted">Answered</span><b>{report.answeredRate === null ? '—' : `${report.answeredRate}%`}</b></div>
            <div className="card"><span className="small muted">Missed</span><b className={report.missed ? 'roi-bad' : ''}>{report.missed}</b></div>
            <div className="card"><span className="small muted">Voicemails</span><b>{report.voicemails}</b></div>
          </div>
          {report.numbers.map((n) => (
            <div className="card" key={n.id}>
              <h2 style={{ marginTop: 0 }}>{n.name}</h2>
              <p className="small muted">{n.calls} call(s) routed · {n.afterHours} after hours · {n.toVoicemail} to voicemail</p>
              {n.byOption.map((o) => <div key={o.label} className="list-bar"><span className="list-bar-name">{o.label}</span><span className="list-bar-track"><span style={{ width: `${n.calls ? (o.count / n.calls) * 100 : 0}%` }} /></span><b className="small">{o.count}</b></div>)}
            </div>
          ))}
        </>
      )}
      {edit && data && <Editor ivr={edit} people={data.people} strategies={data.strategies} onClose={() => setEdit(null)} onSaved={(t) => { setEdit(null); setMsg({ type: 'notice', text: t }); load(); }} />}
    </>
  );
}

function Editor({ ivr, people, strategies, onClose, onSaved }: { ivr: Ivr; people: Opt[]; strategies: Opt[]; onClose: () => void; onSaved: (t: string) => void }) {
  const { me } = useShell();
  const [f, setF] = useState<Ivr>({ ...ivr });
  const [holiday, setHoliday] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const dayHours = (d: number) => f.hours.find((h) => h.day === d);
  const setDay = (d: number, h: Hours | null) => setF({ ...f, hours: [...f.hours.filter((x) => x.day !== d), ...(h ? [h] : [])].sort((a, b) => a.day - b.day) });
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    const { id, routingUrl: _r, exotelUrl: _e, ...body } = f;
    try { await api(id ? `/api/v1/ivr/${id}` : '/api/v1/ivr', { method: id ? 'PATCH' : 'POST', body }); onSaved(`${f.name} saved.`); }
    catch (x) { setErr(x instanceof ApiError ? x.message : 'Failed'); setBusy(false); }
  };
  return (
    <div className="modal-bg" onClick={onClose}>
      <form className="modal modal-wide ivr-edit" onClick={(e) => e.stopPropagation()} onSubmit={save}>
        <h2>{f.id ? 'Edit IVR number' : 'Add IVR number'}</h2>
        {err && <div className="error">{err}</div>}
        <div className="form-two">
          <div className="field"><label htmlFor="iv-name">Name</label><input id="iv-name" className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required minLength={2} maxLength={80} /></div>
          <div className="field"><label htmlFor="iv-num">Published number</label><input id="iv-num" className="input" value={f.number} onChange={(e) => setF({ ...f, number: e.target.value })} required minLength={5} maxLength={20} placeholder="080 4718 0000" /></div>
          <div className="field"><label htmlFor="iv-prov">Provider</label><select id="iv-prov" className="input" value={f.provider} onChange={(e) => setF({ ...f, provider: e.target.value })}><option value="callerdesk">CallerDesk</option><option value="exotel">Exotel</option><option value="knowlarity">Knowlarity</option><option value="other">Other</option></select></div>
          <div className="field"><label htmlFor="iv-ws">Calls go to (business line)</label><select id="iv-ws" className="input" value={f.workspaceId} onChange={(e) => setF({ ...f, workspaceId: e.target.value })}>{me.workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></div>
        </div>
        <div className="field"><label htmlFor="iv-greet">Greeting (your provider reads or plays it)</label><textarea id="iv-greet" className="input" rows={2} value={f.greeting ?? ''} onChange={(e) => setF({ ...f, greeting: e.target.value })} maxLength={500} /></div>
        <h3 className="form-sub">Menu (optional)</h3>
        {f.menu.map((o, i) => (
          <div key={i} className="ivr-opt">
            <input className="input" aria-label="Key" value={o.digit} maxLength={1} inputMode="numeric" onChange={(e) => setF({ ...f, menu: f.menu.map((x, j) => (j === i ? { ...x, digit: e.target.value.replace(/\D/g, '') } : x)) })} />
            <input className="input" aria-label="Option name" placeholder="Sales" value={o.label} maxLength={60} onChange={(e) => setF({ ...f, menu: f.menu.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} />
            <select className="input" aria-label="Goes to" value={o.action === 'queue' ? `q:${o.workspaceId ?? ''}` : o.action === 'person' ? `p:${o.userId ?? ''}` : 'v'} onChange={(e) => { const v = e.target.value; setF({ ...f, menu: f.menu.map((x, j) => (j === i ? { ...x, action: v.startsWith('q:') ? 'queue' : v.startsWith('p:') ? 'person' : 'voicemail', workspaceId: v.startsWith('q:') ? v.slice(2) || null : null, userId: v.startsWith('p:') ? v.slice(2) || null : null } : x)) }); }}>
              <optgroup label="Team of a business line">{me.workspaces.map((w) => <option key={w.id} value={`q:${w.id}`}>{w.name}</option>)}</optgroup>
              <optgroup label="A person">{people.map((p) => <option key={p.value} value={`p:${p.value}`} disabled={!p.hasMobile}>{p.label}{p.hasMobile ? '' : ' (no mobile)'}</option>)}</optgroup>
              <option value="v">Voicemail</option>
            </select>
            <button type="button" className="btn sm ghost" aria-label="Remove option" onClick={() => setF({ ...f, menu: f.menu.filter((_, j) => j !== i) })}>✕</button>
          </div>
        ))}
        {f.menu.length < 9 && <button type="button" className="btn sm outline" onClick={() => setF({ ...f, menu: [...f.menu, { digit: String(f.menu.length + 1), label: '', action: 'queue', workspaceId: f.workspaceId }] })}>+ Add option</button>}
        <h3 className="form-sub">Who rings</h3>
        <div className="form-two">
          <div className="field"><label htmlFor="iv-strat">Order</label><select id="iv-strat" className="input" value={f.strategy} onChange={(e) => setF({ ...f, strategy: e.target.value })}>{strategies.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</select></div>
          <div className="field"><label htmlFor="iv-ring">Ring each for (seconds)</label><input id="iv-ring" className="input" type="number" min={10} max={120} value={f.ringSeconds} onChange={(e) => setF({ ...f, ringSeconds: Number(e.target.value) })} /></div>
        </div>
        <p className="small muted" style={{ marginTop: -4 }}>People who paused new leads or are covered by someone are skipped; each person needs a mobile number in their profile.</p>
        <h3 className="form-sub">Business hours (India time)</h3>
        <div className="ivr-hours">
          {DAYS.map((d, i) => { const h = dayHours(i); return (
            <div key={d} className="ivr-day">
              <label className="row small"><input type="checkbox" checked={!!h} onChange={(e) => setDay(i, e.target.checked ? { day: i, open: '09:30', close: '19:00' } : null)} /> {d}</label>
              {h ? <><input className="input" type="time" aria-label={`${d} opens`} value={h.open} onChange={(e) => setDay(i, { ...h, open: e.target.value })} /><input className="input" type="time" aria-label={`${d} closes`} value={h.close} onChange={(e) => setDay(i, { ...h, close: e.target.value })} /></> : <span className="small muted">Closed</span>}
            </div>
          ); })}
        </div>
        <div className="field" style={{ marginTop: 8 }}>
          <label>Holidays</label>
          <div className="row"><input className="input" type="date" aria-label="Holiday date" value={holiday} onChange={(e) => setHoliday(e.target.value)} /><button type="button" className="btn sm outline" disabled={!holiday} onClick={() => { if (!f.holidays.includes(holiday)) setF({ ...f, holidays: [...f.holidays, holiday].sort() }); setHoliday(''); }}>Add</button></div>
          <div className="chips" style={{ marginTop: 6 }}>{f.holidays.map((h) => <button type="button" key={h} className="chip" onClick={() => setF({ ...f, holidays: f.holidays.filter((x) => x !== h) })}>{h} ✕</button>)}</div>
        </div>
        <div className="form-two">
          <div className="field"><label htmlFor="iv-ah">When closed</label><select id="iv-ah" className="input" value={f.afterHoursAction} onChange={(e) => setF({ ...f, afterHoursAction: e.target.value })}><option value="voicemail">Take a voicemail</option><option value="hangup">Play the message and hang up</option></select></div>
          <div className="field"><label className="row small" style={{ marginTop: 26 }}><input type="checkbox" checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} /> Number is on</label></div>
        </div>
        <div className="field"><label htmlFor="iv-aht">Closed message</label><textarea id="iv-aht" className="input" rows={2} value={f.afterHoursText ?? ''} onChange={(e) => setF({ ...f, afterHoursText: e.target.value })} maxLength={500} /></div>
        <div className="row end"><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></div>
      </form>
    </div>
  );
}
