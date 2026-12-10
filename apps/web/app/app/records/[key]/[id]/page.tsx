'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { askConfirm } from '@/components/Dialogs';
import { useShell } from '@/components/AppShell';
import { RecordForm, RelatedRecords, ShowValue, type CField, type CObject } from '@/components/custom/RecordField';
import { api, ApiError } from '@/lib/api';

interface Detail {
  object: { id: string; key: string; name: string; pluralName: string };
  fields: CField[];
  record: { id: string; number: number; title: string; ownerId: string; workspaceId: string; owner: { id: string; name: string } | null; data: Record<string, unknown>; createdAt: string; updatedAt: string };
  labels: Record<string, string>; canEdit: boolean; canDelete: boolean;
  history: { id: string; action: string; at: string; by: string | null; changed: string[] }[];
}
const when = (s: string) => new Date(s).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** One record of a custom module: its values, an edit form, what links to it, and its history. */
export default function RecordPage() {
  const { key, id } = useParams<{ key: string; id: string }>();
  const router = useRouter();
  const { me, version } = useShell();
  const [d, setD] = useState<Detail | null>(null);
  const [objects, setObjects] = useState<CObject[]>([]);
  const [err, setErr] = useState('');
  const [editing, setEditing] = useState(false);
  const [data, setData] = useState<Record<string, unknown>>({});
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [owner, setOwner] = useState('');
  const [people, setPeople] = useState<{ id: string; name: string }[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api<Detail>(`/api/v1/records/${key}/${id}`).then((x) => { setD(x); setErr(''); }).catch((e) => setErr(e instanceof ApiError ? e.message : 'Failed')), [key, id]);
  useEffect(() => { load(); }, [load, version]);
  useEffect(() => { api<CObject[]>('/api/v1/custom-objects').then(setObjects).catch(() => setObjects([])); }, [version]);
  useEffect(() => { if (d) api<{ id: string; name: string }[]>(`/api/v1/workspaces/${d.record.workspaceId}/assignees`, { workspace: d.record.workspaceId }).then(setPeople).catch(() => setPeople([])); }, [d?.record.workspaceId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (err && !d) return <div className="error">{err}</div>;
  if (!d) return <div className="card muted">Loading…</div>;
  const r = d.record;
  const canAssign = d.canEdit && !!me.permissions['custom.record.edit'] && me.permissions['custom.record.edit'] !== 'OWN';
  const fieldName = (k: string) => (k === 'owner' ? 'Owner' : d.fields.find((f) => f.key === k)?.label ?? k);

  const startEdit = () => { setData({ ...r.data }); setLabels({ ...d.labels }); setOwner(r.ownerId); setErrors({}); setEditing(true); };
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(''); setErrors({});
    // Send blanks as null so cleared fields are cleared.
    const body = Object.fromEntries(d.fields.filter((f) => !f.isArchived).map((f) => [f.key, data[f.key] === undefined || data[f.key] === '' ? null : data[f.key]]));
    try {
      await api(`/api/v1/records/${key}/${id}`, { method: 'PATCH', workspace: r.workspaceId, body: { data: body, ...(canAssign && owner !== r.ownerId ? { ownerId: owner } : {}) } });
      setEditing(false); await load();
    } catch (x) {
      if (x instanceof ApiError) { setErr(x.message); setErrors(((x.details as { errors?: Record<string, string> } | undefined)?.errors) ?? {}); } else setErr('Failed');
    }
    setBusy(false);
  };
  const remove = async () => {
    if (!(await askConfirm(`Delete “${r.title}”? It leaves lists, links and reports. The audit log keeps what it held.`, 'Delete'))) return;
    try { await api(`/api/v1/records/${key}/${id}/delete`, { method: 'POST', workspace: r.workspaceId }); router.push(`/app/records/${key}`); }
    catch (x) { setErr(x instanceof ApiError ? x.message : 'Failed'); }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <div className="small muted"><Link href={`/app/records/${key}`}>{d.object.pluralName}</Link> · #{r.number}</div>
          <h1>{r.title}</h1>
          <p className="muted small page-note">Owner {r.owner?.name ?? '—'} · added {when(r.createdAt)} · changed {when(r.updatedAt)}</p>
        </div>
        <div className="row">
          {d.canEdit && !editing && <button className="btn" onClick={startEdit}>Edit</button>}
          {d.canDelete && !editing && <button className="btn ghost" onClick={remove}>Delete</button>}
        </div>
      </div>
      {err && <div className="error">{err}</div>}
      <div className="cr-detail">
        <div className="card">
          {editing ? (
            <form onSubmit={save}>
              <RecordForm fields={d.fields} objects={objects} data={data} labels={labels} people={people} errors={errors}
                owner={owner} onOwner={canAssign ? setOwner : undefined}
                onChange={(k, v, l) => { setData((x) => ({ ...x, [k]: v })); if (l && typeof v === 'string') setLabels((x) => ({ ...x, [v]: l })); }} />
              <div className="row end">
                <button type="button" className="btn ghost" onClick={() => setEditing(false)}>Cancel</button>
                <button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
              </div>
            </form>
          ) : (
            <dl className="cr-values">
              {d.fields.map((f) => (
                <div key={f.key}>
                  <dt>{f.label}{f.isArchived && <span className="small muted"> (removed field)</span>}</dt>
                  <dd><ShowValue f={f} v={r.data[f.key]} labels={d.labels} targetKey={objects.find((o) => o.id === f.targetObjectId)?.key} /></dd>
                </div>
              ))}
            </dl>
          )}
        </div>
        <div>
          <RelatedRecords kind="record" id={id} />
          <div className="card">
            <h2 style={{ marginTop: 0 }}>History</h2>
            {!d.history.length ? <div className="small muted">Nothing yet.</div> : d.history.map((h) => (
              <div key={h.id} className="small" style={{ marginBottom: 6 }}>
                <b>{h.action === 'custom_record.created' ? 'Added' : h.action === 'custom_record.updated' ? `Changed ${h.changed.map(fieldName).join(', ')}` : h.action.replace('custom_record.', '')}</b>
                <div className="muted">{h.by ?? 'Automation'} · {when(h.at)}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
