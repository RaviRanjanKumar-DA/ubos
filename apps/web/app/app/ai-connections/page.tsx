'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useShell } from '@/components/AppShell';

interface Conn { id: string; client: string; user?: string; scopes: { value: string; label: string }[]; createdAt: string; lastUsedAt: string | null; calls: number }
interface Data { enabled: boolean; allowWrite: boolean; url: string; connections: Conn[] }
const when = (d: string | null) => (d ? new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');

/** AI assistants (6.8): connect Claude, ChatGPT or another MCP client to UBOS; see and end connections. */
export default function AiConnectionsPage() {
  const { can } = useShell();
  const admin = can('integrations.manage');
  const [mine, setMine] = useState<Data | null>(null);
  const [all, setAll] = useState<Data | null>(null);
  const [msg, setMsg] = useState<{ kind: 'notice' | 'error'; text: string } | null>(null);
  const load = useCallback(() => {
    api<Data>('/api/v1/ai-connections/me', { noWorkspace: true }).then(setMine).catch((e) => setMsg({ kind: 'error', text: e instanceof ApiError ? e.message : 'Failed' }));
    if (admin) api<Data>('/api/v1/ai-connections', { noWorkspace: true }).then(setAll).catch(() => setAll(null));
  }, [admin]);
  useEffect(() => { load(); }, [load]);
  const save = async (b: object) => {
    try { const r = await api<{ ended: number }>('/api/v1/ai-connections/settings', { method: 'PUT', body: b, noWorkspace: true }); setMsg({ kind: 'notice', text: r.ended ? `Saved. ${r.ended} connection(s) were ended.` : 'Saved.' }); load(); }
    catch (e) { setMsg({ kind: 'error', text: e instanceof ApiError ? e.message : 'Failed' }); }
  };
  const end = async (path: string) => { if (!window.confirm('End this connection? The assistant will have to be approved again.')) return; await api(path, { method: 'DELETE', noWorkspace: true }).catch(() => undefined); load(); };
  const d = mine;
  return (
    <>
      <div className="page-head"><div><h1>AI assistants</h1><p className="small muted page-note">Use UBOS from Claude, ChatGPT or any MCP app: ask about your leads, tasks and tickets, or add notes and follow-ups, with your own permissions.</p></div></div>
      {msg && <div className={msg.kind}>{msg.text}</div>}
      {d && !d.enabled && <div className="notice">AI assistants are switched off for your organization.{admin ? ' Switch them on below.' : ' Ask your administrator to switch them on.'}</div>}
      {d && (
        <div className="card">
          <h2 className="form-head">Connect an assistant</h2>
          <p className="small">UBOS address for your assistant:</p>
          <p><code className="chat-code">{d.url}</code> <button type="button" className="link-btn small" onClick={() => navigator.clipboard.writeText(d.url)}>Copy</button></p>
          <ul className="small ai-steps">
            <li><b>Claude</b> (claude.ai or the desktop app): Settings → Connectors → Add custom connector → paste the address → Connect, then approve in UBOS.</li>
            <li><b>ChatGPT</b>: Settings → Apps &amp; Connectors → Advanced → Developer mode → Create → paste the address (authentication OAuth) → approve in UBOS.</li>
            <li>Other MCP apps: add a remote (Streamable HTTP) server with this address; sign-in is OAuth.</li>
          </ul>
          <p className="small muted">The assistant gets your permissions and nothing more. Texts in leads and tickets are treated as data. Every change it makes is in the audit log as yours, marked “via AI assistant”.</p>
        </div>
      )}
      {d && (
        <div className="card">
          <h2 className="form-head">My connections</h2>
          {!d.connections.length ? <p className="small muted">None yet.</p> : <ConnTable rows={d.connections} onEnd={(id) => end(`/api/v1/ai-connections/me/${id}`)} />}
        </div>
      )}
      {admin && all && (
        <div className="card">
          <h2 className="form-head">Organization</h2>
          <label className="row"><input type="checkbox" checked={all.enabled} onChange={(e) => save({ mcpEnabled: e.target.checked })} /> <span>Allow AI assistants to connect to UBOS (switching off ends every connection)</span></label>
          <label className="row"><input type="checkbox" checked={all.allowWrite} disabled={!all.enabled} onChange={(e) => save({ mcpAllowWrite: e.target.checked })} /> <span>Let them add and change data (otherwise read only)</span></label>
          <h3 className="small">All connections</h3>
          {!all.connections.length ? <p className="small muted">None.</p> : <ConnTable rows={all.connections} showUser onEnd={(id) => end(`/api/v1/ai-connections/${id}`)} />}
        </div>
      )}
    </>
  );
}

function ConnTable({ rows, showUser, onEnd }: { rows: Conn[]; showUser?: boolean; onEnd: (id: string) => void }) {
  return (
    <table className="table">
      <thead><tr><th>Assistant</th>{showUser && <th>Person</th>}<th>Access</th><th>Connected</th><th>Last used</th><th>Calls</th><th /></tr></thead>
      <tbody>{rows.map((c) => (
        <tr key={c.id}><td>{c.client}</td>{showUser && <td>{c.user}</td>}<td className="small">{c.scopes.some((s) => s.value === 'ubos.write') ? 'Read and change' : 'Read only'}</td><td className="small">{when(c.createdAt)}</td><td className="small">{when(c.lastUsedAt)}</td><td>{c.calls}</td><td><button type="button" className="link-btn small" onClick={() => onEnd(c.id)}>End</button></td></tr>
      ))}</tbody>
    </table>
  );
}
