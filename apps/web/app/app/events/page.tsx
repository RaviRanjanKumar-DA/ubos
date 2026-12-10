'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { useShell } from '@/components/AppShell';
import { PickWorkspace } from '@/components/PickWorkspace';
import { api, ApiError, rupees } from '@/lib/api';
import { fromIstInput, istAt, istWhen, toIstInput } from '@/lib/ist';

interface Row { id: string; title: string; slug: string; kind: string; mode: string; status: string; startsAt: string; capacity: number | null; pricePaise: number; url: string; registered: number; confirmed: number; checkedIn: number; revenuePaise: number }
interface Opt { value: string; label: string }
interface Options { kinds: Opt[]; modes: Opt[]; statuses: Opt[]; gatewayConnected: boolean }
const STATUS_BADGE: Record<string, string> = { draft: 'grey', published: 'ok', completed: 'brand', cancelled: 'bad' };

/** Workshops, webinars and classes of the business line: who registered, paid and came. */
export default function EventsPage() {
  const { me, version, can } = useShell();
  const router = useRouter();
  const [when, setWhen] = useState<'upcoming' | 'past'>('upcoming');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [opts, setOpts] = useState<Options | null>(null);
  const [making, setMaking] = useState(false);
  const [msg, setMsg] = useState('');
  const load = useCallback(() => {
    setRows(null);
    api<Row[]>(`/api/v1/events?when=${when}`).then(setRows).catch((e) => { setRows([]); setMsg(e instanceof ApiError ? e.message : 'Failed'); });
  }, [when]);
  useEffect(() => { if (me.currentWorkspaceId) { load(); api<Options>('/api/v1/events/options').then(setOpts).catch(() => undefined); } }, [load, version, me.currentWorkspaceId]);
  if (!me.currentWorkspaceId) return <><div className="page-head"><h1>Events & workshops</h1></div><PickWorkspace text="Events belong to a business line." /></>;
  const label = (list: Opt[] | undefined, v: string) => list?.find((o) => o.value === v)?.label ?? v;
  return (
    <>
      <div className="page-head">
        <div><h1>Events & workshops</h1><p className="muted small page-note">A registration page for each workshop, webinar or class. Free or paid tickets (Razorpay), a QR ticket by email, reminders a day and an hour before, and check-in at the door. Every registration becomes a lead.</p></div>
        {can('events.manage') && <button className="btn" onClick={() => setMaking(true)}>+ New event</button>}
      </div>
      {msg && <div className="error">{msg}</div>}
      <div className="dash-tabs" role="tablist">
        {(['upcoming', 'past'] as const).map((w) => <button key={w} role="tab" aria-selected={when === w} className={`dash-tab${when === w ? ' on' : ''}`} onClick={() => setWhen(w)}>{w === 'upcoming' ? 'Upcoming' : 'Past'}</button>)}
      </div>
      {!rows ? <div className="card muted">Loading…</div> : !rows.length ? <div className="card empty">{when === 'upcoming' ? 'No upcoming events. Make one with “New event”.' : 'No past events.'}</div> : (
        <div className="card" style={{ padding: 0 }}>
          <div className="table-wrap">
            <table className="table" data-cards>
              <thead><tr><th>Event</th><th>When (IST)</th><th>Status</th><th className="num">Registered</th><th className="num">Came</th><th className="num">Collected</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td data-label="Event"><Link href={`/app/events/${r.id}`}><b>{r.title}</b></Link><div className="small muted">{label(opts?.kinds, r.kind)} · {label(opts?.modes, r.mode)} · {r.pricePaise ? rupees(r.pricePaise) : 'Free'}</div></td>
                    <td data-label="When">{istWhen(r.startsAt)}</td>
                    <td data-label="Status"><span className={`badge ${STATUS_BADGE[r.status] ?? 'grey'}`}>{label(opts?.statuses, r.status)}</span></td>
                    <td data-label="Registered" className="num">{r.registered}{r.capacity ? ` / ${r.capacity}` : ''}</td>
                    <td data-label="Came" className="num">{r.checkedIn}</td>
                    <td data-label="Collected" className="num">{r.revenuePaise ? rupees(r.revenuePaise) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {making && opts && <NewEvent opts={opts} onClose={() => setMaking(false)} onDone={(id) => router.push(`/app/events/${id}`)} />}
    </>
  );
}

function NewEvent({ opts, onClose, onDone }: { opts: Options; onClose: () => void; onDone: (id: string) => void }) {
  const [f, setF] = useState({ title: '', kind: 'workshop', mode: 'online', startsAt: toIstInput(istAt(18, 7)), hours: '2', price: '0', capacity: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    const start = fromIstInput(f.startsAt);
    try {
      const r = await api<{ id: string }>('/api/v1/events', { method: 'POST', body: {
        title: f.title, kind: f.kind, mode: f.mode, startsAt: start.toISOString(), endsAt: new Date(start.getTime() + Number(f.hours || 1) * 3_600_000).toISOString(),
        pricePaise: Math.round(Number(f.price || 0) * 100), capacity: f.capacity ? Number(f.capacity) : null,
      } });
      onDone(r.id);
    } catch (x) { setErr(x instanceof ApiError ? x.message : 'Failed'); setBusy(false); }
  };
  return (
    <div className="modal-bg" onClick={onClose}>
      <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={go}>
        <h2>New event</h2>
        {err && <div className="error">{err}</div>}
        <div className="field"><label htmlFor="ne-t">Title</label><input id="ne-t" className="input" required minLength={3} maxLength={140} placeholder="Numerology basics: 2-hour workshop" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></div>
        <div className="form-two">
          <div className="field"><label htmlFor="ne-k">Type</label><select id="ne-k" className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{opts.kinds.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></div>
          <div className="field"><label htmlFor="ne-m">Where</label><select id="ne-m" className="input" value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })}>{opts.modes.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></div>
        </div>
        <div className="form-two">
          <div className="field"><label htmlFor="ne-s">Starts (India time)</label><input id="ne-s" className="input" type="datetime-local" required value={f.startsAt} onChange={(e) => setF({ ...f, startsAt: e.target.value })} /></div>
          <div className="field"><label htmlFor="ne-h">Length (hours)</label><input id="ne-h" className="input" type="number" min={0.5} max={240} step={0.5} value={f.hours} onChange={(e) => setF({ ...f, hours: e.target.value })} /></div>
        </div>
        <div className="form-two">
          <div className="field"><label htmlFor="ne-p">Ticket price (₹, 0 = free)</label><input id="ne-p" className="input" type="number" min={0} max={100000} step={1} value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></div>
          <div className="field"><label htmlFor="ne-c">Seats (empty = no limit)</label><input id="ne-c" className="input" type="number" min={1} max={100000} value={f.capacity} onChange={(e) => setF({ ...f, capacity: e.target.value })} /></div>
        </div>
        {Number(f.price) > 0 && !opts.gatewayConnected && <p className="small ev-warn">Paid tickets need Razorpay (Integrations → Razorpay) before the event can open for registration.</p>}
        <p className="small muted">It starts as a draft. Add the description and join link or venue, then open registration.</p>
        <div className="row end"><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn" disabled={busy}>{busy ? 'Creating…' : 'Create'}</button></div>
      </form>
    </div>
  );
}
