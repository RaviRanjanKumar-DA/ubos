'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useShell } from '@/components/AppShell';

interface Conn { id: string; client: string; user?: string; createdAt: string; lastUsedAt: string | null; calls: number }
interface Mine { enabled: boolean; address: string; connections: Conn[] }
interface All { enabled: boolean; connections: Conn[] }
const when = (d: string | null) => (d ? new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');

/** Browser extension (6.10): install it, connect it to UBOS, see and end connected browsers. */
export default function ExtensionPage() {
  const { can } = useShell();
  const admin = can('integrations.manage');
  const [mine, setMine] = useState<Mine | null>(null);
  const [all, setAll] = useState<All | null>(null);
  const [msg, setMsg] = useState<{ kind: 'notice' | 'error'; text: string } | null>(null);
  const load = useCallback(() => {
    api<Mine>('/api/v1/extension/me', { noWorkspace: true }).then(setMine).catch((e) => setMsg({ kind: 'error', text: e instanceof ApiError ? e.message : 'Failed' }));
    if (admin) api<All>('/api/v1/extension', { noWorkspace: true }).then(setAll).catch(() => setAll(null));
  }, [admin]);
  useEffect(() => { load(); }, [load]);
  const save = async (enabled: boolean) => {
    try { const r = await api<{ ended: number }>('/api/v1/extension/settings', { method: 'PUT', body: { extensionEnabled: enabled }, noWorkspace: true }); setMsg({ kind: 'notice', text: r.ended ? `Saved. ${r.ended} browser(s) were signed out.` : 'Saved.' }); load(); }
    catch (e) { setMsg({ kind: 'error', text: e instanceof ApiError ? e.message : 'Failed' }); }
  };
  const end = async (path: string) => { if (!window.confirm('Sign out this browser? It will have to connect again.')) return; await api(path, { method: 'DELETE', noWorkspace: true }).catch(() => undefined); load(); };
  return (
    <>
      <div className="page-head"><div><h1>Browser extension</h1><p className="small muted page-note">Save a lead from LinkedIn, Gmail or WhatsApp Web in one click, and see the UBOS record of the person you are talking to, right beside the page.</p></div></div>
      {msg && <div className={msg.kind}>{msg.text}</div>}
      {mine && !mine.enabled && <div className="notice">The browser extension is switched off for your organization.{admin ? ' Switch it on below.' : ' Ask your administrator to switch it on.'}</div>}
      {mine && (
        <div className="card">
          <h2 className="form-head">Install and connect</h2>
          <ol className="small ai-steps">
            <li><a href="/downloads/ubos-extension.zip" download>Download the extension</a> and unzip it.</li>
            <li>Chrome or Edge: open <code>chrome://extensions</code>, switch on <b>Developer mode</b>, click <b>Load unpacked</b> and choose the unzipped folder. Pin “UBOS” to the toolbar.</li>
            <li>Click the UBOS icon to open the side panel, paste the connection address below and click <b>Connect</b>. Approve in the UBOS window that opens.</li>
          </ol>
          <p className="small">Connection address:</p>
          <p><code className="chat-code">{mine.address}</code> <button type="button" className="link-btn small" onClick={() => navigator.clipboard.writeText(mine.address)}>Copy</button></p>
          <p className="small muted">The extension reads a page only when its side panel is open on LinkedIn, Gmail or WhatsApp Web, and only to find the person’s name, email or mobile. It uses your UBOS permissions and nothing more; every lead or note it saves is in the audit log as yours, marked “via browser extension”.</p>
        </div>
      )}
      {mine && (
        <div className="card">
          <h2 className="form-head">My browsers</h2>
          {!mine.connections.length ? <p className="small muted">None yet.</p> : <ConnTable rows={mine.connections} onEnd={(id) => end(`/api/v1/extension/me/${id}`)} />}
        </div>
      )}
      {admin && all && (
        <div className="card">
          <h2 className="form-head">Organization</h2>
          <label className="row"><input type="checkbox" checked={all.enabled} onChange={(e) => save(e.target.checked)} /> <span>Allow the UBOS browser extension (switching off signs out every browser)</span></label>
          <h3 className="small">All connected browsers</h3>
          {!all.connections.length ? <p className="small muted">None.</p> : <ConnTable rows={all.connections} showUser onEnd={(id) => end(`/api/v1/extension/${id}`)} />}
        </div>
      )}
    </>
  );
}

function ConnTable({ rows, showUser, onEnd }: { rows: Conn[]; showUser?: boolean; onEnd: (id: string) => void }) {
  return (
    <table className="table">
      <thead><tr><th>Browser</th>{showUser && <th>Person</th>}<th>Connected</th><th>Last used</th><th>Calls</th><th /></tr></thead>
      <tbody>{rows.map((c) => (
        <tr key={c.id}><td>{c.client}</td>{showUser && <td>{c.user}</td>}<td className="small">{when(c.createdAt)}</td><td className="small">{when(c.lastUsedAt)}</td><td>{c.calls}</td><td><button type="button" className="link-btn small" onClick={() => onEnd(c.id)}>Sign out</button></td></tr>
      ))}</tbody>
    </table>
  );
}
