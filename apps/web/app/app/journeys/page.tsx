'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge, Card, DataTable, Empty, Message, PageHeader, Select, Stat, StatRow, Tabs } from '@/components/ui';
import { JourneyFlow } from '@/components/JourneyFlow';
import { askText } from '@/components/Dialogs';
import { api, ApiError } from '@/lib/api';
import { durationText } from '@/lib/journeys';

type Opt = { value: string; label: string };
interface Stage { id: string; name: string; position: number; isWon: boolean; isLost: boolean }
interface TimeStat { count: number; median: number | null; p75: number | null; p90: number | null; avg: number | null }
interface Report {
  pipeline: { id: string; name: string }; truncated: boolean; stuckDays: number; total: number; won: number;
  stages: (Stage & { color?: string | null })[]; stageNames: Record<string, string>; touchNames: Record<string, string>;
  paths: { steps: string[]; count: number; share: number; won: number; lost: number; open: number; winRate: number; medianDays: number | null }[]; otherPaths: number;
  transitions: ({ from: string; to: string } & TimeStat)[];
  dwell: ({ stageId: string; entered: number } & TimeStat)[];
  dropoff: { stageId: string; reached: number; movedOn: number; lost: number; open: number; stuck: number; dropRate: number; reasons: { reason: string; count: number }[] }[];
  timeToWin: TimeStat & { buckets: { label: string; count: number }[] }; firstResponse: TimeStat;
  cohorts: { week: string; leads: number; won7Pct: number; won30Pct: number; won90Pct: number; winPct: number; lost: number; ageDays: number }[];
  sankey: { nodes: { step: number; stageId: string; count: number }[]; links: { step: number; from: string; to: string; count: number }[] };
  touchPaths: { steps: string[]; count: number; won: number; winRate: number }[];
}
const PERIODS: [string, string][] = [['30', 'Last 30 days'], ['90', 'Last 90 days'], ['180', 'Last 6 months'], ['365', 'Last 12 months']];

