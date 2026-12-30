'use client';

import { useState } from 'react';
import { rupees } from '@ubos/ui/api';
import { Badge, Stat, StatRow } from '@ubos/ui/kit';
import { useCan } from './Access';
import { customerHref } from '../lib/nav';
import { istDate } from '../lib/owner';
import { ORG_FILTERS, orgMatches, orgStatus, type Metrics, type OrgFilter, type Tenant } from '../lib/tenants';

/** Every company using UBOS: find one, see its plan and state, open it to manage everything else. */
export function Organizations({ tenants, metrics, failed, onEdit }: { tenants: Tenant[] | null; metrics: Metrics | null; failed: boolean; onEdit: (t: Tenant) => void }) {
  const canChange = useCan('licences.manage');
  const money = useCan(['dashboard.view', 'billing.view']);
  const [filter, setFilter] = useState<OrgFilter>('all');
  const [q, setQ] = useState('');
  const shown = tenants?.filter((t) => orgMatches(t, filter, q)) ?? null;
  return (
    <>
      {metrics && (
        <StatRow>
          <Stat label="Organizations" value={metrics.tenants} note={`${metrics.paying} paying · ${metrics.trials} on trial`} />
          <Stat label="Users" value={metrics.users} note="across all organizations" />
          <Stat label="MRR" value={rupees(metrics.mrrPaise)} note="paid subscriptions, without your own" />
          <Stat label="ARR" value={rupees(metrics.arrPaise)} note="MRR × 12" />
        </StatRow>
      )}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="chips">
          {ORG_FILTERS.map(([k, l]) => <button key={k} className={`chip ${filter === k ? 'on' : ''}`} aria-pressed={filter === k} onClick={() => setFilter(k)}>{l}{tenants && <span className="count">{tenants.filter((t) => orgMatches(t, k, '')).length}</span>}</button>)}
        </div>
        <input className="input max-w-xs" placeholder="Search name, code or industry" aria-label="Search organizations" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="card" style={{ padding: 0 }}>
        <div className="table-wrap">
          <table className="table" style={{ minWidth: 820 }}>
            <thead><tr><th>Organization</th><th>Plan</th><th>Status</th><th>Setup</th><th className="text-right">Users</th><th className="text-right">Lines</th>{money && <th className="text-right">MRR</th>}<th /></tr></thead>
            <tbody>
              {shown?.map((t) => {
                const s = orgStatus(t);
                return (
                  <tr key={t.id}>
                    <td>
                      <a className="font-semibold" href={customerHref(t.id)}>{t.name}</a> {t.isInternal && <Badge>Yours</Badge>}
                      <div className="small muted">{t.slug}{t.industry ? ` · ${t.industry}` : ''}{t.signedUpVia === 'self_serve' ? ' · signed up online' : ''}</div>
                    </td>
                    <td>{t.plan}</td>
                    <td>
                      <Badge tone={s.tone}>{s.label}</Badge>
                      {t.endsAt && !t.isInternal && <div className="small muted">{t.subscriptionStatus === 'trialing' ? 'trial ends' : 'valid till'} {istDate(t.endsAt)}</div>}
                    </td>
                    <td className="small" title="Setup Guide steps done (available steps)">{t.setup ? `${t.setup.done} of ${t.setup.total}` : '—'}</td>
                    <td className="text-right tabular-nums">{t.users}</td>
                    <td className="text-right tabular-nums">{t.workspaces}</td>
                    {money && <td className="text-right tabular-nums">{t.mrrPaise ? rupees(t.mrrPaise) : '—'}</td>}
                    <td className="whitespace-nowrap text-right">
                      {!t.isInternal && canChange && <button className="btn sm ghost" onClick={() => onEdit(t)}>Subscription</button>}
                      <a className="btn sm outline" href={customerHref(t.id)}>Open</a>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!tenants && !failed && <div className="empty">Loading…</div>}
          {shown && !shown.length && <div className="empty">No organization matches.</div>}
        </div>
      </div>
      <p className="small muted mt-2">Trials and paid periods move to grace days and then pause on their own; your own company never does.</p>
    </>
  );
}
