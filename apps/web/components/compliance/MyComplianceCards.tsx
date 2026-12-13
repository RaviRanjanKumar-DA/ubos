'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';

interface Policy { id: string; title: string; body: string; version: number; publishedAt: string; requireAck: boolean; acknowledgedAt: string | null }
const CATEGORIES: Record<string, string> = {
  phishing: 'Phishing or fake message', account: 'Account misuse or stolen password', malware: 'Malware or ransomware', data_leak: 'Data leak or sent to the wrong person',
  lost_device: 'Lost or stolen phone / laptop', unauthorised_access: 'Someone got access they should not have', website: 'Website hacked or down', other: 'Something else',
};

/** My Security → company policies to read and confirm (each new version asks again). */
export function MyPoliciesCard() {
  const [list, setList] = useState<Policy[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => api<Policy[]>('/api/v1/me/policies', { noWorkspace: true }).then(setList).catch(() => setList(null)), []);
  useEffect(() => { load(); }, [load]);
  if (!list?.length) return null;
  const pending = list.filter((p) => p.requireAck && !p.acknowledgedAt).length;
  const ack = async (p: Policy) => {
    setErr('');
    try { await api(`/api/v1/me/policies/${p.id}/acknowledge`, { method: 'POST', body: { version: p.version }, noWorkspace: true }); setOpen(null); load(); } catch (e) { setErr(e instanceof ApiError ? e.message : 'Failed'); load(); }
  };
  return (
    <div className="card" id="policies" style={{ marginTop: 14 }}>
      <h2>Company policies</h2>
      <p className="small muted">{pending ? `${pending} policy(s) to read and confirm.` : 'You have read every current policy.'}</p>
      {err && <div className="error">{err}</div>}
      <ul className="sc-list">
        {list.map((p) => (
          <li key={p.id} className="sc-item" style={{ flexWrap: 'wrap' }}>
            <span className={`badge ${!p.requireAck ? 'grey' : p.acknowledgedAt ? 'ok' : 'warn'}`}>{!p.requireAck ? 'Info' : p.acknowledgedAt ? 'Read' : 'To read'}</span>
            <div className="sc-text"><b>{p.title}</b><span className="small muted">Version {p.version}{p.acknowledgedAt ? `, confirmed ${new Date(p.acknowledgedAt).toLocaleDateString('en-IN')}` : ''}</span></div>
            <button type="button" className="btn outline sm" onClick={() => setOpen(open === p.id ? null : p.id)}>{open === p.id ? 'Close' : 'Read'}</button>
            {open === p.id && (
              <div style={{ flexBasis: '100%' }}>
                <div className="cp-body">{p.body}</div>
                {p.requireAck && !p.acknowledgedAt && <button type="button" className="btn sm" style={{ marginTop: 8 }} onClick={() => ack(p)}>I have read and will follow this policy</button>}
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** My Security → report a security concern (ISO 27001 A.6.8). Goes straight to the people who handle incidents. */
export function ReportConcernCard() {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ title: '', description: '', category: 'phishing', detectedAt: '' });
  const [msg, setMsg] = useState<{ kind: 'notice' | 'error'; text: string } | null>(null);
  const send = async () => {
    setMsg(null);
    try {
      const r = await api<{ number: number }>('/api/v1/me/security-concerns', { method: 'POST', body: { title: f.title, description: f.description, category: f.category, ...(f.detectedAt ? { detectedAt: new Date(`${f.detectedAt}:00+05:30`).toISOString() } : {}) }, noWorkspace: true });
      setMsg({ kind: 'notice', text: `Thank you. Reported as #${r.number}; the security team has been told.` });
      setF({ title: '', description: '', category: 'phishing', detectedAt: '' }); setOpen(false);
    } catch (e) { setMsg({ kind: 'error', text: e instanceof ApiError ? e.message : 'Failed' }); }
  };
  return (
    <div className="card" style={{ marginTop: 14 }}>
      <h2>Report a security concern</h2>
      <p className="small muted">Saw a suspicious mail, lost a phone, sent data to the wrong person? Tell us at once, even if you are not sure. Some incidents must be reported to the government within 6 hours.</p>
      {msg && <div className={msg.kind}>{msg.text}</div>}
      {!open ? <button type="button" className="btn outline sm" onClick={() => setOpen(true)}>Report something</button> : (
        <>
          <div className="field"><label htmlFor="rc-c">What kind</label><select id="rc-c" className="input" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{Object.entries(CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          <div className="field"><label htmlFor="rc-t">In a few words</label><input id="rc-t" className="input" maxLength={160} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></div>
          <div className="field"><label htmlFor="rc-d">What happened</label><textarea id="rc-d" className="input" rows={4} maxLength={5000} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></div>
          <div className="field"><label htmlFor="rc-w">When did you notice it (if not just now)</label><input id="rc-w" className="input" type="datetime-local" value={f.detectedAt} onChange={(e) => setF({ ...f, detectedAt: e.target.value })} /></div>
          <div className="row"><button type="button" className="btn sm" disabled={f.title.trim().length < 5 || f.description.trim().length < 10} onClick={send}>Send report</button><button type="button" className="btn ghost sm" onClick={() => setOpen(false)}>Cancel</button></div>
        </>
      )}
    </div>
  );
}
