'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { api, ApiError } from '@/lib/api';
import { askText } from '@/components/Dialogs';

const KIND: Record<string, string> = { access: 'See their data', correction: 'Correct their data', erase: 'Erase their data', withdraw: 'Withdraw consent' };
const VIA: Record<string, string> = { email: 'Email', phone: 'Phone', in_person: 'In person', form: 'Form', portal: 'Portal' };
const day = (d: string) => new Date(d).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });

interface Req {
  id: string; kind: string; requesterName: string; requesterContact: string; via: string; details: string | null; status: string; dueAt: string; outcome: string | null;
  completedAt: string | null; createdAt: string; overdue: boolean; customer: { id: string; code: string; name: string } | null;
}
interface Settings {
  id: string | null; noticeText: string | null; noticeUrl: string | null; noticeVersion: number; noticeUpdatedAt: string | null;
  grievanceName: string | null; grievanceEmail: string | null; grievancePhone: string | null; requireFormConsent: boolean; responseDays: number;
}

/** Data protection (DPDP Act): requests from people about their data, and the privacy notice and grievance officer. */
export default function PrivacyPage() {
  const [tab, setTab] = useState<'requests' | 'settings'>('requests');
  return (
    <>
      <div className="page-head">
        <div><h1>Privacy & data requests</h1><div className="small muted">India&apos;s DPDP Act: record consent, answer people who ask about their data, and show who handles complaints.</div></div>
      </div>
      <div className="row" style={{ marginBottom: 14 }}>
        <button className={`btn sm ${tab === 'requests' ? '' : 'outline'}`} onClick={() => setTab('requests')}>Data requests</button>
        <button className={`btn sm ${tab === 'settings' ? '' : 'outline'}`} onClick={() => setTab('settings')}>Notice & grievance officer</button>
      </div>
      {tab === 'requests' ? <Requests /> : <SettingsForm />}
    </>
  );
}

