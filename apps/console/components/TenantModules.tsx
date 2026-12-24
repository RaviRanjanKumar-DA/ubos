'use client';

import { useEffect, useState } from 'react';
import { LICENCE_MODULES, moduleEntitlements, modulePages, moduleQuote, navSections, normaliseModules, type LicenceModule, type ModulePrices, type ModuleTier } from '@ubos/shared';
import { ApiError, platformApi, rupees } from '@ubos/ui/api';
import { Badge, Button, Message } from '@ubos/ui/kit';

interface Modules {
  plan: { code: string; name: string } | null; product: { code: string; name: string } | null;
  custom: boolean; modules: string[]; planModules: string[]; servicesOff: string[]; planServicesOff: string[]; fullMonthlyPaise: number; monthlyPaise: number; prices: ModulePrices; tiers: ModuleTier[];
}

/**
 * The owner picks which modules one organization gets, and inside each module which services. Anything switched off
 * disappears from its menu and the server refuses its APIs. The price per user follows the module price list (Plans &
 * prices → Module prices) when the modules differ from the plan; switching services off keeps the price.
 */
export function TenantModules({ tenantId, onChanged }: { tenantId: string; onChanged?: () => void }) {
  const [d, setD] = useState<Modules | null>(null);
  const [pick, setPick] = useState<string[]>([]);
  const [off, setOff] = useState<string[]>([]);
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const base = `/platform/v1/tenants/${tenantId}/modules`;
  const show = (x: Modules) => { setD(x); setPick(x.modules); setOff(x.servicesOff); };
  useEffect(() => { platformApi<Modules>(base).then(show).catch((e) => setMsg({ kind: 'error', text: e.message })); }, [base]);

  const save = async (modules: string[] | null, servicesOff: string[], text: string) => {
    setBusy(true); setMsg(null);
    // Opt-in services the owner left ticked are sent as switched on; every unticked one as off.
    const servicesOn = LICENCE_MODULES.flatMap((m) => (m.services ?? []).filter((x) => x.optIn && !servicesOff.includes(x.key)).map((x) => x.key));
    try { show(await platformApi<Modules>(base, { method: 'PUT', body: { modules, servicesOff, servicesOn } })); setMsg({ kind: 'notice', text }); onChanged?.(); } catch (e) {
      setMsg({ kind: 'error', text: e instanceof ApiError ? e.message : 'Failed' });
    } finally { setBusy(false); }
  };
  const toggle = (m: LicenceModule) => { if (!m.required) setPick((p) => (p.includes(m.key) ? p.filter((k) => k !== m.key) : [...p, m.key])); };
  const toggleService = (key: string) => setOff((o) => (o.includes(key) ? o.filter((k) => k !== key) : [...o, key]));

  if (!d) return <div className="card m-0"><h2 className="mb-1">Modules</h2><Message kind={msg?.kind}>{msg?.text}</Message></div>;
  const chosen = normaliseModules(pick);
  // Services count only inside modules that are ticked.
  const offNow = LICENCE_MODULES.filter((m) => chosen.includes(m.key)).flatMap((m) => (m.services ?? []).map((x) => x.key)).filter((k) => off.includes(k)).sort();
  // What the company's menu shows with this choice (extra plan features outside the modules do not add pages to them).
  const features = moduleEntitlements(chosen, offNow, LICENCE_MODULES.flatMap((m) => (m.services ?? []).filter((x) => x.optIn && !off.includes(x.key)).map((x) => x.key))).filter((e) => e.enabled).map((e) => e.featureKey);
  const changed = chosen.join() !== normaliseModules(d.modules).join() || offNow.join() !== [...d.servicesOff].sort().join();
  const asPlan = chosen.join() === normaliseModules(d.planModules).join();
  const q = asPlan ? { monthlyPaise: d.fullMonthlyPaise, discountPct: 0, sumPaise: d.fullMonthlyPaise } : moduleQuote(d.fullMonthlyPaise, chosen, d.prices, d.tiers);
  const price = q.monthlyPaise;
  const noPrices = !Object.keys(d.prices).length;
  return (
    <div className="card m-0">
      <h2 className="mb-1">Modules {d.custom ? <Badge tone="warn">Custom</Badge> : <Badge tone="grey">As per plan</Badge>}</h2>
      <p className="small muted mt-0">Tick what this company bought, and inside each module the services they get. Anything unticked disappears from their menu and is blocked on the server. Leads &amp; Sales is always on.</p>
      <div className="grid gap-2 md:grid-cols-2">
        {LICENCE_MODULES.map((m) => (
          <div key={m.key} className={`rounded-md border border-line p-2 ${chosen.includes(m.key) ? 'bg-brand-50' : ''}`}>
            <label className="flex cursor-pointer items-start gap-2">
              <input type="checkbox" className="mt-1" checked={chosen.includes(m.key)} disabled={m.required || busy} onChange={() => toggle(m)} />
              <span>
                <b>{m.label}</b>{d.prices[m.key] !== undefined && <span className="small muted"> · {rupees(d.prices[m.key])}/user/month</span>}
                {!d.planModules.includes(m.key) && <span className="small"> <Badge tone="grey">not in plan</Badge></span>}
                <div className="small muted">{m.description}</div>
              </span>
            </label>
            {chosen.includes(m.key) && !!m.services?.length && (
              <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 pl-6">
                {m.services.map((x) => (
                  <label key={x.key} className="small flex cursor-pointer items-center gap-1">
                    <input type="checkbox" checked={!off.includes(x.key) && !(x.needs && off.includes(x.needs))} disabled={busy || !!(x.needs && off.includes(x.needs))} onChange={() => toggleService(x.key)} /> {x.label}
                  </label>
                ))}
              </div>
            )}
            {chosen.includes(m.key) && <MenuOf moduleKey={m.key} features={features} />}
          </div>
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
        {d.custom && <Button variant="outline" size="sm" disabled={busy} onClick={() => save(null, [], 'Modules reset to the plan.')}>Reset to plan</Button>}
        <Button size="sm" disabled={busy || !changed} onClick={() => save(chosen, offNow, 'Saved. The company sees the change on its next page load.')}>{busy ? 'Saving…' : 'Save modules'}</Button>
      </div>
    </div>
  );
}

/** The pages this module puts in the company's menu, in the sections they see. */
function MenuOf({ moduleKey, features }: { moduleKey: string; features: string[] }) {
  const pages = modulePages(moduleKey, features);
  if (!pages.length) return null;
  return (
    <details className="small mt-1 pl-6">
      <summary className="cursor-pointer text-brand">{pages.length} {pages.length === 1 ? 'page' : 'pages'} in their menu</summary>
      <ul className="m-0 mt-1 list-none p-0">
        {navSections(pages).map((s) => <li key={s.title ?? ''} className="py-0.5">{s.title && <b>{s.title}: </b>}{s.items.map((i) => i.label).join(', ')}</li>)}
      </ul>
    </details>
  );
}
