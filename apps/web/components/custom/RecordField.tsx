'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

export interface CField { id: string; key: string; label: string; type: string; options: string[]; required: boolean; showInList: boolean; targetObjectId: string | null; isArchived: boolean; position: number }
export interface CObject { id: string; key: string; name: string; pluralName: string; icon: string; description: string | null; titleFieldKey: string | null; workspaceIds: string[]; roleIds: string[]; isArchived: boolean; fields: CField[] }

export const FIELD_TYPES: Record<string, string> = {
  text: 'Text', long_text: 'Long text', number: 'Number', amount: 'Amount (₹)', date: 'Date', select: 'Pick one', multi_select: 'Pick several',
  checkbox: 'Yes / no', email: 'Email', phone: 'Phone', url: 'Web link', lead: 'Link to a lead', customer: 'Link to a customer', record: 'Link to another record', user: 'A person in the team',
};
/** Icons a module can use in the menu. */
export const MODULE_ICONS = ['board', 'list', 'tag', 'pin', 'calendar', 'checklist', 'form', 'star', 'flag', 'hr', 'finance', 'receipt', 'tree', 'share', 'clock', 'phone', 'mail'];
export const moduleIcon = (i: string) => (MODULE_ICONS.includes(i) ? i : 'board');

const istDate = (s: string) => new Date(`${s}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

/** A value for reading: links open their page, amounts in rupees, dates in Indian style. */
export function ShowValue({ f, v, labels, targetKey }: { f: CField; v: unknown; labels: Record<string, string>; targetKey?: string }) {
  if (v === undefined || v === null || v === '') return <span className="muted">—</span>;
  switch (f.type) {
    case 'checkbox': return <>{v ? 'Yes' : 'No'}</>;
    case 'amount': return <>₹{Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2, minimumFractionDigits: Number.isInteger(Number(v)) ? 0 : 2 })}</>;
    case 'number': return <>{Number(v).toLocaleString('en-IN')}</>;
    case 'date': return <>{istDate(String(v))}</>;
    case 'multi_select': return <>{(v as string[]).map((x) => <span key={x} className="badge grey" style={{ marginRight: 4 }}>{x}</span>)}</>;
    case 'select': return <span className="badge grey">{String(v)}</span>;
    case 'url': return <a href={String(v)} target="_blank" rel="noopener noreferrer nofollow">{String(v).replace(/^https?:\/\//, '').slice(0, 40)}</a>;
    case 'email': return <a href={`mailto:${String(v)}`}>{String(v)}</a>;
    case 'phone': return <a href={`tel:${String(v)}`}>{String(v)}</a>;
    case 'lead': return labels[String(v)]?.endsWith('(hidden)') ? <>{labels[String(v)]}</> : <Link href={`/app/leads/${String(v)}`}>{labels[String(v)] ?? 'Lead'}</Link>;
    case 'customer': return labels[String(v)]?.endsWith('(hidden)') ? <>{labels[String(v)]}</> : <Link href={`/app/customers/${String(v)}`}>{labels[String(v)] ?? 'Customer'}</Link>;
    case 'record': return targetKey && !labels[String(v)]?.endsWith('(hidden)') ? <Link href={`/app/records/${targetKey}/${String(v)}`}>{labels[String(v)] ?? 'Record'}</Link> : <>{labels[String(v)] ?? 'Record'}</>;
    case 'user': return <>{labels[String(v)] ?? '—'}</>;
    case 'long_text': return <span style={{ whiteSpace: 'pre-wrap' }}>{String(v)}</span>;
    default: return <>{String(v)}</>;
  }
}

type Hit = { id: string; label: string };

/** Search box for link fields: leads, customers or records of another module. */
function Lookup({ id, kind, targetKey, value, label, onChange }: { id: string; kind: string; targetKey?: string; value: string; label: string; onChange: (v: string | null, label: string) => void }) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Hit[]>([]);
  useEffect(() => {
    if (q.trim().length < 2) { setHits([]); return; }
    const t = setTimeout(() => {
      const term = encodeURIComponent(q.trim());
      const p: Promise<Hit[]> = kind === 'lead'
        ? api<{ id: string; name: string; mobile?: string | null }[]>(`/api/v1/leads?q=${term}`).then((r) => r.slice(0, 8).map((x) => ({ id: x.id, label: `${x.name}${x.mobile ? ` · ${x.mobile}` : ''}` })))
        : kind === 'customer'
          ? api<{ id: string; name: string; code: string }[]>(`/api/v1/customers?q=${term}`).then((r) => r.slice(0, 8).map((x) => ({ id: x.id, label: `${x.name} · ${x.code}` })))
          : api<{ items: { id: string; number: number; title: string }[] }>(`/api/v1/records/${targetKey}?q=${term}&take=8`).then((r) => r.items.map((x) => ({ id: x.id, label: `#${x.number} ${x.title}` })));
      p.then(setHits).catch(() => setHits([]));
    }, 250);
    return () => clearTimeout(t);
  }, [q, kind, targetKey]);
  if (value) return (
    <div className="row" style={{ gap: 6 }}>
      <span className="badge">{label || 'Picked'}</span>
      <button type="button" className="btn ghost sm" onClick={() => onChange(null, '')}>Change</button>
    </div>
  );
  return (
    <div className="cr-lookup">
      <input id={id} className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type 2 letters to search…" autoComplete="off" />
      {hits.length > 0 && <div className="cr-hits">{hits.map((h) => <button type="button" key={h.id} onClick={() => { onChange(h.id, h.label); setQ(''); setHits([]); }}>{h.label}</button>)}</div>}
    </div>
  );
}

