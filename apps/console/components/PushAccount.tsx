'use client';

import { useEffect, useState } from 'react';
import { ApiError, platformApi } from '@ubos/ui/api';
import { Badge, Button, Message } from '@ubos/ui/kit';
import { istDateTime } from '../lib/calling';

interface Account { configured: boolean; isActive: boolean; projectId: string | null; lastSentAt: string | null; lastError: string | null; lastErrorAt: string | null; phones: number; phonesReady: number }

/** Settings → Phone notifications: the owner's Firebase project that wakes the UBOS Android app at once. */
export function PushAccount() {
  const [a, setA] = useState<Account | null>(null);
  const [f, setF] = useState({ appConfig: '', serviceAccount: '', isActive: true });
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const show = (x: Account) => { setA(x); setF({ appConfig: '', serviceAccount: '', isActive: x.configured ? x.isActive : true }); };
  const fail = (x: unknown) => setMsg({ kind: 'error', text: x instanceof ApiError ? x.message : 'Failed' });
  useEffect(() => { platformApi<Account>('/platform/v1/push').then(show).catch(fail); }, []);

  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setMsg(null);
    try {
      show(await platformApi<Account>('/platform/v1/push', { method: 'PUT', body: { isActive: f.isActive, ...(f.appConfig.trim() ? { appConfig: f.appConfig } : {}), ...(f.serviceAccount.trim() ? { serviceAccount: f.serviceAccount } : {}) } }));
      setMsg({ kind: 'notice', text: 'Saved. Phones connect at their next sync (up to 15 minutes, or at once when the app is opened).' });
    } catch (x) { fail(x); }
    setBusy(false);
  };
  const pick = (k: 'appConfig' | 'serviceAccount') => async (e: React.ChangeEvent<HTMLInputElement>) => { const file = e.target.files?.[0]; if (file) { const text = await file.text(); setF((x) => ({ ...x, [k]: text })); } };
  const box = (k: 'appConfig' | 'serviceAccount', label: string, hint: string) => (
    <div className="field">
      <label htmlFor={`push-${k}`}>{label}</label>
      <textarea id={`push-${k}`} className="input" rows={3} spellCheck={false} autoComplete="off" maxLength={20000} required={!a!.configured} placeholder={a!.configured ? 'Saved; paste only to replace' : hint} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
      <input type="file" accept=".json,application/json" className="small mt-1" aria-label={`Choose the file: ${label}`} onChange={pick(k)} />
    </div>
  );

  return (
    <div className="card mt-4 max-w-[760px]">
      <h2>Phone notifications (your Firebase project) {a?.configured && <Badge tone={a.isActive ? 'ok' : 'grey'}>{a.isActive ? 'On' : 'Off'}</Badge>}</h2>
      <p className="small muted -mt-1">New leads, messages, mentions and “Call” clicks reach the UBOS Android app within seconds. Without this they arrive at the phone’s next sync, up to 15 minutes later. Firebase messaging is free, and Google is only told “something is new”: names, numbers and texts stay in UBOS.</p>
      {a && (
        <form onSubmit={save}>
          {box('appConfig', 'google-services.json', 'Firebase → Project settings → General → your Android app (package app.ubos.mobile)')}
          {box('serviceAccount', 'Service account key', 'Firebase → Project settings → Service accounts → Generate new private key')}
          <label className="mb-3 flex items-center gap-2"><input type="checkbox" checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} /> Send phone notifications</label>
          {a.configured && <p className="small">Project <b>{a.projectId}</b>. {a.phonesReady} of {a.phones} connected Android phones are ready. Last sent: {istDateTime(a.lastSentAt) ?? 'nothing yet'}.</p>}
          {a.lastError && <Message kind="error">Last problem ({istDateTime(a.lastErrorAt)}): {a.lastError}</Message>}
          <Button type="submit" disabled={busy}>Save</Button>
        </form>
      )}
      <Message kind={msg?.kind}>{msg?.text}</Message>
    </div>
  );
}
