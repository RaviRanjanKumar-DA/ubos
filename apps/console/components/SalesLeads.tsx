'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ApiError, platformApi, rupees } from '@ubos/ui/api';
import { Badge, Message } from '@ubos/ui/kit';
import { SALES_STAGES, salesFilterTest, type SalesFilter, type SalesStage } from '@ubos/shared';
import { istDate } from '../lib/owner';
import { webPath } from '../lib/paths';
import { SalesInbox } from './SalesInbox';

export interface SalesLeadRow {
  id: string; email: string; name: string | null; phone: string | null; company: string | null;
  tenant: { id: string; name: string; slug: string } | null; stage: SalesStage; plan: string | null; endsAt: string | null; paidPaise: number;
  followStatus: string; note: string | null; nextFollowUpAt: string | null; source: string; attribution: Record<string, string> | null;
  codeRequests: number; createdAt: string; lastSeenAt: string; crmLeadId: string | null;
}

const FOLLOW: Record<string, string> = { new: 'New', contacted: 'Contacted', interested: 'Interested', not_interested: 'Not interested' };
const FILTERS: [SalesFilter, string][] = [['follow', 'Needs follow-up'], ['due', 'Follow-up due'], ['trial', 'On trial'], ['lapsed', 'Trial ended'], ['started', 'Did not finish'], ['paid', 'Paid'], ['all', 'All']];
/** A day in IST as YYYY-MM-DD, for the date input. */
const istDay = (d: string | null) => (d ? new Date(new Date(d).getTime() + 330 * 60_000).toISOString().slice(0, 10) : '');
const waLink = (phone: string) => { const d = phone.replace(/\D/g, ''); return `https://wa.me/${d.length === 10 ? `91${d}` : d}`; };
/** A CSV cell that spreadsheet apps will not run as a formula. */
const cell = (v: unknown) => { let s = v === null || v === undefined ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; };

