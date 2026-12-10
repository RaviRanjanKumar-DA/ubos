'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { askConfirm, askText } from '@/components/Dialogs';
import { useShell } from '@/components/AppShell';
import { Icon } from '@/components/Icon';
import { FIELD_TYPES, MODULE_ICONS, moduleIcon, type CField, type CObject } from '@/components/custom/RecordField';
import { api, ApiError } from '@/lib/api';

interface Rule { id: string; name: string; trigger: 'created' | 'updated'; watchField: string | null; conditions: { field: string; op: string; value?: string }[]; actions: Action[]; isActive: boolean; runs: number; lastRunAt: string | null; lastError: string | null }
interface Action { type: 'set_field' | 'notify_owner' | 'notify_user' | 'create_task'; fieldKey?: string; value?: unknown; userId?: string; text?: string; title?: string; dueHours?: number }
const OPS: Record<string, string> = { eq: 'is', neq: 'is not', contains: 'contains', gt: 'more than', lt: 'less than', empty: 'is empty', not_empty: 'is filled' };
const ACTIONS: Record<Action['type'], string> = { set_field: 'Set a field', notify_owner: 'Notify the owner', notify_user: 'Notify a person', create_task: 'Create a task for the owner' };

/** Custom modules (6.1): admins design their own record types (Properties, Vehicles, Courses…), their fields, who sees them, and simple rules. */
export default function CustomObjectsPage() {
  const { me, can, version } = useShell();
  const [objects, setObjects] = useState<CObject[] | null>(null);
  const [archived, setArchived] = useState<CObject[]>([]);
  const [roles, setRoles] = useState<{ id: string; name: string }[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [msg, setMsg] = useState<{ type: 'error' | 'notice'; text: string } | null>(null);
  const admin = can('custom.object.manage');

  const load = useCallback(() => {
    api<CObject[]>('/api/v1/custom-objects?all=true', { noWorkspace: true }).then(setObjects).catch((e) => { setObjects([]); setMsg({ type: 'error', text: e instanceof ApiError ? e.message : 'Failed' }); });
    if (admin) api<CObject[]>('/api/v1/custom-objects/archived', { noWorkspace: true }).then(setArchived).catch(() => setArchived([]));
  }, [admin]);
  useEffect(() => { load(); }, [load, version]);
  useEffect(() => { if (admin) api<{ id: string; name: string }[]>('/api/v1/roles').then(setRoles).catch(() => setRoles([])); }, [admin]);

  const run = async (fn: () => Promise<string>) => {
    try { setMsg({ type: 'notice', text: await fn() }); load(); }
    catch (e) { setMsg({ type: 'error', text: e instanceof ApiError ? e.message : 'Failed' }); }
  };

  if (!admin) return <div className="card empty">Only people who can design modules open this page. Your modules are in the side menu.</div>;
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Custom modules</h1>
          <p className="muted small page-note">Make your own record types, such as Properties, Vehicles or Courses, with the fields you need. Records can link to leads, customers and each other, and show in the side menu for the business lines and roles you pick.</p>
        </div>
        <button className="btn" onClick={() => setCreating(true)}>+ New module</button>
      </div>
      {msg && <div className={msg.type}>{msg.text}</div>}
      {!objects ? <div className="card muted">Loading…</div> : !objects.length ? <div className="card empty">No custom modules yet. Make one, then add its fields.</div> : objects.map((o) => (
        <div className="card" key={o.id}>
          <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <div>
              <h2 style={{ margin: 0 }}><Icon name={moduleIcon(o.icon)} className="ic" /> {o.pluralName} <span className="small muted">/{o.key}</span></h2>
              <div className="small muted">
                {o.fields.filter((f) => !f.isArchived).length} field(s) ·{' '}
                {o.workspaceIds.length ? o.workspaceIds.map((w) => me.workspaces.find((x) => x.id === w)?.name ?? '?').join(', ') : 'All business lines'} ·{' '}
                {o.roleIds.length ? o.roleIds.map((r) => roles.find((x) => x.id === r)?.name ?? '?').join(', ') : 'All roles'}
              </div>
            </div>
            <div className="row">
              <Link className="btn sm outline" href={`/app/records/${o.key}`}>Open records</Link>
              <button className="btn sm" aria-expanded={open === o.id} onClick={() => setOpen(open === o.id ? null : o.id)}>{open === o.id ? 'Close' : 'Design'}</button>
            </div>
          </div>
          {open === o.id && <Designer o={o} all={objects} roles={roles} run={run} />}
        </div>
      ))}
      {archived.length > 0 && (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Archived modules</h2>
          {archived.map((o) => (
            <div className="row" key={o.id} style={{ justifyContent: 'space-between' }}>
              <span>{o.pluralName} <span className="small muted">/{o.key}</span></span>
              <button className="btn sm ghost" onClick={() => run(async () => { await api(`/api/v1/custom-objects/${o.id}`, { method: 'PATCH', body: { isArchived: false } }); return `${o.pluralName} restored.`; })}>Restore</button>
            </div>
          ))}
        </div>
      )}
      {creating && <ObjectDialog roles={roles} onClose={() => setCreating(false)} onDone={(o) => { setCreating(false); setOpen(o.id); setMsg({ type: 'notice', text: `${o.pluralName} made. Now add its fields.` }); load(); }} />}
    </>
  );
}

