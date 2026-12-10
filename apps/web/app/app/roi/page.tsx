'use client';

import { useCallback, useEffect, useState } from 'react';
import { parseCsv } from '@ubos/shared';
import { useShell } from '@/components/AppShell';
import { askConfirm } from '@/components/Dialogs';
import { PickWorkspace } from '@/components/PickWorkspace';
import { api, ApiError } from '@/lib/api';
import { inr, toPaise } from '@/lib/money';

type Opt = { value: string; label: string };
interface Row { channel: string; campaign: string | null; label: string; spendPaise: number; leads: number; won: number; revenuePaise: number; wonValuePaise: number; clicks: number; cplPaise: number | null; cpsPaise: number | null; conversion: number; roi: number | null; roas: number | null }
interface Roi { from: string; to: string; rows: Row[]; totals: Omit<Row, 'channel' | 'campaign' | 'label' | 'clicks'>; untrackedLeads: number; channels: Opt[] }
interface Spend { id: string; day: string; channel: string; channelLabel: string; campaign: string | null; amountPaise: number; clicks: number | null; impressions: number | null; origin: string }
const istDay = (offset = 0) => new Date(Date.now() + offset * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const RANGES: [string, string, () => [string, string]][] = [
  ['this_month', 'This month', () => { const t = istDay(); return [`${t.slice(0, 8)}01`, t]; }],
  ['last_month', 'Last month', () => { const t = new Date(`${istDay().slice(0, 8)}01T12:00:00+05:30`); const end = new Date(t.getTime() - 86_400_000); const e = end.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }); return [`${e.slice(0, 8)}01`, e]; }],
  ['last_90', 'Last 90 days', () => [istDay(-89), istDay()]],
];
const money = (p: number | null) => (p === null ? '—' : p >= 1e7 ? `₹${(p / 1e7).toFixed(1)} L` : inr(p));

