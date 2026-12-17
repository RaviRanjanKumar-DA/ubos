'use client';

import { useEffect, useState } from 'react';
import { ApiError, platformApi } from '@ubos/ui/api';
import { askConfirm } from '@ubos/ui/Dialogs';
import { Message } from '@ubos/ui/kit';

interface Gateway {
  provider: 'razorpay' | 'cashfree'; name: string; keyLabel: string; secretLabel: string; needsWebhookSecret: boolean; keyHint: string; events: string[];
  webhookUrl: string; configured: boolean; mode: 'test' | 'live'; keyId: string; hasSecret: boolean; hasWebhookSecret: boolean; updatedAt: string | null;
}
interface State { active: string | null; gateways: Gateway[] }
type Msg = { kind: 'error' | 'notice'; text: string } | null;
const errText = (x: unknown) => {
  const fe = x instanceof ApiError ? (x.details as { fieldErrors?: Record<string, string[]> } | undefined)?.fieldErrors : undefined;
  return fe ? Object.values(fe).map((v) => v[0]).join(' · ') : x instanceof ApiError ? x.message : 'Failed';
};

/**
 * Settings → Online payment: which gateway takes licence payments, and each gateway's keys. Secrets are write-only.
 * Switching gateway is one click; links already sent on the old gateway are still confirmed.
 */
export function PaymentGateways() {
  const [s, setS] = useState<State | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const load = () => platformApi<State>('/platform/v1/payments/gateways').then(setS).catch((e) => setMsg({ kind: 'error', text: errText(e) }));
  useEffect(() => { load(); }, []);
  if (!s) return <Message kind={msg?.kind}>{msg?.text}</Message>;

  const switchTo = async (provider: string | null) => {
    const name = s.gateways.find((g) => g.provider === provider)?.name;
    if (!await askConfirm(provider ? `Take new payments through ${name}? Links already sent on the old gateway still work.` : 'Turn online payment off? Customers can still pay by bank transfer or UPI.')) return;
    setMsg(null);
    try { setS(await platformApi<State>('/platform/v1/payments/active', { method: 'PUT', body: { provider } })); setMsg({ kind: 'notice', text: provider ? `${name} now takes payments.` : 'Online payment is off.' }); }
    catch (x) { setMsg({ kind: 'error', text: errText(x) }); }
  };
  const active = s.gateways.find((g) => g.provider === s.active);

  return (
    <div className="card" style={{ maxWidth: 760, marginTop: 16 }}>
      <h2>Online payment</h2>
      <p className="small muted" style={{ marginTop: -6 }}>
        Customers pay for licences on the gateway's own secure page (card, UPI, net banking). Paid orders start licences and issue the tax invoice on their own.
        Gateways charge per payment only; there is no monthly fee.
      </p>
      <div className="row" style={{ gap: 8, marginBottom: 12, alignItems: 'center' }}>
        <span>Taking payments through:</span>
        {active ? <span className="badge ok"><span className="dot" />{active.name} ({active.mode === 'live' ? 'live' : 'test mode'})</span> : <span className="badge grey">Off: bank transfer / UPI only</span>}
        {s.gateways.filter((g) => g.configured && g.provider !== s.active).map((g) => <button key={g.provider} type="button" className="btn sm outline" onClick={() => switchTo(g.provider)}>Switch to {g.name}</button>)}
        {s.active && <button type="button" className="btn sm ghost" onClick={() => switchTo(null)}>Turn off</button>}
      </div>
      <Message kind={msg?.kind}>{msg?.text}</Message>
      {s.gateways.map((g) => <GatewayForm key={g.provider} g={g} active={s.active === g.provider} onSaved={setS} />)}
    </div>
  );
}

