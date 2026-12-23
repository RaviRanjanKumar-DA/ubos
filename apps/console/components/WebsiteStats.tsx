'use client';

import { useEffect, useState } from 'react';
import { platformApi } from '@ubos/ui/api';
import { Card, Message, Stat } from '@ubos/ui/kit';
import { barShares, dayLabel } from '../lib/owner';

interface SiteStats {
  from: string; to: string; days: number;
  totals: { visitors: number; views: number; visits: number; signups: number; trials: number; paid: number; liveNow: number };
  conversionPct: number;
  series: { day: string; visitors: number; views: number; visits: number; signups: number; trials: number }[];
  funnel: { key: string; label: string; count: number; pctOfPrev: number; pctOfFirst: number }[];
  pages: { path: string; views: number; visitors: number }[];
  sources: { source: string; visits: number; pct: number }[];
  campaigns: { campaign: string; visits: number }[];
  devices: { device: string; visitors: number; pct: number }[];
}

const RANGES: [number, string][] = [[7, '7 days'], [30, '30 days'], [90, '90 days'], [365, '1 year']];
const DEVICES: Record<string, string> = { mobile: 'Mobile', desktop: 'Computer', tablet: 'Tablet' };

/** A label with a thin bar under it showing its share (0–100). */
function ShareRow({ label, value, share, title }: { label: React.ReactNode; value: React.ReactNode; share: number; title?: string }) {
  return (
    <li className="py-1.5" title={title}>
      <div className="flex justify-between gap-3 text-sm"><span className="truncate">{label}</span><span className="tabular-nums muted">{value}</span></div>
      <div className="mt-1 h-1.5 rounded bg-line"><div className="h-1.5 rounded bg-brand" style={{ width: `${Math.min(100, Math.max(0, share))}%` }} /></div>
    </li>
  );
}

/**
 * Visitors on the UBOS website (owner Dashboard): visitors and page views per day, where they came from, the pages
 * they read and how many went on to sign up, start a trial and pay. Counted on our own server, without cookies.
 */
export function WebsiteStats() {
  const [days, setDays] = useState(30);
  const [d, setD] = useState<SiteStats | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { setError(''); platformApi<SiteStats>(`/platform/v1/site-stats?days=${days}`).then(setD).catch((e) => setError(e.message)); }, [days]);
  // A day with no visitors has no bar (barShares gives every value a 2% minimum so small days stay visible).
  const shares = barShares(d?.series.map((s) => s.visitors) ?? []).map((v, i) => (d!.series[i].visitors ? v : 0));
  const pageMax = Math.max(1, ...(d?.pages.map((p) => p.views) ?? []));
  const step = d ? Math.ceil(d.series.length / 7) : 1;
  return (
    <Card title="Website visitors" actions={
      <div className="chips">{RANGES.map(([n, l]) => <button key={n} className={`chip ${days === n ? 'on' : ''}`} onClick={() => setDays(n)}>{l}</button>)}</div>
    }>
      {error && <Message kind="error">{error}</Message>}
      {!d && !error && <p className="muted">Loading…</p>}
      {d && (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Visitors" value={d.totals.visitors} note={`${d.totals.liveNow} on the site right now`} />
            <Stat label="Page views" value={d.totals.views} note={`${d.totals.visits} visits`} />
            <Stat label="Started sign-up" value={d.totals.signups} note={`${d.conversionPct}% of visitors`} />
            <Stat label="Trials · paid" value={`${d.totals.trials} · ${d.totals.paid}`} note="from sign-ups in this period" />
          </div>

          <div>
            <div className="flex h-36 items-end gap-[2px]" role="img" aria-label={`Visitors per day, ${d.from} to ${d.to}`}>
              {d.series.map((s, i) => (
                <div key={s.day} className="group relative flex h-full flex-1 flex-col items-center justify-end" title={`${dayLabel(s.day)}: ${s.visitors} visitors · ${s.views} page views · ${s.signups} sign-ups · ${s.trials} trials`}>
                  <div className={`w-4/5 max-w-6 rounded-t ${s.signups ? 'bg-ok' : 'bg-brand'} group-hover:opacity-80`} style={{ height: `${shares[i]}%` }} />
                </div>
              ))}
            </div>
            <div className="mt-1 flex h-4 gap-[2px]">{d.series.map((s, i) => <div key={s.day} className="small muted relative flex-1 whitespace-nowrap">{i % step === 0 ? <span className="absolute left-0">{dayLabel(s.day)}</span> : null}</div>)}</div>
            <p className="small muted mt-1">Green bars: days with at least one sign-up. Hover a bar for the numbers.</p>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            <div>
              <h3 className="m-0 mb-1 text-sm font-semibold">Visitor to customer</h3>
              <ul className="m-0 list-none p-0">
                {d.funnel.map((f, i) => <ShareRow key={f.key} label={f.label} value={i ? `${f.count} · ${f.pctOfPrev}%` : f.count} share={f.pctOfFirst} title={i ? `${f.pctOfPrev}% of the step before, ${f.pctOfFirst}% of visitors` : undefined} />)}
              </ul>
            </div>
            <div>
              <h3 className="m-0 mb-1 text-sm font-semibold">Where visits came from</h3>
              {d.sources.length ? <ul className="m-0 list-none p-0">{d.sources.map((s) => <ShareRow key={s.source} label={s.source} value={`${s.visits} · ${s.pct}%`} share={s.pct} />)}</ul> : <p className="small muted">No visits yet.</p>}
              {d.campaigns.length > 0 && <p className="small muted mt-2">Campaigns: {d.campaigns.map((c) => `${c.campaign} (${c.visits})`).join(', ')}</p>}
            </div>
            <div>
              <h3 className="m-0 mb-1 text-sm font-semibold">Devices</h3>
              {d.devices.length ? <ul className="m-0 list-none p-0">{d.devices.map((x) => <ShareRow key={x.device} label={DEVICES[x.device] ?? x.device} value={`${x.pct}%`} share={x.pct} />)}</ul> : <p className="small muted">No visits yet.</p>}
            </div>
          </div>

          <div>
            <h3 className="m-0 mb-1 text-sm font-semibold">Most viewed pages</h3>
            {d.pages.length ? (
              <ul className="m-0 grid list-none gap-x-6 p-0 md:grid-cols-2">{d.pages.map((p) => <ShareRow key={p.path} label={<code>{p.path}</code>} value={`${p.views} views · ${p.visitors} visitors`} share={Math.round((p.views / pageMax) * 100)} />)}</ul>
            ) : <p className="small muted">No page views yet. They show up here a few seconds after someone opens the website.</p>}
          </div>
          <p className="small muted m-0">Counted on our own server without cookies: no IP address is stored, the visitor code changes every day, bots and browsers that ask not to be tracked are left out. Visitors are added up day by day.</p>
        </div>
      )}
    </Card>
  );
}
