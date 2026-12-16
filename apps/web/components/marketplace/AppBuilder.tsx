'use client';

import { useCallback, useEffect, useState } from 'react';
import { API_SCOPES, APP_CATEGORIES, WEBHOOK_EVENTS } from '@ubos/shared';
import { Badge, Button, Card, DataTable, Field, Input, Message, Select } from '@/components/ui';
import { askConfirm } from '@/components/Dialogs';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { bodyFrom, emptyForm, formFrom, statusText, statusTone, toggle, type BuilderForm, type BuiltApp } from '@/lib/marketplace';
import { AppIcon } from './AppParts';

/** Build your own apps: private to this organization until UBOS approves a public listing. */
export function AppBuilder({ publisher }: { publisher: string }) {
  const [apps, setApps] = useState<BuiltApp[] | null>(null);
  const [editing, setEditing] = useState<BuiltApp | 'new' | null>(null);
  const [secret, setSecret] = useState('');
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const load = useCallback(() => api<{ apps: BuiltApp[] }>('/api/v1/app-builder').then((r) => setApps(r.apps)).catch((e) => setErr(errorText(e))), []);
  useEffect(() => { load(); }, [load]);

  const act = async (fn: () => Promise<unknown>, done: string) => { setErr(''); setNote(''); try { await fn(); setNote(done); await load(); } catch (e) { setErr(errorText(e)); } };

  if (editing) {
    return <BuilderEditor app={editing === 'new' ? null : editing} publisher={publisher} onDone={async (s, msg) => { setEditing(null); if (s) setSecret(s); setNote(msg); await load(); }} onCancel={() => setEditing(null)} />;
  }
  return (
    <Card title="Your apps" actions={<Button size="sm" onClick={() => { setSecret(''); setEditing('new'); }}>New app</Button>}>
      <Message kind="error">{err}</Message>
      <Message>{note}</Message>
      {secret && <div className="notice"><b>Signing secret (shown once):</b> <code className="break-all">{secret}</code><div className="small">Your app uses it to check that requests come from UBOS (header X-UBOS-Signature, same format as webhooks).</div></div>}
      <p className="small muted mt-0">An app gets its own API key with only the permissions it lists, its own webhook, settings the admin fills in, and an optional tab and buttons on the lead page. New apps are private: only your organization can install them. Ask for a public listing when it is ready; UBOS reviews it first.</p>
      <DataTable rows={apps} rowKey={(a) => a.id} empty="No apps yet." columns={[
        { key: 'n', label: 'App', render: (a) => <span className="flex items-center gap-2"><AppIcon name={a.name} color={a.color} size={28} /><b>{a.name}</b><span className="small muted">{a.key}</span></span> },
        { key: 'v', label: 'Version', render: (a) => <>{a.version}{a.draft && <span className="small muted"> (draft {a.draft.version})</span>}</> },
        { key: 's', label: 'Status', render: (a) => <><Badge tone={statusTone(a.status)}>{statusText(a.status, a.listed)}</Badge>{a.reviewNote && <div className="small muted mt-1">{a.reviewNote}</div>}</> },
        { key: 'i', label: 'Installs', align: 'right', render: (a) => a.installs },
        { key: 'a', label: '', render: (a) => (
          <span className="flex flex-wrap justify-end gap-1">
            <Button variant="ghost" size="sm" onClick={() => setEditing(a)}>Edit</Button>
            {a.status !== 'submitted' && a.status !== 'suspended' && (!a.listed || a.draft) && <Button variant="ghost" size="sm" onClick={() => act(() => api(`/api/v1/app-builder/${a.id}/submit`, { method: 'POST' }), 'Sent to UBOS for review.')}>{a.listed ? 'Send update for review' : 'Ask to list publicly'}</Button>}
            <Button variant="ghost" size="sm" onClick={async () => { if (await askConfirm('Change the signing secret? Your app must start using the new one straight away.', 'Change')) act(async () => setSecret((await api<{ signingSecret: string }>(`/api/v1/app-builder/${a.id}/rotate-secret`, { method: 'POST' })).signingSecret), 'New signing secret made.'); }}>New secret</Button>
            {!a.installs && <Button variant="ghost" size="sm" onClick={async () => { if (await askConfirm(`Delete ${a.name}?`, 'Delete')) act(() => api(`/api/v1/app-builder/${a.id}`, { method: 'DELETE' }), 'App deleted.'); }}>Delete</Button>}
          </span>
        ) },
      ]} />
    </Card>
  );
}

