'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api, ApiError } from '@/lib/api';
import { useShell } from '@/components/AppShell';
import { LANGUAGES, SCREEN_LANGUAGES } from '@ubos/shared';

interface Workspace {
  id: string;
  name: string;
  template: string | null;
  leadCount: number;
  isArchived: boolean;
  pipelines: { id: string; name: string; stages: { id: string; name: string }[] }[];
}

const TEMPLATES = ['education', 'real_estate', 'consulting', 'design_services', 'software', 'insurance', 'healthcare', 'other'];

export default function WorkspacesPage() {
  const { me, can, version } = useShell();
  const [list, setList] = useState<Workspace[] | null>(null);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ name: '', template: 'consulting' });

  const load = () => api<Workspace[]>('/api/v1/workspaces').then(setList).catch((e) => setError(e.message));
  useEffect(() => { load(); }, [version]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await api('/api/v1/workspaces', { method: 'POST', body: form, noWorkspace: true });
      setAdding(false);
      setForm({ name: '', template: 'consulting' });
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed');
    }
  }

  const canManage = me.permissions['org.workspace.manage'] === 'ORGANIZATION';

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Workspaces</h1>
          <div className="muted small">Each business line has its own leads, pipelines and team. Customers are shared across the organization.</div>
        </div>
        {canManage && <button className="btn" onClick={() => setAdding(true)}>+ New workspace</button>}
      </div>
      {error && <div className="error">{error}</div>}
      {me.permissions['org.workspace.manage'] === 'ORGANIZATION' && <OrgLanguage current={me.tenant.defaultLanguage ?? 'en'} />}
      <div className="grid cols-3">
        {list?.map((w) => (
          <div className="card" key={w.id} style={w.isArchived ? { opacity: 0.6 } : undefined}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <h2 style={{ margin: 0 }}>{w.name} {w.isArchived && <span className="badge grey">Archived</span>}</h2>
              <div className="row" style={{ gap: 6 }}>
                <span className="badge grey">{w.leadCount} leads</span>
                {w.isArchived ? (
                  <button className="btn sm outline" onClick={() => api(`/api/v1/workspaces/${w.id}`, { method: 'PATCH', body: { isArchived: false }, noWorkspace: true }).then(load).catch((e) => setError(e.message))}>Restore</button>
                ) : (
                  <Link className="btn sm outline" href={`/app/workspaces/${w.id}`}>Settings</Link>
                )}
              </div>
            </div>
            <div className="small muted" style={{ margin: '4px 0 10px' }}>Template: {w.template ?? '—'}</div>
            {w.pipelines.map((p) => (
              <div key={p.id} style={{ marginBottom: 8 }}>
                <div className="small" style={{ fontWeight: 600 }}>{p.name} pipeline</div>
                <div className="row" style={{ gap: 4, marginTop: 4 }}>
                  {p.stages.map((s) => <span key={s.id} className="badge grey" style={{ fontWeight: 500 }}>{s.name}</span>)}
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>
      {!can('org.workspace.view') && <div className="empty">You do not have access to workspaces.</div>}

      {adding && (
        <div className="modal-bg" onClick={() => setAdding(false)}>
          <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={create}>
            <h2>New workspace (business line)</h2>
            <div className="field"><label>Name</label><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Numerology Courses" required /></div>
            <div className="field">
              <label>Industry template</label>
              <select className="input" value={form.template} onChange={(e) => setForm({ ...form, template: e.target.value })}>
                {TEMPLATES.map((t) => <option key={t}>{t}</option>)}
              </select>
            </div>
            <p className="small muted">A default "Sales" pipeline with standard stages is created; you can customise it later.</p>
            <div className="row end">
              <button type="button" className="btn ghost" onClick={() => setAdding(false)}>Cancel</button>
              <button className="btn">Create</button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}

/** 6.2: the screen language for everyone who has not picked their own (account menu → Language). */
function OrgLanguage({ current }: { current: string }) {
  const [lang, setLang] = useState(current);
  const [msg, setMsg] = useState('');
  const save = async (l: string) => {
    setLang(l);
    try { await api('/api/v1/languages/organization', { method: 'PATCH', body: { defaultLanguage: l } }); window.location.reload(); }
    catch (e) { setMsg(e instanceof ApiError ? e.message : 'Failed'); }
  };
  return (
    <div className="card row" style={{ flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
      <label htmlFor="org-lang"><b>Screen language for the organization</b></label>
      <select id="org-lang" className="input" style={{ maxWidth: 220 }} value={lang} onChange={(e) => save(e.target.value)}>
        {SCREEN_LANGUAGES.map((l) => <option key={l} value={l}>{LANGUAGES[l].name} · {LANGUAGES[l].native}</option>)}
      </select>
      <span className="small muted">Each person can still pick their own in the account menu. More Indian languages come as their translations are ready.</span>
      {msg && <span className="error">{msg}</span>}
    </div>
  );
}
