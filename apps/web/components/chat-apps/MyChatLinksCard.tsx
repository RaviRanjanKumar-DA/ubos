'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';

interface Mine { available: boolean; links: { id: string; app: string; provider: string; externalName: string | null; createdAt: string; lastUsedAt: string | null }[] }
const PROVIDER: Record<string, string> = { slack: 'Slack', teams: 'Teams' };

/** My Security → Slack & Teams: a one-time code to use /ubos with my own permissions, and my linked accounts. */
export function MyChatLinksCard() {
  const [mine, setMine] = useState<Mine | null>(null);
  const [code, setCode] = useState<{ code: string; expiresAt: string; command: string } | null>(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => api<Mine>('/api/v1/me/chat-links', { noWorkspace: true }).then(setMine).catch(() => setMine(null)), []);
  useEffect(() => { load(); }, [load]);
  if (!mine || (!mine.available && !mine.links.length)) return null;
  const getCode = async () => {
    setErr('');
    try { setCode(await api('/api/v1/me/chat-links/code', { method: 'POST', noWorkspace: true })); } catch (e) { setErr(e instanceof ApiError ? e.message : 'Failed'); }
  };
  const unlink = async (id: string) => { await api(`/api/v1/me/chat-links/${id}`, { method: 'DELETE', noWorkspace: true }).catch(() => undefined); load(); };
  return (
    <div className="card" style={{ marginTop: 14 }}>
      <h2>Slack &amp; Teams</h2>
      <p className="small muted">Look up your leads, tasks and tickets with <code>/ubos</code> in Slack or Microsoft Teams. It answers with your own UBOS permissions.</p>
      {err && <div className="error">{err}</div>}
      {mine.links.length > 0 && (
        <ul className="chat-links">
          {mine.links.map((l) => <li key={l.id}><span className="badge grey">{PROVIDER[l.provider] ?? l.provider}</span> <b>{l.app}</b>{l.externalName && <span className="muted"> as {l.externalName}</span>} <button type="button" className="link-btn small" onClick={() => unlink(l.id)}>Unlink</button></li>)}
        </ul>
      )}
      {mine.available && (code
        ? <div className="notice">Type this in Slack or Teams within 10 minutes: <code className="chat-code">{code.command}</code><br /><span className="small muted">The code works once. Do not share it.</span></div>
        : <button type="button" className="btn sm outline" onClick={getCode}>Get a link code</button>)}
    </div>
  );
}
