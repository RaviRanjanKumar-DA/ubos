'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { inr } from '@/lib/money';

interface Info { partner: { id: string; code: string; name: string; kind: string } | null; commission: { amountPaise: number; status: string } | null; canLink: boolean; options: { id: string; code: string; name: string }[] }

/** 6.3: which partner brought this lead, its commission, and (for partner managers) linking one. */
export function LeadPartner({ leadId, workspace }: { leadId: string; workspace: string }) {
  const [d, setD] = useState<Info | null>(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => api<Info>(`/api/v1/partners/lead/${leadId}`, { workspace }).then(setD).catch(() => setD(null)), [leadId, workspace]);
  useEffect(() => { load(); }, [load]);
  if (!d || (!d.partner && !d.canLink)) return null;
  const change = async (partnerId: string) => {
    setErr('');
    try { await api(`/api/v1/partners/lead/${leadId}`, { method: 'POST', workspace, body: { partnerId: partnerId || null } }); load(); }
    catch (e) { setErr(e instanceof ApiError ? e.message : 'Failed'); }
  };
  return (
    <div className="card">
      <h2 style={{ marginTop: 0 }}>Partner</h2>
      {err && <div className="error">{err}</div>}
      {d.partner ? <div><Link href="/app/partners"><b>{d.partner.name}</b></Link> <span className="small muted">{d.partner.code}</span></div> : <div className="small muted">No partner.</div>}
      {d.commission && <div className="small">Commission {inr(d.commission.amountPaise)} · {d.commission.status}</div>}
      {d.canLink && (
        <select className="input" style={{ marginTop: 8, maxWidth: 280 }} aria-label="Partner of this lead" value={d.partner?.id ?? ''} onChange={(e) => change(e.target.value)}>
          <option value="">No partner</option>
          {d.options.map((o) => <option key={o.id} value={o.id}>{o.name} ({o.code})</option>)}
          {d.partner && !d.options.some((o) => o.id === d.partner!.id) && <option value={d.partner.id}>{d.partner.name}</option>}
        </select>
      )}
    </div>
  );
}
