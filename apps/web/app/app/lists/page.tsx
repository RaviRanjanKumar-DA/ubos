'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { askConfirm, askText } from '@/components/Dialogs';
import { Icon } from '@/components/Icon';
import { useShell } from '@/components/AppShell';
import type { LeadListRow } from '@/components/AddToListDialog';
import { api, ApiError } from '@/lib/api';

interface Bucket { id?: string | null; name: string; color?: string | null; count: number }
interface Report { total: number; contacted: number; won: number; lost: number; byStage: Bucket[]; byOwner: Bucket[]; bySource: Bucket[] }

const FILTER_NAMES: Record<string, string> = {
  stageIds: 'Stage', statuses: 'Status', sources: 'Source', owners: 'Owner', dispositions: 'Last call', lostReasons: 'Lost reason', labelIds: 'Label',
  createdFrom: 'Created from', createdTo: 'Created to', assignedFrom: 'Assigned from', assignedTo: 'Assigned to', activityFrom: 'Worked from', activityTo: 'Worked to',
  followUpFrom: 'Follow-up from', followUpTo: 'Follow-up to', followUp: 'Follow-up', contacted: 'Worked', stuck: 'Stuck', scoreMin: 'Score from', scoreMax: 'Score to', q: 'Search', pipelineId: 'Pipeline',
};
const istDate = (d: string | Date) => new Date(d).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });
const ID_FILTERS = new Set(['stageIds', 'owners', 'labelIds', 'pipelineId']);
const readable = (k: string, v: string) => {
  if (k.startsWith('cf_')) return `${k.slice(3).replace(/_/g, ' ')}: ${v}`;
  const n = v.split(',').length;
  return `${FILTER_NAMES[k] ?? k}: ${ID_FILTERS.has(k) ? (v === 'me' ? 'me' : `${n} chosen`) : v.replace(/_/g, ' ')}`;
};