function Access({ wsIds, roleIds, roles, onWs, onRoles }: { wsIds: string[]; roleIds: string[]; roles: { id: string; name: string }[]; onWs: (v: string[]) => void; onRoles: (v: string[]) => void }) {
  const { me } = useShell();
  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  return (
    <>
      <div className="field">
        <label>Business lines <span className="small muted">(none ticked = all)</span></label>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>{me.workspaces.map((w) => <label key={w.id} className={`badge ${wsIds.includes(w.id) ? '' : 'grey'}`} style={{ cursor: 'pointer' }}><input type="checkbox" style={{ margin: 0 }} checked={wsIds.includes(w.id)} onChange={() => onWs(toggle(wsIds, w.id))} />{w.name}</label>)}</div>
      </div>
      <div className="field">
        <label>Roles <span className="small muted">(none ticked = everyone who can view records)</span></label>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>{roles.map((r) => <label key={r.id} className={`badge ${roleIds.includes(r.id) ? '' : 'grey'}`} style={{ cursor: 'pointer' }}><input type="checkbox" style={{ margin: 0 }} checked={roleIds.includes(r.id)} onChange={() => onRoles(toggle(roleIds, r.id))} />{r.name}</label>)}</div>
      </div>
    </>
  );
}

function ObjectDialog({ roles, onClose, onDone }: { roles: { id: string; name: string }[]; onClose: () => void; onDone: (o: CObject) => void }) {
  const [name, setName] = useState('');
  const [pluralName, setPlural] = useState('');
  const [icon, setIcon] = useState('board');
  const [description, setDescription] = useState('');
  const [wsIds, setWs] = useState<string[]>([]);
  const [roleIds, setRoles] = useState<string[]>([]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { onDone(await api<CObject>('/api/v1/custom-objects', { method: 'POST', body: { name, pluralName: pluralName || `${name}s`, icon, description: description || null, workspaceIds: wsIds, roleIds } })); }
    catch (x) { setErr(x instanceof ApiError ? x.message : 'Failed'); setBusy(false); }
  };
  return (
    <div className="modal-bg" onClick={onClose}>
      <form className="modal" style={{ maxWidth: 600 }} onClick={(e) => e.stopPropagation()} onSubmit={save}>
        <h2>New module</h2>
        {err && <div className="error">{err}</div>}
        <div className="row" style={{ gap: 10 }}>
          <div className="field" style={{ flex: 1 }}><label htmlFor="co-name">One record is a…</label><input id="co-name" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Property" required minLength={2} maxLength={40} autoFocus /></div>
          <div className="field" style={{ flex: 1 }}><label htmlFor="co-plural">The module is called</label><input id="co-plural" className="input" value={pluralName} onChange={(e) => setPlural(e.target.value)} placeholder={name ? `${name}s` : 'Properties'} maxLength={40} /></div>
        </div>
        <div className="field"><label htmlFor="co-desc">What it is for (optional)</label><input id="co-desc" className="input" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} /></div>
        <div className="field">
          <label>Menu icon</label>
          <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>{MODULE_ICONS.map((i) => <button type="button" key={i} className={`btn sm ${icon === i ? '' : 'ghost'}`} aria-pressed={icon === i} aria-label={i} onClick={() => setIcon(i)}><Icon name={i} /></button>)}</div>
        </div>
        <Access wsIds={wsIds} roleIds={roleIds} roles={roles} onWs={setWs} onRoles={setRoles} />
        <div className="row end">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn" disabled={busy || name.trim().length < 2}>{busy ? 'Saving…' : 'Create module'}</button>
        </div>
      </form>
    </div>
  );
}