function GatewayForm({ g, active, onSaved }: { g: Gateway; active: boolean; onSaved: (s: State) => void }) {
  const [open, setOpen] = useState(active || (!g.configured && g.provider === 'razorpay'));
  const [f, setF] = useState({ mode: g.mode, keyId: g.keyId, secret: '', webhookSecret: '' });
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>) => { setBusy(true); setMsg(null); try { await fn(); } catch (x) { setMsg({ kind: 'error', text: errText(x) }); } setBusy(false); };
  const save = (e: React.FormEvent) => { e.preventDefault(); run(async () => {
    onSaved(await platformApi<State>(`/platform/v1/payments/gateways/${g.provider}`, { method: 'PUT', body: { mode: f.mode, keyId: f.keyId.trim(), ...(f.secret ? { secret: f.secret } : {}), ...(f.webhookSecret ? { webhookSecret: f.webhookSecret } : {}) } }));
    setF({ ...f, secret: '', webhookSecret: '' });
    setMsg({ kind: 'notice', text: 'Saved. Press "Test connection" to check the keys.' });
  }); };
  const test = () => run(async () => { const r = await platformApi<{ mode: string }>(`/platform/v1/payments/gateways/${g.provider}/test`, { method: 'POST' }); setMsg({ kind: 'notice', text: `Connected to ${g.name} (${r.mode === 'live' ? 'live' : 'test mode'}).` }); });
  const remove = async () => { if (await askConfirm(`Remove the saved ${g.name} keys?`)) run(async () => { onSaved(await platformApi<State>(`/platform/v1/payments/gateways/${g.provider}`, { method: 'DELETE' })); setMsg(null); }); };
  const copy = () => navigator.clipboard?.writeText(g.webhookUrl).then(() => setMsg({ kind: 'notice', text: 'Webhook address copied.' }));

  return (
    <div style={{ borderTop: '1px solid var(--line)', paddingTop: 10, marginTop: 10 }}>
      <button type="button" className="btn ghost" style={{ padding: 0 }} onClick={() => setOpen(!open)} aria-expanded={open}>
        <b>{g.name}</b>&nbsp;<span className="small muted">{g.configured ? `${g.mode === 'live' ? 'Live' : 'Test'} keys saved` : 'Not set up'}{active ? ' · in use' : ''}</span>
      </button>
      {open && (
        <form onSubmit={save} style={{ marginTop: 8 }}>
          <div className="grid gap-x-3 md:grid-cols-2">
            <div className="field"><label htmlFor={`${g.provider}-m`}>Mode</label>
              <select id={`${g.provider}-m`} className="input" value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value as 'test' | 'live' })}>
                <option value="test">Test (no real money)</option><option value="live">Live (real payments)</option>
              </select>
            </div>
            <div className="field"><label htmlFor={`${g.provider}-k`}>{g.keyLabel}</label><input id={`${g.provider}-k`} className="input" required maxLength={80} autoComplete="off" placeholder={g.provider === 'razorpay' ? (f.mode === 'live' ? 'rzp_live_…' : 'rzp_test_…') : ''} value={f.keyId} onChange={(e) => setF({ ...f, keyId: e.target.value })} /><span className="small muted">{g.keyHint}</span></div>
            <div className="field"><label htmlFor={`${g.provider}-s`}>{g.secretLabel}</label><input id={`${g.provider}-s`} className="input" type="password" autoComplete="new-password" maxLength={300} placeholder={g.hasSecret ? 'Saved; type only to replace' : ''} value={f.secret} onChange={(e) => setF({ ...f, secret: e.target.value })} /></div>
            {g.needsWebhookSecret && <div className="field"><label htmlFor={`${g.provider}-w`}>Webhook secret</label><input id={`${g.provider}-w`} className="input" type="password" autoComplete="new-password" maxLength={300} placeholder={g.hasWebhookSecret ? 'Saved; type only to replace' : 'Any long random text; type the same in the gateway'} value={f.webhookSecret} onChange={(e) => setF({ ...f, webhookSecret: e.target.value })} /></div>}
          </div>
          <div className="small" style={{ margin: '4px 0 10px' }}>
            <div>Webhook address to paste in {g.name}: <code>{g.webhookUrl}</code> <button type="button" className="btn sm ghost" onClick={copy}>Copy</button></div>
            <div className="muted">Events to turn on: {g.events.join(', ')}.{g.needsWebhookSecret ? ' Use the same webhook secret as above.' : ` ${g.name} signs webhooks with the secret key, so no separate secret is needed.`}</div>
          </div>
          <Message kind={msg?.kind}>{msg?.text}</Message>
          <div className="row" style={{ gap: 8 }}>
            <button className="btn" disabled={busy}>Save</button>
            {g.configured && <button type="button" className="btn outline" disabled={busy} onClick={test}>Test connection</button>}
            {g.configured && !active && <button type="button" className="btn ghost" disabled={busy} onClick={remove}>Remove keys</button>}
          </div>
        </form>
      )}
    </div>
  );
}