/** Lead lists (you add and remove leads) and segments (saved filters that keep themselves up to date). */
export default function ListsPage() {
  const { me, can, version } = useShell();
  const [lists, setLists] = useState<LeadListRow[] | null>(null);
  const [canManage, setCanManage] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [creating, setCreating] = useState(false);
  const [msg, setMsg] = useState<{ type: 'error' | 'notice'; text: string } | null>(null);

  const load = useCallback(() => api<{ lists: LeadListRow[]; canManage: boolean }>('/api/v1/lists')
    .then((r) => { setLists(r.lists); setCanManage(r.canManage); })
    .catch((e) => { setLists([]); setMsg({ type: 'error', text: e instanceof ApiError ? e.message : 'Failed' }); }), []);
  useEffect(() => { setLists(null); setOpen(null); load(); }, [load, version]);

  useEffect(() => {
    setReport(null);
    if (open) api<{ report: Report | null }>(`/api/v1/lists/${open}`).then((r) => setReport(r.report)).catch(() => setReport(null));
  }, [open]);

  const run = async (fn: () => Promise<string>) => {
    try { setMsg({ type: 'notice', text: await fn() }); load(); }
    catch (e) { setMsg({ type: 'error', text: e instanceof ApiError ? e.message : 'Failed' }); }
  };
  const isOrgAdmin = me.permissions['crm.list.manage'] === 'ORGANIZATION';
  const mayEdit = (l: LeadListRow) => canManage && (!!l.workspaceId || isOrgAdmin);
  const shown = (lists ?? []).filter((l) => l.isArchived === showArchived);
  const archivedCount = (lists ?? []).filter((l) => l.isArchived).length;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Lead lists</h1>
          <p className="muted small page-note">Static lists hold the leads you put in them. Segments are saved filters that update themselves. Use either on the Leads page, in call campaigns and in automation.</p>
        </div>
        {canManage && (
          <div className="row">
            <Link className="btn outline" href="/app/leads" title="Set filters on the Leads page, then choose ⋯ → Save these filters as a segment"><Icon name="funnel" className="ic" /> New segment</Link>
            <button className="btn" onClick={() => setCreating(true)}>+ New list</button>
          </div>
        )}
      </div>
      {msg && <div className={msg.type}>{msg.text}</div>}
      {archivedCount > 0 && (
        <div className="chips" style={{ marginBottom: 10 }}>
          <button className={`chip ${!showArchived ? 'on' : ''}`} onClick={() => setShowArchived(false)}>Active</button>
          <button className={`chip ${showArchived ? 'on' : ''}`} onClick={() => setShowArchived(true)}>Archived <span className="count">{archivedCount}</span></button>
        </div>
      )}
      {!lists ? <div className="card muted">Loading…</div> : !shown.length ? (
        <div className="card empty">
          {showArchived ? 'No archived lists.' : canManage
            ? <>No lists yet. Make a list and add leads to it from the Leads page (select leads → <b>Add to list</b>), or save the Leads page filters as a segment.</>
            : 'No lists have been shared with your business line yet.'}
        </div>
      ) : (
        <div className="list-grid">
          {shown.map((l) => (
            <div className={`card list-card ${open === l.id ? 'open' : ''}`} key={l.id}>
              <div className="list-top">
                <div style={{ minWidth: 0 }}>
                  <h2>{l.name}</h2>
                  <div className="small muted">
                    <span className={`badge ${l.kind === 'smart' ? 'ok' : 'grey'}`}>{l.kind === 'smart' ? 'Segment' : 'Static list'}</span>{' '}
                    {l.workspace ?? (l.workspaceId ? '' : 'All business lines')} · by {l.owner ?? '—'} · updated {istDate(l.updatedAt)}
                  </div>
                </div>
                {l.count !== null && <div className="list-count"><b>{l.count.toLocaleString('en-IN')}</b><span className="small muted">leads</span></div>}
              </div>
              {l.description && <p className="small" style={{ margin: '6px 0 0' }}>{l.description}</p>}
              {l.kind === 'smart' && <div className="chips" style={{ marginTop: 8 }}>{Object.entries(l.query ?? {}).map(([k, v]) => <span key={k} className="chip static">{readable(k, v)}</span>)}</div>}
              <div className="row list-actions">
                {!l.isArchived && <Link className="btn sm" href={`/app/leads?listId=${l.id}`}>Open leads</Link>}
                {!l.isArchived && <button className="btn sm outline" onClick={() => setOpen(open === l.id ? null : l.id)} aria-expanded={open === l.id}>{open === l.id ? 'Hide report' : 'Report'}</button>}
                {mayEdit(l) && !l.isArchived && <button className="btn sm ghost" onClick={async () => {
                  const name = await askText('List name', l.name);
                  if (name && name !== l.name) run(async () => { await api(`/api/v1/lists/${l.id}`, { method: 'PATCH', body: { name } }); return 'Renamed.'; });
                }}>Rename</button>}
                {canManage && !l.isArchived && (l.workspaceId || isOrgAdmin) && <button className="btn sm ghost" title="Freeze who is in it right now into a new static list" onClick={async () => {
                  const name = await askText('Name of the new static list', `${l.name} — ${istDate(new Date())}`);
                  if (name) run(async () => { const r = await api<{ added: number }>(`/api/v1/lists/${l.id}/copy`, { method: 'POST', body: { name } }); return `“${name}” made with ${r.added} lead(s).`; });
                }}>Copy</button>}
                {mayEdit(l) && !l.isArchived && l.kind === 'static' && !!l.count && <button className="btn sm ghost" onClick={async () => {
                  if (await askConfirm(`Take all ${l.count} lead(s) you can see out of “${l.name}”? The leads themselves stay.`)) run(async () => { const r = await api<{ removed: number }>(`/api/v1/lists/${l.id}/remove`, { method: 'POST', body: { all: true } }); return `${r.removed} lead(s) removed.`; });
                }}>Empty</button>}
                {mayEdit(l) && (l.isArchived
                  ? <button className="btn sm ghost" onClick={() => run(async () => { await api(`/api/v1/lists/${l.id}/restore`, { method: 'POST' }); return `“${l.name}” restored.`; })}>Restore</button>
                  : <button className="btn sm ghost" onClick={async () => { if (await askConfirm(`Archive “${l.name}”? It leaves menus and campaigns pick-lists; you can restore it later.`)) run(async () => { await api(`/api/v1/lists/${l.id}/archive`, { method: 'POST' }); return `“${l.name}” archived.`; }); }}>Archive</button>)}
              </div>
              {open === l.id && (!report ? <div className="small muted" style={{ marginTop: 10 }}>Loading report…</div> : <ListReport r={report} listId={l.id} />)}
            </div>
          ))}
        </div>
      )}
      {creating && <NewList wsId={me.currentWorkspaceId} wsName={me.workspaces?.find((w) => w.id === me.currentWorkspaceId)?.name ?? null} orgAdmin={isOrgAdmin}
        onClose={() => setCreating(false)} onDone={(t) => { setCreating(false); setMsg({ type: 'notice', text: t }); load(); }} />}
      {!can('crm.lead.view') && <div className="notice">You cannot view leads, so lists show no counts.</div>}
    </>
  );
}