/** People who started a sign-up on the website: paid, on trial, trial ended or never finished, with the team's follow-up. */
export function SalesLeads({ open }: { open: (tenantId: string) => void }) {
  const [rows, setRows] = useState<SalesLeadRow[] | null>(null);
  const [filter, setFilter] = useState<SalesFilter>('follow');
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<SalesLeadRow | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const load = useCallback(() => { platformApi<SalesLeadRow[]>('/platform/v1/sales-leads').then(setRows).catch((e) => setMsg({ kind: 'error', text: e.message })); }, []);
  useEffect(() => { load(); }, [load]);
  const now = useMemo(() => new Date(), [rows]);
  const needle = q.trim().toLowerCase();
  const match = (r: SalesLeadRow) => !needle || [r.name, r.email, r.phone, r.company, r.tenant?.slug].some((v) => v?.toLowerCase().includes(needle));
  const shown = rows?.filter((r) => salesFilterTest(filter, r, now) && match(r)) ?? null;

  const exportCsv = () => {
    if (!shown) return;
    const head = ['Name', 'Email', 'Phone', 'Company', 'Status', 'Plan', 'Paid (before GST)', 'Source', 'Started', 'Follow-up', 'Next follow-up', 'Note'];
    const lines = shown.map((r) => [r.name, r.email, r.phone, r.company ?? r.tenant?.name, SALES_STAGES[r.stage].label, r.plan, r.paidPaise / 100, r.source, istDate(r.createdAt), FOLLOW[r.followStatus] ?? r.followStatus, istDate(r.nextFollowUpAt), r.note].map(cell).join(','));
    const url = URL.createObjectURL(new Blob([`\uFEFF${[head.map(cell).join(','), ...lines].join('\r\n')}`], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = `ubos-sales-leads-${istDay(new Date().toISOString())}.csv`; a.click(); URL.revokeObjectURL(url);
  };

  return (
    <>
      <SalesInbox onSynced={load} />
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="chips">
          {FILTERS.map(([k, l]) => <button key={k} className={`chip ${filter === k ? 'on' : ''}`} onClick={() => setFilter(k)}>{l}{rows && <span className="count">{rows.filter((r) => salesFilterTest(k, r, now)).length}</span>}</button>)}
        </div>
        <div className="flex gap-2">
          <input className="input" style={{ width: 220 }} placeholder="Search name, email, phone" aria-label="Search leads" value={q} onChange={(e) => setQ(e.target.value)} />
          <button className="btn ghost sm" onClick={exportCsv} disabled={!shown?.length}>Download CSV</button>
        </div>
      </div>
      <Message kind={msg?.kind}>{msg?.text}</Message>
      <div className="card" style={{ padding: 0 }}>
        <div className="table-wrap">
          <table className="table" style={{ minWidth: 900 }}>
            <thead><tr><th>Person</th><th>Status</th><th>Came from</th><th>Started</th><th>Follow-up</th><th /></tr></thead>
            <tbody>
              {shown?.map((r) => (
                <tr key={r.id}>
                  <td>
                    <b>{r.name ?? r.email}</b>
                    <div className="small muted"><a href={`mailto:${r.email}`}>{r.email}</a></div>
                    {r.phone && <div className="small"><a href={`tel:${r.phone.replace(/[^\d+]/g, '')}`}>{r.phone}</a> · <a href={waLink(r.phone)} target="_blank" rel="noopener noreferrer">WhatsApp</a></div>}
                    {(r.tenant || r.company) && <div className="small muted">{r.tenant ? <button className="link-btn" onClick={() => open(r.tenant!.id)}>{r.tenant.name}</button> : r.company}</div>}
                  </td>
                  <td>
                    <Badge tone={SALES_STAGES[r.stage].tone}>{SALES_STAGES[r.stage].label}</Badge>
                    <div className="small muted">{r.stage === 'paid' ? `${rupees(r.paidPaise)} paid · ${r.plan ?? ''}` : r.stage === 'trial' || r.stage === 'lapsed' ? `${r.stage === 'trial' ? 'ends' : 'ended'} ${istDate(r.endsAt)}` : r.codeRequests > 1 ? `asked for a code ${r.codeRequests} times` : 'asked for a code'}</div>
                  </td>
                  <td>{r.source}{r.attribution?.utm_campaign && <div className="small muted">{r.attribution.utm_campaign}</div>}</td>
                  <td>{istDate(r.createdAt)}{r.lastSeenAt !== r.createdAt && <div className="small muted">last {istDate(r.lastSeenAt)}</div>}</td>
                  <td>
                    {FOLLOW[r.followStatus] ?? r.followStatus}
                    {r.nextFollowUpAt && <div className={`small ${new Date(r.nextFollowUpAt) <= now && r.stage !== 'paid' ? 'kpi-bad' : 'muted'}`}>next {istDate(r.nextFollowUpAt)}</div>}
                    {r.note && <div className="small muted" style={{ maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.note}>{r.note}</div>}
                  </td>
                  <td className="text-right">
                    <button className="btn sm ghost" onClick={() => setEditing(r)}>Update</button>
                    {r.crmLeadId && <div className="small mt-1"><a href={webPath(`/app/leads/${encodeURIComponent(r.crmLeadId)}`)} target="_blank" rel="noopener noreferrer">Open in CRM</a></div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows && !msg && <div className="empty">Loading…</div>}
          {shown && !shown.length && <div className="empty">{rows?.length ? 'Nobody here.' : 'No sign-ups yet. Everyone who asks for a sign-up code on your website shows up here.'}</div>}
        </div>
      </div>
      <p className="small muted mt-2">Everyone who enters their email on the sign-up page shows up here, even if they never finish. Status changes to Paid by itself once their first licence payment is confirmed.</p>
      {editing && <FollowUp row={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); setMsg({ kind: 'notice', text: 'Saved.' }); load(); }} />}
    </>
  );
}

function FollowUp({ row, onClose, onSaved }: { row: SalesLeadRow; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ followStatus: row.followStatus, note: row.note ?? '', nextFollowUpOn: istDay(row.nextFollowUpAt), name: row.name ?? '', phone: row.phone ?? '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try { await platformApi(`/platform/v1/sales-leads/${row.id}`, { method: 'PATCH', body: f }); onSaved(); }
    catch (x) {
      const details = x instanceof ApiError ? (x.details as { fieldErrors?: Record<string, string[]> } | undefined)?.fieldErrors : undefined;
      setError(details ? Object.values(details).map((v) => v[0]).join(' · ') : x instanceof ApiError ? x.message : 'Failed');
    } finally { setBusy(false); }
  };
  return (
    <div className="modal-bg" onClick={onClose}>
      <form className="modal" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()} onSubmit={save}>
        <h2 className="m-0">{row.name ?? row.email}</h2>
        <div className="small muted mb-3">{row.email} · {SALES_STAGES[row.stage].label}</div>
        <Message kind="error">{error}</Message>
        <div className="field"><label htmlFor="sl-s">Follow-up status</label><select id="sl-s" className="input" value={f.followStatus} onChange={(e) => setF({ ...f, followStatus: e.target.value })}>{Object.entries(FOLLOW).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
        <div className="field"><label htmlFor="sl-d">Next follow-up on</label><input id="sl-d" className="input" type="date" value={f.nextFollowUpOn} onChange={(e) => setF({ ...f, nextFollowUpOn: e.target.value })} /></div>
        <div className="grid grid-cols-2 gap-3">
          <div className="field"><label htmlFor="sl-n">Name</label><input id="sl-n" className="input" maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
          <div className="field"><label htmlFor="sl-p">Phone</label><input id="sl-p" className="input" maxLength={20} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></div>
        </div>
        <div className="field"><label htmlFor="sl-no">Note (only console users see this)</label><textarea id="sl-no" className="input" maxLength={2000} style={{ height: 80, paddingTop: 8 }} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></div>
        <div className="flex justify-end gap-2"><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></div>
      </form>
    </div>
  );
}
