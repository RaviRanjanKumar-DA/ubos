'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

interface Touch { id: string; kind: string; via: string | null; channel: string; channelLabel: string; utmSource: string | null; utmMedium: string | null; utmCampaign: string | null; utmTerm: string | null; utmContent: string | null; gclid: string | null; fbclid: string | null; referrer: string | null; landingPage: string | null; at: string }
interface Data { touches: Touch[]; first: Touch | null; last: Touch | null; fallback: { channelLabel: string; at: string } | null }
const when = (d: string) => new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });

/** Lead page: where this lead came from — first and latest enquiry with their UTM tags and ad click ids. */
export function LeadAttribution({ leadId, workspace }: { leadId: string; workspace: string }) {
  const [d, setD] = useState<Data | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => { api<Data>(`/api/v1/leads/${leadId}/touches`, { workspace }).then(setD).catch(() => setD(null)); }, [leadId, workspace]);
  if (!d) return null;
  const line = (t: Touch) => [t.utmCampaign && `campaign “${t.utmCampaign}”`, t.utmMedium && `medium ${t.utmMedium}`, t.utmContent && `ad ${t.utmContent}`, t.utmTerm && `keyword ${t.utmTerm}`, t.gclid && 'Google click id', t.fbclid && 'Facebook click id'].filter(Boolean).join(' · ');
  const one = (title: string, t: Touch) => (
    <div className="la-touch">
      <span className="small muted">{title}</span>
      <b>{t.channelLabel}</b>
      <span className="small">{line(t) || (t.via ? `via ${t.via}` : '')}</span>
      {t.landingPage && <span className="small muted la-url">{t.landingPage}</span>}
      <span className="small muted">{when(t.at)}</span>
    </div>
  );
  return (
    <div className="card" style={{ marginTop: 14 }}>
      <h2>Where this lead came from</h2>
      {!d.first && d.fallback && <p className="small">{d.fallback.channelLabel} <span className="muted">(from the lead source; this lead came in before tracking started)</span></p>}
      {d.first && <div className="la-grid">{one('First enquiry', d.first)}{d.last && d.last.id !== d.first.id && one('Latest enquiry', d.last)}</div>}
      {d.touches.length > 2 && <button className="btn sm ghost" onClick={() => setAll(!all)}>{all ? 'Hide' : `All ${d.touches.length} enquiries`}</button>}
      {all && <ul className="la-list">{d.touches.map((t) => <li key={t.id} className="small"><b>{t.channelLabel}</b> · {when(t.at)}{line(t) ? ` · ${line(t)}` : ''}</li>)}</ul>}
    </div>
  );
}