/** Journey analytics: the paths leads take, time between steps, where they drop, time to win, cohorts, touchpoints. */
export default function JourneysPage() {
  const [opts, setOpts] = useState<{ pipelines: Opt[]; channels: Opt[]; owners: Opt[] } | null>(null);
  const [f, setF] = useState({ pipelineId: '', days: '90', channel: '', ownerId: '', stuckDays: '14' });
  const [r, setR] = useState<Report | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: React.ReactNode } | null>(null);
  const [tab, setTab] = useState<'flow' | 'paths' | 'time' | 'drop' | 'cohorts' | 'touch'>('flow');
  const [busy, setBusy] = useState(false);
  useEffect(() => { api<typeof opts>('/api/v1/journeys/options').then(setOpts).catch(() => setOpts({ pipelines: [], channels: [], owners: [] })); }, []);
  const query = useCallback(() => {
    const q = new URLSearchParams({ from: new Date(Date.now() - Number(f.days) * 86_400_000).toISOString(), stuckDays: f.stuckDays });
    if (f.pipelineId) q.set('pipelineId', f.pipelineId);
    if (f.channel) q.set('channel', f.channel);
    if (f.ownerId) q.set('ownerId', f.ownerId);
    return q;
  }, [f]);
  const load = useCallback(() => { setBusy(true); api<Report>(`/api/v1/journeys?${query()}`).then((x) => { setR(x); setMsg(null); }).catch((e) => setMsg({ kind: 'error', text: e instanceof ApiError ? e.message : 'Failed' })).finally(() => setBusy(false)); }, [query]);
  useEffect(() => { load(); }, [load]);
  const name = (id: string) => r?.stageNames[id] ?? 'Removed stage';
  const order = useMemo(() => new Map((r?.stages ?? []).map((s) => [s.id, s.position])), [r]);
  const kinds = useMemo(() => Object.fromEntries((r?.stages ?? []).map((s) => [s.id, s.isWon ? 'won' : s.isLost ? 'lost' : 'open'] as const)), [r]);

  async function makeList(stageId: string, k: 'stuck' | 'lost' | 'open') {
    const label = k === 'stuck' ? 'stuck at' : k === 'lost' ? 'lost at' : 'still at';
    const listName = await askText(`Name of the new lead list (leads ${label} ${name(stageId)})`, `${name(stageId)}: ${k} (${new Date().toLocaleDateString('en-IN')})`);
    if (!listName) return;
    try {
      const q = query();
      const body = { ...Object.fromEntries(q), stuckDays: Number(f.stuckDays), stageId, kind: k, name: listName, pipelineId: r!.pipeline.id };
      const out = await api<{ id: string; added: number; leftOut: number }>('/api/v1/journeys/segment-list', { method: 'POST', body });
      setMsg({ kind: 'notice', text: <>List made with {out.added} leads{out.leftOut ? ` (${out.leftOut} outside your list access left out)` : ''}. <Link href="/app/lists">Open lead lists</Link></> });
    } catch (e) { setMsg({ kind: 'error', text: e instanceof ApiError ? e.message : 'Failed' }); }
  }

  const PathChips = ({ steps, names }: { steps: string[]; names: (k: string) => string }) => (
    <span className="flex flex-wrap items-center gap-1">{steps.map((s, i) => <span key={i} className="flex items-center gap-1">{i > 0 && <span className="muted">→</span>}<span className="chip !cursor-default">{names(s)}</span></span>)}</span>
  );
  const maxBucket = Math.max(1, ...(r?.timeToWin.buckets.map((b) => b.count) ?? [1]));

  return (
    <>
      <PageHeader title="Journeys" note="How leads move through your pipeline over time: the paths they take, how long each step takes and where they drop." />
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <Select className="w-auto" aria-label="Pipeline" value={f.pipelineId} onChange={(e) => setF({ ...f, pipelineId: e.target.value })} options={[['', 'Busiest pipeline'], ...(opts?.pipelines.map((p) => [p.value, p.label] as [string, string]) ?? [])]} />
        <Select className="w-auto" aria-label="Leads created in" value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })} options={PERIODS} />
        <Select className="w-auto" aria-label="Channel" value={f.channel} onChange={(e) => setF({ ...f, channel: e.target.value })} options={[['', 'All channels'], ...(opts?.channels.map((c) => [c.value, c.label] as [string, string]) ?? [])]} />
        <Select className="w-auto" aria-label="Owner" value={f.ownerId} onChange={(e) => setF({ ...f, ownerId: e.target.value })} options={[['', 'Everyone'], ...(opts?.owners.map((o) => [o.value, o.label] as [string, string]) ?? [])]} />
        <Select className="w-auto" aria-label="Stuck after" value={f.stuckDays} onChange={(e) => setF({ ...f, stuckDays: e.target.value })} options={[['7', 'Stuck after 7 days idle'], ['14', 'Stuck after 14 days idle'], ['30', 'Stuck after 30 days idle']]} />
        {busy && <span className="small muted">Working…</span>}
      </div>
      <Message kind={msg?.kind}>{msg?.text}</Message>
      {r && (
        <>
          {r.truncated && <Message>Only the newest 20,000 leads are included. Choose a shorter period for exact numbers.</Message>}
          <StatRow>
            <Stat label="Leads" value={r.total} note={r.pipeline.name} />
            <Stat label="Won" value={r.won} note={r.total ? `${Math.round((r.won / r.total) * 1000) / 10}% of leads` : undefined} />
            <Stat label="Typical time to win" value={r.timeToWin.median === null ? '—' : `${r.timeToWin.median} days`} note={r.timeToWin.p90 !== null ? `9 in 10 within ${r.timeToWin.p90} days` : undefined} />
            <Stat label="Typical first contact" value={durationText(r.firstResponse.median)} note={r.firstResponse.count ? `connected call, ${r.firstResponse.count} leads` : 'no connected calls yet'} />
          </StatRow>
          <Tabs value={tab} onChange={setTab} items={[['flow', 'Flow'], ['paths', 'Top paths'], ['time', 'Time between steps'], ['drop', 'Where they drop'], ['cohorts', 'Weekly cohorts'], ['touch', 'Touchpoints']]} />

          {tab === 'flow' && (
            <Card title="Stage flow" actions={<span className="small muted">First 6 steps; hover for numbers</span>}>
              {r.sankey.nodes.length ? <JourneyFlow nodes={r.sankey.nodes} links={r.sankey.links} names={r.stageNames} kinds={kinds} order={order} /> : <Empty>No leads in this period.</Empty>}
            </Card>
          )}

          {tab === 'paths' && (
            <Card title="Most common paths" actions={r.otherPaths ? <span className="small muted">{r.otherPaths} rarer paths not shown</span> : undefined}>
              <DataTable rows={r.paths} rowKey={(p) => p.steps.join('>')} empty="No leads in this period." columns={[
                { key: 'p', label: 'Path', render: (p) => <PathChips steps={p.steps} names={name} /> },
                { key: 'n', label: 'Leads', align: 'right', render: (p) => <span title={`${p.share}% of leads`}>{p.count} <span className="small muted">({p.share}%)</span></span> },
                { key: 'o', label: 'Outcome', render: (p) => <span className="small">{p.won ? <Badge tone="ok">{p.won} won</Badge> : null} {p.lost ? <Badge tone="bad">{p.lost} lost</Badge> : null} {p.open ? <Badge tone="grey">{p.open} open</Badge> : null}</span> },
                { key: 't', label: 'Typical length', align: 'right', render: (p) => (p.medianDays === null ? '—' : `${p.medianDays} days`) },
              ]} />
            </Card>
          )}

          {tab === 'time' && (
            <>
              <Card title="Time between steps">
                <DataTable rows={r.transitions} rowKey={(t) => `${t.from}>${t.to}`} empty="No stage moves yet." columns={[
                  { key: 'm', label: 'Move', render: (t) => <PathChips steps={[t.from, t.to]} names={name} /> },
                  { key: 'c', label: 'Leads', align: 'right', render: (t) => t.count },
                  { key: 'md', label: 'Typical (median)', align: 'right', render: (t) => durationText(t.median) },
                  { key: 'p75', label: '3 in 4 within', align: 'right', render: (t) => durationText(t.p75) },
                  { key: 'p90', label: '9 in 10 within', align: 'right', render: (t) => durationText(t.p90) },
                ]} />
              </Card>
              <Card title="Time spent in each stage" actions={<span className="small muted">for leads that moved on</span>}>
                <DataTable rows={r.dwell} rowKey={(d) => d.stageId} columns={[
                  { key: 's', label: 'Stage', render: (d) => name(d.stageId) },
                  { key: 'e', label: 'Entered', align: 'right', render: (d) => d.entered },
                  { key: 'md', label: 'Typical', align: 'right', render: (d) => durationText(d.median) },
                  { key: 'p90', label: '9 in 10 within', align: 'right', render: (d) => durationText(d.p90) },
                ]} />
              </Card>
              <Card title="Time to win">
                {!r.timeToWin.count ? <Empty>No wins in this group yet.</Empty> : (
                  <div className="grid gap-2" role="table" aria-label="Wins by time taken">
                    {r.timeToWin.buckets.map((b) => (
                      <div key={b.label} role="row" className="grid grid-cols-[110px_1fr_40px] items-center gap-2 text-sm" title={`${b.label}: ${b.count} wins`}>
                        <span role="cell" className="muted">{b.label}</span>
                        <span role="cell" className="h-3 rounded-sm bg-line"><span className="block h-3 rounded-sm bg-brand" style={{ width: `${(b.count / maxBucket) * 100}%` }} /></span>
                        <span role="cell" className="text-right tabular-nums">{b.count}</span>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            </>
          )}

          {tab === 'drop' && (
            <Card title="Where leads drop" actions={<span className="small muted">Stuck = still in the stage with nothing done for {r.stuckDays} days</span>}>
              <DataTable rows={r.dropoff} rowKey={(d) => d.stageId} empty="No leads in this period." columns={[
                { key: 's', label: 'Stage', render: (d) => <b>{name(d.stageId)}</b> },
                { key: 'r', label: 'Reached', align: 'right', render: (d) => d.reached },
                { key: 'm', label: 'Moved on', align: 'right', render: (d) => d.movedOn },
                { key: 'l', label: 'Lost here', align: 'right', render: (d) => (d.lost ? <button type="button" className="link-btn text-brand underline" title="Make a lead list" onClick={() => makeList(d.stageId, 'lost')}>{d.lost}</button> : 0) },
                { key: 'o', label: 'Still here', align: 'right', render: (d) => (d.open ? <button type="button" className="link-btn text-brand underline" title="Make a lead list" onClick={() => makeList(d.stageId, 'open')}>{d.open}</button> : 0) },
                { key: 'k', label: 'Stuck', align: 'right', render: (d) => (d.stuck ? <button type="button" className="link-btn text-brand underline" title="Make a lead list" onClick={() => makeList(d.stageId, 'stuck')}>{d.stuck}</button> : 0) },
                { key: 'd', label: 'Drop rate', render: (d) => <span className="flex items-center gap-2"><span className="h-2 w-24 rounded-sm bg-line"><span className="block h-2 rounded-sm" style={{ width: `${d.dropRate}%`, background: "var(--bad)" }} /></span><span className="tabular-nums">{d.dropRate}%</span></span> },
                { key: 'w', label: 'Top lost reasons', render: (d) => <span className="small muted">{d.reasons.map((x) => `${x.reason} (${x.count})`).join(', ') || '—'}</span> },
              ]} />
              <p className="small muted mb-0">Click a number to save those leads as a lead list for follow-up.</p>
            </Card>
          )}

          {tab === 'cohorts' && (
            <Card title="Weekly cohorts" actions={<span className="small muted">Leads grouped by the week they came in; share won within 7, 30 and 90 days</span>}>
              <DataTable rows={r.cohorts.slice().reverse()} rowKey={(c) => c.week} empty="No leads in this period." columns={[
                { key: 'w', label: 'Week of', render: (c) => new Date(`${c.week}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) },
                { key: 'n', label: 'Leads', align: 'right', render: (c) => c.leads },
                ...([['won7Pct', 'Won in 7 days', 7], ['won30Pct', 'in 30 days', 30], ['won90Pct', 'in 90 days', 90]] as const).map(([k, label, days]) => ({
                  key: k, label, align: 'right' as const,
                  render: (c: Report['cohorts'][number]) => (c.ageDays < days ? <span className="muted" title="Too recent to know yet">…</span> : <span className="inline-block min-w-12 rounded px-1 tabular-nums" style={{ background: `color-mix(in srgb, var(--brand) ${Math.min(100, c[k] * 2)}%, transparent)`, color: c[k] > 30 ? '#fff' : undefined }}>{c[k]}%</span>),
                })),
                { key: 'l', label: 'Lost', align: 'right', render: (c) => c.lost },
              ]} />
            </Card>
          )}

          {tab === 'touch' && (
            <Card title="Touchpoint paths" actions={<span className="small muted">Channel, website visits, connected calls and email opens or clicks, in order, up to the win</span>}>
              <DataTable rows={r.touchPaths} rowKey={(t) => t.steps.join('>')} empty="No touchpoints recorded for these leads." columns={[
                { key: 'p', label: 'Path', render: (t) => <PathChips steps={t.steps} names={(k) => r.touchNames[k] ?? k} /> },
                { key: 'n', label: 'Leads', align: 'right', render: (t) => t.count },
                { key: 'w', label: 'Won', align: 'right', render: (t) => t.won },
                { key: 'r', label: 'Win rate', align: 'right', render: (t) => `${t.winRate}%` },
              ]} />
            </Card>
          )}
          <p className="small muted">Only leads you can see on dashboards are counted. Leads are counted from when they came in; a lead moved back and forth shows each move.</p>
        </>
      )}
    </>
  );
}
