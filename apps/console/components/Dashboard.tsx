'use client';

import { useEffect, useState } from 'react';
import { platformApi, rupees } from '@ubos/ui/api';
import { Card, Message, Stat } from '@ubos/ui/kit';
import { barShares, changePct, monthLabel } from '../lib/owner';
import { WebsiteStats } from './WebsiteStats';

interface Dash {
  today: string;
  revenue: { monthPaise: number; prevMonthPaise: number; fyPaise: number; allPaise: number; gstFyPaise: number; fy: string };
  licencesSold: { month: number; fy: number; all: number };
  series: { month: string; revenuePaise: number; licences: number; newOrgs: number }[];
  active: { paidOrgs: number; paidLicences: number; trialOrgs: number; mrrPaise: number; arrPaise: number };
  conversion: { orgs: number; paidEver: number; pct: number };
  renewals: { due7: { count: number; valuePaise: number }; due30: { count: number; valuePaise: number }; grace: number; expired: number; trialsEnding7: number };
  planMix: { plan: string; orgs: number; licences: number }[];
  topCustomers: { tenantId: string; name: string; revenuePaise: number }[];
  pending: { count: number; totalPaise: number };
}

/** Licence sales dashboard: revenue, licences sold, renewals coming up, plan mix and top customers. Revenue is before GST. */
export function Dashboard({ go }: { go: (view: 'licences' | 'orders') => void }) {
  const [d, setD] = useState<Dash | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { platformApi<Dash>('/platform/v1/dashboard').then(setD).catch((e) => setError(e.message)); }, []);
  if (error) return <Message kind="error">{error}</Message>;
  if (!d) return <p className="muted">Loading…</p>;
  const change = changePct(d.revenue.monthPaise, d.revenue.prevMonthPaise);
  const shares = barShares(d.series.map((s) => s.revenuePaise));
  const attention = d.renewals.due7.count + d.renewals.grace + d.renewals.trialsEnding7;
  return (
    <div className="flex flex-col gap-4">
      {attention > 0 && (
        <div className="notice flex flex-wrap items-center justify-between gap-2">
          <span><b>{attention}</b> {attention === 1 ? 'organization needs' : 'organizations need'} follow-up: {d.renewals.due7.count} ending within 7 days, {d.renewals.grace} in grace days, {d.renewals.trialsEnding7} trials ending.</span>
          <button className="btn sm" onClick={() => go('licences')}>Open licences</button>
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Sales this month" value={rupees(d.revenue.monthPaise)} note={change ? `${change} vs last month (${rupees(d.revenue.prevMonthPaise)})` : `Last month ${rupees(d.revenue.prevMonthPaise)}`} />
        <Stat label={`Sales FY ${d.revenue.fy}`} value={rupees(d.revenue.fyPaise)} note={`GST collected ${rupees(d.revenue.gstFyPaise)}`} />
        <Stat label="Licences sold" value={d.licencesSold.month} note={`This month · ${d.licencesSold.fy} this FY · ${d.licencesSold.all} all time`} />
        <Stat label="MRR" value={rupees(d.active.mrrPaise)} note={`ARR ${rupees(d.active.arrPaise)}`} />
        <Stat label="Paying organizations" value={d.active.paidOrgs} note={`${d.active.paidLicences} paid users · ${d.active.trialOrgs} on trial`} />
        <Stat label="Trial → paid" value={`${d.conversion.pct}%`} note={`${d.conversion.paidEver} of ${d.conversion.orgs} organizations have paid`} />
        <Stat label="Renewals in 30 days" value={rupees(d.renewals.due30.valuePaise)} note={`${d.renewals.due30.count} organizations · ${d.renewals.due7.count} within 7 days`} />
        <Stat label="Waiting for payment" value={rupees(d.pending.totalPaise)} note={<button className="link-btn small" onClick={() => go('orders')}>{d.pending.count} {d.pending.count === 1 ? 'order' : 'orders'}</button>} />
      </div>

      <WebsiteStats />

      <Card title="Sales by month (before GST)">
        <div className="flex h-44 items-end gap-[2px]" role="img" aria-label="Monthly sales for the last 12 months">
          {d.series.map((s, i) => (
            <div key={s.month} className="group relative flex h-full flex-1 flex-col items-center justify-end" title={`${monthLabel(s.month)}: ${rupees(s.revenuePaise)} · ${s.licences} licences · ${s.newOrgs} new organizations`}>
              <div className="w-3/5 max-w-8 rounded-t bg-brand group-hover:bg-brand-600" style={{ height: `${shares[i]}%` }} />
            </div>
          ))}
        </div>
        <div className="mt-1 flex gap-[2px]">{d.series.map((s) => <div key={s.month} className="small muted flex-1 text-center">{monthLabel(s.month)}</div>)}</div>
        <details className="mt-3">
          <summary className="small muted cursor-pointer">Show as a table</summary>
          <div className="table-wrap mt-2">
            <table className="table">
              <thead><tr><th>Month</th><th className="text-right">Sales</th><th className="text-right">Licences sold</th><th className="text-right">New organizations</th></tr></thead>
              <tbody>{[...d.series].reverse().map((s) => <tr key={s.month}><td>{monthLabel(s.month)}</td><td className="text-right tabular-nums">{rupees(s.revenuePaise)}</td><td className="text-right tabular-nums">{s.licences}</td><td className="text-right tabular-nums">{s.newOrgs}</td></tr>)}</tbody>
            </table>
          </div>
        </details>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Plans in use (paid)">
          {d.planMix.length ? (
            <table className="table">
              <thead><tr><th>Plan</th><th className="text-right">Organizations</th><th className="text-right">Users</th></tr></thead>
              <tbody>{d.planMix.map((p) => <tr key={p.plan}><td>{p.plan}</td><td className="text-right tabular-nums">{p.orgs}</td><td className="text-right tabular-nums">{p.licences}</td></tr>)}</tbody>
            </table>
          ) : <p className="small muted">No paid licences yet.</p>}
        </Card>
        <Card title="Top customers (all time)">
          {d.topCustomers.length ? (
            <table className="table">
              <thead><tr><th>Organization</th><th className="text-right">Paid (before GST)</th></tr></thead>
              <tbody>{d.topCustomers.map((c) => <tr key={c.tenantId}><td>{c.name}</td><td className="text-right tabular-nums">{rupees(c.revenuePaise)}</td></tr>)}</tbody>
            </table>
          ) : <p className="small muted">No paid invoices yet.</p>}
        </Card>
      </div>
      <p className="small muted">Sales are paid UBOS invoices before GST; your own company is left out. All-time sales: {rupees(d.revenue.allPaise)}. Paused organizations: {d.renewals.expired}.</p>
    </div>
  );
}
