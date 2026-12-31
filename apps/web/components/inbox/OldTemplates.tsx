'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import type { Template } from '@/lib/chats';

interface Broadcast { id: string; name: string; total: number; sent: number; skipped: number; failed: number; createdAt: string }
const VAR_HELP = 'name, mobile, city, owner, cf:<lead field>, or text:<fixed words>';

/** Templates typed in by hand, for organizations without the WhatsApp CRM. */
export function OldTemplates() {
  const [data, setData] = useState<{ canManage: boolean; templates: Template[] } | null>(null);
  const [f, setF] = useState({ name: '', language: 'en', category: 'marketing', body: '', variables: '' });
  const [msg, setMsg] = useState<{ type: 'error' | 'notice'; text: string } | null>(null);
  const load = useCallback(() => api<NonNullable<typeof data>>('/api/v1/message-templates').then(setData).catch(() => setData(null)), []);
  useEffect(() => { load(); }, [load]);
  const n = Math.max(0, ...[...f.body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1])));
  return (
    <div className={data?.canManage ? 'prod-grid' : ''}>
      <div className="card">
        <h2>Approved templates</h2>
        {msg && <div className={msg.type}>{msg.text}</div>}
        {!data?.templates.length && <p className="small muted">None yet. Templates are approved by Meta in WhatsApp Manager, then registered here.</p>}
        {data?.templates.map((t) => (
          <div key={t.id} className="run-card">
            <div className="row" style={{ justifyContent: 'space-between' }}><span><b>{t.name}</b> <span className="badge grey">{t.language} · {t.category}</span></span>
              {data.canManage && <button className="btn sm ghost" onClick={() => api(`/api/v1/message-templates/${t.id}`, { method: 'PATCH', body: { isArchived: true } }).then(load)}>Archive</button>}</div>
            <div className="small" style={{ whiteSpace: 'pre-wrap', marginTop: 4 }}>{t.body}</div>
            {t.variables.length > 0 && <div className="small muted">{t.variables.map((v, i) => `{{${i + 1}}} = ${v}`).join(' · ')}</div>}
          </div>
        ))}
      </div>
      {data?.canManage && (
        <form className="card" onSubmit={(e) => {
          e.preventDefault(); setMsg(null);
          api('/api/v1/message-templates', { method: 'POST', body: { name: f.name, language: f.language, category: f.category, body: f.body, variables: f.variables.split(',').map((x) => x.trim()).filter(Boolean) } })
            .then(() => { setF({ name: '', language: 'en', category: 'marketing', body: '', variables: '' }); setMsg({ type: 'notice', text: 'Template registered.' }); load(); })
            .catch((x) => setMsg({ type: 'error', text: x instanceof ApiError ? x.message : 'Failed' }));
        }}>
          <h2>Register a template</h2>
          <div className="field"><label>Name (exactly as approved)</label><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required placeholder="audit_followup" /></div>
          <div className="grid cols-2">
            <div className="field"><label>Language</label><input className="input" value={f.language} onChange={(e) => setF({ ...f, language: e.target.value })} required /></div>
            <div className="field"><label>Category</label><select className="input" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}><option value="marketing">Marketing</option><option value="utility">Utility</option><option value="authentication">Authentication (sign-in codes)</option></select></div>
          </div>
          <div className="field"><label>Text</label><textarea className="input" style={{ height: 90, paddingTop: 8 }} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} required placeholder="Hello {{1}}, this is {{2}}…" /></div>
          <div className="field"><label>What fills the blanks{n ? ` (${n}, comma separated)` : ''}</label><input className="input" value={f.variables} onChange={(e) => setF({ ...f, variables: e.target.value })} placeholder="name, owner" /><div className="small muted" style={{ marginTop: 4 }}>{VAR_HELP}</div></div>
          <div className="row end"><button className="btn">Register</button></div>
        </form>
      )}
    </div>
  );
}

/** Broadcasts sent from the Leads page before Bulk messages came. */
export function OldBroadcasts() {
  const [rows, setRows] = useState<Broadcast[] | null>(null);
  useEffect(() => { api<Broadcast[]>('/api/v1/broadcasts').then(setRows).catch(() => setRows([])); }, []);
  return (
    <div className="card">
      <p className="small muted" style={{ marginTop: 0 }}>To send one: on the Leads page tick the leads and choose “WhatsApp”. Customers who replied STOP are always skipped.</p>
      {!rows?.length ? <p className="small muted">No broadcasts yet.</p> : (
        <div className="table-wrap"><table className="table"><thead><tr><th>Name</th><th>When</th><th>Leads</th><th>Sent</th><th>Skipped</th><th>Failed</th></tr></thead>
          <tbody>{rows.map((b) => <tr key={b.id}><td><b>{b.name}</b></td><td className="small">{new Date(b.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })}</td><td>{b.total}</td><td>{b.sent}</td><td>{b.skipped}</td><td>{b.failed}</td></tr>)}</tbody></table></div>
      )}
    </div>
  );
}
