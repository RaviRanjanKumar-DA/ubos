'use client';

import { useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { PRIORITY } from '@/components/support/ticket-ui';

type Opt = { value: string; label: string };
export interface TicketOptions { canManage: boolean; canAssign: boolean; canWork: boolean; me: string; users: Opt[]; categories: string[] }

/** Raises a ticket. `call`: from Support calls, where the call goes on the new ticket. */
export function NewTicket({ opts, preset, call, onClose, onDone }: { opts: TicketOptions; preset: { id: string; name: string } | null; call?: { id: string; note: string | null }; onClose: () => void; onDone: (id: string) => void }) {
  const [customer, setCustomer] = useState(preset);
  const [search, setSearch] = useState('');
  const [hits, setHits] = useState<{ id: string; name: string; mobile: string | null; code: string }[]>([]);
  const [f, setF] = useState({ subject: '', description: call?.note ?? '', priority: 'normal', category: '', assigneeId: '', source: call ? 'call' : 'manual' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (customer || search.trim().length < 2) { setHits([]); return; }
    const t = setTimeout(() => api<typeof hits>(`/api/v1/customers?q=${encodeURIComponent(search)}`).then((r) => setHits(r.slice(0, 6))).catch(() => setHits([])), 250);
    return () => clearTimeout(t);
  }, [search, customer]);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); if (!customer) return;
    setBusy(true); setErr('');
    try { const r = await api<{ id: string }>('/api/v1/tickets', { method: 'POST', body: { customerId: customer.id, callId: call?.id, subject: f.subject, description: f.description || undefined, priority: f.priority, category: f.category || undefined, source: f.source, assigneeId: f.assigneeId || undefined } }); onDone(r.id); }
    catch (x) { setErr(x instanceof ApiError ? x.message : 'Failed'); setBusy(false); }
  };
  return (
    <div className="modal-bg" onClick={onClose}>
      <form className="modal modal-wide" onClick={(e) => e.stopPropagation()} onSubmit={save}>
        <h2>New ticket</h2>
        {err && <div className="error">{err}</div>}
        <div className="field">
          <label htmlFor="t-cust">Customer</label>
          {customer ? <div className="row"><b>{customer.name}</b>{!preset && <button type="button" className="link-btn small" onClick={() => setCustomer(null)}>Change</button>}</div> : <input id="t-cust" className="input" autoFocus placeholder="Name, mobile or customer ID" value={search} onChange={(e) => setSearch(e.target.value)} />}
          {hits.map((h) => <button type="button" key={h.id} className="link-btn small ticket-hit" onClick={() => setCustomer({ id: h.id, name: h.name })}>{h.name} · {h.code}{h.mobile ? ` · ${h.mobile}` : ''}</button>)}
        </div>
        <div className="field"><label htmlFor="t-sub">Subject</label><input id="t-sub" className="input" autoFocus={!!preset} required minLength={3} maxLength={160} value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} /></div>
        <div className="field"><label htmlFor="t-desc">What happened</label><textarea id="t-desc" className="input" rows={3} maxLength={5000} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></div>
        <div className="form-two">
          <div className="field"><label htmlFor="t-pri">Priority</label><select id="t-pri" className="input" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}>{Object.entries(PRIORITY).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
          <div className="field"><label htmlFor="t-cat">Category</label><input id="t-cat" className="input" list="t-cats" maxLength={60} value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} /><datalist id="t-cats">{opts.categories.map((c) => <option key={c} value={c} />)}</datalist></div>
          <div className="field"><label htmlFor="t-src">Came in by</label><select id="t-src" className="input" disabled={!!call} value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })}><option value="manual">Entered here</option><option value="call">Phone call</option><option value="whatsapp">WhatsApp</option><option value="email">Email</option><option value="walk_in">Walk-in</option></select></div>
          <div className="field"><label htmlFor="t-own">Owner</label><select id="t-own" className="input" value={f.assigneeId} onChange={(e) => setF({ ...f, assigneeId: e.target.value })}><option value="">Unassigned</option>{opts.users.filter((u) => opts.canAssign || u.value === opts.me).map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}</select></div>
        </div>
        <div className="row modal-actions"><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn" disabled={busy || !customer}>{busy ? 'Saving…' : 'Create ticket'}</button></div>
      </form>
    </div>
  );
}
