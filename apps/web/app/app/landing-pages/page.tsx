'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { useShell } from '@/components/AppShell';
import { askText } from '@/components/Dialogs';
import { PickWorkspace } from '@/components/PickWorkspace';
import { api, ApiError } from '@/lib/api';

interface Row { id: string; title: string; slug: string; isPublished: boolean; views: number; submissions: number; conversion: number; url: string; updatedAt: string }

/** Landing pages of the business line, with views and enquiries. */
export default function LandingPagesPage() {
  const { me, version } = useShell();
  const router = useRouter();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [msg, setMsg] = useState('');
  const load = useCallback(() => api<Row[]>('/api/v1/landing-pages').then(setRows).catch((e) => { setRows([]); setMsg(e instanceof ApiError ? e.message : 'Failed'); }), []);
  useEffect(() => { if (me.currentWorkspaceId) load(); }, [load, version, me.currentWorkspaceId]);
  if (!me.currentWorkspaceId) return <><div className="page-head"><h1>Landing pages</h1></div><PickWorkspace text="Landing pages belong to a business line." /></>;
  return (
    <>
      <div className="page-head">
        <div><h1>Landing pages</h1><p className="muted small page-note">A page for an offer or ad, with an enquiry form. Enquiries become leads with where they came from (UTM tags, Google/Facebook click ids).</p></div>
        <button className="btn" onClick={async () => {
          const title = await askText('Page title, e.g. "Diwali Vastu audit offer"');
          if (!title) return;
          try { const r = await api<{ id: string }>('/api/v1/landing-pages', { method: 'POST', body: { title } }); router.push(`/app/landing-pages/${r.id}`); } catch (e) { setMsg(e instanceof ApiError ? e.message : 'Failed'); }
        }}>+ New page</button>
      </div>
      {msg && <div className="error">{msg}</div>}
      {!rows ? <div className="card muted">Loading…</div> : !rows.length ? <div className="card empty">No landing pages yet.</div> : (
        <div className="card" style={{ padding: 0 }}>
          <div className="table-wrap">
            <table className="table" data-cards>
              <thead><tr><th>Page</th><th>Status</th><th className="num">Views</th><th className="num">Enquiries</th><th className="num">Conversion</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td data-label="Page"><Link href={`/app/landing-pages/${r.id}`}><b>{r.title}</b></Link><div className="small muted">/{r.slug}</div></td>
                    <td data-label="Status">{r.isPublished ? <a className="badge ok" href={r.url} target="_blank" rel="noopener">Live ↗</a> : <span className="badge grey">Draft</span>}</td>
                    <td data-label="Views" className="num">{r.views}</td>
                    <td data-label="Enquiries" className="num">{r.submissions}</td>
                    <td data-label="Conversion" className="num">{r.views ? `${r.conversion}%` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}
