'use client';

import { useState } from 'react';
import { api, ApiError } from '@/lib/api';

/** Makes a lead from a chat that has none (Messenger, Instagram, website). */
export function MakeLead({ id, name, onClose, onDone }: { id: string; name: string; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ name: / contact$|^\+/.test(name) ? '' : name, mobile: '', email: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { await api(`/api/v1/conversations/${id}/lead`, { method: 'POST', body: f }); onDone(); }
    catch (x) { setErr(x instanceof ApiError ? x.message : 'Failed'); setBusy(false); }
  };
  return (
    <div className="modal-bg" onClick={onClose}>
      <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={save}>
        <h2>Create a lead from this chat</h2>
        {err && <div className="error">{err}</div>}
        <div className="field"><label htmlFor="ml-name">Name</label><input id="ml-name" className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required minLength={2} maxLength={120} /></div>
        <div className="field"><label htmlFor="ml-mobile">Mobile</label><input id="ml-mobile" className="input" inputMode="tel" value={f.mobile} onChange={(e) => setF({ ...f, mobile: e.target.value })} maxLength={20} placeholder="Ask the customer for it in the chat" /></div>
        <div className="field"><label htmlFor="ml-email">Email (optional)</label><input id="ml-email" className="input" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} maxLength={160} /></div>
        <div className="row end"><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Create lead'}</button></div>
      </form>
    </div>
  );
}
