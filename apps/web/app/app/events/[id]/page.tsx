'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useShell } from '@/components/AppShell';
import { askConfirm } from '@/components/Dialogs';
import { api, ApiError, rupees } from '@/lib/api';
import { RecordingChoice } from '@/components/recordings/RecordingChoice';
import { fromIstInput, istWhen, toIstInput } from '@/lib/ist';

interface Ev {
  id: string; title: string; slug: string; kind: string; mode: string; description: string | null; venue: string | null; joinUrl: string | null; startsAt: string; endsAt: string | null; closesAt: string | null;
  capacity: number | null; pricePaise: number; status: string; brandColor: string; remindAttendees: boolean; recordingPackageId: string | null; recordingReview: boolean; url: string; state: string; registered: number; confirmed: number; pending: number; checkedIn: number; revenuePaise: number;
}
interface Reg { id: string; name: string; mobile: string | null; email: string | null; status: string; source: string; amountPaise: number; paidAt: string | null; paymentMode: string | null; checkedInAt: string | null; createdAt: string; leadId: string | null; holdActive: boolean }
interface Opt { value: string; label: string }
interface Options { kinds: Opt[]; modes: Opt[]; statuses: Opt[]; gatewayConnected: boolean; courses: Opt[]; zoomConnected: boolean }
type Tab = 'people' | 'door' | 'details';
const BADGE: Record<string, string> = { draft: 'grey', published: 'ok', completed: 'brand', cancelled: 'bad' };
const STATE: Record<string, string> = { open: 'Registration open', full: 'Full', closed: 'Registration closed', ended: 'Over', draft: 'Draft', cancelled: 'Cancelled' };

