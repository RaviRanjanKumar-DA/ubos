'use client';

import { rupees } from '@ubos/ui/api';
import { Card, Message, Stat } from '@ubos/ui/kit';
import { Icon } from '@ubos/ui/Icon';
import { usePlatform } from '@ubos/ui/query';
import { DASHBOARD_PATH, followUps, type Dash } from '../lib/dashboard';
import { customerHref, pageHref } from '../lib/nav';
import { barShares, changePct, monthLabel } from '../lib/owner';
import { Section } from './layout';

/** One thing to act on: a number that opens the page where it is handled. Quiet when there is nothing. */
function Todo({ href, count, label, note }: { href: string; count: number; label: string; note: string }) {
  return (
    <a href={href} className={`flex items-center gap-3 rounded-xl border border-solid bg-surface p-4 text-ink hover:border-brand ${count ? 'border-warn' : 'border-line'}`}>
      <span className={`grid h-11 min-w-11 place-items-center rounded-lg px-2 text-lg font-bold tabular-nums ${count ? 'bg-warn-bg text-warn' : 'bg-ok-bg text-ok'}`}>{count || <Icon name="tick" className="size-5" />}</span>
      <span className="min-w-0"><b className="block text-sm">{label}</b><span className="small muted">{note}</span></span>
    </a>
  );
}

/** Owner dashboard in three parts: what needs you today, sales, and customers. Revenue is before GST. */
export function Dashboard() {
  const { data: d, error } = usePlatform<Dash>(DASHBOARD_PATH);
  if (error) return <Message kind="error">{error.message}</Message>;
  if (!d) return <p className="muted">Loading…</p>;
  const change = changePct(d.revenue.monthPaise, d.revenue.prevMonthPaise);
  // A month without sales has no bar (barShares gives every value a small minimum).
  const shares = barShares(d.series.map((s) => s.revenuePaise)).map((v, i) => (d.series[i].revenuePaise ? v : 0));
  const todo = followUps(d) + d.pending.count + d.videoFull;
  return (
    <div className="flex flex-col gap-8">
      <Section title="Needs you today" note={todo ? 'Open one to handle it.' : 'All clear. Nothing is waiting for you.'}>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          <Todo href={pageHref('orders')} count={d.pending.count} label="Orders waiting for payment" note={d.pending.count ? `${rupees(d.pending.totalPaise)} to collect` : 'No open orders'} />
          <Todo href={pageHref('licences')} count={d.renewals.due7.count} label="Licences ending in 7 days" note={d.renewals.due7.count ? `${rupees(d.renewals.due7.valuePaise)} to renew` : 'None this week'} />
          <Todo href={pageHref('licences')} count={d.renewals.grace} label="In grace days" note={d.renewals.grace ? 'Will pause if not renewed' : 'Nobody is overdue'} />
          <Todo href={pageHref('licences')} count={d.renewals.trialsEnding7} label="Trials ending in 7 days" note={d.renewals.trialsEnding7 ? 'Call them before the trial ends' : 'None this week'} />
          <Todo href={pageHref('usage', 'space')} count={d.videoFull} label="Video or file space nearly full" note={d.videoFull ? 'Sell them more room, or raise the limit' : 'Everybody has room'} />
        </div>
      </Section>

      <Section title="Sales" note="Paid UBOS invoices before GST. Your own company is left out." link={{ href: pageHref('invoices'), label: 'Open invoices' }}>
        <div className="mb-4 grid grid-cols-2 gap-3 xl:grid-cols-4">
          <Stat label="Sales this month" value={rupees(d.revenue.monthPaise)} note={change ? `${change} vs last month (${rupees(d.revenue.prevMonthPaise)})` : `Last month ${rupees(d.revenue.prevMonthPaise)}`} />
          <Stat label={`Sales FY ${d.revenue.fy}`} value={rupees(d.revenue.fyPaise)} note={`GST ${rupees(d.revenue.gstFyPaise)} · all time ${rupees(d.revenue.allPaise)}`} />
          <Stat label="Licences sold this month" value={d.licencesSold.month} note={`${d.licencesSold.fy} this FY · ${d.licencesSold.all} all time`} />
          <Stat label="Monthly recurring (MRR)" value={rupees(d.active.mrrPaise)} note={`${rupees(d.active.arrPaise)} a year`} />
        </div>
      <Card title="Sales by month">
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
      </Section>

      <Section title="Customers" note="Who pays, who is on trial and what they use." link={{ href: pageHref('organizations'), label: 'Open organizations' }}>
        <div className="mb-4 grid grid-cols-2 gap-3 xl:grid-cols-4">
          <Stat label="Paying organizations" value={d.active.paidOrgs} note={`${d.active.paidLicences} paid users`} />
          <Stat label="On trial" value={d.active.trialOrgs} note={`${d.renewals.expired} paused`} />
          <Stat label="Trial to paid" value={`${d.conversion.pct}%`} note={`${d.conversion.paidEver} of ${d.conversion.orgs} organizations have paid`} />
          <Stat label="Renewals in 30 days" value={rupees(d.renewals.due30.valuePaise)} note={`${d.renewals.due30.count} ${d.renewals.due30.count === 1 ? 'organization' : 'organizations'}`} />
        </div>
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
              <tbody>{d.topCustomers.map((c) => <tr key={c.tenantId}><td><a href={customerHref(c.tenantId)}>{c.name}</a></td><td className="text-right tabular-nums">{rupees(c.revenuePaise)}</td></tr>)}</tbody>
            </table>
          ) : <p className="small muted">No paid invoices yet.</p>}
        </Card>
        </div>
      </Section>
    </div>
  );
}
