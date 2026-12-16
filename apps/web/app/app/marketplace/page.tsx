'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge, Button, Card, DataTable, Field, Input, Message, PageHeader, Select, Tabs } from '@/components/ui';
import { askConfirm } from '@/components/Dialogs';
import { useShell } from '@/components/AppShell';
import { AppBuilder } from '@/components/marketplace/AppBuilder';
import { AppIcon, AppSettingsFields, Permissions } from '@/components/marketplace/AppParts';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import type { AppCard, Installed } from '@/lib/marketplace';

type View = 'browse' | 'installed' | 'build';

/** App marketplace (7.4): browse and install apps, manage installed ones, build your own. */
export default function MarketplacePage() {
  const { me, version } = useShell();
  const [view, setView] = useState<View>('browse');
  const [apps, setApps] = useState<AppCard[] | null>(null);
  const [cats, setCats] = useState<Record<string, string>>({});
  const [installed, setInstalled] = useState<Installed[] | null>(null);
  const [open, setOpen] = useState<AppCard | null>(null);
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [shown, setShown] = useState<{ apiKey: string; webhookSecret: string | null } | null>(null);
  const load = useCallback(() => Promise.all([
    api<{ apps: AppCard[]; categories: Record<string, string> }>('/api/v1/apps').then((r) => { setApps(r.apps); setCats(r.categories); }),
    api<{ installs: Installed[] }>('/api/v1/apps/installed').then((r) => setInstalled(r.installs)),
  ]).catch((e) => setErr(errorText(e))), []);
  useEffect(() => { load(); }, [load, version]);
  const list = useMemo(() => (apps ?? []).filter((a) => (!cat || a.category === cat) && (!q || `${a.name} ${a.tagline} ${a.publisher}`.toLowerCase().includes(q.toLowerCase()))), [apps, q, cat]);
  const updates = installed?.filter((i) => i.update).length ?? 0;

  return (
    <>
      <PageHeader title="App marketplace" note="Add apps made by UBOS, partners or your own team. Each app sees only what you allow, and you can switch it off or remove it at any time." />
      <Tabs value={view} onChange={(v) => { setView(v); setOpen(null); setNote(''); }} items={[['browse', 'Browse'], ['installed', <>Installed{updates ? ` (${updates} update${updates > 1 ? 's' : ''})` : ''}</>], ['build', 'Build an app']]} />
      <Message kind="error">{err}</Message>
      <Message>{note}</Message>
      {shown && (
        <Card title="Copy these into the app now" actions={<Button size="sm" variant="ghost" onClick={() => setShown(null)}>Done</Button>}>
          <p className="small muted mt-0">This app has no setup address, so paste its key yourself. They are shown only once.</p>
          <div className="grid gap-2"><div>API key: <code className="break-all">{shown.apiKey}</code></div>{shown.webhookSecret && <div>Webhook secret: <code className="break-all">{shown.webhookSecret}</code></div>}</div>
        </Card>
      )}
      {view === 'browse' && !open && (
        <>
          <div className="mb-3 flex flex-wrap gap-2">
            <Input placeholder="Search apps" value={q} onChange={(e) => setQ(e.target.value)} className="max-w-xs" />
            <Select value={cat} onChange={(e) => setCat(e.target.value)} options={[['', 'All categories'], ...Object.entries(cats)]} className="max-w-[220px]" />
          </div>
          {apps && !list.length && <Card><p className="m-0 muted">{apps.length ? 'No app matches.' : 'No apps yet. Build your own under “Build an app”.'}</p></Card>}
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {list.map((a) => (
              <button key={a.id} type="button" className="card m-0 flex gap-3 text-left" onClick={() => setOpen(a)}>
                <AppIcon name={a.name} color={a.color} />
                <span className="min-w-0">
                  <b className="block">{a.name}</b>
                  <span className="small muted block">{a.publisher} · {a.categoryLabel}</span>
                  <span className="small mt-1 block">{a.tagline}</span>
                  <span className="mt-2 flex flex-wrap gap-1">{a.installed && <Badge tone="ok">Installed</Badge>}{a.own && <Badge tone="grey">{a.listed ? 'Your app' : 'Your private app'}</Badge>}</span>
                </span>
              </button>
            ))}
          </div>
        </>
      )}
      {view === 'browse' && open && <AppDetail app={open} lines={me.workspaces} onBack={() => setOpen(null)} onInstalled={async (r) => { setOpen(null); if (r.apiKey) setShown({ apiKey: r.apiKey, webhookSecret: r.webhookSecret ?? null }); setNote(`${open.name} installed.`); setView('installed'); await load(); }} />}
      {view === 'installed' && <InstalledList rows={installed} onChanged={load} setNote={setNote} setErr={setErr} />}
      {view === 'build' && <AppBuilder publisher={me.tenant.name} />}
    </>
  );
}

