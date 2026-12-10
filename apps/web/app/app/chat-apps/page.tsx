'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useShell } from '@/components/AppShell';

interface Opt { value: string; label: string }
interface Alert { workspaceId: string | null; events: string[] }
interface App {
  id: string; provider: 'slack' | 'teams'; name: string; includeDetails: boolean; isActive: boolean; webhook: string | null; hasSecret: boolean; commandUrl: string;
  paused: boolean; failureCount: number; lastStatus: number | null; lastError: string | null; lastSentAt: string | null; lastCommandAt: string | null; linkedPeople: number; alerts: (Alert & { id: string })[];
}
interface Data { providers: Opt[]; events: Opt[]; workspaces: { id: string; name: string }[]; apps: App[] }
interface Delivery { id: string; event: string; summary: string; status: string; attempts: number; responseStatus: number | null; error: string | null; createdAt: string }
interface Link { id: string; user: string; externalName: string | null; createdAt: string; lastUsedAt: string | null }

const when = (d: string | null) => (d ? new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
const msg = (e: unknown) => (e instanceof ApiError ? e.message : 'Failed');

/** Slack & Teams (6.7): alerts to channels and the /ubos command. */
export default function ChatAppsPage() {
  const { version } = useShell();
  const [data, setData] = useState<Data | null>(null);
  const [err, setErr] = useState('');
  const [adding, setAdding] = useState(false);
  const load = useCallback(() => api<Data>('/api/v1/chat-apps', { noWorkspace: true }).then(setData).catch((e) => setErr(msg(e))), []);
  useEffect(() => { load(); }, [load, version]);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Slack &amp; Teams</h1>
          <p className="small muted page-note">Send alerts about leads, payments and more to a channel, and let your team look things up with <code>/ubos</code>.</p>
        </div>
        <button className="btn" onClick={() => setAdding(true)}>Connect Slack or Teams</button>
      </div>
      {err && <div className="error">{err}</div>}
      {!data && !err && <div className="card muted">Loading…</div>}
      {data && !data.apps.length && <div className="card muted">Nothing connected yet.</div>}
      {data?.apps.map((a) => <AppCard key={a.id} app={a} data={data} onChange={load} />)}
      {adding && data && <AddDialog providers={data.providers} onClose={() => setAdding(false)} onDone={() => { setAdding(false); load(); }} />}
    </>
  );
}