/** One event: who registered, paid and came; check-in at the door; the details on its public page. */
export default function EventPage() {
  const { id } = useParams<{ id: string }>();
  const { can, version } = useShell();
  const [e, setE] = useState<Ev | null>(null);
  const [opts, setOpts] = useState<Options | null>(null);
  const [tab, setTab] = useState<Tab>('people');
  const [msg, setMsg] = useState<{ type: 'error' | 'notice'; text: string } | null>(null);
  const load = useCallback(() => api<Ev>(`/api/v1/events/${id}`).then(setE).catch((x) => setMsg({ type: 'error', text: x instanceof ApiError ? x.message : 'Failed' })), [id]);
  useEffect(() => { load(); api<Options>('/api/v1/events/options').then(setOpts).catch(() => undefined); }, [load, version]);
  if (!e) return <><h1>Event</h1>{msg ? <div className={msg.type}>{msg.text}</div> : <div className="card muted">Loading…</div>}</>;
  const manage = can('events.manage');
  const setStatus = async (status: string, confirm?: string) => {
    if (confirm && !(await askConfirm(confirm))) return;
    setMsg(null);
    try { const r = await api<{ cancelledNotified?: number }>(`/api/v1/events/${id}`, { method: 'PATCH', body: { status } }); setMsg({ type: 'notice', text: status === 'cancelled' ? `Event cancelled; ${r.cancelledNotified ?? 0} registered people were emailed.` : 'Saved.' }); load(); }
    catch (x) { setMsg({ type: 'error', text: x instanceof ApiError ? x.message : 'Failed' }); }
  };
  return (
    <>
      <div className="page-head">
        <div>
          <div className="small muted"><Link href="/app/events">Events</Link></div>
          <h1>{e.title}</h1>
          <p className="muted small page-note">{istWhen(e.startsAt)} (IST) · {e.pricePaise ? rupees(e.pricePaise) : 'Free'} · <span className={`badge ${BADGE[e.status] ?? 'grey'}`}>{opts?.statuses.find((s) => s.value === e.status)?.label ?? e.status}</span> {e.status === 'published' && <span className="badge grey">{STATE[e.state]}</span>}</p>
        </div>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          {e.status !== 'draft' && <a className="btn outline sm" href={e.url} target="_blank" rel="noopener">Open page ↗</a>}
          {manage && e.status === 'draft' && <button className="btn sm" onClick={() => setStatus('published')}>Open registration</button>}
          {manage && e.status === 'published' && <button className="btn outline sm" onClick={() => setStatus('completed', 'Mark this event completed? Registration closes.')}>Mark completed</button>}
          {manage && (e.status === 'draft' || e.status === 'published') && <button className="btn ghost sm" onClick={() => setStatus('cancelled', `Cancel ${e.title}? Everyone registered is emailed that it is cancelled. This cannot be undone.`)}>Cancel event</button>}
        </div>
      </div>
      {msg && <div className={msg.type}>{msg.text}</div>}
      <div className="roi-tiles">
        <div className="card"><span className="small muted">Registered</span><b>{e.registered}{e.capacity ? ` / ${e.capacity}` : ''}</b></div>
        <div className="card"><span className="small muted">Confirmed</span><b>{e.confirmed}</b></div>
        <div className="card"><span className="small muted">Awaiting payment</span><b>{e.pending}</b></div>
        <div className="card"><span className="small muted">Came</span><b>{e.checkedIn}</b></div>
        <div className="card"><span className="small muted">Collected</span><b>{rupees(e.revenuePaise)}</b></div>
      </div>
      {e.status !== 'draft' && <div className="card ev-share small"><span className="muted">Registration page</span> <code>{e.url}</code> <button className="btn ghost sm" onClick={() => { navigator.clipboard?.writeText(e.url); setMsg({ type: 'notice', text: 'Link copied.' }); }}>Copy</button></div>}
      <div className="dash-tabs" role="tablist">
        {([['people', 'Registrations'], ['door', 'Check-in'], ...(manage ? [['details', 'Details']] : [])] as [Tab, string][]).map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={`dash-tab${tab === k ? ' on' : ''}`} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {tab === 'people' && <People ev={e} manage={manage} onChange={load} />}
      {tab === 'door' && <Door ev={e} onChange={load} />}
      {tab === 'details' && opts && <Details ev={e} opts={opts} onSaved={(t) => { setMsg({ type: 'notice', text: t }); load(); }} />}
    </>
  );
}

function People({ ev, manage, onChange }: { ev: Ev; manage: boolean; onChange: () => void }) {
  const [rows, setRows] = useState<Reg[] | null>(null);
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const [msg, setMsg] = useState<{ type: 'error' | 'notice'; text: string } | null>(null);
  const load = useCallback(() => api<Reg[]>(`/api/v1/events/${ev.id}/registrations${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`).then(setRows).catch(() => setRows([])), [ev.id, q]);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);
  const act = async (r: Reg, path: string, body?: unknown, ok?: string) => {
    setMsg(null);
    try { const out = await api<{ to?: string }>(`/api/v1/event-registrations/${r.id}/${path}`, { method: 'POST', body: body ?? {} }); setMsg({ type: 'notice', text: ok ?? (out.to ? `Ticket emailed to ${out.to}.` : 'Done.') }); load(); onChange(); }
    catch (x) { setMsg({ type: 'error', text: x instanceof ApiError ? x.message : 'Failed' }); }
  };
  return (
    <div className="card" style={{ padding: 0 }}>
      <div className="row ev-bar">
        <input className="input" placeholder="Search name, mobile or email" aria-label="Search registrations" value={q} onChange={(x) => setQ(x.target.value)} />
        {ev.status !== 'cancelled' && <button className="btn sm" onClick={() => setAdding(true)}>+ Add person</button>}
      </div>
      {msg && <div className={msg.type} style={{ margin: '0 12px 10px' }}>{msg.text}</div>}
      {!rows ? <div className="muted" style={{ padding: 14 }}>Loading…</div> : !rows.length ? <div className="empty" style={{ padding: 14 }}>No registrations yet.</div> : (
        <div className="table-wrap">
          <table className="table" data-cards>
            <thead><tr><th>Person</th><th>Status</th><th>Paid</th><th>Came</th><th></th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td data-label="Person">{r.leadId ? <Link href={`/app/leads/${r.leadId}`}><b>{r.name}</b></Link> : <b>{r.name}</b>}<div className="small muted">{[r.mobile, r.email].filter(Boolean).join(' · ')}{r.source === 'staff' ? ' · added by staff' : ''}</div></td>
                  <td data-label="Status">{r.status === 'confirmed' ? <span className="badge ok">Confirmed</span> : r.status === 'pending' ? <span className="badge warn">Payment due</span> : <span className="badge bad">Cancelled</span>}</td>
                  <td data-label="Paid">{r.paidAt ? `${rupees(r.amountPaise)} · ${r.paymentMode ?? ''}` : r.amountPaise && r.status !== 'cancelled' ? '—' : 'Free'}</td>
                  <td data-label="Came">{r.checkedInAt ? <span className="badge ok">{istWhen(r.checkedInAt).split(', ').slice(-1)[0]}</span> : '—'}</td>
                  <td className="row end ev-actions">
                    {r.status === 'confirmed' && !r.checkedInAt && <button className="btn sm" onClick={() => act(r, 'check-in', {}, `${r.name} checked in.`)}>Check in</button>}
                    {manage && r.status === 'pending' && <button className="btn outline sm" onClick={async () => { if (await askConfirm(`Mark ${r.name}'s ${rupees(ev.pricePaise)} as paid in cash or UPI?`)) act(r, 'mark-paid', { paymentMode: 'cash' }, 'Marked paid; the ticket was emailed.'); }}>Mark paid</button>}
                    {r.email && r.status !== 'cancelled' && <button className="btn ghost sm" onClick={() => act(r, 'resend')}>Resend ticket</button>}
                    {manage && r.status !== 'cancelled' && <button className="btn ghost sm" onClick={async () => { if (await askConfirm(`Cancel ${r.name}'s registration?${r.paidAt ? ' They paid; refund it in Razorpay or by hand.' : ''}`)) act(r, 'cancel', {}, 'Registration cancelled.'); }}>Cancel</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {adding && <AddPerson ev={ev} onClose={() => setAdding(false)} onDone={() => { setAdding(false); load(); onChange(); }} />}
    </div>
  );
}

function AddPerson({ ev, onClose, onDone }: { ev: Ev; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ name: '', mobile: '', email: '', paid: ev.pricePaise ? String(ev.pricePaise / 100) : '0', mode: 'cash' });
  const [err, setErr] = useState('');
  const go = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('');
    const paid = Math.round(Number(f.paid || 0) * 100);
    try { await api(`/api/v1/events/${ev.id}/registrations`, { method: 'POST', body: { name: f.name, mobile: f.mobile, email: f.email || null, ...(paid ? { paidPaise: paid, paymentMode: f.mode } : {}) } }); onDone(); }
    catch (x) { setErr(x instanceof ApiError ? x.message : 'Failed'); }
  };
  return (
    <div className="modal-bg" onClick={onClose}>
      <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={go}>
        <h2>Add a person</h2>
        <p className="small muted">For a walk-in or a phone booking. They are confirmed at once and become a lead; with an email, the ticket is sent.</p>
        {err && <div className="error">{err}</div>}
        <div className="field"><label htmlFor="ap-n">Name</label><input id="ap-n" className="input" required minLength={2} maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
        <div className="form-two">
          <div className="field"><label htmlFor="ap-m">Mobile</label><input id="ap-m" className="input" required inputMode="tel" minLength={8} maxLength={20} value={f.mobile} onChange={(e) => setF({ ...f, mobile: e.target.value })} /></div>
          <div className="field"><label htmlFor="ap-e">Email (optional)</label><input id="ap-e" className="input" type="email" maxLength={160} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></div>
        </div>
        <div className="form-two">
          <div className="field"><label htmlFor="ap-p">Collected now (₹)</label><input id="ap-p" className="input" type="number" min={0} step={1} value={f.paid} onChange={(e) => setF({ ...f, paid: e.target.value })} /></div>
          <div className="field"><label htmlFor="ap-mode">How</label><select id="ap-mode" className="input" value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })}><option value="cash">Cash</option><option value="upi">UPI</option><option value="other">Other</option></select></div>
        </div>
        <div className="row end"><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn">Add</button></div>
      </form>
    </div>
  );
}