/** The input for one custom field. People fields pick from the business line's team. */
export function EditValue({ f, v, labels, targetKey, people, onChange }: { f: CField; v: unknown; labels: Record<string, string>; targetKey?: string; people: { id: string; name: string }[]; onChange: (v: unknown, label?: string) => void }) {
  const id = `cf_${f.key}`;
  const str = v === undefined || v === null ? '' : String(v);
  switch (f.type) {
    case 'long_text': return <textarea id={id} className="input" style={{ height: 80, paddingTop: 8 }} value={str} onChange={(e) => onChange(e.target.value)} maxLength={5000} />;
    case 'number': return <input id={id} className="input" type="number" step="any" value={str} onChange={(e) => onChange(e.target.value)} />;
    case 'amount': return <input id={id} className="input" type="number" step="0.01" value={str} onChange={(e) => onChange(e.target.value)} placeholder="₹" />;
    case 'date': return <input id={id} className="input" type="date" value={str} onChange={(e) => onChange(e.target.value)} />;
    case 'select': return <select id={id} className="input" value={str} onChange={(e) => onChange(e.target.value)}><option value="">Choose…</option>{f.options.map((o) => <option key={o}>{o}</option>)}{str && !f.options.includes(str) && <option>{str}</option>}</select>;
    case 'multi_select': {
      const list = Array.isArray(v) ? (v as string[]) : [];
      return <div className="row" style={{ gap: 6 }}>{f.options.map((o) => <label key={o} className={`badge ${list.includes(o) ? '' : 'grey'}`} style={{ cursor: 'pointer' }}><input type="checkbox" style={{ margin: 0 }} checked={list.includes(o)} onChange={() => onChange(list.includes(o) ? list.filter((x) => x !== o) : [...list, o])} />{o}</label>)}</div>;
    }
    case 'checkbox': return <label className="row small"><input id={id} type="checkbox" checked={v === true} onChange={(e) => onChange(e.target.checked)} /> Yes</label>;
    case 'email': return <input id={id} className="input" type="email" value={str} onChange={(e) => onChange(e.target.value)} />;
    case 'phone': return <input id={id} className="input" type="tel" value={str} onChange={(e) => onChange(e.target.value)} />;
    case 'url': return <input id={id} className="input" type="url" value={str} onChange={(e) => onChange(e.target.value)} placeholder="https://" />;
    case 'user': return <select id={id} className="input" value={str} onChange={(e) => onChange(e.target.value || null)}><option value="">Nobody</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}{str && !people.some((p) => p.id === str) && <option value={str}>{labels[str] ?? 'Someone else'}</option>}</select>;
    case 'lead': case 'customer': case 'record': return <Lookup id={id} kind={f.type} targetKey={targetKey} value={str} label={labels[str] ?? ''} onChange={(x, l) => onChange(x, l)} />;
    default: return <input id={id} className="input" value={str} onChange={(e) => onChange(e.target.value)} maxLength={300} />;
  }
}

/** Add or edit a record: one input per live field, with the server's per-field errors beside them. */
export function RecordForm({ fields, objects, data, labels, people, owner, onOwner, errors, onChange }: {
  fields: CField[]; objects: CObject[]; data: Record<string, unknown>; labels: Record<string, string>; people: { id: string; name: string }[];
  owner?: string; onOwner?: (id: string) => void; errors: Record<string, string>; onChange: (key: string, v: unknown, label?: string) => void;
}) {
  return (
    <div className="cr-form">
      {fields.filter((f) => !f.isArchived).map((f) => (
        <div className="field" key={f.key}>
          <label htmlFor={`cf_${f.key}`}>{f.label}{f.required && <span className="req"> *</span>}</label>
          <EditValue f={f} v={data[f.key]} labels={labels} people={people} targetKey={objects.find((o) => o.id === f.targetObjectId)?.key} onChange={(v, l) => onChange(f.key, v, l)} />
          {errors[f.key] && <span className="small" style={{ color: 'var(--bad)' }}>{errors[f.key]}</span>}
        </div>
      ))}
      {onOwner && people.length > 0 && (
        <div className="field">
          <label htmlFor="cr-owner">Owner</label>
          <select id="cr-owner" className="input" value={owner ?? ''} onChange={(e) => onOwner(e.target.value)}>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        </div>
      )}
    </div>
  );
}

/** Records of custom modules that point at a lead, a customer or another record. */
export function RelatedRecords({ kind, id, workspace }: { kind: 'lead' | 'customer' | 'record'; id: string; workspace?: string }) {
  const [groups, setGroups] = useState<{ object: { key: string; name: string; pluralName: string; icon: string }; records: { id: string; number: number; title: string; via: string[] }[] }[]>([]);
  useEffect(() => { api<typeof groups>(`/api/v1/related/${kind}/${id}`, workspace ? { workspace } : {}).then(setGroups).catch(() => setGroups([])); }, [kind, id, workspace]);
  if (!groups.length) return null;
  return (
    <div className="card">
      <h2 style={{ marginTop: 0 }}>Linked records</h2>
      {groups.map((g) => (
        <div key={g.object.key} style={{ marginBottom: 8 }}>
          <div className="small muted">{g.object.pluralName}</div>
          {g.records.map((r) => <div key={r.id}><Link href={`/app/records/${g.object.key}/${r.id}`}>#{r.number} {r.title}</Link> <span className="small muted">via {r.via.join(', ')}</span></div>)}
        </div>
      ))}
    </div>
  );
}