function AppCard({ app, data, onChange }: { app: App; data: Data; onChange: () => void }) {
  const [tab, setTab] = useState<'alerts' | 'command' | 'log'>('alerts');
  const [note, setNote] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const patch = async (b: object, ok = 'Saved') => { try { await api(`/api/v1/chat-apps/${app.id}`, { method: 'PATCH', body: b, noWorkspace: true }); setNote({ kind: 'ok', text: ok }); onChange(); } catch (e) { setNote({ kind: 'error', text: msg(e) }); } };
  const test = async () => {
    setNote(null);
    try { const r = await api<{ ok: boolean; status: number | null; error: string | null }>(`/api/v1/chat-apps/${app.id}/test`, { method: 'POST', noWorkspace: true }); setNote(r.ok ? { kind: 'ok', text: 'Test message sent. Check the channel.' } : { kind: 'error', text: `Not sent: ${r.error ?? 'unknown error'}` }); onChange(); }
    catch (e) { setNote({ kind: 'error', text: msg(e) }); }
  };
  const remove = async () => { if (!window.confirm(`Remove ${app.name}? Alerts stop and linked people are unlinked.`)) return; await api(`/api/v1/chat-apps/${app.id}`, { method: 'DELETE', noWorkspace: true }).catch(() => undefined); onChange(); };
  return (
    <div className="card chat-app">
      <div className="chat-app-head">
        <div>
          <h2 className="form-head">{app.name} <span className="badge grey">{app.provider === 'slack' ? 'Slack' : 'Microsoft Teams'}</span> {!app.isActive ? <span className="badge grey">Off</span> : app.paused ? <span className="badge bad">Alerts paused</span> : app.lastError ? <span className="badge warn">Last send failed</span> : null}</h2>
          <p className="small muted">Last alert {when(app.lastSentAt)} · last command {when(app.lastCommandAt)} · {app.linkedPeople} people linked</p>
        </div>
        <div className="row">
          <label className="row small"><input type="checkbox" checked={app.isActive} onChange={(e) => patch({ isActive: e.target.checked })} /> On</label>
          <button type="button" className="btn sm ghost" onClick={remove}>Remove</button>
        </div>
      </div>
      {note && <div className={note.kind === 'ok' ? 'notice' : 'error'}>{note.text}</div>}
      {app.paused && <div className="error">Alerts stopped after {app.failureCount} failures in a row ({app.lastError}). Fix the channel address and save it, or send a test.</div>}
      <div className="dash-tabs" role="tablist">
        {([['alerts', 'Channel alerts'], ['command', '/ubos command'], ['log', 'Recent alerts']] as const).map(([k, l]) => <button type="button" role="tab" key={k} aria-selected={tab === k} className={`dash-tab ${tab === k ? 'on' : ''}`} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {tab === 'alerts' && <AlertsTab app={app} data={data} patch={patch} test={test} onChange={onChange} />}
      {tab === 'command' && <CommandTab app={app} patch={patch} onChange={onChange} />}
      {tab === 'log' && <LogTab app={app} />}
    </div>
  );
}

function AlertsTab({ app, data, patch, test, onChange }: { app: App; data: Data; patch: (b: object, ok?: string) => Promise<void>; test: () => void; onChange: () => void }) {
  const [url, setUrl] = useState('');
  const [rows, setRows] = useState<Alert[]>(app.alerts.map((a) => ({ workspaceId: a.workspaceId, events: a.events })));
  const [saved, setSaved] = useState('');
  const [err, setErr] = useState('');
  const toggle = (i: number, ev: string) => setRows(rows.map((r, j) => (j !== i ? r : { ...r, events: r.events.includes(ev) ? r.events.filter((x) => x !== ev) : [...r.events, ev] })));
  const save = async () => {
    setErr(''); setSaved('');
    try { await api(`/api/v1/chat-apps/${app.id}/alerts`, { method: 'PUT', body: { alerts: rows.filter((r) => r.events.length) }, noWorkspace: true }); setSaved('Alerts saved'); onChange(); } catch (e) { setErr(msg(e)); }
  };
  return (
    <div className="chat-tab">
      <div className="field">
        <label htmlFor={`url-${app.id}`}>Channel address {app.webhook && <span className="small muted">(saved: {app.webhook})</span>}</label>
        <div className="row">
          <input id={`url-${app.id}`} className="input" type="url" placeholder={app.provider === 'slack' ? 'https://hooks.slack.com/services/…' : 'https://…logic.azure.com/workflows/…'} value={url} onChange={(e) => setUrl(e.target.value)} />
          <button type="button" className="btn sm" disabled={!url.trim()} onClick={() => patch({ webhookUrl: url.trim() }, 'Channel address saved').then(() => setUrl(''))}>Save</button>
          {app.webhook && <button type="button" className="btn sm outline" onClick={test}>Send a test</button>}
        </div>
        <p className="small muted">{app.provider === 'slack' ? 'In Slack: your app → Incoming Webhooks → Add New Webhook to Workspace → pick the channel → copy the address.' : 'In Teams: the channel → ••• → Workflows → “Post to a channel when a webhook request is received” → copy the address.'}</p>
      </div>
      <label className="row small"><input type="checkbox" checked={app.includeDetails} onChange={(e) => patch({ includeDetails: e.target.checked })} /> Include mobile numbers, emails and message text in alerts (everyone in the channel will see them)</label>
      <h3 className="small">What to send</h3>
      {rows.map((r, i) => (
        <div key={i} className="chat-alert-row">
          <div className="row">
            <select className="input" aria-label="Business line" value={r.workspaceId ?? ''} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, workspaceId: e.target.value || null } : x)))}>
              <option value="">Every business line</option>
              {data.workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
            <button type="button" className="btn sm ghost" onClick={() => setRows(rows.filter((_, j) => j !== i))}>Remove</button>
          </div>
          <div className="chips">{data.events.map((ev) => <label key={ev.value} className={`chip ${r.events.includes(ev.value) ? 'on' : ''}`}><input type="checkbox" className="sr-only" checked={r.events.includes(ev.value)} onChange={() => toggle(i, ev.value)} />{ev.label}</label>)}</div>
        </div>
      ))}
      {err && <div className="error">{err}</div>}
      {saved && <div className="notice">{saved}</div>}
      <div className="row">
        <button type="button" className="btn sm outline" disabled={rows.length >= 20} onClick={() => setRows([...rows, { workspaceId: null, events: ['lead.created', 'lead.won'] }])}>Add a rule</button>
        <button type="button" className="btn sm" onClick={save}>Save alerts</button>
      </div>
    </div>
  );
}

