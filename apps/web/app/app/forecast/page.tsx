'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useShell } from '@/components/AppShell';
import { api, ApiError } from '@/lib/api';
import { inr } from '@/lib/money';

interface Totals { won: number; commit: number; bestCase: number; pipeline: number; weighted: number; wonCount: number; commitCount: number; bestCaseCount: number; pipelineCount: number }
interface Att { percent: number; gapPaise: number }
interface Group extends Totals { key: string; name: string; quota: number | null; attainment: Att | null }
interface Deal { id: string; name: string; owner: string | null; stage: string; stageColor: string | null; probability: number; valuePaise: number; expectedCloseAt: string | null; category: string; workspace: string; canEdit: boolean }
interface Data {
  period: { key: string; label: string; kind: 'month' | 'quarter'; offset: number };
  hasValueField: boolean; totals: Totals & { quota: number | null; attainment: Att | null }; groups: Group[];
  undated: { count: number; valuePaise: number }; deals: Deal[]; trend: { day: string; won: number; commit: number; bestCase: number; weighted: number }[];
  moved: { id: string; leadId: string; name: string; text: string | null; by: string; at: string }[]; categories: { value: string; label: string }[]; canSetQuotas: boolean;
}
const CAT_TONE: Record<string, string> = { commit: 'ok', best_case: 'warn', pipeline: 'grey', omitted: 'bad' };
const istDay = (d: string | null) => (d ? new Date(d).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) : '');
const short = (p: number) => (p >= 1e9 ? `₹${(p / 1e9).toFixed(1)} Cr` : p >= 1e7 ? `₹${(p / 1e7).toFixed(1)} L` : inr(p));

