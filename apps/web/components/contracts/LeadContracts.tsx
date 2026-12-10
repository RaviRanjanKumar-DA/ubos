'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { CT_STATUS } from './ContractDoc';

interface Row { id: string; number: string; title: string; status: string; signers: { name: string; status: string }[] }
interface Tpls { templates: { id: string; name: string }[]; starters: { key: string; name: string }[]; canManage: boolean }

/** Lead page: this lead's contracts and "New contract" (from a template, optionally with one of its quotes). */
export function LeadContracts({ leadId, workspace }: { leadId: string; workspace: string }) {
  const router = useRouter();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [tpls, setTpls] = useState<Tpls | null>(null);
  const [quotes, setQuotes] = useState<{ id: string; number: string; status: string }[]>([]);
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState('');
  const [quoteId, setQuoteId] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api<Row[]>(`/api/v1/contracts?leadId=${leadId}`, { workspace }).then(setRows).catch(() => setRows([])), [leadId, workspace]);
  useEffect(() => { load(); api<Tpls>('/api/v1/contract-templates', { workspace }).then(setTpls).catch(() => setTpls(null)); }, [load, workspace]);
  const start = () => {
    setOpen(true); setErr('');
    setPick(tpls?.templates[0] ? `t:${tpls.templates[0].id}` : `s:${tpls?.starters[0]?.key ?? ''}`);
    api<{ id: string; number: string; status: string }[]>(`/api/v1/leads/${leadId}/quotes`, { workspace }).then((q) => { setQuotes(q); setQuoteId(q[0]?.id ?? ''); }).catch(() => setQuotes([]));
  };
  const create = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try {
      const r = await api<{ id: string }>('/api/v1/contracts', { method: 'POST', workspace, body: { leadId, ...(pick.startsWith('t:') ? { templateId: pick.slice(2) } : { starter: pick.slice(2) }), ...(quoteId ? { quoteId } : {}) } });
      router.push(`/app/contracts/${r.id}`);
    } catch (x) { setErr(x instanceof ApiError ? x.message : 'Failed'); setBusy(false); }
  };
  if (!rows) return null;
  return (
    <div className="card" style={{ marginTop: 14 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2 style={{ margin: 0 }}>Contracts</h2>
        {tpls?.canManage && <button className="btn sm outline" onClick={start}>+ New contract</button>}
      </div>
      {!rows.length ? <p className="small muted" style={{ marginBottom: 0 }}>No contracts for this lead yet.</p> : (
        <ul className="ct-leadlist">
          {rows.map((r) => <li key={r.id}><Link href={`/app/contracts/${r.id}`}><b>{r.number}</b> {r.title}</Link><span className={`badge ${CT_STATUS[r.status]?.[1] ?? 'grey'}`}>{CT_STATUS[r.status]?.[0] ?? r.status}</span></li>)}
        </ul>
      )}
      {open && tpls && (
        <div className="modal-bg" onClick={() => setOpen(false)}>
          <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={create}>
            <h2>New contract</h2>
            {err && <div className="error">{err}</div>}
            <div className="field"><label htmlFor="lc-tpl">Template</label>
              <select id="lc-tpl" className="input" value={pick} onChange={(e) => setPick(e.target.value)}>
                {tpls.templates.length > 0 && <optgroup label="Your templates">{tpls.templates.map((t) => <option key={t.id} value={`t:${t.id}`}>{t.name}</option>)}</optgroup>}
                <optgroup label="Ready-made">{tpls.starters.map((s) => <option key={s.key} value={`s:${s.key}`}>{s.name}</option>)}</optgroup>
              </select>
            </div>
            <div className="field"><label htmlFor="lc-quote">Quote (fills prices and items)</label>
              <select id="lc-quote" className="input" value={quoteId} onChange={(e) => setQuoteId(e.target.value)}><option value="">No quote</option>{quotes.map((q) => <option key={q.id} value={q.id}>{q.number} · {q.status}</option>)}</select>
            </div>
            <p className="small muted">The customer’s, lead’s, quote’s and your company’s details are filled in. You can edit the text before sending.</p>
            <div className="row end"><button type="button" className="btn ghost" onClick={() => setOpen(false)}>Cancel</button><button className="btn" disabled={busy || !pick}>{busy ? 'Making…' : 'Make draft'}</button></div>
          </form>
        </div>
      )}
    </div>
  );
}
