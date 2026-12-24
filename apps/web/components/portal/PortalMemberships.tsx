'use client';

import { useCallback, useEffect, useState } from 'react';
import { MEMBERSHIP_EVERY, MEMBERSHIP_STATUSES, type MembershipEvery, type MembershipStatus } from '@ubos/shared';
import { dayOf } from '@/lib/memberships';
import { inr } from '@/lib/money';
import { portalApi } from '@/lib/portal';
import { askConfirm } from '@/components/Dialogs';

interface Row { id: string; name: string; status: MembershipStatus; pricePaise: number; every: MembershipEvery; nextChargeAt: string | null; paidUntil: string | null; endedAt: string | null; payUrl: string | null; canCancel: boolean }

/** Customer portal: payments that run by themselves, and how to stop them. Shows nothing when there are none. */
export function PortalMemberships({ org }: { org: string }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [err, setErr] = useState('');
  const load = useCallback(() => portalApi<Row[]>(org, '/memberships').then(setRows).catch(() => setRows([])), [org]);
  useEffect(() => { load(); }, [load]);
  if (!rows.length) return null;
  const cancel = async (m: Row) => {
    if (!(await askConfirm(`Stop ${m.name}? No more money is taken.${m.paidUntil ? ` You keep what you paid for until ${dayOf(m.paidUntil)}.` : ''}`, 'Stop payments'))) return;
    setErr('');
    try { await portalApi(org, `/memberships/${m.id}/cancel`, { method: 'POST' }); await load(); } catch (e) { setErr(e instanceof Error ? e.message : 'Something went wrong'); }
  };
  return (
    <div className="mb-4">
      <h3 className="mt-0">Memberships</h3>
      {err && <div className="error" role="alert">{err}</div>}
      <ul className="portal-list">
        {rows.map((m) => (
          <li key={m.id}>
            <div className="portal-li-main">
              <b>{m.name}</b>
              <span className="small muted">{inr(m.pricePaise)} every {MEMBERSHIP_EVERY[m.every].per}{m.nextChargeAt ? ` · next payment ${dayOf(m.nextChargeAt)}` : ''}{m.endedAt && m.paidUntil ? ` · yours until ${dayOf(m.paidUntil)}` : ''}</span>
              <span><span className={`badge ${MEMBERSHIP_STATUSES[m.status].tone}`}>{MEMBERSHIP_STATUSES[m.status].label}</span></span>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              {m.payUrl && <a className="btn sm" href={m.payUrl}>Pay</a>}
              {m.canCancel && <button className="btn sm outline" onClick={() => cancel(m)}>Cancel</button>}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