type Detector = { detect: (src: HTMLVideoElement) => Promise<{ rawValue: string }[]> };

/** Door check-in: scan the QR on a ticket with this device's camera, or type the link or code. */
function Door({ ev, onChange }: { ev: Ev; onChange: () => void }) {
  const [code, setCode] = useState('');
  const [last, setLast] = useState<{ ok: boolean; text: string } | null>(null);
  const [scanning, setScanning] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const busy = useRef(false);
  const canScan = typeof window !== 'undefined' && 'BarcodeDetector' in window;
  const send = useCallback(async (c: string) => {
    if (busy.current || c.trim().length < 10) return;
    busy.current = true;
    try {
      const r = await api<{ name: string; already: boolean }>(`/api/v1/events/${ev.id}/check-in`, { method: 'POST', body: { code: c.trim() } });
      setLast({ ok: true, text: r.already ? `${r.name} was already checked in.` : `✓ ${r.name} checked in.` }); setCode(''); onChange();
    } catch (x) { setLast({ ok: false, text: x instanceof ApiError ? x.message : 'Failed' }); }
    setTimeout(() => { busy.current = false; }, 1500);
  }, [ev.id, onChange]);
  useEffect(() => {
    if (!scanning) return;
    let stream: MediaStream | null = null, timer: ReturnType<typeof setInterval> | null = null, stop = false;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (stop || !video.current) return;
        video.current.srcObject = stream; await video.current.play();
        const det = new (window as unknown as { BarcodeDetector: new (o: { formats: string[] }) => Detector }).BarcodeDetector({ formats: ['qr_code'] });
        timer = setInterval(async () => { if (!video.current || busy.current) return; const found = await det.detect(video.current).catch(() => []); if (found[0]?.rawValue) send(found[0].rawValue); }, 400);
      } catch { setLast({ ok: false, text: 'The camera could not be opened. Type the code instead.' }); setScanning(false); }
    })();
    return () => { stop = true; if (timer) clearInterval(timer); stream?.getTracks().forEach((t) => t.stop()); };
  }, [scanning, send]);
  return (
    <div className="card">
      <p className="small muted" style={{ marginTop: 0 }}>{ev.checkedIn} of {ev.confirmed} confirmed people have come. Scan the QR code on a ticket, or type the ticket link. People without a ticket can be checked in from Registrations.</p>
      {last && <div className={last.ok ? 'notice' : 'error'} role="status">{last.text}</div>}
      {canScan && <button className="btn outline" onClick={() => setScanning(!scanning)}>{scanning ? 'Stop camera' : 'Scan with camera'}</button>}
      {scanning && <video ref={video} className="ev-camera" muted playsInline />}
      <form className="row" style={{ marginTop: 12 }} onSubmit={(x) => { x.preventDefault(); send(code); }}>
        <input className="input" aria-label="Ticket link or code" placeholder="Ticket link" value={code} onChange={(x) => setCode(x.target.value)} />
        <button className="btn" disabled={code.trim().length < 10}>Check in</button>
      </form>
    </div>
  );
}