function AppDetail({ app, lines, onBack, onInstalled }: { app: AppCard; lines: { id: string; name: string }[]; onBack: () => void; onInstalled: (r: { apiKey: string | null; webhookSecret?: string | null }) => void }) {
  const [settings, setSettings] = useState<Record<string, unknown>>({});
  const [line, setLine] = useState('');
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function install() {
    setBusy(true); setErr('');
    try { onInstalled(await api(`/api/v1/apps/${app.id}/install`, { method: 'POST', body: { accept: true, settings, workspaceId: line || null } })); }
    catch (e) { setErr(errorText(e)); } finally { setBusy(false); }
  }
  return (
    <Card title={<span className="flex items-center gap-3"><AppIcon name={app.name} color={app.color} />{app.name}</span>} actions={<Button variant="ghost" size="sm" onClick={onBack}>Back</Button>}>
      <div className="small muted mb-2">{app.publisher} · {app.categoryLabel} · version {app.version} · {app.installs} organization{app.installs === 1 ? '' : 's'}{app.website && <> · <a href={app.website} target="_blank" rel="noopener noreferrer">Website</a></>}</div>
      <p className="whitespace-pre-line">{app.description}</p>
      <h4 className="mb-1">It will be able to</h4>
      <Permissions scopes={app.scopes} events={app.events} />
      {(app.hasLeadTab || app.leadActions.length > 0) && <p className="small muted">On the lead page: {[app.hasLeadTab && 'a tab', app.leadActions.length && `buttons (${app.leadActions.join(', ')})`].filter(Boolean).join(' and ')}.</p>}
      {app.installed ? <p className="notice">Already installed. Manage it under Installed.</p> : (
        <div className="mt-4 grid gap-3">
          <AppSettingsFields defs={app.settings} values={settings} onChange={setSettings} />
          <Field label="Business lines it can see" className="max-w-sm"><Select value={line} onChange={(e) => setLine(e.target.value)} options={[['', 'All business lines'], ...lines.map((w): [string, string] => [w.id, w.name])]} /></Field>
          <label className="flex items-center gap-2"><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} /> I allow {app.name} to do the things listed above.</label>
          <Message kind="error">{err}</Message>
          <div><Button onClick={install} disabled={!agree || busy}>{busy ? 'Installing…' : 'Install'}</Button></div>
        </div>
      )}
    </Card>
  );
}

function InstalledList({ rows, onChanged, setNote, setErr }: { rows: Installed[] | null; onChanged: () => Promise<unknown>; setNote: (s: string) => void; setErr: (s: string) => void }) {
  const [edit, setEdit] = useState<Installed | null>(null);
  const [values, setValues] = useState<Record<string, unknown>>({});
  const act = async (fn: () => Promise<unknown>, done: string) => { setErr(''); try { await fn(); setNote(done); await onChanged(); } catch (e) { setErr(errorText(e)); } };
  return (
    <>
      {edit && (
        <Card title={`${edit.app.name} settings`} actions={<><Button variant="ghost" size="sm" onClick={() => setEdit(null)}>Cancel</Button><Button size="sm" onClick={() => act(async () => { await api(`/api/v1/apps/installed/${edit.id}/settings`, { method: 'PUT', body: { settings: values } }); setEdit(null); }, 'Settings saved.')}>Save</Button></>}>
          <AppSettingsFields defs={edit.app.settings} values={values} onChange={setValues} secretsSet={edit.secretsSet} />
        </Card>
      )}
      <Card>
        <DataTable rows={rows} rowKey={(i) => i.id} empty="No apps installed yet." columns={[
          { key: 'a', label: 'App', render: (i) => <span className="flex items-center gap-2"><AppIcon name={i.app.name} color={i.app.color} size={28} /><b>{i.app.name}</b></span> },
          { key: 'w', label: 'Sees', render: (i) => <span className="small">{i.workspace ?? 'All business lines'}<br /><span className="muted">{i.scopes.map((s) => s.key).join(', ') || 'no data'}</span></span> },
          { key: 'v', label: 'Version', render: (i) => <>{i.version}{i.update && (
            <div className="mt-1"><Button size="sm" onClick={async () => {
              const asks = [...i.update!.scopes.map((s) => s.text), ...i.update!.events.map((e) => `be told when ${e.text.toLowerCase()}`)];
              if (await askConfirm(`Update ${i.app.name} to ${i.update!.version}? It newly asks to: ${asks.join('; ')}.`, 'Update')) act(() => api(`/api/v1/apps/installed/${i.id}/update`, { method: 'POST', body: { accept: true } }), 'Updated.');
            }}>Review update {i.update.version}</Button></div>
          )}</> },
          { key: 's', label: 'Status', render: (i) => <Badge tone={i.status === 'active' ? 'ok' : i.status === 'suspended' ? 'bad' : 'grey'}>{i.status === 'active' ? 'On' : i.status === 'suspended' ? 'Stopped by UBOS' : 'Off'}</Badge> },
          { key: 'x', label: '', render: (i) => (
            <span className="flex flex-wrap justify-end gap-1">
              {i.app.settings.length > 0 && <Button variant="ghost" size="sm" onClick={() => { setValues({ ...i.settings }); setEdit(i); }}>Settings</Button>}
              {i.status === 'active' && <Button variant="ghost" size="sm" onClick={() => act(() => api(`/api/v1/apps/installed/${i.id}/disable`, { method: 'POST' }), `${i.app.name} switched off.`)}>Switch off</Button>}
              {i.status === 'disabled' && <Button variant="ghost" size="sm" onClick={() => act(() => api(`/api/v1/apps/installed/${i.id}/enable`, { method: 'POST' }), `${i.app.name} switched on.`)}>Switch on</Button>}
              <Button variant="ghost" size="sm" onClick={async () => { if (await askConfirm(`Remove ${i.app.name}? Its key stops working at once and its settings are deleted.`, 'Remove')) act(() => api(`/api/v1/apps/installed/${i.id}`, { method: 'DELETE' }), `${i.app.name} removed.`); }}>Remove</Button>
            </span>
          ) },
        ]} />
      </Card>
    </>
  );
}
