'use client';

import { useEffect, useState } from 'react';
import type { LicenceModule, ModulePrices as Prices, ModuleTier } from '@ubos/shared';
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
  const [tiers, setTiers] = useState<{ min: string; pct: string }[]>([]);
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const show = (prices: Prices, t: ModuleTier[]) => {
    setF(Object.fromEntries(Object.entries(prices).map(([k, v]) => [k, String(v / 100)])));
    setTiers(t.map((x) => ({ min: String(x.minModules), pct: String(x.discountPct) })));
  };
  useEffect(() => {
    platformApi<{ modules: LicenceModule[]; prices: Prices; tiers: ModuleTier[] }>('/platform/v1/module-prices').then((r) => { setMods(r.modules); show(r.prices, r.tiers); })
      .catch((e) => setMsg({ kind: 'error', text: e.message }));
  }, []);

  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      const prices = Object.fromEntries(Object.entries(f).filter(([, v]) => v.trim() !== '').map(([k, v]) => [k, toPaise(v)]));
      const body = { prices, tiers: tiers.filter((t) => t.min && t.pct).map((t) => ({ minModules: Number(t.min), discountPct: Number(t.pct) })) };
      const r = await platformApi<{ prices: Prices; tiers: ModuleTier[] }>('/platform/v1/module-prices', { method: 'PUT', body });
      show(r.prices, r.tiers); setMsg({ kind: 'notice', text: 'Module prices saved. They apply to new orders and renewals.' });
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
        <h3 className="mb-1 mt-3 text-base">Combo discount</h3>
        <p className="small muted mt-0">When a company takes several modules, take this much off their module total. Leads &amp; Sales counts as a module.</p>
        {tiers.map((t, i) => (
          <div key={i} className="row mb-2 items-center gap-2">
            <span className="small">From</span>
            <input aria-label="Number of modules" className="input w-20" type="number" min={2} max={mods.length || 12} value={t.min} onChange={(e) => setTiers(tiers.map((x, j) => (j === i ? { ...x, min: e.target.value } : x)))} />
            <span className="small">modules:</span>
            <input aria-label="Discount percent" className="input w-20" type="number" min={1} max={90} value={t.pct} onChange={(e) => setTiers(tiers.map((x, j) => (j === i ? { ...x, pct: e.target.value } : x)))} />
            <span className="small">% off</span>
            <Button variant="ghost" size="sm" onClick={() => setTiers(tiers.filter((_, j) => j !== i))}>Remove</Button>
          </div>
        ))}
        <Button variant="outline" size="sm" onClick={() => setTiers([...tiers, { min: String((Number(tiers.at(-1)?.min) || 2) + (tiers.length ? 1 : 0)), pct: '' }])}>+ Add combo step</Button>
        <p className="small muted">All modules together: {rupees(total)} / user / month. A company with every module still pays its licence&apos;s full price.</p>
        <Message kind={msg?.kind}>{msg?.text}</Message>
        <div className="row end"><Button disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save module prices'}</Button></div>
      </div>
    </div>
  );
}