function CommandTab({ app, patch, onChange }: { app: App; patch: (b: object, ok?: string) => Promise<void>; onChange: () => void }) {
  const [secret, setSecret] = useState('');
  const [links, setLinks] = useState<Link[] | null>(null);
  const [url, setUrl] = useState(app.commandUrl);
  const loadLinks = useCallback(() => api<Link[]>(`/api/v1/chat-apps/${app.id}/links`, { noWorkspace: true }).then(setLinks).catch(() => setLinks([])), [app.id]);
  useEffect(() => { loadLinks(); }, [loadLinks]);
  const rotate = async () => { if (!window.confirm('Make a new command address? The old one stops working, so update it in Slack or Teams.')) return; const r = await api<{ commandUrl: string }>(`/api/v1/chat-apps/${app.id}/rotate-key`, { method: 'POST', noWorkspace: true }); setUrl(r.commandUrl); onChange(); };
  return (
    <div className="chat-tab">
      <ol className="small chat-steps">
        {app.provider === 'slack' ? <>
          <li>In your Slack app → Slash Commands → Create New Command: <b>/ubos</b>, Request URL:<div className="chat-url"><code>{url}</code> <button type="button" className="link-btn small" onClick={() => navigator.clipboard.writeText(url)}>Copy</button></div></li>
          <li>Basic Information → App Credentials → copy the <b>Signing Secret</b> and paste it below.</li>
        </> : <>
          <li>In Teams: the team → Manage team → Apps → Create an outgoing webhook, name <b>UBOS</b>, callback URL:<div className="chat-url"><code>{url}</code> <button type="button" className="link-btn small" onClick={() => navigator.clipboard.writeText(url)}>Copy</button></div></li>
          <li>Paste the <b>security token</b> Teams shows below. People then type <b>@UBOS find Ravi</b>. Note: Teams shows answers to the whole channel.</li>
        </>}
        <li>Each person links their account once in UBOS → My Security → Slack &amp; Teams. Answers follow their own UBOS permissions; phone numbers and emails are never sent.</li>
      </ol>
      <div className="row">
        <input className="input" type="password" autoComplete="off" aria-label={app.provider === 'slack' ? 'Signing secret' : 'Security token'} placeholder={app.hasSecret ? 'Saved. Paste a new one to replace it' : app.provider === 'slack' ? 'Signing secret' : 'Security token'} value={secret} onChange={(e) => setSecret(e.target.value)} />
        <button type="button" className="btn sm" disabled={!secret.trim()} onClick={() => patch({ secret: secret.trim() }, 'Secret saved').then(() => setSecret(''))}>Save</button>
        {app.hasSecret && <button type="button" className="btn sm ghost" onClick={() => patch({ secret: null }, 'Commands switched off')}>Switch off commands</button>}
        <button type="button" className="btn sm ghost" onClick={rotate}>New address</button>
      </div>
      <h3 className="small">Linked people</h3>
      {!links ? <p className="small muted">Loading…</p> : !links.length ? <p className="small muted">Nobody has linked yet.</p> : (
        <table className="table"><thead><tr><th>UBOS user</th><th>In {app.provider === 'slack' ? 'Slack' : 'Teams'}</th><th>Linked</th><th>Last used</th><th /></tr></thead>
          <tbody>{links.map((l) => <tr key={l.id}><td>{l.user}</td><td>{l.externalName ?? '—'}</td><td className="small">{when(l.createdAt)}</td><td className="small">{when(l.lastUsedAt)}</td><td><button type="button" className="link-btn small" onClick={() => api(`/api/v1/chat-apps/${app.id}/links/${l.id}`, { method: 'DELETE', noWorkspace: true }).then(loadLinks)}>Unlink</button></td></tr>)}</tbody></table>
      )}
    </div>
  );
}

function LogTab({ app }: { app: App }) {
  const [rows, setRows] = useState<Delivery[] | null>(null);
  useEffect(() => { api<Delivery[]>(`/api/v1/chat-apps/${app.id}/deliveries`, { noWorkspace: true }).then(setRows).catch(() => setRows([])); }, [app.id]);
  const B: Record<string, string> = { delivered: 'ok', pending: 'grey', failed: 'bad' };
  if (!rows) return <p className="small muted">Loading…</p>;
  if (!rows.length) return <p className="small muted">No alerts sent yet.</p>;
  return (
    <table className="table"><thead><tr><th>When</th><th>Alert</th><th>Status</th></tr></thead>
      <tbody>{rows.map((d) => <tr key={d.id}><td className="small">{when(d.createdAt)}</td><td>{d.summary}</td><td><span className={`badge ${B[d.status] ?? 'grey'}`}>{d.status}</span>{d.error && <div className="small muted">{d.error}</div>}</td></tr>)}</tbody></table>
  );
}

function AddDialog({ providers, onClose, onDone }: { providers: Opt[]; onClose: () => void; onDone: () => void }) {
  const [provider, setProvider] = useState('slack');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { await api('/api/v1/chat-apps', { method: 'POST', body: { provider, name }, noWorkspace: true }); onDone(); } catch (x) { setErr(msg(x)); setBusy(false); }
  };
  return (
    <div className="modal-bg" role="dialog" aria-modal="true" aria-labelledby="ca-h">
      <form className="modal" onSubmit={save}>
        <h2 id="ca-h">Connect Slack or Teams</h2>
        {err && <div className="error">{err}</div>}
        <div className="field"><label htmlFor="ca-p">App</label><select id="ca-p" className="input" value={provider} onChange={(e) => setProvider(e.target.value)}>{providers.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}</select></div>
        <div className="field"><label htmlFor="ca-n">Name</label><input id="ca-n" className="input" required minLength={2} maxLength={80} placeholder="Sales team channel" value={name} onChange={(e) => setName(e.target.value)} /></div>
        <p className="small muted">Next you add the channel address for alerts and, if you want, the /ubos command.</p>
        <div className="row"><button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Connect'}</button><button type="button" className="btn ghost" onClick={onClose}>Cancel</button></div>
      </form>
    </div>
  );
}
