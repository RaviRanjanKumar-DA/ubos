'use client';

import { useEffect, useState } from 'react';
import { LICENCE_MODULES, moduleQuote, normaliseModules, type LicenceModule, type ModulePrices, type ModuleTier } from '@ubos/shared';
import { ApiError, platformApi, rupees } from '@ubos/ui/api';
import { Badge, Button, Message } from '@ubos/ui/kit';

interface Modules {
  plan: { code: string; name: string } | null; product: { code: string; name: string } | null;
  custom: boolean; modules: string[]; planModules: string[]; fullMonthlyPaise: number; monthlyPaise: number; prices: ModulePrices; tiers: ModuleTier[];
}

/**
 * The owner picks which modules one organization gets. Modules switched off disappear from its menu and the server
 * refuses their APIs. The price per user follows the module price list (Plans & prices → Module prices).
 */
export function TenantModules({ tenantId, onChanged }: { tenantId: string; onChanged?: () => void }) {
  const [d, setD] = useState<Modules | null>(null);
  const [pick, setPick] = useState<string[]>([]);
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const base = `/platform/v1/tenants/${tenantId}/modules`;
  const show = (x: Modules) => { setD(x); setPick(x.modules); };
  useEffect(() => { platformApi<Modules>(base).then(show).catch((e) => setMsg({ kind: 'error', text: e.message })); }, [base]);

  const save = async (modules: string[] | null, text: string) => {
    setBusy(true); setMsg(null);
    try { show(await platformApi<Modules>(base, { method: 'PUT', body: { modules } })); setMsg({ kind: 'notice', text }); onChanged?.(); } catch (e) {
      setMsg({ kind: 'error', text: e instanceof ApiError ? e.message : 'Failed' });
    } finally { setBusy(false); }
  };
  const toggle = (m: LicenceModule) => { if (!m.required) setPick((p) => (p.includes(m.key) ? p.filter((k) => k !== m.key) : [...p, m.key])); };

  if (!d) return <div className="mt-4"><h3 className="mb-1 text-base">Modules</h3><Message kind={msg?.kind}>{msg?.text}</Message></div>;
  const chosen = normaliseModules(pick);
  const changed = chosen.join() !== normaliseModules(d.modules).join();
  const q = moduleQuote(d.fullMonthlyPaise, chosen, d.prices, d.tiers);
  const price = q.monthlyPaise;
  const noPrices = !Object.keys(d.prices).length;
  return (
    <div className="mt-4">
      <h3 className="mb-1 text-base">Modules {d.custom ? <Badge tone="warn">Custom</Badge> : <Badge tone="grey">As per plan</Badge>}</h3>
      <p className="small muted mt-0">Tick what this company bought. Unticked modules disappear from their menu and are blocked on the server. Leads &amp; Sales is always on.</p>
      <div className="grid gap-2 md:grid-cols-2">
        {LICENCE_MODULES.map((m) => (
          <label key={m.key} className={`flex cursor-pointer items-start gap-2 rounded-md border border-line p-2 ${chosen.includes(m.key) ? 'bg-brand-50' : ''}`}>
            <input type="checkbox" className="mt-1" checked={chosen.includes(m.key)} disabled={m.required || busy} onChange={() => toggle(m)} />
            <span>
              <b>{m.label}</b>{d.prices[m.key] !== undefined && <span className="small muted"> · {rupees(d.prices[m.key])}/user/month</span>}
              {!d.planModules.includes(m.key) && <span className="small"> <Badge tone="grey">not in plan</Badge></span>}
              <div className="small muted">{m.description}</div>
            </span>
          </label>
        ))}
      </div>
      <p className="small mt-2">
        Price per user per month: <b>{rupees(price)}</b>
        {q.discountPct > 0 && <span className="muted"> (modules {rupees(q.sumPaise)} less {q.discountPct}% combo discount)</span>}
        {price < d.fullMonthlyPaise && <span className="muted"> (full system price {rupees(d.fullMonthlyPaise)}, saving {rupees(d.fullMonthlyPaise - price)})</span>}
        {d.product && <span className="muted"> · licence {d.product.name}</span>}
      </p>
      {noPrices && <p className="small muted">No module prices set yet, so the full price applies. Set them in Plans &amp; prices → Module prices.</p>}
      <Message kind={msg?.kind}>{msg?.text}</Message>
      <div className="row end gap-2">
        {d.custom && <Button variant="outline" size="sm" disabled={busy} onClick={() => save(null, 'Modules reset to the plan.')}>Reset to plan</Button>}
        <Button size="sm" disabled={busy || !changed} onClick={() => save(chosen, 'Modules saved. The company sees the change on its next page load.')}>{busy ? 'Saving…' : 'Save modules'}</Button>
      </div>
    </div>
  );
}