function Designer({ o, all, roles, run }: { o: CObject; all: CObject[]; roles: { id: string; name: string }[]; run: (fn: () => Promise<string>) => void }) {
  const [tab, setTab] = useState<'fields' | 'access' | 'rules'>('fields');
  const [wsIds, setWs] = useState(o.workspaceIds);
  const [roleIds, setRoles] = useState(o.roleIds);
  const live = o.fields.filter((f) => !f.isArchived);
  const gone = o.fields.filter((f) => f.isArchived);
  const patchField = (f: CField, body: Record<string, unknown>, done: string) => run(async () => { await api(`/api/v1/custom-objects/${o.id}/fields/${f.id}`, { method: 'PATCH', body }); return done; });
  const move = (i: number, d: -1 | 1) => run(async () => {
    const list = [...live];
    [list[i], list[i + d]] = [list[i + d], list[i]];
    for (const [n, f] of list.entries()) if (f.position !== n) await api(`/api/v1/custom-objects/${o.id}/fields/${f.id}`, { method: 'PATCH', body: { position: n } });
    return 'Order saved.';
  });

  return (
    <div style={{ marginTop: 12 }}>
      <div className="chips" style={{ marginBottom: 10 }}>
        {(['fields', 'access', 'rules'] as const).map((t) => <button key={t} className={`chip ${tab === t ? 'on' : ''}`} onClick={() => setTab(t)}>{t === 'fields' ? 'Fields' : t === 'access' ? 'Name & access' : 'Rules'}</button>)}
      </div>
      {tab === 'fields' && (
        <>
          {!live.length ? <div className="small muted">No fields yet.</div> : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Field</th><th>Type</th><th>Required</th><th>In list</th><th /></tr></thead>
                <tbody>
                  {live.map((f, i) => (
                    <tr key={f.id}>
                      <td><b>{f.label}</b> <span className="small muted">{f.key}</span>{o.titleFieldKey === f.key && <span className="badge ok" style={{ marginLeft: 6 }}>Title</span>}
                        {f.options.length > 0 && <div className="small muted">{f.options.join(' · ')}</div>}</td>
                      <td className="small">{FIELD_TYPES[f.type] ?? f.type}{f.type === 'record' && ` → ${all.find((x) => x.id === f.targetObjectId)?.pluralName ?? '?'}`}</td>
                      <td><input type="checkbox" aria-label={`${f.label} required`} checked={f.required} onChange={(e) => patchField(f, { required: e.target.checked }, 'Saved.')} /></td>
                      <td><input type="checkbox" aria-label={`${f.label} shown in list`} checked={f.showInList} onChange={(e) => patchField(f, { showInList: e.target.checked }, 'Saved.')} /></td>
                      <td><div className="row" style={{ gap: 2, justifyContent: 'flex-end' }}>
                        <button className="btn ghost sm" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up"><Icon name="up" /></button>
                        <button className="btn ghost sm" disabled={i === live.length - 1} onClick={() => move(i, 1)} aria-label="Move down"><Icon name="down" /></button>
                        <button className="btn ghost sm" onClick={async () => { const label = await askText('Field name', f.label); if (label && label !== f.label) patchField(f, { label }, 'Renamed.'); }}>Rename</button>
                        {(f.type === 'select' || f.type === 'multi_select') && <button className="btn ghost sm" onClick={async () => {
                          const t = await askText('Choices, separated by commas', f.options.join(', '));
                          if (t !== null && t !== undefined) patchField(f, { options: t.split(',').map((x) => x.trim()).filter(Boolean) }, 'Choices saved. Records keep old values until someone changes them.');
                        }}>Choices</button>}
                        {o.titleFieldKey !== f.key && ['text', 'email', 'phone', 'number', 'select', 'date'].includes(f.type) && <button className="btn ghost sm" onClick={() => run(async () => { await api(`/api/v1/custom-objects/${o.id}`, { method: 'PATCH', body: { titleFieldKey: f.key } }); return `${f.label} is now the title.`; })}>Make title</button>}
                        <button className="btn ghost sm" aria-label={`Remove ${f.label}`} onClick={async () => { if (await askConfirm(`Remove “${f.label}”? Its values stay on old records and show again if you bring it back.`)) patchField(f, { isArchived: true }, `${f.label} removed.`); }}><Icon name="trash" /></button>
                      </div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {gone.length > 0 && <div className="small muted" style={{ marginTop: 6 }}>Removed: {gone.map((f) => <button key={f.id} className="btn ghost sm" onClick={() => patchField(f, { isArchived: false }, `${f.label} is back.`)}>{f.label} ↺</button>)}</div>}
          <NewField o={o} all={all} run={run} />
        </>
      )}
      {tab === 'access' && (
        <>
          <div className="row" style={{ gap: 6, marginBottom: 10, flexWrap: 'wrap' }}>
            <button className="btn sm ghost" onClick={async () => { const n = await askText('One record is a…', o.name); if (n && n !== o.name) run(async () => { await api(`/api/v1/custom-objects/${o.id}`, { method: 'PATCH', body: { name: n } }); return 'Renamed.'; }); }}>Rename “{o.name}”</button>
            <button className="btn sm ghost" onClick={async () => { const n = await askText('Module name', o.pluralName); if (n && n !== o.pluralName) run(async () => { await api(`/api/v1/custom-objects/${o.id}`, { method: 'PATCH', body: { pluralName: n } }); return 'Renamed.'; }); }}>Rename “{o.pluralName}”</button>
          </div>
          <Access wsIds={wsIds} roleIds={roleIds} roles={roles} onWs={setWs} onRoles={setRoles} />
          <p className="small muted">Records follow the usual record rights in Roles &amp; Permissions (Custom modules): view, edit and delete, each for own, team or whole business line.</p>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <button className="btn ghost" onClick={async () => { if (await askConfirm(`Archive ${o.pluralName}? It leaves the menu for everyone; records are kept and come back if you restore it.`)) run(async () => { await api(`/api/v1/custom-objects/${o.id}`, { method: 'PATCH', body: { isArchived: true } }); return `${o.pluralName} archived.`; }); }}>Archive module</button>
            <button className="btn" onClick={() => run(async () => { await api(`/api/v1/custom-objects/${o.id}`, { method: 'PATCH', body: { workspaceIds: wsIds, roleIds } }); return 'Access saved.'; })}>Save access</button>
          </div>
        </>
      )}
      {tab === 'rules' && <Rules o={o} />}
    </div>
  );
}

function NewField({ o, all, run }: { o: CObject; all: CObject[]; run: (fn: () => Promise<string>) => void }) {
  const [label, setLabel] = useState('');
  const [type, setType] = useState('text');
  const [options, setOptions] = useState('');
  const [target, setTarget] = useState('');
  const [required, setRequired] = useState(false);
  const add = (e: React.FormEvent) => {
    e.preventDefault();
    run(async () => {
      await api(`/api/v1/custom-objects/${o.id}/fields`, { method: 'POST', body: { label, type, required, options: type === 'select' || type === 'multi_select' ? options.split(',').map((x) => x.trim()).filter(Boolean) : [], targetObjectId: type === 'record' ? target || null : null } });
      setLabel(''); setOptions(''); setRequired(false);
      return `${label} added.`;
    });
  };
  return (
    <form className="cr-newfield" onSubmit={add}>
      <div className="field"><label htmlFor={`nf-l-${o.id}`}>New field</label><input id={`nf-l-${o.id}`} className="input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Plot size" maxLength={60} required /></div>
      <div className="field"><label htmlFor={`nf-t-${o.id}`}>Type</label><select id={`nf-t-${o.id}`} className="input" value={type} onChange={(e) => setType(e.target.value)}>{Object.entries(FIELD_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
      {(type === 'select' || type === 'multi_select') && <div className="field"><label htmlFor={`nf-o-${o.id}`}>Choices (commas)</label><input id={`nf-o-${o.id}`} className="input" value={options} onChange={(e) => setOptions(e.target.value)} placeholder="North, East, South, West" required /></div>}
      {type === 'record' && <div className="field"><label htmlFor={`nf-r-${o.id}`}>Links to</label><select id={`nf-r-${o.id}`} className="input" value={target} onChange={(e) => setTarget(e.target.value)} required><option value="">Choose a module…</option>{all.map((x) => <option key={x.id} value={x.id}>{x.pluralName}</option>)}</select></div>}
      <label className="row small"><input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} /> Required</label>
      <button className="btn" disabled={!label.trim()}>Add field</button>
    </form>
  );
}

function Rules({ o }: { o: CObject }) {
  const [rules, setRules] = useState<Rule[] | null>(null);
  const [people, setPeople] = useState<{ id: string; name: string }[]>([]);
  const [adding, setAdding] = useState(false);
  const [err, setErr] = useState('');
  const load = useCallback(() => api<Rule[]>(`/api/v1/custom-objects/${o.id}/rules`).then(setRules).catch(() => setRules([])), [o.id]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { api<{ id: string; name: string; isActive: boolean }[]>('/api/v1/users').then((u) => setPeople(u.filter((x) => x.isActive))).catch(() => setPeople([])); }, []);
  const fieldName = (k?: string | null) => (k === 'owner' ? 'Owner' : o.fields.find((f) => f.key === k)?.label ?? k ?? '');
  const say = (a: Action) => a.type === 'set_field' ? `set ${fieldName(a.fieldKey)} to ${String(a.value ?? '')}` : a.type === 'notify_user' ? `notify ${people.find((p) => p.id === a.userId)?.name ?? 'someone'}` : a.type === 'create_task' ? `task “${a.title || 'Follow up'}” in ${a.dueHours ?? 24}h` : 'notify the owner';
  return (
    <>
      <p className="small muted">A rule runs right after a record is added or changed. Use {'{{title}}'} or {'{{field_key}}'} in texts. A broken rule never stops the save; its error shows here.</p>
      {err && <div className="error">{err}</div>}
      {!rules ? <div className="small muted">Loading…</div> : !rules.length ? <div className="small muted">No rules yet.</div> : rules.map((r) => (
        <div key={r.id} className="cr-rule">
          <div>
            <b>{r.name}</b> {!r.isActive && <span className="badge grey">Paused</span>}
            <div className="small">When a record is {r.trigger === 'created' ? 'added' : `changed${r.watchField ? ` (${fieldName(r.watchField)})` : ''}`}
              {r.conditions.length > 0 && <> and {r.conditions.map((c) => `${fieldName(c.field)} ${OPS[c.op] ?? c.op}${c.value !== undefined && !['empty', 'not_empty'].includes(c.op) ? ` ${c.value}` : ''}`).join(' and ')}</>}: {r.actions.map(say).join(', ')}.</div>
            <div className="small muted">Ran {r.runs} time(s){r.lastRunAt ? `, last ${new Date(r.lastRunAt).toLocaleString('en-IN')}` : ''}</div>
            {r.lastError && <div className="small" style={{ color: 'var(--bad)' }}>Last error: {r.lastError}</div>}
          </div>
          <button className="btn sm ghost" onClick={async () => { try { await api(`/api/v1/custom-objects/${o.id}/rules/${r.id}`, { method: 'PATCH', body: { isActive: !r.isActive } }); load(); } catch (e) { setErr(e instanceof ApiError ? e.message : 'Failed'); } }}>{r.isActive ? 'Pause' : 'Turn on'}</button>
        </div>
      ))}
      {adding ? <RuleForm o={o} people={people} onClose={() => setAdding(false)} onDone={() => { setAdding(false); load(); }} /> : <button className="btn sm" style={{ marginTop: 8 }} onClick={() => setAdding(true)}>+ Add rule</button>}
    </>
  );
}

function RuleForm({ o, people, onClose, onDone }: { o: CObject; people: { id: string; name: string }[]; onClose: () => void; onDone: () => void }) {
  const live = o.fields.filter((f) => !f.isArchived);
  const [name, setName] = useState('');
  const [trigger, setTrigger] = useState<'created' | 'updated'>('updated');
  const [watch, setWatch] = useState('');
  const [cond, setCond] = useState<{ field: string; op: string; value: string }>({ field: '', op: 'eq', value: '' });
  const [actions, setActions] = useState<Action[]>([{ type: 'notify_owner', text: '' }]);
  const [err, setErr] = useState('');
  const setAct = (i: number, a: Partial<Action>) => setActions(actions.map((x, n) => (n === i ? { ...x, ...a } : x)));
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('');
    try {
      await api(`/api/v1/custom-objects/${o.id}/rules`, { method: 'POST', body: {
        name, trigger, watchField: trigger === 'updated' && watch ? watch : null,
        conditions: cond.field ? [{ field: cond.field, op: cond.op, ...(['empty', 'not_empty'].includes(cond.op) ? {} : { value: cond.value }) }] : [],
        actions: actions.map((a) => ({ ...a, ...(a.type === 'create_task' ? { dueHours: Number(a.dueHours ?? 24) } : {}) })),
      } });
      onDone();
    } catch (x) { setErr(x instanceof ApiError ? x.message : 'Failed'); }
  };
  return (
    <form className="cr-ruleform" onSubmit={save}>
      {err && <div className="error">{err}</div>}
      <div className="field"><label htmlFor="rf-name">Rule name</label><input id="rf-name" className="input" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={80} placeholder="e.g. Visited → send report task" /></div>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <div className="field"><label htmlFor="rf-when">When a record is</label><select id="rf-when" className="input" value={trigger} onChange={(e) => setTrigger(e.target.value as 'created' | 'updated')}><option value="created">added</option><option value="updated">changed</option></select></div>
        {trigger === 'updated' && <div className="field"><label htmlFor="rf-watch">Only when this changes</label><select id="rf-watch" className="input" value={watch} onChange={(e) => setWatch(e.target.value)}><option value="">Any field</option>{live.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}<option value="owner">Owner</option></select></div>}
      </div>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <div className="field"><label htmlFor="rf-cf">And (optional)</label><select id="rf-cf" className="input" value={cond.field} onChange={(e) => setCond({ ...cond, field: e.target.value })}><option value="">No condition</option>{live.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}</select></div>
        {cond.field && <div className="field"><label htmlFor="rf-op">is</label><select id="rf-op" className="input" value={cond.op} onChange={(e) => setCond({ ...cond, op: e.target.value })}>{Object.entries(OPS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>}
        {cond.field && !['empty', 'not_empty'].includes(cond.op) && <div className="field"><label htmlFor="rf-val">Value</label>{(() => {
          const f = live.find((x) => x.key === cond.field);
          return f && (f.type === 'select' || f.type === 'multi_select') ? <select id="rf-val" className="input" value={cond.value} onChange={(e) => setCond({ ...cond, value: e.target.value })}><option value="">Choose…</option>{f.options.map((x) => <option key={x}>{x}</option>)}</select> : <input id="rf-val" className="input" value={cond.value} onChange={(e) => setCond({ ...cond, value: e.target.value })} />;
        })()}</div>}
      </div>
      <div className="small muted">Then</div>
      {actions.map((a, i) => (
        <div key={i} className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <div className="field"><label htmlFor={`rf-a${i}`}>Action {i + 1}</label><select id={`rf-a${i}`} className="input" value={a.type} onChange={(e) => setAct(i, { type: e.target.value as Action['type'] })}>{Object.entries(ACTIONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          {a.type === 'set_field' && <>
            <div className="field"><label htmlFor={`rf-af${i}`}>Field</label><select id={`rf-af${i}`} className="input" value={a.fieldKey ?? ''} onChange={(e) => setAct(i, { fieldKey: e.target.value })} required><option value="">Choose…</option>{live.filter((f) => !['lead', 'customer', 'record', 'user'].includes(f.type)).map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}</select></div>
            <div className="field"><label htmlFor={`rf-av${i}`}>To</label>{(() => {
              const f = live.find((x) => x.key === a.fieldKey);
              if (f?.type === 'checkbox') return <select id={`rf-av${i}`} className="input" value={String(a.value ?? 'true')} onChange={(e) => setAct(i, { value: e.target.value === 'true' })}><option value="true">Yes</option><option value="false">No</option></select>;
              if (f?.type === 'select') return <select id={`rf-av${i}`} className="input" value={String(a.value ?? '')} onChange={(e) => setAct(i, { value: e.target.value })}><option value="">Choose…</option>{f.options.map((x) => <option key={x}>{x}</option>)}</select>;
              return <input id={`rf-av${i}`} className="input" value={String(a.value ?? '')} onChange={(e) => setAct(i, { value: e.target.value })} />;
            })()}</div>
          </>}
          {a.type === 'notify_user' && <div className="field"><label htmlFor={`rf-au${i}`}>Person</label><select id={`rf-au${i}`} className="input" value={a.userId ?? ''} onChange={(e) => setAct(i, { userId: e.target.value })} required><option value="">Choose…</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>}
          {(a.type === 'notify_owner' || a.type === 'notify_user') && <div className="field" style={{ flex: 1 }}><label htmlFor={`rf-at${i}`}>Message</label><input id={`rf-at${i}`} className="input" value={a.text ?? ''} onChange={(e) => setAct(i, { text: e.target.value })} placeholder={`${o.name}: {{title}}`} maxLength={300} /></div>}
          {a.type === 'create_task' && <>
            <div className="field" style={{ flex: 1 }}><label htmlFor={`rf-tt${i}`}>Task</label><input id={`rf-tt${i}`} className="input" value={a.title ?? ''} onChange={(e) => setAct(i, { title: e.target.value })} placeholder="Follow up {{title}}" maxLength={140} /></div>
            <div className="field" style={{ width: 110 }}><label htmlFor={`rf-th${i}`}>Due in (hours)</label><input id={`rf-th${i}`} className="input" type="number" min={0} max={2160} value={a.dueHours ?? 24} onChange={(e) => setAct(i, { dueHours: Number(e.target.value) })} /></div>
          </>}
          {actions.length > 1 && <button type="button" className="btn ghost sm" aria-label="Remove action" onClick={() => setActions(actions.filter((_, n) => n !== i))}><Icon name="close" /></button>}
        </div>
      ))}
      <div className="row end">
        {actions.length < 10 && <button type="button" className="btn ghost sm" onClick={() => setActions([...actions, { type: 'notify_owner' }])}>+ Another action</button>}
        <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn">Save rule</button>
      </div>
    </form>
  );
}
