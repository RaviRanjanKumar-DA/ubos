'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, ApiError } from '@/lib/api';
import { useShell } from '@/components/AppShell';
import { Menu } from '@/components/Menu';
import { NewTicket, type TicketOptions as Options } from '@/components/support/NewTicket';
import { SlaBadge, PRIORITY, PRIORITY_TONE, STATUS, when, type TicketRow } from '@/components/support/ticket-ui';

interface Summary { open: number; waiting: number; unassigned: number; overdue: number; resolved30d: number; slaMetPct: number | null }
interface Policy { priority: string; firstResponseMin: number; resolutionMin: number }
const VIEWS: [string, string][] = [['open', 'All open'], ['mine', 'Mine'], ['unassigned', 'Unassigned'], ['overdue', 'Past target'], ['all', 'Everything']];

/** The support queue: counts, views, and raising a new ticket. */
export default function TicketsPage() {
  const { me, can, version } = useShell();
  const router = useRouter();
  const [rows, setRows] = useState<TicketRow[] | null>(null);
  const [sum, setSum] = useState<Summary | null>(null);
  const [opts, setOpts] = useState<Options | null>(null);
  const [view, setView] = useState('open');
  const [q, setQ] = useState('');
  const [priority, setPriority] = useState('');
  const [creating, setCreating] = useState<{ id: string; name: string } | true | null>(null);
  const [slaOpen, setSlaOpen] = useState(false);
  const [setOpen, setSetOpen] = useState(false);
  const [notice, setNotice] = useState('');

  const load = useCallback(() => {
    const p = new URLSearchParams({ view, ...(q ? { q } : {}), ...(priority ? { priority } : {}) });
    api<TicketRow[]>(`/api/v1/tickets?${p}`).then(setRows).catch(() => setRows([]));
    api<Summary>('/api/v1/tickets/summary').then(setSum).catch(() => setSum(null));
  }, [view, q, priority]);
  useEffect(() => { const t = setTimeout(load, q ? 250 : 0); return () => clearTimeout(t); }, [load, q, version]);
  useEffect(() => { api<Options>('/api/v1/tickets/options').then(setOpts).catch(() => setOpts(null)); }, [version]);
  // Customer 360 links here to raise a ticket for that customer.
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const id = p.get('customer');
    if (id) setCreating({ id, name: p.get('name') ?? 'Customer' });
  }, []);

  const ws = me.currentWorkspaceId;
  const KPI: [string, string, boolean?][] = sum ? [['Open', String(sum.open)], ['Past target', String(sum.overdue), sum.overdue > 0], ['Unassigned', String(sum.unassigned)], ['Waiting on customer', String(sum.waiting)], ['Met target (30 days)', sum.slaMetPct === null ? '—' : `${sum.slaMetPct}%`]] : [];
  return (
    <>
      <div className="page-head">
        <div><h1>Tickets</h1><p className="muted small page-note">Customer problems and requests, each with a target time.</p></div>
        <div className="row">
          {can('support.ticket.work') && ws && <button className="btn" onClick={() => setCreating(true)}>+ New ticket</button>}
          <Menu items={[{ label: 'Target times (SLA)', icon: 'clock', onClick: () => setSlaOpen(true), hidden: !ws }, { label: 'Working hours & help centre', icon: 'calendar', onClick: () => setSetOpen(true), hidden: !ws }]} />
        </div>
      </div>
      {notice && <div className="notice">{notice}</div>}
      {!ws && <div className="notice">Select a business line at the top to raise tickets and change target times.</div>}
      {sum && <div className="ticket-kpis">{KPI.map(([l, v, bad]) => <div className="card kpi" key={l}><div className="label">{l}</div><div className={`value ${bad ? 'kpi-bad' : ''}`}>{v}</div></div>)}</div>}
      <div className="card lead-bar">
        <div className="chips chips-scroll">{VIEWS.map(([k, l]) => <button key={k} className={`chip ${view === k ? 'on' : ''}`} onClick={() => setView(k)}>{l}</button>)}</div>
        <div className="ticket-filters">
          <input className="input" placeholder="Search subject, customer or #number" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search tickets" />
          <select className="input" value={priority} onChange={(e) => setPriority(e.target.value)} aria-label="Priority"><option value="">Any priority</option>{Object.entries(PRIORITY).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        </div>
      </div>
      <div className="card ticket-table">
        {!rows ? <div className="muted">Loading…</div> : !rows.length ? <div className="empty">No tickets here.</div> : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Ticket</th><th>Customer</th><th>Priority</th><th>Status</th><th>Owner</th><th>Target</th><th>Raised</th></tr></thead>
            <tbody>{rows.map((t) => (
              <tr key={t.id} className="clickable" onClick={() => router.push(`/app/tickets/${t.id}`)}>
                <td><b>#{t.number} {t.subject}</b>{t.category && <div className="small muted">{t.category}</div>}</td>
                <td>{t.customerName}</td>
                <td><span className={`badge ${PRIORITY_TONE[t.priority]}`}>{PRIORITY[t.priority]}</span></td>
                <td className="small">{STATUS[t.status]}</td>
                <td className="small">{t.assignee ?? <span className="muted">Unassigned</span>}</td>
                <td><SlaBadge sla={t.sla} status={t.status} /></td>
                <td className="small">{when(t.createdAt)}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </div>
      {creating && opts && <NewTicket opts={opts} preset={creating === true ? null : creating} onClose={() => setCreating(null)} onDone={(id) => router.push(`/app/tickets/${id}`)} />}
      {setOpen && <SupportSettingsDialog onClose={() => setSetOpen(false)} onDone={(t) => { setSetOpen(false); setNotice(t); }} />}
      {slaOpen && <SlaDialog canManage={!!opts?.canManage} onClose={() => setSlaOpen(false)} onDone={() => { setSlaOpen(false); setNotice('Target times saved. They apply to new tickets.'); }} />}
    </>
  );
}

function SlaDialog({ canManage, onClose, onDone }: { canManage: boolean; onClose: () => void; onDone: () => void }) {
  const [rows, setRows] = useState<Policy[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { api<Policy[]>('/api/v1/tickets/sla').then(setRows).catch((e) => setErr(e instanceof ApiError ? e.message : 'Could not load')); }, []);
  const set = (i: number, k: 'firstResponseMin' | 'resolutionMin', hours: string) => setRows(rows!.map((r, j) => (j === i ? { ...r, [k]: Math.round(Number(hours) * 60) } : r)));
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('');
    try { await api('/api/v1/tickets/sla', { method: 'PUT', body: { policies: rows } }); onDone(); } catch (x) { setErr(x instanceof ApiError ? x.message : 'Failed'); }
  };
  return (
    <div className="modal-bg" onClick={onClose}>
      <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={save}>
        <h2>Target times</h2>
        <p className="small muted">In hours. They count around the clock, or only in working hours when that is switched on (Working hours & help centre). The clock stops while a ticket is waiting on the customer.</p>
        {err && <div className="error">{err}</div>}
        {!rows ? <div className="muted">Loading…</div> : (
          <div className="sla-grid">
            <span className="small muted">Priority</span><span className="small muted">First response</span><span className="small muted">Resolution</span>
            {rows.map((r, i) => (
              <div className="sla-row" key={r.priority}>
                <b>{PRIORITY[r.priority]}</b>
                <input className="input" type="number" min={0.05} step="any" disabled={!canManage} aria-label={`${PRIORITY[r.priority]} first response in hours`} value={+(r.firstResponseMin / 60).toFixed(2)} onChange={(e) => set(i, 'firstResponseMin', e.target.value)} />
                <input className="input" type="number" min={0.05} step="any" disabled={!canManage} aria-label={`${PRIORITY[r.priority]} resolution in hours`} value={+(r.resolutionMin / 60).toFixed(2)} onChange={(e) => set(i, 'resolutionMin', e.target.value)} />
              </div>
            ))}
          </div>
        )}
        <div className="row modal-actions"><button type="button" className="btn ghost" onClick={onClose}>Close</button>{canManage && <button className="btn" disabled={!rows}>Save</button>}</div>
      </form>
    </div>
  );
}

interface SupportSettings { businessHoursOnly: boolean; hours: Record<string, [number, number][]>; hoursText: string; skipHolidays: boolean; upcomingHolidays: number; helpCentre: boolean; helpTitle: string | null; helpIntro: string | null; ticketForm: boolean; helpUrl: string; canManage: boolean }
const DAYS = [['1', 'Monday'], ['2', 'Tuesday'], ['3', 'Wednesday'], ['4', 'Thursday'], ['5', 'Friday'], ['6', 'Saturday'], ['0', 'Sunday']] as const;
const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const mins = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + (m || 0); };

/** 6.6: SLA in working hours (with the organization's holidays) and the public help centre of this business line. */
function SupportSettingsDialog({ onClose, onDone }: { onClose: () => void; onDone: (text: string) => void }) {
  const [s, setS] = useState<SupportSettings | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { api<SupportSettings>('/api/v1/tickets/settings').then(setS).catch((e) => setErr(e instanceof ApiError ? e.message : 'Could not load')); }, []);
  const setDay = (d: string, open: boolean, from?: string, to?: string) => {
    if (!s) return;
    const cur = s.hours[d]?.[0] ?? [600, 1140];
    setS({ ...s, hours: { ...s.hours, [d]: open ? [[from !== undefined ? mins(from) : cur[0], to !== undefined ? mins(to) : cur[1]]] : [] } });
  };
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); if (!s) return; setErr('');
    try {
      await api('/api/v1/tickets/settings', { method: 'PUT', body: { businessHoursOnly: s.businessHoursOnly, hours: s.hours, skipHolidays: s.skipHolidays, helpCentre: s.helpCentre, helpTitle: s.helpTitle, helpIntro: s.helpIntro, ticketForm: s.ticketForm } });
      onDone('Saved. New tickets use these settings.');
    } catch (x) { setErr(x instanceof ApiError ? x.message : 'Failed'); }
  };
  const ro = !s?.canManage;
  return (
    <div className="modal-bg" onClick={onClose}>
      <form className="modal" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()} onSubmit={save}>
        <h2>Working hours & help centre</h2>
        {err && <div className="error">{err}</div>}
        {!s ? <div className="muted">Loading…</div> : (
          <>
            <label className="row small"><input type="checkbox" disabled={ro} checked={s.businessHoursOnly} onChange={(e) => setS({ ...s, businessHoursOnly: e.target.checked })} /> <b>Count target times only in working hours</b></label>
            {s.businessHoursOnly && (
              <div className="hours-grid">
                {DAYS.map(([d, name]) => {
                  const w = s.hours[d]?.[0];
                  return (
                    <div className="hours-row" key={d}>
                      <label className="row small"><input type="checkbox" disabled={ro} checked={!!w} onChange={(e) => setDay(d, e.target.checked)} /> {name}</label>
                      {w ? <span className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                        <input className="input" type="time" disabled={ro} aria-label={`${name} from`} value={hm(w[0])} onChange={(e) => setDay(d, true, e.target.value)} />
                        <span className="small muted">to</span>
                        <input className="input" type="time" disabled={ro} aria-label={`${name} to`} value={hm(w[1])} onChange={(e) => setDay(d, true, undefined, e.target.value)} />
                      </span> : <span className="small muted">Closed</span>}
                    </div>
                  );
                })}
                <label className="row small"><input type="checkbox" disabled={ro} checked={s.skipHolidays} onChange={(e) => setS({ ...s, skipHolidays: e.target.checked })} /> Holidays stop the clock too ({s.upcomingHolidays} coming, from HR → Holidays)</label>
              </div>
            )}
            <hr style={{ border: 0, borderTop: '1px solid var(--line)', margin: '14px 0' }} />
            <label className="row small"><input type="checkbox" disabled={ro} checked={s.helpCentre} onChange={(e) => setS({ ...s, helpCentre: e.target.checked })} /> <b>Public help centre</b></label>
            <div className="small muted" style={{ margin: '4px 0 8px' }}>Shows this business line’s published articles marked “Show on the public help centre” at <a href={s.helpUrl} target="_blank" rel="noreferrer">{s.helpUrl.replace(/^https?:\/\//, '')}</a>.</div>
            {s.helpCentre && (
              <>
                <div className="field"><label htmlFor="hc-t">Title</label><input id="hc-t" className="input" disabled={ro} maxLength={80} value={s.helpTitle ?? ''} onChange={(e) => setS({ ...s, helpTitle: e.target.value })} placeholder="e.g. Vastu help" /></div>
                <div className="field"><label htmlFor="hc-i">Short introduction</label><textarea id="hc-i" className="input" rows={2} disabled={ro} maxLength={500} value={s.helpIntro ?? ''} onChange={(e) => setS({ ...s, helpIntro: e.target.value })} /></div>
                <label className="row small"><input type="checkbox" disabled={ro} checked={s.ticketForm} onChange={(e) => setS({ ...s, ticketForm: e.target.checked })} /> Visitors can ask a question (it becomes a ticket and they get an email)</label>
              </>
            )}
          </>
        )}
        <div className="row modal-actions"><button type="button" className="btn ghost" onClick={onClose}>Close</button>{s?.canManage && <button className="btn">Save</button>}</div>
      </form>
    </div>
  );
}