function BuilderEditor({ app, publisher, onDone, onCancel }: { app: BuiltApp | null; publisher: string; onDone: (secret: string | null, note: string) => void; onCancel: () => void }) {
  const [f, setF] = useState<BuilderForm>(app ? formFrom(app) : emptyForm(publisher));
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof BuilderForm>(k: K, v: BuilderForm[K]) => setF((x) => ({ ...x, [k]: v }));
  async function save() {
    const { body, error } = bodyFrom(f);
    if (error || !body) { setErr(error ?? ''); return; }
    setBusy(true); setErr('');
    try {
      if (app) {
        const { key: _k, ...rest } = body;
        await api(`/api/v1/app-builder/${app.id}`, { method: 'PUT', body: rest });
        onDone(null, app.listed ? 'Saved as a draft. Send it for review to put it live.' : 'App saved.');
      } else {
        const r = await api<{ signingSecret: string }>('/api/v1/app-builder', { method: 'POST', body });
        onDone(r.signingSecret, 'App made. Install it from Browse to try it.');
      }
    } catch (e) {
      const d = (e as { details?: { problems?: string[] } }).details;
      setErr(d?.problems?.join(' · ') ?? errorText(e));
    } finally { setBusy(false); }
  }
  const text = (k: keyof BuilderForm, label: string, hint?: string, ph?: string) => <Field label={label} hint={hint}><Input value={f[k] as string} placeholder={ph} onChange={(e) => set(k, e.target.value as never)} /></Field>;
  return (
    <Card title={app ? `Edit ${app.name}` : 'New app'} actions={<><Button variant="ghost" size="sm" onClick={onCancel}>Cancel</Button><Button size="sm" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button></>}>
      <Message kind="error">{err}</Message>
      {app?.listed && <p className="notice">This app is listed. Changes are saved as a draft and go live after UBOS reviews them.</p>}
      <div className="grid gap-3 md:grid-cols-3">
        {!app && text('key', 'App address', 'Lowercase letters, digits and -. Cannot change later.', 'tally-sync')}
        {text('name', 'Name')}
        {text('publisher', 'Publisher')}
        {text('tagline', 'One-line summary')}
        {text('website', 'Website', undefined, 'https://')}
        <Field label="Category"><Select value={f.category} onChange={(e) => set('category', e.target.value)} options={Object.entries(APP_CATEGORIES)} /></Field>
        <Field label="Colour"><Input type="color" value={f.color} onChange={(e) => set('color', e.target.value)} className="h-10 w-20 p-1" /></Field>
        {text('version', 'Version', 'Raise it when the permissions, addresses or settings change.')}
      </div>
      <Field label="Description" className="mt-3"><textarea className="input" rows={4} value={f.description} onChange={(e) => set('description', e.target.value)} /></Field>
      <h4 className="mb-1 mt-4">Permissions it asks for</h4>
      <div className="grid gap-1 md:grid-cols-2">{Object.entries(API_SCOPES).map(([k, t]) => <label key={k} className="flex items-center gap-2"><input type="checkbox" checked={f.scopes.includes(k)} onChange={() => set('scopes', toggle(f.scopes, k))} />{t}</label>)}</div>
      <h4 className="mb-1 mt-4">Events sent to the app</h4>
      <div className="grid gap-1 md:grid-cols-2">{Object.entries(WEBHOOK_EVENTS).map(([k, t]) => <label key={k} className="flex items-center gap-2"><input type="checkbox" checked={f.events.includes(k)} onChange={() => set('events', toggle(f.events, k))} /><span className="small">{t}</span></label>)}</div>
      <h4 className="mb-1 mt-4">Addresses (https)</h4>
      <div className="grid gap-3 md:grid-cols-3">
        {text('webhookUrl', 'Webhook', 'Gets the events above, signed.')}
        {text('installUrl', 'Setup', 'Gets the API key and settings when an organization installs.')}
        {text('uninstallUrl', 'Removal', 'Told when the app is removed.')}
        {text('tabLabel', 'Lead tab name')}
        {text('tabUrl', 'Lead tab page', 'Shown in a frame on the lead page with a signed ?ubos= context.')}
      </div>
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <Field label="Settings (JSON list)" hint='type: text, secret, select (with options) or checkbox'><textarea className="input font-mono" rows={6} value={f.settingsJson} onChange={(e) => set('settingsJson', e.target.value)} /></Field>
        <Field label="Lead buttons (JSON list)" hint="Each button POSTs a signed request to its url; answer with {message, link}."><textarea className="input font-mono" rows={6} value={f.actionsJson} onChange={(e) => set('actionsJson', e.target.value)} /></Field>
      </div>
    </Card>
  );
}
