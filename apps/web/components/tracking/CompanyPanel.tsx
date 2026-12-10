'use client';

import { useState } from 'react';
import { parseGstin } from '@ubos/shared';
import { api, ApiError } from '@/lib/api';

interface C { id: string; canEdit: boolean; company?: string | null; companyDomain?: string | null; gstin?: string | null; billingAddress?: string | null; gstLegalName?: string | null; gstTradeName?: string | null; gstStatus?: string | null; enrichedAt?: string | null }
interface Result { filled: string[]; gst: { state: string; pan: string; holderType: string } | null; lookup: 'done' | 'not_set_up' | 'failed' | 'no_gstin' | 'invalid_gstin' }

const LOOKUP: Record<Result['lookup'], string> = {
  done: 'GST details fetched.', not_set_up: 'GST lookup is not set up yet, so only the GSTIN itself was read.', failed: 'The GST lookup could not find this GSTIN right now.',
  no_gstin: 'Add a GSTIN to fetch the registered name and address.', invalid_gstin: 'The saved GSTIN is not valid.',
};

/** 6.4: company and GST details on the customer page, with "Fill company details". */
export function CompanyPanel({ c, orgWide, onDone, onError }: { c: C; orgWide: boolean; onDone: (text: string) => void; onError: (text: string) => void }) {
  const [busy, setBusy] = useState(false);
  const g = parseGstin(c.gstin);
  const enrich = async () => {
    setBusy(true);
    try {
      const r = await api<Result>(`/api/v1/customers/${c.id}/enrich`, { method: 'POST', noWorkspace: orgWide });
      onDone(`${r.filled.length ? `Filled: ${r.filled.map((k) => k.replace(/([A-Z])/g, ' $1').toLowerCase()).join(', ')}.` : 'Nothing new to fill.'} ${LOOKUP[r.lookup]}`);
    } catch (e) { onError(e instanceof ApiError ? e.message : 'Failed'); } finally { setBusy(false); }
  };
  return (
    <div style={{ marginTop: 16 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2 style={{ margin: 0 }}>Company</h2>
        {c.canEdit && <button className="btn sm ghost" disabled={busy} onClick={enrich}>{busy ? 'Looking up…' : 'Fill company details'}</button>}
      </div>
      <dl style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '6px 14px', margin: '8px 0 0' }}>
        <dt className="muted small">Company</dt><dd style={{ margin: 0 }}>{c.company ?? '—'}{c.companyDomain && <span className="small muted"> · {c.companyDomain}</span>}</dd>
        <dt className="muted small">GSTIN</dt>
        <dd style={{ margin: 0 }}>
          {c.gstin ?? '—'}
          {c.gstStatus && <span className={`badge ${c.gstStatus.toLowerCase() === 'active' ? 'ok' : 'bad'}`} style={{ marginLeft: 6 }}>{c.gstStatus}</span>}
          {g.valid && <div className="small muted">{g.state} · {g.holderType} · PAN {g.pan}</div>}
        </dd>
        {c.gstLegalName && <><dt className="muted small">Legal name</dt><dd style={{ margin: 0 }}>{c.gstLegalName}</dd></>}
        {c.gstTradeName && <><dt className="muted small">Trade name</dt><dd style={{ margin: 0 }}>{c.gstTradeName}</dd></>}
        {c.billingAddress && <><dt className="muted small">Address</dt><dd style={{ margin: 0 }}>{c.billingAddress}</dd></>}
      </dl>
      {c.enrichedAt && <div className="small muted" style={{ marginTop: 4 }}>Checked {new Date(c.enrichedAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' })}</div>}
    </div>
  );
}
