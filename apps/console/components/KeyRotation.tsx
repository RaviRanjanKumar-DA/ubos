'use client';

import { useEffect, useState } from 'react';
import { platformApi } from '@ubos/ui/api';
import { askConfirm } from '@ubos/ui/Dialogs';

interface KeyRun { id: string; keyId: string; status: string; startedAt: string; finishedAt: string | null; values: number; files: number; skipped: number; error: string | null }
interface KeyStatus { keyId: string; oldKeys: number; lookupKeySet: boolean; columns: number; pending: number; where: { column: string; count: number }[]; runs: KeyRun[] }

/** Encryption key rotation (6.9): after the server's ENCRYPTION_KEY is changed, move every stored secret and file to it. */
export function KeyRotation() {
  const [s, setS] = useState<KeyStatus | null>(null);
  const [msg, setMsg] = useState<{ type: string; text: string } | null>(null);
  const load = () => platformApi<KeyStatus>('/platform/v1/keys').then(setS).catch((e) => setMsg({ type: 'error', text: e.message }));
  useEffect(() => { load(); }, []);
  useEffect(() => { if (s?.runs[0]?.status === 'running') { const t = setTimeout(load, 2000); return () => clearTimeout(t); } return undefined; }, [s]);
  const run = async () => {
    if (!await askConfirm('Re-encrypt every stored secret and file with the current key? It runs in the background.')) return;
    try { await platformApi('/platform/v1/keys/reencrypt', { method: 'POST' }); setMsg({ type: 'notice', text: 'Started.' }); load(); } catch (e) { setMsg({ type: 'error', text: (e as Error).message }); }
  };
  return (
    <div className="card">
      <h2>Encryption key</h2>
      <p className="small muted" style={{ marginTop: -6 }}>Secrets (2FA, connector tokens, PAN, bank details) and stored files are encrypted with the server&apos;s key. To change it: put the current key in LOOKUP_HASH_KEY (first time only) and ENCRYPTION_KEYS_OLD, set a new ENCRYPTION_KEY, restart, then re-encrypt here. Remove the old key only when nothing is left on it.</p>
      {msg && <div className={msg.type}>{msg.text}</div>}
      {s && (
        <>
          <p className="small">Current key: <code>{s.keyId}</code> · old keys kept: {s.oldKeys} · lookup key {s.lookupKeySet ? 'set' : 'not set'} · values still on an old key: <b>{s.pending}</b></p>
          {s.where.length > 0 && <p className="small muted">{s.where.map((w) => `${w.column} (${w.count})`).join(', ')}</p>}
          <button type="button" className="btn" disabled={s.runs[0]?.status === 'running'} onClick={run}>Re-encrypt with the current key</button>
          {s.runs.length > 0 && (
            <table className="table" style={{ marginTop: 10 }}>
              <thead><tr><th>Started</th><th>Key</th><th>Status</th><th>Values</th><th>Files</th><th>Unreadable</th></tr></thead>
              <tbody>{s.runs.map((r) => <tr key={r.id}><td className="small">{new Date(r.startedAt).toLocaleString('en-IN')}</td><td><code>{r.keyId}</code></td><td>{r.status}{r.error ? `: ${r.error}` : ''}</td><td>{r.values}</td><td>{r.files}</td><td>{r.skipped}</td></tr>)}</tbody>
            </table>
          )}
        </>
      )}
    </div>
  );
}