/** Source ROI: which channels and campaigns bring leads, sales and money for what they cost; and the ad spend. */
export default function RoiPage() {
  const { me, version } = useShell();
  const [tab, setTab] = useState<'report' | 'spend'>('report');
  const [range, setRange] = useState(RANGES[0][2]());
  const [rangeKey, setRangeKey] = useState('this_month');
  const [model, setModel] = useState<'first' | 'last'>('first');
  const [groupBy, setGroupBy] = useState<'channel' | 'campaign'>('channel');
  const [d, setD] = useState<Roi | null>(null);
  const [spend, setSpend] = useState<{ rows: Spend[]; totalPaise: number } | null>(null);
  const [msg, setMsg] = useState<{ type: 'error' | 'notice'; text: string } | null>(null);
  const load = useCallback(() => {
    if (!me.currentWorkspaceId) return;
    const qs = `from=${range[0]}&to=${range[1]}`;
    api<Roi>(`/api/v1/roi?${qs}&model=${model}&groupBy=${groupBy}`).then(setD).catch((e) => setMsg({ type: 'error', text: e instanceof ApiError ? e.message : 'Failed' }));
    api<{ rows: Spend[]; totalPaise: number }>(`/api/v1/ad-spend?${qs}`).then(setSpend).catch(() => setSpend(null));
  }, [range, model, groupBy, me.currentWorkspaceId]);
  useEffect(() => { load(); }, [load, version]);
  if (!me.currentWorkspaceId) return <><div className="page-head"><h1>Source ROI</h1></div><PickWorkspace text="Ad spend and ROI are kept per business line." /></>;
  const t = d?.totals;
  return (
    <>
      <div className="page-head">
        <div><h1>Source ROI</h1><p className="muted small page-note">Leads that came in during the period, credited to the channel of their first (or last) enquiry, against what you spent. Revenue is money actually received from those leads.</p></div>
        <div className="row roi-controls">
          <select className="input" aria-label="Period" value={rangeKey} onChange={(e) => { const r = RANGES.find((x) => x[0] === e.target.value); setRangeKey(e.target.value); if (r) setRange(r[2]()); }}>
            {RANGES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}<option value="custom">Custom…</option>
          </select>
          {rangeKey === 'custom' && <><input className="input" type="date" aria-label="From" value={range[0]} onChange={(e) => setRange([e.target.value, range[1]])} /><input className="input" type="date" aria-label="To" value={range[1]} onChange={(e) => setRange([range[0], e.target.value])} /></>}
        </div>
      </div>
      <div className="dash-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'report'} className={`dash-tab ${tab === 'report' ? 'on' : ''}`} onClick={() => setTab('report')}>ROI report</button>
        <button role="tab" aria-selected={tab === 'spend'} className={`dash-tab ${tab === 'spend' ? 'on' : ''}`} onClick={() => setTab('spend')}>Ad spend</button>
      </div>
      {msg && <div className={msg.type}>{msg.text}</div>}
      {tab === 'report' ? (!d || !t ? <div className="card muted">Loading…</div> : (
        <>
          <div className="roi-tiles">
            <div className="card"><span className="small muted">Spent</span><b>{money(t.spendPaise)}</b></div>
            <div className="card"><span className="small muted">Leads</span><b>{t.leads}</b><span className="small muted">{money(t.cplPaise)} per lead</span></div>
            <div className="card"><span className="small muted">Sales</span><b>{t.won}</b><span className="small muted">{t.conversion}% · {money(t.cpsPaise)} per sale</span></div>
            <div className="card"><span className="small muted">Money received</span><b>{money(t.revenuePaise)}</b><span className="small muted">deal value won {money(t.wonValuePaise)}</span></div>
            <div className="card"><span className="small muted">ROI</span><b className={t.roi !== null && t.roi < 0 ? 'roi-bad' : 'roi-good'}>{t.roi === null ? '—' : `${t.roi}%`}</b><span className="small muted">{t.roas === null ? 'enter ad spend' : `₹${t.roas} back per ₹1`}</span></div>
          </div>
          <div className="card">
            <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <div className="seg" role="tablist" aria-label="Credit">
                <button role="tab" aria-selected={model === 'first'} className={`seg-btn ${model === 'first' ? 'on' : ''}`} onClick={() => setModel('first')}>First touch</button>
                <button role="tab" aria-selected={model === 'last'} className={`seg-btn ${model === 'last' ? 'on' : ''}`} onClick={() => setModel('last')}>Last touch</button>
              </div>
              <div className="seg" role="tablist" aria-label="Group">
                <button role="tab" aria-selected={groupBy === 'channel'} className={`seg-btn ${groupBy === 'channel' ? 'on' : ''}`} onClick={() => setGroupBy('channel')}>By channel</button>
                <button role="tab" aria-selected={groupBy === 'campaign'} className={`seg-btn ${groupBy === 'campaign' ? 'on' : ''}`} onClick={() => setGroupBy('campaign')}>By campaign</button>
              </div>
            </div>
            {!d.rows.length ? <div className="empty muted">No leads or spend in this period.</div> : (
              <div className="table-wrap">
                <table className="table roi-table" data-cards>
                  <thead><tr><th>{groupBy === 'channel' ? 'Channel' : 'Channel / campaign'}</th><th className="num">Spent</th><th className="num">Leads</th><th className="num">Cost / lead</th><th className="num">Sales</th><th className="num">Cost / sale</th><th className="num">Received</th><th className="num">ROI</th></tr></thead>
                  <tbody>{d.rows.map((r) => (
                    <tr key={`${r.channel}|${r.campaign}`}>
                      <td data-label="Source"><b>{r.label}</b>{r.campaign && <div className="small muted">{r.campaign}</div>}</td>
                      <td className="num" data-label="Spent">{money(r.spendPaise)}</td>
                      <td className="num" data-label="Leads">{r.leads}</td>
                      <td className="num" data-label="Cost / lead">{money(r.cplPaise)}</td>
                      <td className="num" data-label="Sales">{r.won}{r.leads ? <span className="small muted"> ({r.conversion}%)</span> : null}</td>
                      <td className="num" data-label="Cost / sale">{money(r.cpsPaise)}</td>
                      <td className="num" data-label="Received">{money(r.revenuePaise)}</td>
                      <td className="num" data-label="ROI"><b className={r.roi !== null && r.roi < 0 ? 'roi-bad' : 'roi-good'}>{r.roi === null ? '—' : `${r.roi}%`}</b></td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
            {d.untrackedLeads > 0 && <p className="small muted">{d.untrackedLeads} lead(s) came in before tracking started (or by import); they are counted under their lead source.</p>}
          </div>
        </>
      )) : <SpendTab channels={d?.channels ?? []} spend={spend} reload={load} setMsg={setMsg} />}
    </>
  );
}

function SpendTab({ channels, spend, reload, setMsg }: { channels: Opt[]; spend: { rows: Spend[]; totalPaise: number } | null; reload: () => void; setMsg: (m: { type: 'error' | 'notice'; text: string } | null) => void }) {
  const [f, setF] = useState({ day: istDay(), channel: 'facebook', campaign: '', amount: '', clicks: '' });
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ rows: Record<string, string>[]; check: { ok: boolean; rows: number; errors: { line: number; errors: string[] }[]; totalPaise: number } } | null>(null);
  const add = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setMsg(null);
    try { await api('/api/v1/ad-spend', { method: 'POST', body: { day: f.day, channel: f.channel, campaign: f.campaign || null, amountPaise: toPaise(f.amount) ?? 0, clicks: f.clicks ? Number(f.clicks) : null } }); setF({ ...f, campaign: '', amount: '', clicks: '' }); setMsg({ type: 'notice', text: 'Spend added.' }); reload(); }
    catch (x) { setMsg({ type: 'error', text: x instanceof ApiError ? x.message : 'Failed' }); }
    setBusy(false);
  };
  const pick = async (file: File) => {
    const grid = parseCsv(await file.text());
    const [head, ...body] = grid;
    const rows = body.filter((r) => r.some((c) => c.trim())).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
    if (!rows.length) return setMsg({ type: 'error', text: 'The file has no rows' });
    try { const check = await api<{ ok: boolean; rows: number; errors: { line: number; errors: string[] }[]; totalPaise: number }>('/api/v1/ad-spend/import', { method: 'POST', body: { rows, dryRun: true } }); setPreview({ rows, check }); }
    catch (x) { setMsg({ type: 'error', text: x instanceof ApiError ? x.message : 'Failed' }); }
  };
  return (
    <>
      <div className="roi-spend">
        <form className="card" onSubmit={add}>
          <h2>Add spend</h2>
          <div className="form-two">
            <div className="field"><label htmlFor="sp-day">Day</label><input id="sp-day" className="input" type="date" max={istDay()} value={f.day} onChange={(e) => setF({ ...f, day: e.target.value })} required /></div>
            <div className="field"><label htmlFor="sp-ch">Channel</label><select id="sp-ch" className="input" value={f.channel} onChange={(e) => setF({ ...f, channel: e.target.value })}>{channels.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</select></div>
          </div>
          <div className="field"><label htmlFor="sp-camp">Campaign (as in your ad account / utm_campaign)</label><input id="sp-camp" className="input" value={f.campaign} onChange={(e) => setF({ ...f, campaign: e.target.value })} maxLength={120} /></div>
          <div className="form-two">
            <div className="field"><label htmlFor="sp-amt">Amount (₹)</label><input id="sp-amt" className="input" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} required /></div>
            <div className="field"><label htmlFor="sp-cl">Clicks (optional)</label><input id="sp-cl" className="input" inputMode="numeric" value={f.clicks} onChange={(e) => setF({ ...f, clicks: e.target.value.replace(/\D/g, '') })} /></div>
          </div>
          <button className="btn" disabled={busy || !f.amount}>Add</button>
        </form>
        <div className="card">
          <h2>Import from CSV</h2>
          <p className="small muted">Columns: <b>date</b> (YYYY-MM-DD or DD/MM/YYYY), <b>channel</b>, <b>campaign</b>, <b>amount</b> (₹), clicks, impressions. Facebook and Google Ads exports work after renaming the columns. Importing the same day, channel and campaign again replaces the amount.</p>
          <label className="btn outline">Choose CSV file<input hidden type="file" accept=".csv,text/csv" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) pick(file); }} /></label>
          {preview && (
            <div style={{ marginTop: 10 }}>
              {preview.check.ok ? <p className="small"><b>{preview.check.rows}</b> line(s), total <b>{inr(preview.check.totalPaise)}</b>. Ready to import.</p> : <div className="error small">{preview.check.errors.map((e) => <div key={e.line}>Line {e.line}: {e.errors.join(', ')}</div>)}</div>}
              <div className="row"><button className="btn sm ghost" onClick={() => setPreview(null)}>Cancel</button>{preview.check.ok && <button className="btn sm" disabled={busy} onClick={async () => { setBusy(true); try { const r = await api<{ added: number; updated: number }>('/api/v1/ad-spend/import', { method: 'POST', body: { rows: preview.rows } }); setMsg({ type: 'notice', text: `Imported: ${r.added} added, ${r.updated} updated.` }); setPreview(null); reload(); } catch (x) { setMsg({ type: 'error', text: x instanceof ApiError ? x.message : 'Failed' }); } setBusy(false); }}>Import</button>}</div>
            </div>
          )}
        </div>
      </div>
      <div className="card" style={{ padding: 0 }}>
        {!spend ? <div className="muted" style={{ padding: 16 }}>Loading…</div> : !spend.rows.length ? <div className="empty muted">No spend entered for this period.</div> : (
          <div className="table-wrap">
            <table className="table" data-cards>
              <thead><tr><th>Day</th><th>Channel</th><th>Campaign</th><th className="num">Amount</th><th className="num">Clicks</th><th /></tr></thead>
              <tbody>{spend.rows.map((r) => (
                <tr key={r.id}>
                  <td data-label="Day">{r.day}</td><td data-label="Channel">{r.channelLabel}</td><td data-label="Campaign">{r.campaign ?? '—'}</td>
                  <td className="num" data-label="Amount">{inr(r.amountPaise)}</td><td className="num" data-label="Clicks">{r.clicks ?? '—'}</td>
                  <td><button className="btn sm ghost" onClick={async () => { if (await askConfirm(`Remove ${inr(r.amountPaise)} for ${r.channelLabel} on ${r.day}? It is archived, not deleted.`)) { await api(`/api/v1/ad-spend/${r.id}/archive`, { method: 'POST' }); reload(); } }}>Remove</button></td>
                </tr>
              ))}</tbody>
              <tfoot><tr><td colSpan={3}><b>Total</b></td><td className="num"><b>{inr(spend.totalPaise)}</b></td><td colSpan={2} /></tr></tfoot>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
