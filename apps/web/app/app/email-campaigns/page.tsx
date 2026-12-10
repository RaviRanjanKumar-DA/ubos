'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { useShell } from '@/components/AppShell';
import { PickWorkspace } from '@/components/PickWorkspace';
import { api, ApiError } from '@/lib/api';
import { EC_STATUS } from '@/components/marketing/BlockList';

interface Row { id: string; name: string; subject: string; status: string; sendMode: string; scheduledAt: string | null; finishedAt: string | null; createdAt: string; recipients: number; sent: number; opened: number; clicked: number }
const day = (d: string) => new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '—');

/** Email campaigns of the business line. */
export default function EmailCampaignsPage() {
  const { me, version } = useShell();
  const router = useRouter();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [msg, setMsg] = useState('');
  const load = useCallback(() => api<Row[]>('/api/v1/email-campaigns').then(setRows).catch((e) => { setRows([]); setMsg(e instanceof ApiError ? e.message : 'Failed'); }), []);
  useEffect(() => { if (me.currentWorkspaceId) load(); }, [load, version, me.currentWorkspaceId]);
  if (!me.currentWorkspaceId) return <><div className="page-head"><h1>Email campaigns</h1></div><PickWorkspace text="Campaigns belong to a business line." /></>;
  const create = async () => {
    try { const r = await api<{ id: string }>('/api/v1/email-campaigns', { method: 'POST', body: { name: `Campaign ${new Date().toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' })}`, subject: 'A note for you, {{first_name}}' } }); router.push(`/app/email-campaigns/${r.id}`); }
    catch (e) { setMsg(e instanceof ApiError ? e.message : 'Failed'); }
  };
  return (
    <>
      <div className="page-head">
        <div><h1>Email campaigns</h1><p className="muted small page-note">Design an email with blocks, choose a lead list or segment, and send now, at a time, or when each person usually opens email. Opens, clicks and unsubscribes are counted.</p></div>
        <button className="btn" onClick={create}>+ New campaign</button>
      </div>
      {msg && <div className="error">{msg}</div>}
      {!rows ? <div className="card muted">Loading…</div> : !rows.length ? <div className="card empty">No campaigns yet.</div> : (
        <div className="card" style={{ padding: 0 }}>
          <div className="table-wrap">
            <table className="table" data-cards>
              <thead><tr><th>Campaign</th><th>Status</th><th className="num">Recipients</th><th className="num">Opened</th><th className="num">Clicked</th><th>When</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td data-label="Campaign"><Link href={`/app/email-campaigns/${r.id}`}><b>{r.name}</b></Link><div className="small muted">{r.subject}</div></td>
                    <td data-label="Status"><span className={`badge ${EC_STATUS[r.status]?.[1] ?? 'grey'}`}>{EC_STATUS[r.status]?.[0] ?? r.status}</span>{r.sendMode === 'best_time' && r.status !== 'draft' && <div className="small muted">best time</div>}</td>
                    <td data-label="Recipients" className="num">{r.recipients || '—'}</td>
                    <td data-label="Opened" className="num">{pct(r.opened, r.sent)}</td>
                    <td data-label="Clicked" className="num">{pct(r.clicked, r.sent)}</td>
                    <td data-label="When" className="small">{day(r.finishedAt ?? r.scheduledAt ?? r.createdAt)}</td>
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
