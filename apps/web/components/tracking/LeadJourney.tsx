'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

interface Page { url: string; title: string | null; visitNo: number; at: string; referrer: string | null }
interface Journey {
  enquiredAt: string; pages: Page[];
  summary: { firstSeenAt: string; firstReferrer: string | null; firstLanding: string | null; attribution: Record<string, string>; visits: number; pageviews: number; beforeEnquiry: number; lastSeenAt: string } | null;
}
const when = (d: string) => new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
export const shortUrl = (u: string) => { try { const x = new URL(u); return `${x.host.replace(/^www\./, '')}${x.pathname === '/' ? '' : x.pathname}`; } catch { return u; } };

/** 6.4: the pages this person saw on the business's website, before and after enquiring. Hidden when not tracked. */
export function LeadJourney({ leadId, workspace }: { leadId: string; workspace: string }) {
  const [d, setD] = useState<Journey | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => { api<Journey>(`/api/v1/tracking/lead/${leadId}`, { workspace }).then(setD).catch(() => setD(null)); }, [leadId, workspace]);
  if (!d?.summary) return null;
  const s = d.summary;
  const tags = Object.entries(s.attribution ?? {}).filter(([k]) => k.startsWith('utm_') || k.endsWith('clid'));
  const pages = all ? d.pages : d.pages.slice(-8);
  const enquired = new Date(d.enquiredAt).getTime();
  let marked = false;
  return (
    <div className="card">
      <h2 style={{ marginTop: 0 }}>Website visits</h2>
      <div className="list-kpis">
        <div><b>{s.visits}</b><span>visits</span></div>
        <div><b>{s.pageviews}</b><span>pages seen</span></div>
        <div><b>{s.beforeEnquiry}</b><span>before enquiring</span></div>
      </div>
      <div className="small muted" style={{ margin: '6px 0' }}>
        First seen {when(s.firstSeenAt)}{s.firstReferrer ? <> from <b>{s.firstReferrer}</b></> : ' (direct)'}{s.firstLanding ? <> on {shortUrl(s.firstLanding)}</> : null}. Last seen {when(s.lastSeenAt)}.
      </div>
      {tags.length > 0 && <div className="chips" style={{ marginBottom: 6 }}>{tags.map(([k, v]) => <span key={k} className="badge grey">{k.replace('utm_', '')}: {v}</span>)}</div>}
      <ol className="journey">
        {pages.map((p, i) => {
          const after = new Date(p.at).getTime() > enquired;
          const line = after && !marked ? (marked = true) : false;
          return (
            <li key={i} className={after ? 'after' : ''}>
              {line && <div className="journey-mark">Enquired {when(d.enquiredAt)}</div>}
              <a href={p.url} target="_blank" rel="noreferrer noopener">{p.title || shortUrl(p.url)}</a>
              <span className="small muted"> {shortUrl(p.url)} · {when(p.at)} · visit {p.visitNo}</span>
            </li>
          );
        })}
      </ol>
      {d.pages.length > 8 && <button className="btn sm ghost" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${d.pages.length} pages`}</button>}
    </div>
  );
}