function Requests() {
  const [status, setStatus] = useState('open');
  const [rows, setRows] = useState<Req[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [msg, setMsg] = useState<{ ok?: string; err?: string }>({});
  const load = useCallback(() => { api<Req[]>(`/api/v1/privacy/requests${status ? `?status=${status}` : ''}`, { noWorkspace: true }).then(setRows).catch((e) => setMsg({ err: e.message })); }, [status]);
  useEffect(() => { load(); }, [load]);

  async function close(r: Req, s: 'done' | 'rejected') {
    const outcome = await askText(s === 'done' ? 'What was done? (kept as the record of the reply)' : 'Why is it rejected? (for example: could not confirm who is asking)');
    if (!outcome) return;
    try { await api(`/api/v1/privacy/requests/${r.id}/close`, { method: 'POST', body: { status: s, outcome }, noWorkspace: true }); setMsg({ ok: 'Request closed.' }); load(); }
    catch (e) { setMsg({ err: e instanceof Error ? e.message : 'Failed' }); }
  }
  const overdue = rows?.filter((r) => r.overdue).length ?? 0;

  return (
    <div className="card" style={{ padding: 0 }}>
      <div className="camp-top" style={{ padding: '14px 16px 4px' }}>
        <div className="row">
          <select className="input" style={{ width: 'auto' }} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
            <option value="open">Open</option><option value="done">Done</option><option value="rejected">Rejected</option><option value="">All</option>
          </select>
          {overdue > 0 && <span className="badge bad">{overdue} overdue</span>}
        </div>
        <button className="btn sm" onClick={() => setAdding(true)}>+ Log a request</button>
      </div>
      <div style={{ padding: '0 16px' }}>{msg.ok && <div className="notice">{msg.ok}</div>}{msg.err && <div className="error">{msg.err}</div>}</div>
      {!rows ? <div className="muted" style={{ padding: 16 }}>Loading…</div> : !rows.length ? <div className="empty">No {status || ''} requests.</div> : (
        <div className="table-wrap"><table className="table privacy-req" data-cards>
          <thead><tr><th>Request</th><th>From</th><th>Customer</th><th>Due</th><th>Status</th><th /></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id}>
              <td data-label="Request"><b>{KIND[r.kind]}</b>{r.details && <div className="small muted">{r.details}</div>}</td>
              <td data-label="From" className="small">{r.requesterName}<div className="muted">{r.requesterContact} · {VIA[r.via]}</div></td>
              <td data-label="Customer" className="small">{r.customer ? <Link href={`/app/customers/${r.customer.id}`}>{r.customer.name} ({r.customer.code})</Link> : '—'}</td>
              <td data-label="Due" className="small">{day(r.dueAt)}{r.overdue && <div><span className="badge bad">Overdue</span></div>}</td>
              <td data-label="Status" className="small"><span className={`badge ${r.status === 'done' ? 'ok' : r.status === 'rejected' ? 'grey' : 'warn'}`}>{r.status === 'open' ? 'Open' : r.status === 'done' ? 'Done' : 'Rejected'}</span>{r.outcome && <div className="muted">{r.outcome}</div>}</td>
              <td data-label="">{r.status === 'open' && <div className="row">
                {r.customer && (r.kind === 'access' || r.kind === 'erase') && <Link className="btn sm outline" href={`/app/customers/${r.customer.id}`}>{r.kind === 'erase' ? 'Open to erase' : 'Open to download'}</Link>}
                <button className="btn sm ghost" onClick={() => close(r, 'done')}>Mark done</button>
                <button className="btn sm ghost" onClick={() => close(r, 'rejected')}>Reject</button>
              </div>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      <p className="small muted" style={{ padding: '0 16px 12px', margin: 0 }}>Check who is asking before you share or erase data. Each request gets a due date from the response time in the settings.</p>
      {adding && <NewRequest onClose={() => setAdding(false)} onSaved={() => { setAdding(false); setMsg({ ok: 'Request logged.' }); setStatus('open'); load(); }} />}
    </div>
  );
}

function NewRequest({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ kind: 'access', requesterName: '', requesterContact: '', via: 'email', details: '' });
  const [q, setQ] = useState('');
  const [found, setFound] = useState<{ id: string; code: string; name: string; mobile: string | null }[]>([]);
  const [customer, setCustomer] = useState<{ id: string; code: string; name: string } | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (q.trim().length < 3) { setFound([]); return; }
    const t = setTimeout(() => api<{ id: string; code: string; name: string; mobile: string | null }[]>(`/api/v1/customers?q=${encodeURIComponent(q.trim())}`, { noWorkspace: true }).then((r) => setFound(r.slice(0, 6))).catch(() => setFound([])), 300);
    return () => clearTimeout(t);
  }, [q]);
  async function save(e: React.FormEvent) {
    e.preventDefault(); setErr('');
    try { await api('/api/v1/privacy/requests', { method: 'POST', body: { ...f, details: f.details || undefined, customerId: customer?.id ?? null }, noWorkspace: true }); onSaved(); }
    catch (e2) { setErr(e2 instanceof ApiError ? e2.message : 'Failed'); }
  }
  return (
    <div className="modal-bg" onClick={onClose}>
      <form className="modal" style={{ maxWidth: 540 }} onClick={(e) => e.stopPropagation()} onSubmit={save}>
        <h2>Log a data request</h2>
        <div className="grid cols-2">
          <div className="field"><label>They want to</label><select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{Object.entries(KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
          <div className="field"><label>Received by</label><select className="input" value={f.via} onChange={(e) => setF({ ...f, via: e.target.value })}>{Object.entries(VIA).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
          <div className="field"><label>Their name</label><input className="input" required value={f.requesterName} onChange={(e) => setF({ ...f, requesterName: e.target.value })} /></div>
          <div className="field"><label>Mobile or email</label><input className="input" required value={f.requesterContact} onChange={(e) => setF({ ...f, requesterContact: e.target.value })} /></div>
          <div className="field" style={{ gridColumn: '1 / -1' }}>
            <label>Customer record</label>
            {customer ? <div className="row"><span className="badge">{customer.name} ({customer.code})</span><button type="button" className="btn sm ghost" onClick={() => setCustomer(null)}>Change</button></div> : (
              <><input className="input" placeholder="Search by name, mobile or code" value={q} onChange={(e) => setQ(e.target.value)} />
                {found.map((c) => <button type="button" key={c.id} className="btn sm ghost" style={{ justifyContent: 'flex-start' }} onClick={() => { setCustomer(c); setQ(''); }}>{c.name} · {c.code}{c.mobile ? ` · ${c.mobile}` : ''}</button>)}</>
            )}
          </div>
          <div className="field" style={{ gridColumn: '1 / -1' }}><label>Details</label><textarea className="input" style={{ height: 70, paddingTop: 8 }} value={f.details} onChange={(e) => setF({ ...f, details: e.target.value })} /></div>
        </div>
        {err && <div className="error">{err}</div>}
        <div className="row end"><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn">Save</button></div>
      </form>
    </div>
  );
}

function SettingsForm() {
  const [s, setS] = useState<Settings | null>(null);
  const [f, setF] = useState({ noticeText: '', noticeUrl: '', grievanceName: '', grievanceEmail: '', grievancePhone: '', requireFormConsent: true, responseDays: 30, newVersion: false });
  const [msg, setMsg] = useState<{ ok?: string; err?: string }>({});
  const load = useCallback(() => api<Settings>('/api/v1/privacy/settings', { noWorkspace: true }).then((r) => {
    setS(r);
    setF({ noticeText: r.noticeText ?? '', noticeUrl: r.noticeUrl ?? '', grievanceName: r.grievanceName ?? '', grievanceEmail: r.grievanceEmail ?? '', grievancePhone: r.grievancePhone ?? '', requireFormConsent: r.id ? r.requireFormConsent : true, responseDays: r.responseDays, newVersion: false });
  }).catch((e) => setMsg({ err: e.message })), []);
  useEffect(() => { load(); }, [load]);
  if (!s) return msg.err ? <div className="error">{msg.err}</div> : <div className="muted">Loading…</div>;
  async function save(e: React.FormEvent) {
    e.preventDefault(); setMsg({});
    try {
      await api('/api/v1/privacy/settings', { method: 'PUT', body: { ...f, noticeUrl: f.noticeUrl || null, grievancePhone: f.grievancePhone || null }, noWorkspace: true });
      setMsg({ ok: 'Saved.' }); load();
    } catch (e2) { setMsg({ err: e2 instanceof ApiError ? e2.message : 'Failed' }); }
  }
  return (
    <form className="card" onSubmit={save} style={{ maxWidth: 820 }}>
      {!s.id && <div className="notice">Not set up yet. Until you save this, web forms work as before without a consent box.</div>}
      {msg.ok && <div className="notice">{msg.ok}</div>}
      {msg.err && <div className="error">{msg.err}</div>}
      <h2>Privacy notice {s.id && <span className="badge grey">Version {s.noticeVersion}{s.noticeUpdatedAt ? ` · ${day(s.noticeUpdatedAt)}` : ''}</span>}</h2>
      <div className="field"><label>What you collect, why, and how people can ask about it</label>
        <textarea className="input" style={{ height: 180, paddingTop: 8 }} value={f.noticeText} onChange={(e) => setF({ ...f, noticeText: e.target.value })} placeholder={'We collect your name, mobile and email to answer your enquiry and, if you agree, to send offers.\nWe keep it while you are our customer and as long as the law requires.\nTo see, correct or erase your data, or withdraw consent, contact our grievance officer below.'} required />
      </div>
      <div className="grid cols-2">
        <div className="field"><label>Full notice link (optional)</label><input className="input" type="url" value={f.noticeUrl} onChange={(e) => setF({ ...f, noticeUrl: e.target.value })} placeholder="https://yoursite.com/privacy" /></div>
        <div className="field"><label>Reply to requests within (days)</label><input className="input" type="number" min={1} max={90} value={f.responseDays} onChange={(e) => setF({ ...f, responseDays: Number(e.target.value) })} /></div>
      </div>
      <label className="row small" style={{ marginBottom: 8 }}><input type="checkbox" checked={f.requireFormConsent} onChange={(e) => setF({ ...f, requireFormConsent: e.target.checked })} /> Web forms need the person to tick &ldquo;I agree&rdquo; before sending</label>
      {s.id && <label className="row small" style={{ marginBottom: 8 }}><input type="checkbox" checked={f.newVersion} onChange={(e) => setF({ ...f, newVersion: e.target.checked })} /> This is a new version of the notice (consents from now on record version {s.noticeVersion + 1})</label>}
      <h2 style={{ marginTop: 16 }}>Grievance officer</h2>
      <p className="small muted" style={{ marginTop: 0 }}>Shown with the notice so people know whom to contact about their data.</p>
      <div className="grid cols-3">
        <div className="field"><label>Name</label><input className="input" required value={f.grievanceName} onChange={(e) => setF({ ...f, grievanceName: e.target.value })} /></div>
        <div className="field"><label>Email</label><input className="input" type="email" required value={f.grievanceEmail} onChange={(e) => setF({ ...f, grievanceEmail: e.target.value })} /></div>
        <div className="field"><label>Phone (optional)</label><input className="input" value={f.grievancePhone} onChange={(e) => setF({ ...f, grievancePhone: e.target.value })} /></div>
      </div>
      <div className="row end"><button className="btn">Save</button></div>
    </form>
  );
}
