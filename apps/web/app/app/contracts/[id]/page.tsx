'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { askConfirm, askText } from '@/components/Dialogs';
import { Certificate, ContractText, CT_STATUS, SignatureBlock, when, type DocSigner } from '@/components/contracts/ContractDoc';
import { api, ApiError } from '@/lib/api';

interface Signer extends DocSigner { id: string; email: string; position: number; viewedAt: string | null; declinedReason: string | null }
interface C {
  id: string; number: string; title: string; body: string; bodyHash: string | null; status: string; sequential: boolean; expiresAt: string | null; sentAt: string | null; completedAt: string | null; voidReason: string | null;
  leadId: string; customer: { name: string; code: string }; signers: Signer[]; canManage: boolean; hasGaps: boolean; unfilled: string[];
  events: { kind: string; at: string; ip: string | null; signer: string | null }[]; organization: string;
}
const ROLES = [['customer', 'Customer'], ['company', 'Our company'], ['witness', 'Witness']];

/** One contract: edit the draft, choose signers, send; then follow who has signed, remind, void, print with certificate. */
export default function ContractPage() {
  const { id } = useParams<{ id: string }>();
  const [c, setC] = useState<C | null>(null);
  const [draft, setDraft] = useState<{ title: string; body: string; sequential: boolean; signers: { name: string; email: string; role: string }[] } | null>(null);
  const [msg, setMsg] = useState<{ type: 'error' | 'notice'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api<C>(`/api/v1/contracts/${id}`).then((x) => { setC(x); setDraft({ title: x.title, body: x.body, sequential: x.sequential, signers: x.signers.map((s) => ({ name: s.name, email: s.email, role: s.role })) }); }).catch((e) => setMsg({ type: 'error', text: e instanceof ApiError ? e.message : 'Failed' })), [id]);
  useEffect(() => { load(); }, [load]);
  const run = async (fn: () => Promise<string>) => {
    setBusy(true); setMsg(null);
    try { setMsg({ type: 'notice', text: await fn() }); await load(); } catch (e) { setMsg({ type: 'error', text: e instanceof ApiError ? e.message : 'Failed' }); }
    setBusy(false);
  };
  if (!c || !draft) return <>{msg ? <div className={msg.type}>{msg.text}</div> : <div className="card muted">Loading…</div>}</>;
  const isDraft = c.status === 'draft' && c.canManage;
  const saveDraft = () => api(`/api/v1/contracts/${id}`, { method: 'PATCH', body: draft });
  const gaps = (draft.body.match(/________/g) ?? []).length;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{c.number} <span className={`badge ${CT_STATUS[c.status]?.[1] ?? 'grey'}`}>{CT_STATUS[c.status]?.[0]}</span></h1>
          <p className="muted small page-note"><Link href={`/app/leads/${c.leadId}`}>{c.customer.name} ({c.customer.code})</Link>{c.sentAt ? ` · sent ${when(c.sentAt)}` : ''}{c.expiresAt && c.status === 'sent' ? ` · link valid until ${when(c.expiresAt)}` : ''}{c.voidReason ? ` · cancelled: ${c.voidReason}` : ''}</p>
        </div>
        <div className="row">
          {c.status !== 'draft' && <a className="btn outline" href={`/print/contract/${c.id}`} target="_blank" rel="noopener">Print / PDF</a>}
          {c.canManage && c.status === 'sent' && <button className="btn outline" disabled={busy} onClick={() => run(async () => { const r = await api<{ sentTo: string[] }>(`/api/v1/contracts/${id}/remind`, { method: 'POST' }); return `Reminder sent to ${r.sentTo.join(', ')}.`; })}>Remind</button>}
          {c.canManage && (c.status === 'draft' || c.status === 'sent' || c.status === 'declined') && <button className="btn ghost" disabled={busy} onClick={async () => { const reason = await askText('Why cancel this contract? Signing links stop working.'); if (reason) run(async () => { await api(`/api/v1/contracts/${id}/void`, { method: 'POST', body: { reason } }); return 'Contract cancelled.'; }); }}>Cancel contract</button>}
        </div>
      </div>
      {msg && <div className={msg.type}>{msg.text}</div>}
      {isDraft ? (
        <div className="ct-edit">
          <div className="card">
            <div className="field"><label htmlFor="cd-title">Title</label><input id="cd-title" className="input" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} maxLength={140} /></div>
            <div className="field">
              <label htmlFor="cd-body">Text {gaps > 0 && <span className="badge warn">{gaps} blank(s) to fill</span>}</label>
              <textarea id="cd-body" className="input ct-body-input" rows={18} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} />
              <span className="small muted">Fill every ________ before sending. # Heading · ## Sub-heading · - list · **bold** · --- line.</span>
            </div>
          </div>
          <div className="card">
            <h2>Signers</h2>
            {draft.signers.map((s, i) => (
              <div key={i} className="ct-signer-row">
                <span className="ct-pos">{i + 1}</span>
                <input className="input" placeholder="Name" aria-label={`Signer ${i + 1} name`} value={s.name} onChange={(e) => setDraft({ ...draft, signers: draft.signers.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
                <input className="input" placeholder="Email" type="email" aria-label={`Signer ${i + 1} email`} value={s.email} onChange={(e) => setDraft({ ...draft, signers: draft.signers.map((x, j) => (j === i ? { ...x, email: e.target.value } : x)) })} />
                <select className="input" aria-label={`Signer ${i + 1} role`} value={s.role} onChange={(e) => setDraft({ ...draft, signers: draft.signers.map((x, j) => (j === i ? { ...x, role: e.target.value } : x)) })}>{ROLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
                <button type="button" className="btn sm ghost" aria-label={`Remove signer ${i + 1}`} onClick={() => setDraft({ ...draft, signers: draft.signers.filter((_, j) => j !== i) })}>✕</button>
              </div>
            ))}
            <button type="button" className="btn sm outline" onClick={() => setDraft({ ...draft, signers: [...draft.signers, { name: '', email: '', role: draft.signers.length ? 'company' : 'customer' }] })}>+ Add signer</button>
            <label className="row small" style={{ marginTop: 10 }}><input type="checkbox" checked={draft.sequential} onChange={(e) => setDraft({ ...draft, sequential: e.target.checked })} /> Sign in this order (the next person gets the link after the one before signs)</label>
            <div className="row end" style={{ marginTop: 14 }}>
              <button className="btn ghost" disabled={busy} onClick={() => run(async () => { await saveDraft(); return 'Draft saved.'; })}>Save draft</button>
              <button className="btn" disabled={busy || gaps > 0 || !draft.signers.length} onClick={async () => {
                if (!(await askConfirm(`Send for signing to ${draft.sequential ? draft.signers[0]?.email : draft.signers.map((s) => s.email).join(', ')}? The text cannot be changed after this.`))) return;
                run(async () => { await saveDraft(); const r = await api<{ sentTo: string[] }>(`/api/v1/contracts/${id}/send`, { method: 'POST' }); return `Sent to ${r.sentTo.join(', ')}.`; });
              }}>Send for signing</button>
            </div>
          </div>
        </div>
      ) : (
        <div className="ct-view">
          <div className="ct-paper">
            <ContractText body={c.body} />
            <SignatureBlock signers={c.signers} />
          </div>
          <div className="ct-side">
            <div className="card">
              <h2>Signers</h2>
              <ul className="ct-signers">
                {c.signers.map((s) => <li key={s.id}><b>{s.position}. {s.name}</b><span className="small muted">{s.email}</span><span className={`badge ${s.status === 'signed' ? 'ok' : s.status === 'declined' ? 'bad' : s.status === 'viewed' ? 'warn' : 'grey'}`}>{s.status === 'signed' ? `Signed ${when(s.signedAt!)}` : s.status === 'viewed' ? 'Opened' : s.status === 'sent' ? 'Email sent' : s.status === 'declined' ? `Declined: ${s.declinedReason}` : 'Waiting'}</span></li>)}
              </ul>
            </div>
            <div className="card"><Certificate number={c.number} bodyHash={c.bodyHash} events={c.events} /></div>
          </div>
        </div>
      )}
    </>
  );
}
