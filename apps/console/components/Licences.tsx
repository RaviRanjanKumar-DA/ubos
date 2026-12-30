'use client';

import { useCallback, useEffect, useState } from 'react';
import { ApiError, platformApi, rupees } from '@ubos/ui/api';
import { Badge, Message } from '@ubos/ui/kit';
import { useCan } from './Access';
import { customerHref } from '../lib/nav';
import { BUCKETS, istDate } from '../lib/owner';

export interface LicenceRow {
  tenantId: string; name: string; slug: string; status: string; plan: string; licences: number; usedUsers: number; period: string;
  subscriptionStatus: string; endsAt: string; phase: string; daysLeft: number; bucket: keyof typeof BUCKETS; renewalValuePaise: number; lastReminderAt: string | null;
}
type Filter = 'attention' | 'due30' | 'trial' | 'all';

/** Every customer's licence with its end date; follow up on renewals and send a reminder with one click. */
export function Licences() {
  const canRemind = useCan('licences.manage');
  const [rows, setRows] = useState<LicenceRow[] | null>(null);
  const [filter, setFilter] = useState<Filter>('attention');
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const load = useCallback(() => { platformApi<LicenceRow[]>('/platform/v1/licences').then(setRows).catch((e) => setMsg({ kind: 'error', text: e.message })); }, []);
  useEffect(() => { load(); }, [load]);
  const test: Record<Filter, (r: LicenceRow) => boolean> = {
    attention: (r) => r.bucket === 'due7' || r.bucket === 'grace' || (r.bucket === 'trial' && r.daysLeft <= 7),
    due30: (r) => r.bucket === 'due7' || r.bucket === 'due30',
    trial: (r) => r.bucket === 'trial',
    all: () => true,
  };
  const shown = rows?.filter(test[filter]) ?? null;
  const remind = async (r: LicenceRow) => {
    setMsg(null);
    try {
      const out = await platformApi<{ sentTo: number }>(`/platform/v1/tenants/${r.tenantId}/remind`, { method: 'POST' });
      setMsg({ kind: 'notice', text: out.sentTo ? `Reminder sent to ${out.sentTo} billing ${out.sentTo === 1 ? 'admin' : 'admins'} of ${r.name}.` : `${r.name} has no billing admin to remind.` });
      load();
    } catch (e) { setMsg({ kind: 'error', text: e instanceof ApiError ? e.message : 'Failed' }); }
  };
  const labels: [Filter, string][] = [['attention', 'Needs follow-up'], ['due30', 'Ending in 30 days'], ['trial', 'Trials'], ['all', 'All']];
  return (
    <>
      <div className="chips mb-3">
        {labels.map(([k, l]) => <button key={k} className={`chip ${filter === k ? 'on' : ''}`} onClick={() => setFilter(k)}>{l}{rows && <span className="count">{rows.filter(test[k]).length}</span>}</button>)}
      </div>
      <Message kind={msg?.kind}>{msg?.text}</Message>
      <div className="card" style={{ padding: 0 }}>
        <div className="table-wrap">
          <table className="table" style={{ minWidth: 820 }}>
            <thead><tr><th>Organization</th><th>Plan</th><th className="text-right">Users</th><th>Ends</th><th>Status</th><th className="text-right">Renewal</th><th /></tr></thead>
            <tbody>
              {shown?.map((r) => (
                <tr key={r.tenantId}>
                  <td><a className="font-semibold" href={customerHref(r.tenantId)}>{r.name}</a><div className="small muted">{r.slug}</div></td>
                  <td>{r.plan}<div className="small muted">{r.subscriptionStatus === 'trialing' ? 'free trial' : r.period}</div></td>
                  <td className="text-right tabular-nums">{r.usedUsers} / {r.licences}</td>
                  <td>{istDate(r.endsAt)}<div className="small muted">{r.phase === 'trial' || r.phase === 'active' ? `${r.daysLeft} ${r.daysLeft === 1 ? 'day' : 'days'} left` : r.phase === 'grace' ? `${r.daysLeft} grace ${r.daysLeft === 1 ? 'day' : 'days'} left` : 'not renewed'}</div></td>
                  <td><Badge tone={BUCKETS[r.bucket].tone}>{BUCKETS[r.bucket].label}</Badge>{r.lastReminderAt && <div className="small muted">reminded {istDate(r.lastReminderAt)}</div>}</td>
                  <td className="text-right tabular-nums">{r.renewalValuePaise ? `${rupees(r.renewalValuePaise)} + GST` : '—'}</td>
                  <td className="text-right">{canRemind && <button className="btn sm ghost" onClick={() => remind(r)}>Send reminder</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows && <div className="empty">Loading…</div>}
          {shown && !shown.length && <div className="empty">Nothing here.</div>}
        </div>
      </div>
      <p className="small muted mt-2">Admins of each organization also get automatic reminders 7, 3 and 1 day before the end, on the end day and when the account pauses. You get one email a day with this list (Settings → Reminders).</p>
    </>
  );
}
