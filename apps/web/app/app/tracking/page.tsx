'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useShell } from '@/components/AppShell';
import { askConfirm } from '@/components/Dialogs';
import { shortUrl } from '@/components/tracking/LeadJourney';
import { api, ApiError } from '@/lib/api';

interface Site { id: string; name: string; domains: string[]; isActive: boolean; createdAt: string; snippet: string; last30: { visitors: number; known: number; pageviews: number } }
interface Visitor {
  id: string; site: string; firstSeenAt: string; lastSeenAt: string; visits: number; pageviews: number; device: string | null; firstReferrer: string | null;
  attribution: Record<string, string>; lastPage: { url: string; title: string | null } | null; leadId: string | null; customer: { id: string; name: string; company: string | null } | null;
}
interface Report { days: number; visitors: number; known: number; pageviews: number; conversionPct: number; topPages: { url: string; views: number }[]; referrers: { referrer: string; visitors: number }[] }
interface Detail { id: string; pages: { url: string; title: string | null; referrer: string | null; visitNo: number; at: string }[] }
const when = (d: string) => new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** Website visitors (6.4): tracking code for the business's websites, who is visiting, and which pages lead to enquiries. */
export default function TrackingPage() {
  const { version } = useShell();
  const [tab, setTab] = useState<'sites' | 'visitors' | 'report'>('sites');
  const [sites, setSites] = useState<Site[] | null>(null);
  const [msg, setMsg] = useState<{ type: 'error' | 'notice'; text: string } | null>(null);
  const [edit, setEdit] = useState<Site | 'new' | null>(null);
  const load = useCallback(() => api<Site[]>('/api/v1/tracking/sites').then((r) => { setSites(r); setMsg((m) => (m?.type === 'error' ? null : m)); }).catch((e) => setMsg({ type: 'error', text: e instanceof ApiError ? e.message : 'Failed' })), []);
  useEffect(() => { load(); }, [load, version]);
  const run = async (fn: () => Promise<string>) => {
    try { setMsg({ type: 'notice', text: await fn() }); load(); } catch (e) { setMsg({ type: 'error', text: e instanceof ApiError ? e.message : 'Failed' }); }
  };

  return (
    <div>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h1>Website visitors</h1>
        <button className="btn" onClick={() => setEdit('new')}>Add website</button>
      </div>
      <p className="muted">Put the tracking code on your website. You see which pages people read before they enquire, where they came from, and when a lead comes back.</p>
      {msg && <div className={msg.type}>{msg.text}</div>}
      <div className="chips" style={{ marginBottom: 12 }}>
        {(['sites', 'visitors', 'report'] as const).map((t) => <button key={t} className={`chip${tab === t ? ' on' : ''}`} onClick={() => setTab(t)}>{{ sites: 'Websites', visitors: 'Visitors', report: 'Report' }[t]}</button>)}
      </div>
      {tab === 'sites' && (
        !sites ? null : sites.length === 0 ? <div className="card muted">No website yet. Add your website to get its tracking code.</div> : sites.map((s) => (
          <div key={s.id} className="card">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <div><b>{s.name}</b> <span className={`badge ${s.isActive ? 'ok' : 'grey'}`}>{s.isActive ? 'On' : 'Off'}</span><div className="small muted">{s.domains.join(', ')}</div></div>
              <div className="row">
                <button className="btn sm ghost" onClick={() => setEdit(s)}>Edit</button>
                <button className="btn sm ghost" onClick={async () => {
                  if (s.isActive && !await askConfirm(`Switch off tracking for ${s.name}? Page views stop being recorded until you switch it on.`)) return;
                  run(async () => { await api(`/api/v1/tracking/sites/${s.id}`, { method: 'PATCH', body: { isActive: !s.isActive } }); return s.isActive ? 'Tracking switched off.' : 'Tracking switched on.'; });
                }}>{s.isActive ? 'Switch off' : 'Switch on'}</button>
              </div>
            </div>
            <div className="list-kpis" style={{ marginTop: 10 }}>
              <div><b>{s.last30.visitors}</b><span>visitors (30 days)</span></div>
              <div><b>{s.last30.pageviews}</b><span>pages seen</span></div>
              <div><b>{s.last30.known}</b><span>became enquiries</span></div>
            </div>
            <label className="small muted">Paste this just before &lt;/head&gt; on every page of the website:</label>
            <div className="row" style={{ alignItems: 'stretch' }}>
              <code className="snippet" style={{ flex: 1 }}>{s.snippet}</code>
              <button className="btn sm ghost" onClick={() => { navigator.clipboard?.writeText(s.snippet); setMsg({ type: 'notice', text: 'Tracking code copied.' }); }}>Copy</button>
            </div>
            <div className="small muted" style={{ marginTop: 6 }}>Forms and the chat button from UBOS on these pages pass the visitor along automatically, so their leads show the pages seen.</div>
          </div>
        ))
      )}
      {tab === 'visitors' && <Visitors sites={sites ?? []} />}
      {tab === 'report' && <SiteReport sites={sites ?? []} />}
      {edit && <SiteDialog site={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={(t) => { setEdit(null); setMsg({ type: 'notice', text: t }); load(); }} />}
    </div>
  );
}

function Visitors({ sites }: { sites: Site[] }) {
  const [known, setKnown] = useState<'' | '1' | '0'>('');
  const [siteId, setSiteId] = useState('');
  const [rows, setRows] = useState<Visitor[] | null>(null);
  const [open, setOpen] = useState<Visitor | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  useEffect(() => {
    const q = new URLSearchParams({ ...(known ? { known } : {}), ...(siteId ? { siteId } : {}) });
    api<Visitor[]>(`/api/v1/tracking/visitors?${q}`).then(setRows).catch(() => setRows([]));
  }, [known, siteId]);
  useEffect(() => { setDetail(null); if (open) api<Detail>(`/api/v1/tracking/visitors/${open.id}`).then(setDetail).catch(() => setDetail(null)); }, [open]);
  return (
    <div className="card" style={{ padding: 0 }}>
      <div className="row" style={{ padding: '12px 14px' }}>
        <select className="input" style={{ maxWidth: 220 }} aria-label="Website" value={siteId} onChange={(e) => setSiteId(e.target.value)}><option value="">All websites</option>{sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        <select className="input" style={{ maxWidth: 220 }} aria-label="Known or not" value={known} onChange={(e) => setKnown(e.target.value as '')}><option value="">Everyone</option><option value="1">Known (enquired)</option><option value="0">Not known yet</option></select>
      </div>
      {!rows ? null : rows.length === 0 ? <div className="muted" style={{ padding: 14 }}>No visitors yet.</div> : (
        <table className="table">
          <thead><tr><th>Visitor</th><th>Last page</th><th>Came from</th><th>Visits</th><th>Pages</th><th>Last seen</th></tr></thead>
          <tbody>
            {rows.map((v) => (
              <tr key={v.id} onClick={() => setOpen(v)} style={{ cursor: 'pointer' }}>
                <td>{v.customer ? <><b>{v.customer.name}</b>{v.customer.company && <div className="small muted">{v.customer.company}</div>}</> : <span className="muted">Anonymous · {v.device ?? ''}</span>}</td>
                <td className="small">{v.lastPage ? (v.lastPage.title || shortUrl(v.lastPage.url)) : '—'}</td>
                <td className="small">{v.attribution?.utm_source ?? v.firstReferrer ?? 'Direct'}</td>
                <td>{v.visits}</td><td>{v.pageviews}</td><td className="small">{when(v.lastSeenAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {open && (
        <div className="modal-bg" onClick={() => setOpen(null)}>
          <div className="modal" style={{ maxWidth: 620 }} onClick={(e) => e.stopPropagation()}>
            <h2>{open.customer?.name ?? 'Anonymous visitor'}</h2>
            <div className="small muted">{open.site} · first seen {when(open.firstSeenAt)}{open.firstReferrer ? ` from ${open.firstReferrer}` : ''} · {open.visits} visits</div>
            {open.leadId && <div style={{ margin: '6px 0' }}><Link href={`/app/leads/${open.leadId}`}>Open lead</Link></div>}
            <ol className="journey">
              {(detail?.pages ?? []).map((p, i) => <li key={i}><a href={p.url} target="_blank" rel="noreferrer noopener">{p.title || shortUrl(p.url)}</a><span className="small muted"> {shortUrl(p.url)} · {when(p.at)} · visit {p.visitNo}</span></li>)}
            </ol>
            <div className="row end"><button className="btn ghost" onClick={() => setOpen(null)}>Close</button></div>
          </div>
        </div>
      )}
    </div>
  );
}

function SiteReport({ sites }: { sites: Site[] }) {
  const [siteId, setSiteId] = useState(sites[0]?.id ?? '');
  const [days, setDays] = useState(30);
  const [r, setR] = useState<Report | null>(null);
  useEffect(() => { if (!siteId && sites[0]) setSiteId(sites[0].id); }, [sites, siteId]);
  useEffect(() => { if (siteId) api<Report>(`/api/v1/tracking/sites/${siteId}/report?days=${days}`).then(setR).catch(() => setR(null)); }, [siteId, days]);
  if (!sites.length) return <div className="card muted">Add a website first.</div>;
  const max = Math.max(1, ...(r?.topPages ?? []).map((p) => p.views));
  const maxR = Math.max(1, ...(r?.referrers ?? []).map((p) => p.visitors));
  return (
    <div>
      <div className="row" style={{ marginBottom: 10 }}>
        <select className="input" style={{ maxWidth: 220 }} aria-label="Website" value={siteId} onChange={(e) => setSiteId(e.target.value)}>{sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        <select className="input" style={{ maxWidth: 160 }} aria-label="Period" value={days} onChange={(e) => setDays(Number(e.target.value))}>{[7, 30, 90].map((d) => <option key={d} value={d}>Last {d} days</option>)}</select>
      </div>
      {r && (
        <>
          <div className="list-kpis">
            <div><b>{r.visitors}</b><span>visitors</span></div>
            <div><b>{r.pageviews}</b><span>pages seen</span></div>
            <div><b>{r.known}</b><span>enquired</span></div>
            <div><b>{r.conversionPct}%</b><span>visitors who enquired</span></div>
          </div>
          <div className="grid cols-2">
            <div className="card">
              <h2 style={{ marginTop: 0 }}>Most viewed pages</h2>
              <div className="list-bars">{r.topPages.map((p) => <div key={p.url} className="list-bar"><span title={p.url}>{shortUrl(p.url)}</span><div><i style={{ width: `${(p.views / max) * 100}%` }} /></div><b>{p.views}</b></div>)}</div>
              {!r.topPages.length && <div className="muted small">No page views in this period.</div>}
            </div>
            <div className="card">
              <h2 style={{ marginTop: 0 }}>Where new visitors came from</h2>
              <div className="list-bars">{r.referrers.map((p) => <div key={p.referrer} className="list-bar"><span>{p.referrer}</span><div><i style={{ width: `${(p.visitors / maxR) * 100}%` }} /></div><b>{p.visitors}</b></div>)}</div>
              {!r.referrers.length && <div className="muted small">No new visitors in this period.</div>}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function SiteDialog({ site, onClose, onSaved }: { site: Site | null; onClose: () => void; onSaved: (text: string) => void }) {
  const [name, setName] = useState(site?.name ?? '');
  const [domains, setDomains] = useState(site?.domains.join(', ') ?? '');
  const [err, setErr] = useState('');
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('');
    const body = { name, domains: domains.split(/[,\s]+/).map((d) => d.trim()).filter(Boolean) };
    try {
      if (site) await api(`/api/v1/tracking/sites/${site.id}`, { method: 'PATCH', body });
      else await api('/api/v1/tracking/sites', { method: 'POST', body });
      onSaved(site ? 'Website saved.' : 'Website added. Copy its tracking code onto your pages.');
    } catch (x) { setErr(x instanceof ApiError ? x.message : 'Failed'); }
  };
  return (
    <div className="modal-bg" onClick={onClose}>
      <form className="modal" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()} onSubmit={save}>
        <h2>{site ? `Edit ${site.name}` : 'Add website'}</h2>
        {err && <div className="error">{err}</div>}
        <div className="field"><label htmlFor="ts-name">Name</label><input id="ts-name" className="input" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={80} placeholder="Main website" /></div>
        <div className="field"><label htmlFor="ts-domains">Website addresses</label><input id="ts-domains" className="input" value={domains} onChange={(e) => setDomains(e.target.value)} required placeholder="example.com, shop.example.com" /><span className="small muted">Subdomains are included. Page views from other addresses are ignored.</span></div>
        <div className="row end"><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn">Save</button></div>
      </form>
    </div>
  );
}
