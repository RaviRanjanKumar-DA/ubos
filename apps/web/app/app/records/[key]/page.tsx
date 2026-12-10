'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { useShell } from '@/components/AppShell';
import { Icon } from '@/components/Icon';
import { RecordForm, ShowValue, type CField, type CObject } from '@/components/custom/RecordField';
import { api, ApiError } from '@/lib/api';

interface Row { id: string; number: number; title: string; ownerId: string; ownerName: string | null; data: Record<string, unknown>; updatedAt: string }
interface ListRes { object: { id: string; key: string; name: string; pluralName: string; description: string | null }; fields: CField[]; total: number; labels: Record<string, string>; canEdit: boolean; canDelete: boolean; items: Row[] }
interface Report { total: number; sumLabel: string | null; groups: { key: string; label: string; count: number; sum: number }[] }
const PAGE = 50;
const FILTERABLE = ['select', 'multi_select', 'checkbox'];

/** One custom module: its records with search, filters, a group-by report and CSV. */
export default function RecordsPage() {
  const { key } = useParams<{ key: string }>();
  const { me, version } = useShell();
  const [res, setRes] = useState<ListRes | null>(null);
  const [objects, setObjects] = useState<CObject[]>([]);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<{ field: string; value: string } | null>(null);
  const [skip, setSkip] = useState(0);
  const [tab, setTab] = useState<'list' | 'report'>('list');
  const [adding, setAdding] = useState(false);

  const load = useCallback(() => {
    const p = new URLSearchParams({ take: String(PAGE), skip: String(skip) });
    if (q.trim()) p.set('q', q.trim());
    if (filter) { p.set('field', filter.field); p.set('value', filter.value); }
    api<ListRes>(`/api/v1/records/${key}?${p}`).then((r) => { setRes(r); setErr(''); }).catch((e) => { setRes(null); setErr(e instanceof ApiError ? e.message : 'Failed'); });
  }, [key, q, filter, skip]);
  useEffect(() => { const t = setTimeout(load, q ? 250 : 0); return () => clearTimeout(t); }, [load, version, q]);
  useEffect(() => { api<CObject[]>('/api/v1/custom-objects').then(setObjects).catch(() => setObjects([])); }, [version]);

  const exportCsv = async () => {
    let blob: Blob;
    try { blob = await api<Blob>(`/api/v1/records/${key}/export`); } catch (e) { return setErr(e instanceof ApiError ? e.message : 'Export failed'); }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${key}.csv`;
    a.click();
  };

  if (err && !res) return <div className="error">{err}</div>;
  if (!res) return <div className="card muted">Loading…</div>;
  const cols = res.fields.filter((f) => f.showInList).slice(0, 6);
  const filterFields = res.fields.filter((f) => FILTERABLE.includes(f.type));
  const targetKey = (f: CField) => objects.find((o) => o.id === f.targetObjectId)?.key;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{res.object.pluralName}</h1>
          {res.object.description && <p className="muted small page-note">{res.object.description}</p>}
        </div>
        <div className="row">
          <button className="btn outline" onClick={exportCsv}><Icon name="download" className="ic" /> CSV</button>
          {res.canEdit && <button className="btn" onClick={() => setAdding(true)} disabled={!me.currentWorkspaceId} title={me.currentWorkspaceId ? '' : 'Choose a business line at the top first'}>+ New {res.object.name.toLowerCase()}</button>}
        </div>
      </div>
      {err && <div className="error">{err}</div>}
      <div className="chips" style={{ marginBottom: 10 }}>
        <button className={`chip ${tab === 'list' ? 'on' : ''}`} onClick={() => setTab('list')}>List <span className="count">{res.total}</span></button>
        <button className={`chip ${tab === 'report' ? 'on' : ''}`} onClick={() => setTab('report')}>Report</button>
      </div>
      {tab === 'report' ? <ReportView keyName={key} fields={res.fields} /> : (
        <>
          <div className="row" style={{ marginBottom: 10, flexWrap: 'wrap' }}>
            <input className="input" style={{ maxWidth: 260 }} placeholder={`Search ${res.object.pluralName.toLowerCase()} or #number`} value={q} onChange={(e) => { setQ(e.target.value); setSkip(0); }} aria-label="Search" />
            {filterFields.length > 0 && (
              <select className="input" style={{ maxWidth: 260 }} aria-label="Filter" value={filter ? `${filter.field}|${filter.value}` : ''} onChange={(e) => { const [field, value] = e.target.value.split('|'); setFilter(field ? { field, value } : null); setSkip(0); }}>
                <option value="">All records</option>
                {filterFields.map((f) => (
                  <optgroup key={f.key} label={f.label}>
                    {(f.type === 'checkbox' ? ['true', 'false'] : f.options).map((o) => <option key={o} value={`${f.key}|${o}`}>{f.type === 'checkbox' ? (o === 'true' ? 'Yes' : 'No') : o}</option>)}
                  </optgroup>
                ))}
              </select>
            )}
          </div>
          {!res.items.length ? <div className="card empty">{q || filter ? 'Nothing matches.' : `No ${res.object.pluralName.toLowerCase()} yet.`}</div> : (
            <div className="card table-wrap">
              <table className="table">
                <thead><tr><th>#</th><th>Title</th>{cols.map((f) => <th key={f.key}>{f.label}</th>)}<th>Owner</th></tr></thead>
                <tbody>
                  {res.items.map((r) => (
                    <tr key={r.id}>
                      <td className="muted">{r.number}</td>
                      <td><Link href={`/app/records/${key}/${r.id}`}><b>{r.title}</b></Link></td>
                      {cols.map((f) => <td key={f.key}><ShowValue f={f} v={r.data[f.key]} labels={res.labels} targetKey={targetKey(f)} /></td>)}
                      <td className="small">{r.ownerName ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {res.total > PAGE && (
            <div className="row end" style={{ marginTop: 8 }}>
              <span className="small muted">{skip + 1}–{Math.min(skip + PAGE, res.total)} of {res.total}</span>
              <button className="btn ghost sm" disabled={skip === 0} onClick={() => setSkip(Math.max(0, skip - PAGE))}>Previous</button>
              <button className="btn ghost sm" disabled={skip + PAGE >= res.total} onClick={() => setSkip(skip + PAGE)}>Next</button>
            </div>
          )}
        </>
      )}
      {adding && <NewRecord keyName={key} name={res.object.name} fields={res.fields} objects={objects} wsId={me.currentWorkspaceId!} myId={me.user.id} canAssign={!!me.permissions['custom.record.edit'] && me.permissions['custom.record.edit'] !== 'OWN'} onClose={() => setAdding(false)} onDone={() => { setAdding(false); load(); }} />}
    </>
  );
}

function ReportView({ keyName, fields }: { keyName: string; fields: CField[] }) {
  const groupable = fields.filter((f) => ['select', 'multi_select', 'checkbox', 'date', 'user', 'text'].includes(f.type));
  const summable = fields.filter((f) => f.type === 'number' || f.type === 'amount');
  const [by, setBy] = useState(groupable.find((f) => f.type === 'select')?.key ?? 'owner');
  const [sum, setSum] = useState('');
  const [r, setR] = useState<Report | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    api<Report>(`/api/v1/records/${keyName}/report?groupBy=${by}${sum ? `&sum=${sum}` : ''}`).then((x) => { setR(x); setErr(''); }).catch((e) => setErr(e instanceof ApiError ? e.message : 'Failed'));
  }, [keyName, by, sum]);
  const max = Math.max(1, ...(r?.groups.map((g) => g.count) ?? [1]));
  const amount = summable.find((f) => f.key === sum)?.type === 'amount';
  return (
    <div className="card">
      <div className="row" style={{ flexWrap: 'wrap', marginBottom: 10 }}>
        <label className="small" htmlFor="rp-by">Group by</label>
        <select id="rp-by" className="input" style={{ maxWidth: 220 }} value={by} onChange={(e) => setBy(e.target.value)}>
          <option value="owner">Owner</option><option value="month">Month created</option>
          {groupable.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
        </select>
        {summable.length > 0 && <>
          <label className="small" htmlFor="rp-sum">Add up</label>
          <select id="rp-sum" className="input" style={{ maxWidth: 220 }} value={sum} onChange={(e) => setSum(e.target.value)}>
            <option value="">Nothing (count only)</option>
            {summable.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
          </select>
        </>}
      </div>
      {err && <div className="error">{err}</div>}
      {!r ? <div className="muted small">Loading…</div> : !r.groups.length ? <div className="muted">No records yet.</div> : (
        <div className="list-bars">
          {r.groups.map((g) => (
            <div className="list-bar" key={g.key}>
              <span className="list-bar-name">{g.label}</span>
              <span className="list-bar-track"><span style={{ width: `${Math.round((g.count / max) * 100)}%` }} /></span>
              <b className="small">{g.count}{r.sumLabel ? ` · ${amount ? '₹' : ''}${g.sum.toLocaleString('en-IN', { maximumFractionDigits: 2 })}` : ''}</b>
            </div>
          ))}
          <div className="small muted" style={{ marginTop: 6 }}>{r.total} record(s){r.sumLabel ? `, ${r.sumLabel} total ${amount ? '₹' : ''}${r.groups.reduce((a, g) => a + g.sum, 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}` : ''}</div>
        </div>
      )}
    </div>
  );
}

function NewRecord({ keyName, name, fields, objects, wsId, myId, canAssign, onClose, onDone }: { keyName: string; name: string; fields: CField[]; objects: CObject[]; wsId: string; myId: string; canAssign: boolean; onClose: () => void; onDone: () => void }) {
  const [data, setData] = useState<Record<string, unknown>>({});
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [people, setPeople] = useState<{ id: string; name: string }[]>([]);
  const [owner, setOwner] = useState(myId);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { api<{ id: string; name: string }[]>(`/api/v1/workspaces/${wsId}/assignees`).then(setPeople).catch(() => setPeople([])); }, [wsId]);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(''); setErrors({});
    try {
      await api(`/api/v1/records/${keyName}`, { method: 'POST', body: { data, ...(canAssign && owner !== myId ? { ownerId: owner } : {}) } });
      onDone();
    } catch (x) {
      if (x instanceof ApiError) { setErr(x.message); setErrors(((x.details as { errors?: Record<string, string> } | undefined)?.errors) ?? {}); } else setErr('Failed');
      setBusy(false);
    }
  };
  return (
    <div className="modal-bg" onClick={onClose}>
      <form className="modal" style={{ maxWidth: 620, maxHeight: '92vh', overflowY: 'auto' }} onClick={(e) => e.stopPropagation()} onSubmit={save}>
        <h2>New {name.toLowerCase()}</h2>
        {err && <div className="error">{err}</div>}
        <RecordForm fields={fields} objects={objects} data={data} labels={labels} people={people} errors={errors}
          owner={owner} onOwner={canAssign ? setOwner : undefined}
          onChange={(k, v, l) => { setData((d) => ({ ...d, [k]: v })); if (l && typeof v === 'string') setLabels((x) => ({ ...x, [v]: l })); }} />
        <div className="row end">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </div>
  );
}
