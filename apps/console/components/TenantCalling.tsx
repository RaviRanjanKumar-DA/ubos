'use client';

import { useEffect, useState } from 'react';
import { ApiError, platformApi } from '@ubos/ui/api';
import { Badge, Button, Message } from '@ubos/ui/kit';
import { minutesText, splitNumbers } from '../lib/calling';

interface Calling { account: 'on' | 'off' | 'not_set'; isEnabled: boolean; monthlyMinutes: number | null; usedMinutes: number; numbers: string[] }

/** The owner gives one customer calling through the owner's CallerDesk account: on/off, its numbers, monthly minutes. */
export function TenantCalling({ tenantId }: { tenantId: string }) {
  const [d, setD] = useState<Calling | null>(null);
  const [f, setF] = useState({ isEnabled: false, numbers: '', minutes: '' });
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const base = `/platform/v1/tenants/${tenantId}/calling`;
  const show = (x: Calling) => { setD(x); setF({ isEnabled: x.isEnabled, numbers: x.numbers.join(', '), minutes: x.monthlyMinutes === null ? '' : String(x.monthlyMinutes) }); };
  useEffect(() => { platformApi<Calling>(base).then(show).catch((e) => setMsg({ kind: 'error', text: e.message })); }, [base]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setMsg(null);
    try {
      show(await platformApi<Calling>(base, { method: 'PUT', body: { isEnabled: f.isEnabled, numbers: splitNumbers(f.numbers), monthlyMinutes: f.minutes === '' ? null : Number(f.minutes) } }));
      setMsg({ kind: 'notice', text: 'Calling saved.' });
    } catch (x) { setMsg({ kind: 'error', text: x instanceof ApiError ? x.message : 'Failed' }); }
    setBusy(false);
  };
  return (
    <form className="mt-4" onSubmit={save}>
      <h3 className="mb-1 text-base">UBOS Calling {d && <Badge tone={d.isEnabled ? 'ok' : 'grey'}>{d.isEnabled ? 'On' : 'Off'}</Badge>}</h3>
      <p className="small muted mt-0">Let this company call through your CallerDesk account. If they connect their own calling account, that one is used instead. Needs cloud calling in their licence.</p>
      {d && d.account !== 'on' && <Message kind="error">{d.account === 'off' ? 'Your CallerDesk account is switched off in Settings → UBOS Calling.' : 'First save your CallerDesk auth code in Settings → UBOS Calling.'}</Message>}
      {d && <>
        <label className="mb-2 flex items-center gap-2"><input type="checkbox" checked={f.isEnabled} onChange={(e) => setF({ ...f, isEnabled: e.target.checked })} /> This company can use UBOS Calling</label>
        <div className="grid gap-x-3 md:grid-cols-2">
          <div className="field"><label htmlFor="tc-n">CallerDesk numbers for this company</label><input id="tc-n" className="input" placeholder="0120…, 0124…" value={f.numbers} onChange={(e) => setF({ ...f, numbers: e.target.value })} /><span className="small muted">The first one shows on outgoing calls. One number can belong to one company only.</span></div>
          <div className="field"><label htmlFor="tc-m">Talk minutes per month</label><input id="tc-m" className="input" type="number" min={0} max={1000000} placeholder="No limit" value={f.minutes} onChange={(e) => setF({ ...f, minutes: e.target.value })} /><span className="small muted">Used this month: {minutesText(d.usedMinutes, d.monthlyMinutes)}. At the limit, outgoing calls stop; incoming calls still work.</span></div>
        </div>
        <Button disabled={busy}>Save calling</Button>
      </>}
      <Message kind={msg?.kind}>{msg?.text}</Message>
    </form>
  );
}
