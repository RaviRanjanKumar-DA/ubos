'use client';

import { useEffect, useState } from 'react';
import type { LicenceModule, ModulePrices as Prices } from '@ubos/shared';
import { ApiError, platformApi, rupees } from '@ubos/ui/api';
import { Button, Message } from '@ubos/ui/kit';

const toPaise = (v: string) => Math.round(Number(v || 0) * 100);

/**
 * Per-module price list (₹ per user per month). A company given only some modules pays the total of those modules,
 * never more than the full licence price; a company with every module pays the full price.
 */
export function ModulePrices() {
  const [mods, setMods] = useState<LicenceModule[]>([]);
  const [f, setF] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const show = (prices: Prices) => setF(Object.fromEntries(Object.entries(prices).map(([k, v]) => [k, String(v / 100)])));
  useEffect(() => {
    platformApi<{ modules: LicenceModule[]; prices: Prices }>('/platform/v1/module-prices').then((r) => { setMods(r.modules); show(r.prices); })
      .catch((e) => setMsg({ kind: 'error', text: e.message }));
  }, []);

  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      const prices = Object.fromEntries(Object.entries(f).filter(([, v]) => v.trim() !== '').map(([k, v]) => [k, toPaise(v)]));
      const r = await platformApi<{ prices: Prices }>('/platform/v1/module-prices', { method: 'PUT', body: { prices } });
      show(r.prices); setMsg({ kind: 'notice', text: 'Module prices saved. They apply to new orders and renewals.' });
    } catch (e) { setMsg({ kind: 'error', text: e instanceof ApiError ? e.message : 'Failed' }); } finally { setBusy(false); }
  };
  const total = mods.reduce((n, m) => n + toPaise(f[m.key] ?? ''), 0);

  return (
    <div className="mt-6">
      <div className="page-head mb-2">
        <div><h2 className="m-0">Module prices</h2><div className="small muted">For companies you give only some modules (customer → Modules). Per user per month, before GST. Leave all empty to always charge the full price.</div></div>
      </div>
      <div className="card p-4">
        <div className="grid gap-3 md:grid-cols-3">
          {mods.map((m) => (
            <div key={m.key} className="field">
              <label htmlFor={`mp-${m.key}`}>{m.label}{m.required ? ' (base)' : ''}</label>
              <input id={`mp-${m.key}`} className="input" type="number" min={0} max={100000} step="0.01" inputMode="decimal" placeholder="₹"
                value={f[m.key] ?? ''} onChange={(e) => setF({ ...f, [m.key]: e.target.value })} />
            </div>
          ))}
        </div>
        <p className="small muted">All modules together: {rupees(total)} / user / month. A company with every module still pays its licence&apos;s full price.</p>
        <Message kind={msg?.kind}>{msg?.text}</Message>
        <div className="row end"><Button disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save module prices'}</Button></div>
      </div>
    </div>
  );
}