function Details({ ev, opts, onSaved }: { ev: Ev; opts: Options; onSaved: (t: string) => void }) {
  const [f, setF] = useState({
    title: ev.title, slug: ev.slug, kind: ev.kind, mode: ev.mode, description: ev.description ?? '', venue: ev.venue ?? '', joinUrl: ev.joinUrl ?? '',
    startsAt: toIstInput(new Date(ev.startsAt)), endsAt: ev.endsAt ? toIstInput(new Date(ev.endsAt)) : '', closesAt: ev.closesAt ? toIstInput(new Date(ev.closesAt)) : '',
    capacity: ev.capacity ? String(ev.capacity) : '', price: String(ev.pricePaise / 100), brandColor: ev.brandColor, remindAttendees: ev.remindAttendees, recordingPackageId: ev.recordingPackageId ?? '', recordingReview: ev.recordingReview,
  });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try {
      await api(`/api/v1/events/${ev.id}`, { method: 'PATCH', body: {
        title: f.title, slug: f.slug, kind: f.kind, mode: f.mode, description: f.description || null, venue: f.venue || null, joinUrl: f.joinUrl || '',
        startsAt: fromIstInput(f.startsAt).toISOString(), endsAt: f.endsAt ? fromIstInput(f.endsAt).toISOString() : null, closesAt: f.closesAt ? fromIstInput(f.closesAt).toISOString() : null,
        capacity: f.capacity ? Number(f.capacity) : null, pricePaise: Math.round(Number(f.price || 0) * 100), brandColor: f.brandColor, remindAttendees: f.remindAttendees, recordingPackageId: f.mode === 'online' ? f.recordingPackageId || null : null, recordingReview: f.recordingReview,
      } });
      onSaved('Details saved.');
    } catch (x) { setErr(x instanceof ApiError ? x.message : 'Failed'); }
    setBusy(false);
  };
  const locked = ev.status === 'cancelled';
  return (
    <form className="card" onSubmit={save}>
      {err && <div className="error">{err}</div>}
      <div className="form-two">
        <div className="field"><label htmlFor="ed-t">Title</label><input id="ed-t" className="input" required minLength={3} maxLength={140} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></div>
        <div className="field"><label htmlFor="ed-s">Page address</label><input id="ed-s" className="input" maxLength={60} value={f.slug} onChange={(e) => setF({ ...f, slug: e.target.value })} /></div>
      </div>
      <div className="form-two">
        <div className="field"><label htmlFor="ed-k">Type</label><select id="ed-k" className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{opts.kinds.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></div>
        <div className="field"><label htmlFor="ed-m">Where</label><select id="ed-m" className="input" value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })}>{opts.modes.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></div>
      </div>
      {f.mode === 'online'
        ? <div className="field"><label htmlFor="ed-j">Join link (Zoom, Meet …)</label><input id="ed-j" className="input" type="url" maxLength={500} placeholder="https://zoom.us/j/…" value={f.joinUrl} onChange={(e) => setF({ ...f, joinUrl: e.target.value })} /><span className="small muted">Shown only on confirmed tickets and in reminders, never on the public page.</span></div>
        : <div className="field"><label htmlFor="ed-v">Venue</label><input id="ed-v" className="input" maxLength={300} value={f.venue} onChange={(e) => setF({ ...f, venue: e.target.value })} /></div>}
      {f.mode === 'online' && !!opts.courses.length && <RecordingChoice courses={opts.courses} connected={opts.zoomConnected} course={f.recordingPackageId} review={f.recordingReview} onChange={(recordingPackageId, recordingReview) => setF({ ...f, recordingPackageId, recordingReview })} />}
      <div className="field"><label htmlFor="ed-d">Description (shown on the registration page)</label><textarea id="ed-d" className="input" rows={6} maxLength={5000} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></div>
      <div className="form-two">
        <div className="field"><label htmlFor="ed-st">Starts (India time)</label><input id="ed-st" className="input" type="datetime-local" required value={f.startsAt} onChange={(e) => setF({ ...f, startsAt: e.target.value })} /></div>
        <div className="field"><label htmlFor="ed-en">Ends (India time)</label><input id="ed-en" className="input" type="datetime-local" value={f.endsAt} onChange={(e) => setF({ ...f, endsAt: e.target.value })} /></div>
      </div>
      <div className="form-two">
        <div className="field"><label htmlFor="ed-cl">Registration closes (optional)</label><input id="ed-cl" className="input" type="datetime-local" value={f.closesAt} onChange={(e) => setF({ ...f, closesAt: e.target.value })} /></div>
        <div className="field"><label htmlFor="ed-c">Seats (empty = no limit)</label><input id="ed-c" className="input" type="number" min={1} max={100000} value={f.capacity} onChange={(e) => setF({ ...f, capacity: e.target.value })} /></div>
      </div>
      <div className="form-two">
        <div className="field"><label htmlFor="ed-p">Ticket price (₹, 0 = free)</label><input id="ed-p" className="input" type="number" min={0} max={100000} step={1} value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} />{Number(f.price) > 0 && !opts.gatewayConnected && <span className="small ev-warn">Connect Razorpay (Integrations → Razorpay) to take payments.</span>}</div>
        <div className="field"><label htmlFor="ed-b">Page colour</label><input id="ed-b" className="input" type="color" value={f.brandColor} onChange={(e) => setF({ ...f, brandColor: e.target.value })} /></div>
      </div>
      <label className="row small" style={{ flexWrap: 'nowrap', alignItems: 'flex-start' }}><input type="checkbox" checked={f.remindAttendees} onChange={(e) => setF({ ...f, remindAttendees: e.target.checked })} /> Email confirmed people a reminder a day before and an hour before</label>
      <div className="row" style={{ marginTop: 12 }}><button className="btn" disabled={busy || locked}>{busy ? 'Saving…' : 'Save'}</button></div>
    </form>
  );
}
