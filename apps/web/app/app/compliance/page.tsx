'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { api, ApiError, apiUpload } from '@/lib/api';
import { useShell } from '@/components/AppShell';

type Tab = 'overview' | 'controls' | 'policies' | 'incidents' | 'risks' | 'drills';
const TABS: [Tab, string][] = [['overview', 'Overview'], ['controls', 'Controls (SoA)'], ['policies', 'Policies'], ['incidents', 'Incidents'], ['risks', 'Risks'], ['drills', 'Restore drills']];
const STATUS: Record<string, string> = { not_started: 'Not started', in_progress: 'In progress', implemented: 'Implemented', not_applicable: 'Not applicable' };
const THEMES: Record<string, string> = { org: 'Organizational (A.5)', people: 'People (A.6)', physical: 'Physical (A.7)', tech: 'Technological (A.8)' };
const SEV: Record<string, string> = { low: 'Low', medium: 'Medium', high: 'High', critical: 'Critical' };
const IST: Record<string, string> = { reported: 'Reported', investigating: 'Investigating', contained: 'Contained', closed: 'Closed' };
const CAT: Record<string, string> = { phishing: 'Phishing', account: 'Account misuse', malware: 'Malware', data_leak: 'Data leak', lost_device: 'Lost device', unauthorised_access: 'Unauthorised access', website: 'Website', other: 'Other' };
const day = (d: string | null | undefined) => (d ? new Date(d).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const when = (d: string | null | undefined) => (d ? new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
const err = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong');
const toLocalInput = (d: string | null | undefined) => (d ? new Date(new Date(d).getTime() + 330 * 60_000).toISOString().slice(0, 16) : '');
const fromLocalInput = (v: string) => (v ? new Date(`${v}:00+05:30`).toISOString() : null);
/** Files come through the API call (it sends the organization); the browser then saves the blob. */
async function download(path: string, name: string) {
  const b = await api<Blob>(path, { noWorkspace: true });
  const u = URL.createObjectURL(b); const a = document.createElement('a'); a.href = u; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(u), 2000);
}

interface Person { id: string; name: string }

export default function CompliancePage() {
  return <Suspense fallback={null}><Compliance /></Suspense>;
}

function Compliance() {
  const params = useSearchParams();
  const router = useRouter();
  const { can } = useShell();
  const manage = can('compliance.manage');
  const tab = (params.get('incident') ? 'incidents' : (params.get('tab') as Tab)) || 'overview';
  const [people, setPeople] = useState<Person[]>([]);
  const [msg, setMsg] = useState<{ kind: 'notice' | 'error'; text: string } | null>(null);
  useEffect(() => { api<Person[]>('/api/v1/compliance/people', { noWorkspace: true }).then(setPeople).catch(() => setPeople([])); }, []);
  const go = (t: Tab) => router.replace(`/app/compliance?tab=${t}`);
  return (
    <>
      <div className="page-head"><div><h1>Compliance (ISO 27001)</h1><p className="small muted page-note">Your information security management system: which ISO 27001 controls you have in place, your policies and who has read them, security incidents, risks and backup restore tests. An auditor certifies; this keeps the evidence ready.</p></div></div>
      <div className="dash-tabs" role="tablist">
        {TABS.map(([t, label]) => <button key={t} type="button" role="tab" aria-selected={tab === t} className={`dash-tab${tab === t ? ' on' : ''}`} onClick={() => go(t)}>{label}</button>)}
      </div>
      {msg && <div className={msg.kind}>{msg.text}</div>}
      {tab === 'overview' && <Overview go={go} />}
      {tab === 'controls' && <Controls manage={manage} people={people} setMsg={setMsg} />}
      {tab === 'policies' && <Policies manage={manage} setMsg={setMsg} />}
      {tab === 'incidents' && <Incidents manage={manage} people={people} open={params.get('incident')} setMsg={setMsg} />}
      {tab === 'risks' && <Risks manage={manage} people={people} setMsg={setMsg} />}
      {tab === 'drills' && <Drills manage={manage} setMsg={setMsg} />}
    </>
  );
}

type SetMsg = (m: { kind: 'notice' | 'error'; text: string } | null) => void;

function Overview({ go }: { go: (t: Tab) => void }) {
  interface O { controls: Record<string, number>; policies: { published: number; ackPct: number | null }; incidents: { open: number; overdue: number }; risks: Record<string, number>; lastDrill: { performedAt: string; minutes: number | null } | null }
  const [o, setO] = useState<O | null>(null);
  useEffect(() => { api<O>('/api/v1/compliance/overview', { noWorkspace: true }).then(setO).catch(() => setO(null)); }, []);
  if (!o) return <p className="muted">Loading…</p>;
  const done = o.controls.implemented + o.controls.not_applicable;
  return (
    <div className="card">
      <div className="cp-grid">
        <button type="button" className="cp-stat link-btn" onClick={() => go('controls')}><b>{done} / {o.controls.total}</b><span className="small muted">controls implemented or not applicable</span></button>
        <button type="button" className="cp-stat link-btn" onClick={() => go('policies')}><b>{o.policies.published}</b><span className="small muted">policies published{o.policies.ackPct !== null ? `, ${o.policies.ackPct}% read` : ''}</span></button>
        <button type="button" className="cp-stat link-btn" onClick={() => go('incidents')}><b className={o.incidents.overdue ? 'lvl-high' : ''}>{o.incidents.open}</b><span className="small muted">open incidents{o.incidents.overdue ? `, ${o.incidents.overdue} overdue report(s)` : ''}</span></button>
        <button type="button" className="cp-stat link-btn" onClick={() => go('risks')}><b className={o.risks.critical + o.risks.high ? 'lvl-high' : ''}>{o.risks.critical + o.risks.high}</b><span className="small muted">high or critical risks open</span></button>
        <button type="button" className="cp-stat link-btn" onClick={() => go('drills')}><b>{o.lastDrill ? day(o.lastDrill.performedAt) : 'Never'}</b><span className="small muted">last successful restore drill</span></button>
      </div>
      <h3 className="small">Getting ready for an audit</h3>
      <ol className="small">
        <li>Publish your policies (start from the templates) and ask everyone to read them.</li>
        <li>Go through the 93 controls: mark each implemented or not applicable (with a reason), give it an owner and attach evidence.</li>
        <li>List your main risks and what you do about them.</li>
        <li>Test a backup restore every quarter and record it.</li>
        <li>Download the Statement of Applicability for the auditor.</li>
      </ol>
      <p className="small muted">Reportable cyber incidents must reach CERT-In within 6 hours of noticing them; personal data breaches go to the Data Protection Board and the people affected (DPDP Act).</p>
    </div>
  );
}

interface Evidence { id: string; title: string; kind: string; fileName: string | null; size: number | null; url: string | null; note: string | null; by: string; createdAt: string; sha256: string | null }

function EvidenceBox({ manage, query, controlIds, incidentId, drillId }: { manage: boolean; query: string; controlIds?: string[]; incidentId?: string; drillId?: string }) {
  const [list, setList] = useState<Evidence[]>([]);
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [e, setE] = useState('');
  const load = useCallback(() => { api<Evidence[]>(`/api/v1/compliance/evidence?${query}`, { noWorkspace: true }).then(setList).catch(() => setList([])); }, [query]);
  useEffect(() => { load(); }, [load]);
  const links = { ...(controlIds ? { controlIds } : {}), ...(incidentId ? { incidentId } : {}), ...(drillId ? { drillId } : {}) };
  const upload = async (f: File) => {
    setE('');
    const q = new URLSearchParams({ title: title || f.name, fileName: f.name, ...(controlIds ? { controlIds: controlIds.join(',') } : {}), ...(incidentId ? { incidentId } : {}), ...(drillId ? { drillId } : {}) });
    try { await apiUpload(`/api/v1/compliance/evidence/file?${q}`, new Blob([f], { type: 'application/octet-stream' })); setTitle(''); load(); } catch (x) { setE(err(x)); }
  };
  const addLink = async () => {
    setE('');
    try { await api('/api/v1/compliance/evidence', { method: 'POST', body: { kind: 'link', title: title || url, url, ...links }, noWorkspace: true }); setTitle(''); setUrl(''); load(); } catch (x) { setE(err(x)); }
  };
  const remove = async (id: string) => { if (window.confirm('Remove this evidence?')) { await api(`/api/v1/compliance/evidence/${id}`, { method: 'DELETE', noWorkspace: true }).catch(() => undefined); load(); } };
  return (
    <div>
      <h4 className="small">Evidence</h4>
      {!list.length ? <p className="small muted">None yet.</p> : (
        <ul className="small">
          {list.map((x) => (
            <li key={x.id}>
              {x.kind === 'file' ? <button type="button" className="link-btn" onClick={() => download(`/api/v1/compliance/evidence/${x.id}/file`, x.fileName ?? 'evidence').catch((y) => setE(err(y)))}>{x.title} ({x.fileName})</button> : x.kind === 'link' ? <a href={x.url ?? '#'} target="_blank" rel="noopener noreferrer nofollow">{x.title}</a> : <span>{x.title}: {x.note}</span>}
              <span className="muted"> · {x.by}, {day(x.createdAt)}</span>
              {manage && <button type="button" className="link-btn small" style={{ marginLeft: 8 }} onClick={() => remove(x.id)}>Remove</button>}
            </li>
          ))}
        </ul>
      )}
      {manage && (
        <div className="row wrap">
          <input className="input" aria-label="Evidence title" placeholder="Title (e.g. Backup log, March)" value={title} onChange={(ev) => setTitle(ev.target.value)} maxLength={160} />
          <label className="btn outline sm">Upload file<input type="file" hidden accept=".pdf,.png,.jpg,.jpeg,.docx,.xlsx,.csv,.txt" onChange={(ev) => { const f = ev.target.files?.[0]; if (f) upload(f); ev.target.value = ''; }} /></label>
          <input className="input" aria-label="Link" placeholder="or https:// link" value={url} onChange={(ev) => setUrl(ev.target.value)} maxLength={600} />
          <button type="button" className="btn sm" disabled={!url.startsWith('https://')} onClick={addLink}>Add link</button>
        </div>
      )}
      {e && <p className="error small">{e}</p>}
    </div>
  );
}

interface Control { id: string; title: string; theme: string; ubos?: string; status: string; justification: string | null; notes: string | null; owner: Person | null; reviewAt: string | null; evidence: number }

function Controls({ manage, people, setMsg }: { manage: boolean; people: Person[]; setMsg: SetMsg }) {
  const [list, setList] = useState<Control[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const load = useCallback(() => { api<Control[]>('/api/v1/compliance/controls', { noWorkspace: true }).then(setList).catch((e) => setMsg({ kind: 'error', text: err(e) })); }, [setMsg]);
  useEffect(() => { load(); }, [load]);
  const shown = list.filter((c) => !filter || c.status === filter);
  return (
    <div className="card">
      <div className="row wrap">
        <select className="input" aria-label="Status" value={filter} onChange={(e) => setFilter(e.target.value)}><option value="">All statuses</option>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <button type="button" className="btn outline sm" onClick={() => download('/api/v1/compliance/controls/export', 'statement-of-applicability.csv').catch((e) => setMsg({ kind: 'error', text: err(e) }))}>Download Statement of Applicability (CSV)</button>
      </div>
      {Object.entries(THEMES).map(([theme, label]) => (
        <div key={theme}>
          <h3 className="small">{label}</h3>
          <table className="table">
            <thead><tr><th>Control</th><th>Status</th><th>Owner</th><th>Evidence</th></tr></thead>
            <tbody>
              {shown.filter((c) => c.theme === theme).map((c) => (
                <ControlRow key={c.id} c={c} open={open === c.id} toggle={() => setOpen(open === c.id ? null : c.id)} manage={manage} people={people} saved={() => { load(); setMsg({ kind: 'notice', text: `${c.id} saved` }); }} setMsg={setMsg} />
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}

function ControlRow({ c, open, toggle, manage, people, saved, setMsg }: { c: Control; open: boolean; toggle: () => void; manage: boolean; people: Person[]; saved: () => void; setMsg: SetMsg }) {
  const [f, setF] = useState({ status: c.status, justification: c.justification ?? '', notes: c.notes ?? '', ownerId: c.owner?.id ?? '', reviewOn: c.reviewAt ? c.reviewAt.slice(0, 10) : '' });
  const save = async () => {
    try { await api(`/api/v1/compliance/controls/${c.id}`, { method: 'PUT', body: { status: f.status, justification: f.justification || null, notes: f.notes || null, ownerId: f.ownerId || null, reviewOn: f.reviewOn || null }, noWorkspace: true }); saved(); } catch (e) { setMsg({ kind: 'error', text: err(e) }); }
  };
  return (
    <>
      <tr className={open ? 'cp-row-open' : ''}>
        <td><button type="button" className="link-btn" onClick={toggle} aria-expanded={open}><b>{c.id}</b> {c.title}</button>{c.ubos && <div className="small muted">In UBOS: {c.ubos}</div>}</td>
        <td><span className={`badge ${c.status === 'implemented' ? 'ok' : c.status === 'in_progress' ? 'warn' : 'grey'}`}>{STATUS[c.status]}</span></td>
        <td className="small">{c.owner?.name ?? '—'}</td>
        <td className="small">{c.evidence || '—'}</td>
      </tr>
      {open && (
        <tr className="cp-row-open"><td colSpan={4}>
          <div className="cp-grid">
            <div className="field"><label>Status</label><select className="input" disabled={!manage} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
            <div className="field"><label>Owner</label><select className="input" disabled={!manage} value={f.ownerId} onChange={(e) => setF({ ...f, ownerId: e.target.value })}><option value="">—</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
            <div className="field"><label>Review by</label><input className="input" type="date" disabled={!manage} value={f.reviewOn} onChange={(e) => setF({ ...f, reviewOn: e.target.value })} /></div>
          </div>
          <div className="field"><label>{f.status === 'not_applicable' ? 'Why it does not apply (required)' : 'How it is done / why it applies'}</label><textarea className="input" rows={2} disabled={!manage} maxLength={1000} value={f.justification} onChange={(e) => setF({ ...f, justification: e.target.value })} /></div>
          <div className="field"><label>Notes</label><textarea className="input" rows={2} disabled={!manage} maxLength={4000} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></div>
          {manage && <button type="button" className="btn sm" onClick={save}>Save</button>}
          <EvidenceBox manage={manage} query={`controlId=${encodeURIComponent(c.id)}`} controlIds={[c.id]} />
        </td></tr>
      )}
    </>
  );
}

interface PolicyRow { id: string; key: string; title: string; version: number; publishedAt: string | null; requireAck: boolean; reviewAt: string | null; hasDraft: boolean; acknowledged: number; people: number }
interface PolicyFull { id: string; title: string; body: string; version: number; requireAck: boolean; draft: { title: string; body: string } | null; acknowledged: (Person & { at: string })[]; pending: Person[] }

function Policies({ manage, setMsg }: { manage: boolean; setMsg: SetMsg }) {
  const [d, setD] = useState<{ policies: PolicyRow[]; templates: { key: string; title: string }[] } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [full, setFull] = useState<PolicyFull | null>(null);
  const [edit, setEdit] = useState<{ title: string; body: string } | null>(null);
  const load = useCallback(() => { api<typeof d>('/api/v1/compliance/policies', { noWorkspace: true }).then(setD).catch((e) => setMsg({ kind: 'error', text: err(e) })); }, [setMsg]);
  useEffect(() => { load(); }, [load]);
  const show = useCallback(async (id: string) => { setOpen(id); const p = await api<PolicyFull>(`/api/v1/compliance/policies/${id}`, { noWorkspace: true }); setFull(p); setEdit(p.draft ?? { title: p.title, body: p.body }); }, []);
  const add = async (body: object) => { try { const r = await api<{ id: string }>('/api/v1/compliance/policies', { method: 'POST', body, noWorkspace: true }); load(); show(r.id); } catch (e) { setMsg({ kind: 'error', text: err(e) }); } };
  const act = async (path: string, body?: object, method = 'POST') => { try { await api(path, { method, body, noWorkspace: true }); load(); if (open) show(open); setMsg({ kind: 'notice', text: 'Saved' }); } catch (e) { setMsg({ kind: 'error', text: err(e) }); } };
  if (!d) return <p className="muted">Loading…</p>;
  return (
    <div className="card">
      <table className="table">
        <thead><tr><th>Policy</th><th>Version</th><th>Read by</th><th>Review by</th></tr></thead>
        <tbody>
          {d.policies.map((p) => (
            <tr key={p.id} className={open === p.id ? 'cp-row-open' : ''}>
              <td><button type="button" className="link-btn" onClick={() => show(p.id)}>{p.title}</button>{p.hasDraft && <span className="badge warn"> Draft</span>}</td>
              <td className="small">{p.version ? `v${p.version}, ${day(p.publishedAt)}` : 'Not published'}</td>
              <td className="small">{p.version && p.requireAck ? `${p.acknowledged} of ${p.people}` : '—'}</td>
              <td className="small">{day(p.reviewAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {manage && (
        <div className="row wrap">
          {d.templates.map((t) => <button key={t.key} type="button" className="btn outline sm" onClick={() => add({ template: t.key })}>+ {t.title}</button>)}
          <button type="button" className="btn ghost sm" onClick={() => { const title = window.prompt('Policy title'); if (title) add({ title, body: '# Purpose\n\n# Rules\n- ' }); }}>+ Write your own</button>
        </div>
      )}
      {full && edit && open === full.id && (
        <div className="card">
          {manage ? (
            <>
              <div className="field"><label>Title</label><input className="input" value={edit.title} maxLength={120} onChange={(e) => setEdit({ ...edit, title: e.target.value })} /></div>
              <div className="field"><label>Text (plain text: lines starting “# ” are headings, “- ” are points)</label><textarea className="input" rows={14} maxLength={50000} value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} /></div>
              <label className="row small"><input type="checkbox" checked={full.requireAck} onChange={(e) => act(`/api/v1/compliance/policies/${full.id}`, { requireAck: e.target.checked }, 'PATCH')} /> Everyone must read and confirm it</label>
              <div className="row wrap">
                <button type="button" className="btn outline sm" onClick={() => act(`/api/v1/compliance/policies/${full.id}`, { title: edit.title, body: edit.body }, 'PATCH')}>Save draft</button>
                <button type="button" className="btn sm" onClick={() => { if (window.confirm(full.requireAck ? 'Publish? Everyone will be asked to read and confirm this version.' : 'Publish this version?')) act(`/api/v1/compliance/policies/${full.id}/publish`); }}>Publish{full.version ? ` v${full.version + 1}` : ''}</button>
                {full.draft && full.version > 0 && <button type="button" className="btn ghost sm" onClick={() => act(`/api/v1/compliance/policies/${full.id}/discard`)}>Discard draft</button>}
                <button type="button" className="btn danger sm" onClick={() => { if (window.confirm('Archive this policy?')) act(`/api/v1/compliance/policies/${full.id}/archive`).then(() => setOpen(null)); }}>Archive</button>
              </div>
            </>
          ) : <><h3>{full.title}</h3><div className="cp-body">{full.body}</div></>}
          {full.version > 0 && full.requireAck && (
            <p className="small"><b>Confirmed v{full.version}:</b> {full.acknowledged.map((u) => u.name).join(', ') || 'nobody yet'}<br /><b>Not yet:</b> {full.pending.map((u) => u.name).join(', ') || 'everyone has'}</p>
          )}
        </div>
      )}
    </div>
  );
}

interface Clock { due: string; done: boolean; late: boolean; minutesLeft: number }
interface IncidentRow { id: string; number: number; title: string; category: string; severity: string; status: string; detectedAt: string; owner: string | null; reportedBy: string; clocks: { certIn: Clock | null; dpb: Clock | null } }
interface IncidentFull { id: string; number: number; title: string; description: string; category: string; severity: string; status: string; detectedAt: string; owner: Person | null; reportedBy: string; certInReportable: boolean; certInReportedAt: string | null; certInReference: string | null; personalData: boolean; affectedCount: number | null; dpbNotifiedAt: string | null; peopleNotifiedAt: string | null; rootCause: string | null; lessons: string | null; clocks: IncidentRow['clocks']; notes: { id: string; kind: string; text: string; at: string; by: string }[] }

function ClockBadge({ label, c }: { label: string; c: Clock | null }) {
  if (!c) return null;
  if (c.done) return <span className={`badge ${c.late ? 'warn' : 'ok'}`}>{label}: done{c.late ? ' (late)' : ''}</span>;
  if (c.late) return <span className="badge bad">{label}: overdue since {when(c.due)}</span>;
  const h = Math.floor(c.minutesLeft / 60), m = c.minutesLeft % 60;
  return <span className="badge warn">{label}: {h ? `${h} h ` : ''}{m} min left</span>;
}

function Incidents({ manage, people, open, setMsg }: { manage: boolean; people: Person[]; open: string | null; setMsg: SetMsg }) {
  const [list, setList] = useState<IncidentRow[]>([]);
  const [sel, setSel] = useState<string | null>(open);
  const load = useCallback(() => { api<IncidentRow[]>('/api/v1/compliance/incidents', { noWorkspace: true }).then(setList).catch((e) => setMsg({ kind: 'error', text: err(e) })); }, [setMsg]);
  useEffect(() => { load(); }, [load]);
  return (
    <div className="card">
      <p className="small muted">Anyone in the company reports a concern from My Security. Decide quickly whether it must go to CERT-In (6 hours) and whether personal data is involved (DPDP).</p>
      {!list.length ? <p className="muted">No incidents reported.</p> : (
        <table className="table">
          <thead><tr><th>#</th><th>Incident</th><th>Severity</th><th>Status</th><th>Reports due</th></tr></thead>
          <tbody>
            {list.map((i) => (
              <tr key={i.id} className={sel === i.id ? 'cp-row-open' : ''}>
                <td>{i.number}</td>
                <td><button type="button" className="link-btn" onClick={() => setSel(i.id)}>{i.title}</button><div className="small muted">{CAT[i.category]} · noticed {when(i.detectedAt)} · by {i.reportedBy}</div></td>
                <td><span className={`badge ${i.severity === 'critical' || i.severity === 'high' ? 'bad' : i.severity === 'medium' ? 'warn' : 'grey'}`}>{SEV[i.severity]}</span></td>
                <td className="small">{IST[i.status]}</td>
                <td><ClockBadge label="CERT-In" c={i.clocks.certIn} /> <ClockBadge label="DPDP" c={i.clocks.dpb} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {sel && <IncidentDetail key={sel} id={sel} manage={manage} people={people} changed={load} setMsg={setMsg} />}
    </div>
  );
}

function IncidentDetail({ id, manage, people, changed, setMsg }: { id: string; manage: boolean; people: Person[]; changed: () => void; setMsg: SetMsg }) {
  const [i, setI] = useState<IncidentFull | null>(null);
  const [note, setNote] = useState('');
  const load = useCallback(() => { api<IncidentFull>(`/api/v1/compliance/incidents/${id}`, { noWorkspace: true }).then(setI).catch((e) => setMsg({ kind: 'error', text: err(e) })); }, [id, setMsg]);
  useEffect(() => { load(); }, [load]);
  const patch = async (b: object) => { try { await api(`/api/v1/compliance/incidents/${id}`, { method: 'PATCH', body: b, noWorkspace: true }); load(); changed(); } catch (e) { setMsg({ kind: 'error', text: err(e) }); } };
  if (!i) return null;
  const dis = !manage;
  return (
    <div className="card">
      <h3>#{i.number} {i.title}</h3>
      <div className="cp-body">{i.description}</div>
      <p><ClockBadge label="CERT-In" c={i.clocks.certIn} /> <ClockBadge label="DPDP" c={i.clocks.dpb} /></p>
      <div className="cp-grid">
        <div className="field"><label>Status</label><select className="input" disabled={dis} value={i.status} onChange={(e) => patch({ status: e.target.value })}>{Object.entries(IST).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
        <div className="field"><label>Severity</label><select className="input" disabled={dis} value={i.severity} onChange={(e) => patch({ severity: e.target.value })}>{Object.entries(SEV).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
        <div className="field"><label>Owner</label><select className="input" disabled={dis} value={i.owner?.id ?? ''} onChange={(e) => patch({ ownerId: e.target.value || null })}><option value="">—</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
        <div className="field"><label>Noticed at</label><input className="input" type="datetime-local" disabled={dis} defaultValue={toLocalInput(i.detectedAt)} onBlur={(e) => e.target.value && patch({ detectedAt: fromLocalInput(e.target.value) })} /></div>
      </div>
      <div className="cp-grid">
        <label className="row small"><input type="checkbox" disabled={dis} checked={i.certInReportable} onChange={(e) => patch({ certInReportable: e.target.checked })} /> Must be reported to CERT-In</label>
        <div className="field"><label>Reported to CERT-In at</label><input className="input" type="datetime-local" disabled={dis || !i.certInReportable} defaultValue={toLocalInput(i.certInReportedAt)} onBlur={(e) => patch({ certInReportedAt: fromLocalInput(e.target.value) })} /></div>
        <div className="field"><label>CERT-In reference</label><input className="input" disabled={dis || !i.certInReportable} maxLength={80} defaultValue={i.certInReference ?? ''} onBlur={(e) => patch({ certInReference: e.target.value || null })} /></div>
      </div>
      <div className="cp-grid">
        <label className="row small"><input type="checkbox" disabled={dis} checked={i.personalData} onChange={(e) => patch({ personalData: e.target.checked })} /> Personal data involved (DPDP)</label>
        <div className="field"><label>People affected</label><input className="input" type="number" min={0} disabled={dis || !i.personalData} defaultValue={i.affectedCount ?? ''} onBlur={(e) => patch({ affectedCount: e.target.value ? Number(e.target.value) : null })} /></div>
        <div className="field"><label>Board notified at</label><input className="input" type="datetime-local" disabled={dis || !i.personalData} defaultValue={toLocalInput(i.dpbNotifiedAt)} onBlur={(e) => patch({ dpbNotifiedAt: fromLocalInput(e.target.value) })} /></div>
        <div className="field"><label>People told at</label><input className="input" type="datetime-local" disabled={dis || !i.personalData} defaultValue={toLocalInput(i.peopleNotifiedAt)} onBlur={(e) => patch({ peopleNotifiedAt: fromLocalInput(e.target.value) })} /></div>
      </div>
      <div className="field"><label>Root cause (needed to close)</label><textarea className="input" rows={2} disabled={dis} maxLength={4000} defaultValue={i.rootCause ?? ''} onBlur={(e) => patch({ rootCause: e.target.value || null })} /></div>
      <div className="field"><label>Lessons and actions</label><textarea className="input" rows={2} disabled={dis} maxLength={4000} defaultValue={i.lessons ?? ''} onBlur={(e) => patch({ lessons: e.target.value || null })} /></div>
      <h4 className="small">Timeline</h4>
      <ul className="small">{i.notes.map((n) => <li key={n.id}><span className="muted">{when(n.at)} · {n.by}:</span> {n.text}</li>)}</ul>
      {manage && (
        <div className="row"><input className="input" placeholder="Add a note (what was done, who was told)" maxLength={4000} value={note} onChange={(e) => setNote(e.target.value)} /><button type="button" className="btn sm" disabled={note.trim().length < 2} onClick={async () => { await api(`/api/v1/compliance/incidents/${id}/notes`, { method: 'POST', body: { text: note }, noWorkspace: true }).catch(() => undefined); setNote(''); load(); }}>Add</button></div>
      )}
      <EvidenceBox manage={manage} query={`incidentId=${id}`} incidentId={id} />
    </div>
  );
}

interface Risk { id: string; title: string; asset: string | null; threat: string | null; likelihood: number; impact: number; score: number; level: string; treatment: string; plan: string | null; residual: number | null; residualLevel: string | null; status: string; owner: Person | null; reviewAt: string | null; controlIds: string[] }
const TREAT: Record<string, string> = { mitigate: 'Reduce', accept: 'Accept', transfer: 'Transfer', avoid: 'Avoid' };

function Risks({ manage, people, setMsg }: { manage: boolean; people: Person[]; setMsg: SetMsg }) {
  const [list, setList] = useState<Risk[]>([]);
  const blank = { title: '', asset: '', threat: '', likelihood: 3, impact: 3, treatment: 'mitigate', plan: '', status: 'open', ownerId: '', reviewOn: '' };
  const [f, setF] = useState<typeof blank & { id?: string }>(blank);
  const load = useCallback(() => { api<Risk[]>('/api/v1/compliance/risks', { noWorkspace: true }).then(setList).catch((e) => setMsg({ kind: 'error', text: err(e) })); }, [setMsg]);
  useEffect(() => { load(); }, [load]);
  const save = async () => {
    const body = { title: f.title, asset: f.asset || null, threat: f.threat || null, likelihood: f.likelihood, impact: f.impact, treatment: f.treatment, plan: f.plan || null, status: f.status, ownerId: f.ownerId || null, reviewOn: f.reviewOn || null, controlIds: [] };
    try { await api(f.id ? `/api/v1/compliance/risks/${f.id}` : '/api/v1/compliance/risks', { method: f.id ? 'PUT' : 'POST', body, noWorkspace: true }); setF(blank); load(); } catch (e) { setMsg({ kind: 'error', text: err(e) }); }
  };
  const num = (k: 'likelihood' | 'impact') => <select className="input" value={f[k]} onChange={(e) => setF({ ...f, [k]: Number(e.target.value) })}>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}</select>;
  return (
    <div className="card">
      <table className="table">
        <thead><tr><th>Risk</th><th>Score</th><th>Treatment</th><th>Owner</th><th>Status</th></tr></thead>
        <tbody>
          {list.map((r) => (
            <tr key={r.id}>
              <td>{manage ? <button type="button" className="link-btn" onClick={() => setF({ id: r.id, title: r.title, asset: r.asset ?? '', threat: r.threat ?? '', likelihood: r.likelihood, impact: r.impact, treatment: r.treatment, plan: r.plan ?? '', status: r.status, ownerId: r.owner?.id ?? '', reviewOn: r.reviewAt?.slice(0, 10) ?? '' })}>{r.title}</button> : r.title}<div className="small muted">{[r.asset, r.threat].filter(Boolean).join(' · ')}</div></td>
              <td><span className={`lvl-${r.level}`}>{r.score} {r.level}</span>{r.residual !== null && <div className="small muted">after: {r.residual}</div>}</td>
              <td className="small">{TREAT[r.treatment]}</td>
              <td className="small">{r.owner?.name ?? '—'}</td>
              <td className="small">{r.status}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {manage && (
        <>
          <h3 className="small">{f.id ? 'Edit risk' : 'Add a risk'}</h3>
          <div className="cp-grid">
            <div className="field"><label>Risk</label><input className="input" maxLength={160} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="e.g. Customer list leaked by a leaver" /></div>
            <div className="field"><label>Asset</label><input className="input" maxLength={160} value={f.asset} onChange={(e) => setF({ ...f, asset: e.target.value })} /></div>
            <div className="field"><label>Threat</label><input className="input" maxLength={300} value={f.threat} onChange={(e) => setF({ ...f, threat: e.target.value })} /></div>
            <div className="field"><label>Likelihood (1–5)</label>{num('likelihood')}</div>
            <div className="field"><label>Impact (1–5)</label>{num('impact')}</div>
            <div className="field"><label>Treatment</label><select className="input" value={f.treatment} onChange={(e) => setF({ ...f, treatment: e.target.value })}>{Object.entries(TREAT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
            <div className="field"><label>Owner</label><select className="input" value={f.ownerId} onChange={(e) => setF({ ...f, ownerId: e.target.value })}><option value="">—</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
            <div className="field"><label>Review by</label><input className="input" type="date" value={f.reviewOn} onChange={(e) => setF({ ...f, reviewOn: e.target.value })} /></div>
            <div className="field"><label>Status</label><select className="input" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="open">Open</option><option value="treated">Treated</option><option value="closed">Closed</option></select></div>
          </div>
          <div className="field"><label>Plan</label><textarea className="input" rows={2} maxLength={4000} value={f.plan} onChange={(e) => setF({ ...f, plan: e.target.value })} /></div>
          <div className="row"><button type="button" className="btn sm" disabled={f.title.trim().length < 3} onClick={save}>{f.id ? 'Save' : 'Add risk'}</button>{f.id && <button type="button" className="btn ghost sm" onClick={() => setF(blank)}>Cancel</button>}</div>
        </>
      )}
    </div>
  );
}

interface Drill { id: string; performedAt: string; scope: string; source: string; success: boolean; minutes: number | null; notes: string | null; by: string }

function Drills({ manage, setMsg }: { manage: boolean; setMsg: SetMsg }) {
  const [list, setList] = useState<Drill[]>([]);
  const [f, setF] = useState({ performedOn: new Date().toISOString().slice(0, 10), scope: '', source: '', success: true, minutes: '', notes: '' });
  const load = useCallback(() => { api<Drill[]>('/api/v1/compliance/drills', { noWorkspace: true }).then(setList).catch((e) => setMsg({ kind: 'error', text: err(e) })); }, [setMsg]);
  useEffect(() => { load(); }, [load]);
  const save = async () => {
    try { await api('/api/v1/compliance/drills', { method: 'POST', body: { ...f, minutes: f.minutes ? Number(f.minutes) : null, notes: f.notes || null }, noWorkspace: true }); setF({ ...f, scope: '', source: '', minutes: '', notes: '' }); load(); } catch (e) { setMsg({ kind: 'error', text: err(e) }); }
  };
  return (
    <div className="card">
      <p className="small muted">A backup only counts once it has been restored. Every quarter, restore the latest backup to a test place, check the data, and record it here with how long it took.</p>
      {!list.length ? <p className="muted">No drills recorded yet.</p> : (
        <table className="table">
          <thead><tr><th>Date</th><th>What was restored</th><th>From</th><th>Result</th><th>Time</th></tr></thead>
          <tbody>{list.map((d) => <tr key={d.id}><td className="small">{day(d.performedAt)}</td><td>{d.scope}{d.notes && <div className="small muted">{d.notes}</div>}</td><td className="small">{d.source}</td><td><span className={`badge ${d.success ? 'ok' : 'bad'}`}>{d.success ? 'Worked' : 'Failed'}</span></td><td className="small">{d.minutes !== null ? `${d.minutes} min` : '—'}</td></tr>)}</tbody>
        </table>
      )}
      {manage && (
        <>
          <h3 className="small">Record a drill</h3>
          <div className="cp-grid">
            <div className="field"><label>Date</label><input className="input" type="date" value={f.performedOn} onChange={(e) => setF({ ...f, performedOn: e.target.value })} /></div>
            <div className="field"><label>What was restored</label><input className="input" maxLength={300} value={f.scope} onChange={(e) => setF({ ...f, scope: e.target.value })} placeholder="Full database to a test server" /></div>
            <div className="field"><label>From which backup</label><input className="input" maxLength={300} value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })} placeholder="cPanel nightly backup" /></div>
            <div className="field"><label>Minutes taken</label><input className="input" type="number" min={0} value={f.minutes} onChange={(e) => setF({ ...f, minutes: e.target.value })} /></div>
            <label className="row small"><input type="checkbox" checked={f.success} onChange={(e) => setF({ ...f, success: e.target.checked })} /> The restore worked and the data was complete</label>
          </div>
          <div className="field"><label>Notes</label><textarea className="input" rows={2} maxLength={4000} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></div>
          <button type="button" className="btn sm" disabled={f.scope.trim().length < 3 || f.source.trim().length < 3} onClick={save}>Record</button>
        </>
      )}
    </div>
  );
}
