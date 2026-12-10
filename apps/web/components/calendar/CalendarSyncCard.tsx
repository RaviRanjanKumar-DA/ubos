'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { askConfirm } from '@/components/Dialogs';

interface Account { id: string; provider: 'gcal' | 'mscal'; email: string; status: string; pushTasks: boolean; lastSyncAt: string | null; lastError: string | null; pushed: number; pulled: number }
interface Data { providers: { gcal: boolean; mscal: boolean }; accounts: Account[] }

const NAMES = { gcal: 'Google Calendar', mscal: 'Outlook calendar' };
const RESULT: Record<string, { type: 'error' | 'notice'; text: string }> = {
  CALENDAR_OK: { type: 'notice', text: 'Your calendar is connected. Your meetings and calls now go to it, and changes made there come back here.' },
  CANCELLED: { type: 'error', text: 'The connection was cancelled.' },
  STATE_INVALID: { type: 'error', text: 'That connection link has expired. Please start again.' },
  FAILED: { type: 'error', text: 'The connection did not complete. Please try again.' },
};
const when = (d: string) => new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });

/** Connect your own Google or Outlook calendar (two-way sync of meetings and calls). */
export function CalendarSyncCard({ onSynced }: { onSynced: () => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [msg, setMsg] = useState<{ type: 'error' | 'notice'; text: string } | null>(null);
  const [busy, setBusy] = useState('');
  const load = useCallback(() => { api<Data>('/api/v1/calendar-sync').then(setData).catch(() => setData(null)); }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get('result');
    if (code) { setMsg(RESULT[code] ?? RESULT.FAILED); window.history.replaceState(null, '', window.location.pathname); }
  }, []);

  async function run(key: string, fn: () => Promise<unknown>, ok?: string) {
    setBusy(key); setMsg(null);
    try { await fn(); if (ok) setMsg({ type: 'notice', text: ok }); load(); onSynced(); }
    catch (e) { setMsg({ type: 'error', text: e instanceof ApiError ? e.message : 'Failed' }); }
    finally { setBusy(''); }
  }
  const start = (p: 'gcal' | 'mscal') => run(p, async () => { const r = await api<{ url: string }>(`/api/v1/calendar-sync/${p}/start`, { method: 'POST', body: {} }); window.location.href = r.url; });

  if (!data) return null;
  const connected = new Set(data.accounts.map((a) => a.provider));
  const offer = (['gcal', 'mscal'] as const).filter((p) => data.providers[p] && !connected.has(p));
  if (!data.accounts.length && !offer.length) return null;
  return (
    <div className="card">
      <h2>Your calendar</h2>
      {msg && <div className={msg.type}>{msg.text}</div>}
      {data.accounts.map((a) => (
        <div key={a.id} className="calsync-row">
          <div>
            <b>{NAMES[a.provider]}</b> <span className="small muted">{a.email}</span>
            <div className="small muted">
              {a.status === 'error' ? <span style={{ color: 'var(--bad)' }}>Needs reconnecting{a.lastError ? `: ${a.lastError}` : ''}</span> : a.lastSyncAt ? `Synced ${when(a.lastSyncAt)}` : 'Not synced yet'}
              {a.status !== 'error' && a.lastError && <span style={{ color: 'var(--bad)' }}> · {a.lastError}</span>}
            </div>
            <label className="small row" style={{ gap: 6, marginTop: 4 }}>
              <input type="checkbox" checked={a.pushTasks} onChange={(e) => run(`p${a.id}`, () => api(`/api/v1/calendar-sync/${a.id}`, { method: 'PATCH', body: { pushTasks: e.target.checked } }))} />
              Also send plain to-do tasks (meetings and calls always go)
            </label>
          </div>
          <div className="row" style={{ gap: 6 }}>
            {a.status === 'error'
              ? <button className="btn sm" disabled={!!busy} onClick={() => start(a.provider)}>Reconnect</button>
              : <button className="btn sm outline" disabled={!!busy} onClick={() => run(`s${a.id}`, () => api(`/api/v1/calendar-sync/${a.id}/sync`, { method: 'POST', body: {} }), 'Synced.')}>{busy === `s${a.id}` ? 'Syncing…' : 'Sync now'}</button>}
            <button className="btn sm outline" disabled={!!busy} onClick={async () => {
              if (await askConfirm(`Disconnect ${NAMES[a.provider]}? UBOS takes its meetings and calls out of that calendar. Your tasks in UBOS stay.`, 'Disconnect'))
                run(`d${a.id}`, () => api(`/api/v1/calendar-sync/${a.id}/disconnect`, { method: 'POST', body: {} }), 'Calendar disconnected.');
            }}>Disconnect</button>
          </div>
        </div>
      ))}
      {offer.length > 0 && (
        <>
          <p className="small muted" style={{ marginTop: data.accounts.length ? 10 : 0 }}>Send your meetings and calls to your own calendar. Moving or deleting them there updates UBOS, and your other busy times block your booking links.</p>
          <div className="row" style={{ gap: 6 }}>{offer.map((p) => <button key={p} className="btn sm" disabled={!!busy} onClick={() => start(p)}>Connect {NAMES[p]}</button>)}</div>
        </>
      )}
    </div>
  );
}
