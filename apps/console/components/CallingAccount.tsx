'use client';

import { useEffect, useState } from 'react';
import { ApiError, platformApi } from '@ubos/ui/api';
import { askConfirm } from '@ubos/ui/Dialogs';
import { Badge, Button, Message } from '@ubos/ui/kit';
import { istDateTime, minutesText } from '../lib/calling';

interface Account {
  configured: boolean; isActive: boolean; webhookUrl: string | null; lastEventAt: string | null; lastError: string | null; lastErrorAt: string | null;
  unroutedCount: number; lastUnroutedNumber: string | null; lastUnroutedAt: string | null;
  customers: { tenantId: string; name: string; isEnabled: boolean; monthlyMinutes: number | null; usedMinutes: number; numbers: string[] }[];
}

/** Settings → UBOS Calling: the owner's CallerDesk (partner) account that chosen customers call through. */
export function CallingAccount() {
  const [a, setA] = useState<Account | null>(null);
  const [f, setF] = useState({ authCode: '', isActive: true });
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const show = (x: Account) => { setA(x); setF({ authCode: '', isActive: x.configured ? x.isActive : true }); };
  const fail = (x: unknown) => setMsg({ kind: 'error', text: x instanceof ApiError ? x.message : 'Failed' });
  useEffect(() => { platformApi<Account>('/platform/v1/calling').then(show).catch(fail); }, []);

  const run = async (fn: () => Promise<Account>, text: string) => { setBusy(true); setMsg(null); try { show(await fn()); setMsg({ kind: 'notice', text }); } catch (x) { fail(x); } setBusy(false); };
  const save = (e: React.FormEvent) => { e.preventDefault(); run(() => platformApi<Account>('/platform/v1/calling', { method: 'PUT', body: { isActive: f.isActive, ...(f.authCode.trim() ? { authCode: f.authCode.trim() } : {}) } }), 'Saved.'); };
  const renew = async () => { if (await askConfirm('Make a new webhook address? The old one stops working at once, so paste the new one in CallerDesk right away.')) run(() => platformApi<Account>('/platform/v1/calling/new-webhook', { method: 'POST' }), 'New webhook address made. Paste it in CallerDesk.'); };
  const copy = () => navigator.clipboard?.writeText(a!.webhookUrl!).then(() => setMsg({ kind: 'notice', text: 'Webhook address copied.' }));

  return (
    <div className="card mt-4 max-w-[760px]">
      <h2>UBOS Calling (your CallerDesk account) {a?.configured && <Badge tone={a.isActive ? 'ok' : 'grey'}>{a.isActive ? 'On' : 'Off'}</Badge>}</h2>
      <p className="small muted -mt-1">Customers you choose call through your CallerDesk partner account, without an account of their own. Switch it on per customer in their profile. They never see your auth code. CallerDesk charges these calls to you.</p>
      {a && (
        <form onSubmit={save}>
          <div className="field"><label htmlFor="ca-code">CallerDesk auth code</label><input id="ca-code" className="input" type="password" autoComplete="new-password" maxLength={300} required={!a.configured} placeholder={a.configured ? 'Saved; type only to replace' : 'CallerDesk → Integration settings → API'} value={f.authCode} onChange={(e) => setF({ ...f, authCode: e.target.value })} /></div>
          <label className="mb-3 flex items-center gap-2"><input type="checkbox" checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} /> Calls through this account are allowed</label>
          {a.webhookUrl && (
            <div className="small mb-3">
              <div>Paste this in CallerDesk as the call report webhook: <code className="break-all">{a.webhookUrl}</code> <button type="button" className="btn sm ghost" onClick={copy}>Copy</button> <button type="button" className="btn sm ghost" disabled={busy} onClick={renew}>Make a new one</button></div>
              <div className="muted">Last call report: {istDateTime(a.lastEventAt) ?? 'none yet'}</div>
            </div>
          )}
          {a.lastError && <Message kind="error">Last refusal from CallerDesk ({istDateTime(a.lastErrorAt)}): {a.lastError}</Message>}
          {a.unroutedCount > 0 && <p className="small"><Badge tone="warn">{a.unroutedCount}</Badge> call reports were for numbers not given to any active customer. Last: {a.lastUnroutedNumber ?? 'unknown number'}, {istDateTime(a.lastUnroutedAt)}.</p>}
          <Button disabled={busy}>Save</Button>
        </form>
      )}
      <Message kind={msg?.kind}>{msg?.text}</Message>
      {!!a?.customers.length && (
        <table className="table mt-3">
          <thead><tr><th>Customer</th><th>Numbers</th><th className="text-right">Minutes this month</th></tr></thead>
          <tbody>{a.customers.map((c) => <tr key={c.tenantId}><td>{c.name} {!c.isEnabled && <Badge tone="grey">Off</Badge>}</td><td>{c.numbers.join(', ') || '—'}</td><td className="text-right tabular-nums">{minutesText(c.usedMinutes, c.monthlyMinutes)}</td></tr>)}</tbody>
        </table>
      )}
    </div>
  );
}
