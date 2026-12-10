'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useShell } from '@/components/AppShell';
import { askConfirm } from '@/components/Dialogs';
import { api, ApiError } from '@/lib/api';
import { CT_STATUS } from '@/components/contracts/ContractDoc';

type Opt = { value: string; label: string };
interface Row { id: string; number: string; title: string; status: string; customer: string; leadId: string; sentAt: string | null; completedAt: string | null; createdAt: string; signers: { name: string; status: string }[] }
interface Tpl { id: string; name: string; kind: string; body: string; workspaceId: string | null }
interface Tpls { templates: Tpl[]; starters: { key: string; name: string; kind: string }[]; fields: Opt[]; kinds: Opt[]; canManage: boolean }
const day = (d: string) => new Date(d).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });

/** Contracts list (made from leads) and contract templates. */
export default function ContractsPage() {
  const { version } = useShell();
  const [tab, setTab] = useState<'contracts' | 'templates'>('contracts');
  const [status, setStatus] = useState('');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [tpls, setTpls] = useState<Tpls | null>(null);
  const [edit, setEdit] = useState<Partial<Tpl> | null>(null);
  const [msg, setMsg] = useState<{ type: 'error' | 'notice'; text: string } | null>(null);
  const load = useCallback(() => {
    api<Row[]>(`/api/v1/contracts${status ? `?status=${status}` : ''}`).then(setRows).catch(() => setRows([]));
    api<Tpls>('/api/v1/contract-templates').then(setTpls).catch(() => setTpls(null));
  }, [status]);
  useEffect(() => { load(); }, [load, version]);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Contracts</h1>
          <p className="muted small page-note">Make a contract from a lead (open the lead → Contracts), send it, and the customer signs online with a code sent to their email.</p>
        </div>
        {tab === 'templates' && tpls?.canManage && <button className="btn" onClick={() => setEdit({ name: '', kind: 'agreement', body: '' })}>+ New template</button>}
      </div>
      <div className="dash-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'contracts'} className={`dash-tab ${tab === 'contracts' ? 'on' : ''}`} onClick={() => setTab('contracts')}>Contracts</button>
        <button role="tab" aria-selected={tab === 'templates'} className={`dash-tab ${tab === 'templates' ? 'on' : ''}`} onClick={() => setTab('templates')}>Templates</button>
      </div>
      {msg && <div className={msg.type}>{msg.text}</div>}
      {tab === 'contracts' ? (
        <>
          <div className="chips" style={{ margin: '10px 0' }}>
            {[['', 'All'], ['draft', 'Drafts'], ['sent', 'Out for signing'], ['signed', 'Signed'], ['declined', 'Declined']].map(([v, l]) => <button key={v} className={`chip ${status === v ? 'on' : ''}`} onClick={() => setStatus(v)}>{l}</button>)}
          </div>
          {!rows ? <div className="card muted">Loading…</div> : !rows.length ? <div className="card empty">No contracts yet. Open a lead and choose <b>Contracts → New contract</b>.</div> : (
            <div className="card" style={{ padding: 0 }}>
              <div className="table-wrap">
                <table className="table" data-cards>
                  <thead><tr><th>Number</th><th>Title</th><th>Customer</th><th>Signers</th><th>Status</th><th>Date</th></tr></thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.id}>
                        <td data-label="Number"><Link href={`/app/contracts/${r.id}`}><b>{r.number}</b></Link></td>
                        <td data-label="Title">{r.title}</td>
                        <td data-label="Customer"><Link href={`/app/leads/${r.leadId}`}>{r.customer}</Link></td>
                        <td data-label="Signers" className="small">{r.signers.map((s) => `${s.name}${s.status === 'signed' ? ' ✓' : ''}`).join(', ') || '—'}</td>
                        <td data-label="Status"><span className={`badge ${CT_STATUS[r.status]?.[1] ?? 'grey'}`}>{CT_STATUS[r.status]?.[0] ?? r.status}</span></td>
                        <td data-label="Date" className="small">{day(r.completedAt ?? r.sentAt ?? r.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      ) : !tpls ? <div className="card muted">Loading…</div> : (
        <div className="card" style={{ marginTop: 12 }}>
          {!tpls.templates.length && <p className="muted">No templates yet. Contracts can start from the ready-made ones ({tpls.starters.map((s) => s.name).join(', ')}), or add your own.</p>}
          <ul className="ct-tpls">
            {tpls.templates.map((t) => (
              <li key={t.id}>
                <div><b>{t.name}</b> <span className="small muted">· {tpls.kinds.find((k) => k.value === t.kind)?.label} · {t.workspaceId ? 'this business line' : 'all business lines'}</span></div>
                {tpls.canManage && <div className="row"><button className="btn sm outline" onClick={() => setEdit(t)}>Edit</button><button className="btn sm ghost" onClick={async () => { if (await askConfirm(`Archive the template “${t.name}”? Contracts made from it are not changed.`)) { await api(`/api/v1/contract-templates/${t.id}`, { method: 'PATCH', body: { isArchived: true } }); load(); } }}>Archive</button></div>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {edit && tpls && <TemplateEditor tpl={edit} fields={tpls.fields} kinds={tpls.kinds} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); setMsg({ type: 'notice', text: 'Template saved.' }); load(); }} />}
    </>
  );
}

function TemplateEditor({ tpl, fields, kinds, onClose, onSaved }: { tpl: Partial<Tpl>; fields: Opt[]; kinds: Opt[]; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: tpl.name ?? '', kind: tpl.kind ?? 'agreement', body: tpl.body ?? '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const insert = (key: string) => {
    const el = document.getElementById('ct-tpl-body') as HTMLTextAreaElement | null;
    const at = el?.selectionStart ?? f.body.length;
    setF({ ...f, body: `${f.body.slice(0, at)}{{${key}}}${f.body.slice(at)}` });
  };
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { await api(tpl.id ? `/api/v1/contract-templates/${tpl.id}` : '/api/v1/contract-templates', { method: tpl.id ? 'PATCH' : 'POST', body: f }); onSaved(); }
    catch (x) { setErr(x instanceof ApiError ? x.message : 'Failed'); setBusy(false); }
  };
  return (
    <div className="modal-bg" onClick={onClose}>
      <form className="modal modal-wide" onClick={(e) => e.stopPropagation()} onSubmit={save}>
        <h2>{tpl.id ? 'Edit template' : 'New template'}</h2>
        {err && <div className="error">{err}</div>}
        <div className="form-two">
          <div className="field"><label htmlFor="ct-name">Name</label><input id="ct-name" className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required minLength={2} maxLength={100} /></div>
          <div className="field"><label htmlFor="ct-kind">Kind</label><select id="ct-kind" className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{kinds.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}</select></div>
        </div>
        <div className="field">
          <label htmlFor="ct-tpl-body">Text</label>
          <textarea id="ct-tpl-body" className="input ct-body-input" rows={14} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} required minLength={10} />
          <span className="small muted"># Heading · ## Sub-heading · - list item · **bold** · --- line. Click a field to insert it where the cursor is:</span>
          <div className="chips" style={{ marginTop: 6 }}>{fields.map((x) => <button type="button" key={x.value} className="chip" title={`{{${x.value}}}`} onClick={() => insert(x.value)}>{x.label}</button>)}</div>
        </div>
        <div className="row end"><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></div>
      </form>
    </div>
  );
}