function ListReport({ r, listId }: { r: Report; listId: string }) {
  const pct = (n: number) => (r.total ? Math.round((n / r.total) * 100) : 0);
  const Bars = ({ title, rows, link }: { title: string; rows: Bucket[]; link?: (b: Bucket) => string | null }) => (
    <div className="list-bars">
      <h3>{title}</h3>
      {!rows.length ? <div className="small muted">—</div> : rows.slice(0, 8).map((b) => {
        const href = link?.(b);
        const label = <span className="list-bar-name">{b.color && <span className="dot" style={{ background: b.color }} />}{b.name}</span>;
        return (
          <div className="list-bar" key={`${b.id ?? b.name}`}>
            {href ? <Link href={href}>{label}</Link> : label}
            <span className="list-bar-track"><span style={{ width: `${pct(b.count)}%` }} /></span>
            <b className="small">{b.count}</b>
          </div>
        );
      })}
    </div>
  );
  return (
    <div className="list-report">
      <div className="list-kpis">
        <div><b>{r.total.toLocaleString('en-IN')}</b><span className="small muted">leads</span></div>
        <div><b>{pct(r.contacted)}%</b><span className="small muted">worked</span></div>
        <div><b>{r.won}</b><span className="small muted">won ({pct(r.won)}%)</span></div>
        <div><b>{r.lost}</b><span className="small muted">lost</span></div>
      </div>
      <div className="list-bars-grid">
        <Bars title="By stage" rows={r.byStage} link={(b) => (b.id ? `/app/leads?listId=${listId}&stageIds=${b.id}` : null)} />
        <Bars title="By owner" rows={r.byOwner} />
        <Bars title="By source" rows={r.bySource} />
      </div>
    </div>
  );
}

function NewList({ wsId, wsName, orgAdmin, onClose, onDone }: { wsId: string | null; wsName: string | null; orgAdmin: boolean; onClose: () => void; onDone: (t: string) => void }) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [scope, setScope] = useState<'ws' | 'org'>(wsId ? 'ws' : 'org');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try {
      await api('/api/v1/lists', { method: 'POST', body: { name, description: description || null, kind: 'static', workspaceId: scope === 'ws' ? wsId : null } });
      onDone(`“${name}” made. Add leads from the Leads page: select leads → Add to list.`);
    } catch (x) { setErr(x instanceof ApiError ? x.message : 'Failed'); setBusy(false); }
  };
  return (
    <div className="modal-bg" onClick={onClose}>
      <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={save}>
        <h2>New lead list</h2>
        {err && <div className="error">{err}</div>}
        <div className="field"><label htmlFor="nl-name">Name</label><input id="nl-name" className="input" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={80} placeholder="e.g. Workshop March — attended" autoFocus /></div>
        <div className="field"><label htmlFor="nl-desc">Description (optional)</label><input id="nl-desc" className="input" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} /></div>
        <div className="field">
          <label htmlFor="nl-scope">Belongs to</label>
          <select id="nl-scope" className="input" value={scope} onChange={(e) => setScope(e.target.value as 'ws' | 'org')}>
            {wsId && <option value="ws">{wsName ?? 'This business line'}</option>}
            {orgAdmin && <option value="org">All business lines</option>}
          </select>
          {!wsId && !orgAdmin && <span className="small" style={{ color: 'var(--bad)' }}>Choose a business line at the top first.</span>}
        </div>
        <div className="row end">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn" disabled={busy || name.trim().length < 2 || (!wsId && !orgAdmin)}>{busy ? 'Saving…' : 'Create list'}</button>
        </div>
      </form>
    </div>
  );
}
