'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { Badge, Card, DataTable, Message, PageHeader, Select, Stat, StatRow, Tabs } from '@/components/ui';
import { LandingBlocks, type LandingBlock } from '@/components/marketing/LandingBlocks';
import { api, ApiError } from '@/lib/api';
import { heatColor } from '@/lib/heat-colors';

interface Cell { col: number; row: number; count: number; heat: number }
interface Result { key: string; share: number; views: number; submissions: number; conversion: number; confidence: number | null }
interface Insights {
  abActive: boolean; abStartedAt: string | null; abWinner: string | null; heatmapOn: boolean; results: Result[]; variant: string; blocks: LandingBlock[]; brandColor: string;
  clicks: number; heat: { block: number; clicks: number; cells: Cell[] }[]; reach: number[]; visitors: number;
}
const COLS = 20, ROWS = 10;

/** Landing page results: A/B test numbers per version, click heatmap and how far visitors scroll. */
export default function LandingInsights() {
  const { id } = useParams<{ id: string }>();
  const [d, setD] = useState<Insights | null>(null);
  const [err, setErr] = useState('');
  const [variant, setVariant] = useState('A');
  const [device, setDevice] = useState<'all' | 'mobile' | 'desktop'>('all');
  const [days, setDays] = useState('30');
  const [view, setView] = useState<'clicks' | 'scroll'>('clicks');
  const load = useCallback(() => api<Insights>(`/api/v1/landing-pages/${id}/insights?variant=${variant}&device=${device}&days=${days}`).then(setD).catch((e) => setErr(e instanceof ApiError ? e.message : 'Failed')), [id, variant, device, days]);
  useEffect(() => { load(); }, [load]);
  if (!d) return <>{err ? <Message kind="error">{err}</Message> : <div className="card muted">Loading…</div>}</>;
  const best = d.results.slice().sort((a, b) => b.conversion - a.conversion)[0];
  return (
    <>
      <PageHeader title="Results & heatmap" note={<><Link href={`/app/landing-pages/${id}`}>Back to the page editor</Link>{d.abActive && d.abStartedAt ? ` · test running since ${new Date(d.abStartedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}` : d.abWinner ? ` · last test won by version ${d.abWinner}` : ''}</>} />
      <Message kind="error">{err}</Message>
      {d.results.length > 1 && (
        <Card title="A/B test">
          <DataTable rows={d.results} rowKey={(r) => r.key} columns={[
            { key: 'k', label: 'Version', render: (r) => <>{r.key} {d.abActive && r.key === best.key && best.conversion > 0 && <Badge tone="ok">Leading</Badge>}</> },
            { key: 's', label: 'Share', align: 'right', render: (r) => `${r.share}%` },
            { key: 'v', label: 'Views', align: 'right', render: (r) => r.views },
            { key: 'e', label: 'Enquiries', align: 'right', render: (r) => r.submissions },
            { key: 'c', label: 'Conversion', align: 'right', render: (r) => `${r.conversion}%` },
            { key: 'f', label: 'Sure it differs from A', align: 'right', render: (r) => (r.confidence === null ? '—' : `${r.confidence}%`) },
          ]} />
          <p className="small muted mb-0">Wait until a version is at least 95% sure before choosing it. Stop the test from the page editor.</p>
        </Card>
      )}
      <Card title="Heatmap" actions={<>
        {d.results.length > 1 && <Select className="w-auto" aria-label="Version" value={variant} onChange={(e) => setVariant(e.target.value)} options={d.results.map((r) => [r.key, `Version ${r.key}`])} />}
        <Select className="w-auto" aria-label="Device" value={device} onChange={(e) => setDevice(e.target.value as typeof device)} options={[['all', 'All devices'], ['desktop', 'Computers'], ['mobile', 'Phones']]} />
        <Select className="w-auto" aria-label="Period" value={days} onChange={(e) => setDays(e.target.value)} options={[['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days']]} />
      </>}>
        {!d.heatmapOn && <Message>Recording is switched off for this page (page editor → Page).</Message>}
        <StatRow>
          <Stat label="Clicks recorded" value={d.clicks} />
          <Stat label="Visitors (scroll)" value={d.visitors} />
          <Stat label="Reached the last block" value={`${d.reach[d.reach.length - 1] ?? 0}%`} />
          <Stat label="Most clicked block" value={d.heat.slice().sort((a, b) => b.clicks - a.clicks)[0]?.clicks ? `#${d.heat.slice().sort((a, b) => b.clicks - a.clicks)[0].block + 1}` : '—'} />
        </StatRow>
        <Tabs value={view} onChange={setView} items={[['clicks', 'Where people click'], ['scroll', 'How far people scroll']]} />
        <div className="lp-shell overflow-hidden rounded-xl border border-line" style={{ '--lp': d.brandColor, minHeight: 0 } as React.CSSProperties}>
          <LandingBlocks blocks={d.blocks} form={() => <div className="lp-form lp-muted">Enquiry form</div>} overlay={(i) => (
            <div className="pointer-events-none absolute inset-0" aria-hidden="true">
              {view === 'clicks'
                ? (d.heat[i]?.cells ?? []).map((c) => (
                  <span key={`${c.col}-${c.row}`} className="absolute rounded-full" title={`${c.count} clicks`}
                    style={{ left: `${(c.col / COLS) * 100}%`, top: `${(c.row / ROWS) * 100}%`, width: `${100 / COLS}%`, height: `${100 / ROWS}%`, background: `radial-gradient(closest-side, ${heatColor(c.heat)}, transparent)`, transform: 'scale(1.8)' }} />
                ))
                : <span className="absolute right-2 top-2 rounded-md bg-black/70 px-2 py-1 text-xs font-bold text-white">{d.reach[i] ?? 0}% reached</span>}
              {view === 'scroll' && <span className="absolute inset-0" style={{ background: `rgba(220, 38, 38, ${((100 - (d.reach[i] ?? 0)) / 100) * 0.35})` }} />}
            </div>
          )} />
        </div>
        <p className="small muted">Clicks are placed inside each block, so the map fits any screen. Redder = more clicks (or, for scrolling, fewer people got that far). No names, text or form answers are recorded.</p>
      </Card>
    </>
  );
}