/** Sales forecast: won, commit, best case, pipeline and weighted for a month or quarter, against quotas. */
export default function ForecastPage() {
  const { version } = useShell();
  const [period, setPeriod] = useState<'month' | 'quarter'>('month');
  const [offset, setOffset] = useState(0);
  const [groupBy, setGroupBy] = useState<'owner' | 'team' | 'workspace'>('owner');
  const [d, setD] = useState<Data | null>(null);
  const [msg, setMsg] = useState<{ type: 'error' | 'notice'; text: string } | null>(null);
  const [saving, setSaving] = useState('');

  const load = useCallback(() => api<Data>(`/api/v1/forecast?period=${period}&offset=${offset}&groupBy=${groupBy}`).then(setD).catch((e) => setMsg({ type: 'error', text: e instanceof ApiError ? e.message : 'Failed' })), [period, offset, groupBy]);
  useEffect(() => { load(); }, [load, version]);

  const save = async (deal: Deal, body: Record<string, unknown>) => {
    setSaving(deal.id); setMsg(null);
    try { await api(`/api/v1/leads/${deal.id}/forecast`, { method: 'PATCH', body }); await load(); }
    catch (e) { setMsg({ type: 'error', text: e instanceof ApiError ? e.message : 'Failed' }); }
    setSaving('');
  };

  const t = d?.totals;
  const max = Math.max(1, ...(d?.groups ?? []).map((g) => Math.max(g.pipeline, g.quota ?? 0)));
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Forecast</h1>
          <p className="muted small page-note">Deals won in the period plus open deals expected to close in it. Set a close date and a category on each deal; quotas come from Goals (won value).</p>
        </div>
        <div className="row fc-controls">
          <div className="seg" role="tablist" aria-label="Period">
            {(['month', 'quarter'] as const).map((p) => <button key={p} role="tab" aria-selected={period === p} className={`seg-btn ${period === p ? 'on' : ''}`} onClick={() => { setPeriod(p); setOffset(0); }}>{p === 'month' ? 'Month' : 'Quarter'}</button>)}
          </div>
          <div className="row fc-nav">
            <button className="btn sm ghost" aria-label="Previous period" onClick={() => setOffset(offset - 1)}>‹</button>
            <b className="fc-label">{d?.period.label ?? '…'}</b>
            <button className="btn sm ghost" aria-label="Next period" onClick={() => setOffset(offset + 1)}>›</button>
            {offset !== 0 && <button className="btn sm ghost" onClick={() => setOffset(0)}>Now</button>}
          </div>
        </div>
      </div>
      {msg && <div className={msg.type}>{msg.text}</div>}
      {!d || !t ? <div className="card muted">Loading…</div> : (
        <>
          {!d.hasValueField && <div className="notice">No business line has a deal value field yet, so amounts show ₹0. Pick a value field under Workspaces → settings (e.g. “Deal value”); counts still work.</div>}
          <div className="fc-tiles">
            <Tile label="Won" value={t.won} count={t.wonCount} tone="ok" />
            <Tile label="Commit" value={t.commit} count={t.commitCount} hint="won + commit" />
            <Tile label="Best case" value={t.bestCase} count={t.bestCaseCount} hint="commit + best case" />
            <Tile label="Pipeline" value={t.pipeline} count={t.pipelineCount} hint="everything closing" />
            <Tile label="Weighted" value={t.weighted} hint="won + value × stage chance" />
            <div className="card fc-tile">
              <span className="small muted">Quota</span>
              <b>{t.quota ? short(t.quota) : '—'}</b>
              <span className="small">{t.attainment ? <><b className={t.attainment.percent >= 100 ? 'fc-good' : ''}>{t.attainment.percent}%</b> won{t.attainment.gapPaise ? ` · ${short(t.attainment.gapPaise)} to go` : ''}</> : d.canSetQuotas ? <Link href="/app/goals">Set quotas in Goals</Link> : 'No quota set'}</span>
            </div>
          </div>
          {d.undated.count > 0 && <div className="notice small">{d.undated.count} open deal(s){d.undated.valuePaise ? ` worth ${short(d.undated.valuePaise)}` : ''} have no expected close date and are in no forecast. Add dates on the lead page or below once they are dated.</div>}

          <div className="card fc-card">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <h2 style={{ margin: 0 }}>By {groupBy === 'owner' ? 'person' : groupBy === 'team' ? 'team' : 'business line'}</h2>
              <select className="input fc-group" value={groupBy} onChange={(e) => setGroupBy(e.target.value as typeof groupBy)} aria-label="Group by">
                <option value="owner">By person</option><option value="team">By team</option><option value="workspace">By business line</option>
              </select>
            </div>
            {!d.groups.length ? <div className="empty muted">Nothing won or expected to close in {d.period.label}.</div> : (
              <div className="table-wrap">
                <table className="table fc-table" data-cards>
                  <thead><tr><th>Name</th><th className="num">Won</th><th className="num">Commit</th><th className="num">Best case</th><th className="num">Pipeline</th><th className="num">Weighted</th><th className="num">Quota</th><th style={{ minWidth: 160 }}>Progress</th></tr></thead>
                  <tbody>
                    {d.groups.map((g) => (
                      <tr key={g.key}>
                        <td data-label="Name"><b>{g.name}</b></td>
                        <td className="num" data-label="Won">{short(g.won)}</td>
                        <td className="num" data-label="Commit">{short(g.commit)}</td>
                        <td className="num" data-label="Best case">{short(g.bestCase)}</td>
                        <td className="num" data-label="Pipeline">{short(g.pipeline)}</td>
                        <td className="num" data-label="Weighted">{short(g.weighted)}</td>
                        <td className="num" data-label="Quota">{g.quota ? short(g.quota) : '—'}{g.attainment && <div className="small muted">{g.attainment.percent}%</div>}</td>
                        <td data-label="Progress">
                          <div className="fc-bar" title={`Won ${short(g.won)} · Commit ${short(g.commit)} · Best ${short(g.bestCase)} · Pipeline ${short(g.pipeline)}`}>
                            <span className="p" style={{ width: `${(g.pipeline / max) * 100}%` }} />
                            <span className="b" style={{ width: `${(g.bestCase / max) * 100}%` }} />
                            <span className="c" style={{ width: `${(g.commit / max) * 100}%` }} />
                            <span className="w" style={{ width: `${(g.won / max) * 100}%` }} />
                            {g.quota ? <i style={{ left: `${Math.min(100, (g.quota / max) * 100)}%` }} title="Quota" /> : null}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="fc-legend small muted"><span><i className="w" /> Won</span><span><i className="c" /> Commit</span><span><i className="b" /> Best case</span><span><i className="p" /> Pipeline</span><span><i className="q" /> Quota</span></div>
          </div>

          <div className="fc-two">
            <div className="card fc-card">
              <h2>Open deals closing in {d.period.label}</h2>
              {!d.deals.length ? <div className="empty muted">No open deal has a close date in this period.</div> : (
                <ul className="fc-deals">
                  {d.deals.map((x) => (
                    <li key={x.id}>
                      <div className="fc-deal-main">
                        <Link href={`/app/leads/${x.id}`}><b>{x.name}</b></Link>
                        <span className="small muted"><span className="dot" style={{ background: x.stageColor ?? '#ccc' }} /> {x.stage} · {x.probability}% · {x.owner ?? 'Unassigned'}</span>
                      </div>
                      <b className="fc-deal-val">{short(x.valuePaise)}</b>
                      <div className="fc-deal-edit">
                        {x.canEdit ? (
                          <>
                            <select className="input sm" value={x.category} disabled={saving === x.id} aria-label={`Forecast category for ${x.name}`} onChange={(e) => save(x, { forecastCategory: e.target.value === 'pipeline' ? null : e.target.value })}>
                              {d.categories.map((c) => <option key={c.value} value={c.value}>{c.label.split(' (')[0]}</option>)}
                            </select>
                            <input className="input sm" type="date" value={istDay(x.expectedCloseAt)} disabled={saving === x.id} aria-label={`Expected close date for ${x.name}`} onChange={(e) => save(x, { expectedCloseAt: e.target.value || null })} />
                          </>
                        ) : <><span className={`badge ${CAT_TONE[x.category] ?? 'grey'}`}>{d.categories.find((c) => c.value === x.category)?.label.split(' (')[0]}</span><span className="small muted">{istDay(x.expectedCloseAt)}</span></>}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="fc-side">
              <div className="card fc-card">
                <h2>Trend</h2>
                <Trend rows={d.trend} />
              </div>
              <div className="card fc-card">
                <h2>What moved (14 days)</h2>
                {!d.moved.length ? <div className="small muted">No close dates or categories changed.</div> : (
                  <ul className="fc-moved">
                    {d.moved.map((m) => <li key={m.id}><Link href={`/app/leads/${m.leadId}`}>{m.name}</Link><div className="small">{m.text}</div><div className="small muted">{m.by} · {new Date(m.at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</div></li>)}
                  </ul>
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </>
  );
}

function Tile({ label, value, count, hint, tone }: { label: string; value: number; count?: number; hint?: string; tone?: string }) {
  return (
    <div className="card fc-tile">
      <span className="small muted">{label}</span>
      <b className={tone === 'ok' ? 'fc-good' : ''}>{short(value)}</b>
      <span className="small muted">{count !== undefined ? `${count} deal(s)` : ''}{count !== undefined && hint ? ' · ' : ''}{hint}</span>
    </div>
  );
}

/** Commit, best case and weighted as they stood each day (recorded on the first look of the day). */
function Trend({ rows }: { rows: Data['trend'] }) {
  if (rows.length < 2) return <div className="small muted">The trend builds up day by day: each day’s figures are kept the first time someone opens the forecast. {rows.length ? 'Today is recorded.' : ''}</div>;
  const W = 320, H = 120, pad = 6;
  const max = Math.max(1, ...rows.map((r) => Math.max(r.bestCase, r.weighted, r.commit)));
  const line = (k: 'commit' | 'bestCase' | 'weighted' | 'won') => rows.map((r, i) => `${pad + (i / (rows.length - 1)) * (W - 2 * pad)},${H - pad - (r[k] / max) * (H - 2 * pad)}`).join(' ');
  return (
    <>
      <svg viewBox={`0 0 ${W} ${H}`} className="fc-trend" role="img" aria-label="Forecast trend">
        <polyline points={line('bestCase')} className="b" /><polyline points={line('commit')} className="c" /><polyline points={line('weighted')} className="wt" /><polyline points={line('won')} className="w" />
      </svg>
      <div className="fc-legend small muted"><span><i className="w" /> Won</span><span><i className="c" /> Commit</span><span><i className="b" /> Best case</span><span><i className="wt" /> Weighted</span></div>
      <div className="small muted">{rows[0].day} → {rows[rows.length - 1].day}</div>
    </>
  );
}
