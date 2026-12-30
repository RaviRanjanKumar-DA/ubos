'use client';

import { useCallback, useEffect, useState } from 'react';
import { platformApi } from '@ubos/ui/api';
import { Badge, Button, Card, Message, Tabs } from '@ubos/ui/kit';
import { askConfirm, askText } from '@ubos/ui/Dialogs';
import { statusText, statusTone, type Named } from '@ubos/ui/marketplace';
import { useCan } from './Access';

interface Row {
  id: string; key: string; name: string; tagline: string; description: string; publisher: string; website: string | null; status: string; listed: boolean;
  version: string; reviewVersion: string; reviewNote: string | null; installs: number; owner: { name: string; slug: string } | null; draftMeta: { description?: string; tagline?: string } | null;
  scopes: Named[]; events: Named[]; urls: { webhook: string | null; install: string | null; uninstall: string | null; leadTab: string | null; actions: string[] };
}
type Filter = 'submitted' | 'approved' | 'suspended' | '';

/** Platform Console (7.4): review apps asking for a public listing; suspend an app that misbehaves. */
export function AppReviews() {
  const canDecide = useCan('apps.manage');
  const [filter, setFilter] = useState<Filter>('submitted');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const load = useCallback(() => platformApi<{ apps: Row[] }>(`/platform/v1/apps${filter ? `?status=${filter}` : ''}`).then((r) => setRows(r.apps)).catch((e) => setErr(e.message)), [filter]);
  useEffect(() => { load(); }, [load]);
  const act = async (fn: () => Promise<unknown>, done: string) => { setErr(''); try { await fn(); setNote(done); await load(); } catch (e) { setErr((e as Error).message); } };
  const withNote = async (label: string, path: string, done: string) => { const n = await askText(label); if (n) act(() => platformApi(path, { method: 'POST', body: { note: n } }), done); };
  return (
    <>
      <Tabs value={filter} onChange={setFilter} items={[['submitted', 'Waiting for review'], ['approved', 'Listed'], ['suspended', 'Suspended'], ['', 'All']]} />
      <Message kind="error">{err}</Message>
      <Message>{note}</Message>
      {rows && !rows.length && <Card><p className="m-0 muted">Nothing here.</p></Card>}
      <div className="grid gap-3">
        {rows?.map((a) => (
          <Card key={a.id} title={<>{a.name} <span className="small muted">{a.key} · v{a.reviewVersion}{a.reviewVersion !== a.version ? ` (live ${a.version})` : ''}</span></>} actions={<Badge tone={statusTone(a.status)}>{statusText(a.status, a.listed)}</Badge>}>
            <div className="small muted mb-2">By {a.publisher}{a.owner ? ` (organization ${a.owner.name}, ${a.owner.slug})` : ' (UBOS)'} · {a.installs} installs{a.website && <> · <a href={a.website} target="_blank" rel="noopener noreferrer">{a.website}</a></>}</div>
            <p className="m-0 mb-2">{a.draftMeta?.tagline ?? a.tagline}</p>
            <p className="small whitespace-pre-line">{a.draftMeta?.description ?? a.description}</p>
            <div className="grid gap-3 md:grid-cols-2">
              <div><b className="small">Permissions</b><ul className="small m-0 pl-5">{a.scopes.map((s) => <li key={s.key}>{s.text}</li>)}{a.events.map((e) => <li key={e.key}>Event: {e.key}</li>)}{!a.scopes.length && !a.events.length && <li>None</li>}</ul></div>
              <div><b className="small">Addresses</b><ul className="small m-0 break-all pl-5">{[a.urls.webhook, a.urls.install, a.urls.uninstall, a.urls.leadTab, ...a.urls.actions].filter(Boolean).map((u) => <li key={u}>{u}</li>)}</ul></div>
            </div>
            {a.reviewNote && <p className="small muted">Note: {a.reviewNote}</p>}
            <div className="mt-3 flex flex-wrap gap-2">
              {canDecide && a.status === 'submitted' && <Button size="sm" onClick={async () => { if (await askConfirm(`Approve ${a.name} ${a.reviewVersion} for every organization?`, 'Approve')) act(() => platformApi(`/platform/v1/apps/${a.id}/approve`, { method: 'POST' }), `${a.name} approved.`); }}>Approve</Button>}
              {canDecide && a.status === 'submitted' && <Button size="sm" variant="ghost" onClick={() => withNote('What should the publisher change?', `/platform/v1/apps/${a.id}/reject`, 'Sent back to the publisher.')}>Ask for changes</Button>}
              {canDecide && a.status !== 'suspended' && <Button size="sm" variant="ghost" onClick={() => withNote(`Why suspend ${a.name}? It stops working in every organization.`, `/platform/v1/apps/${a.id}/suspend`, `${a.name} suspended.`)}>Suspend</Button>}
              {canDecide && a.status === 'suspended' && <Button size="sm" variant="ghost" onClick={() => act(() => platformApi(`/platform/v1/apps/${a.id}/restore`, { method: 'POST' }), `${a.name} restored.`)}>Restore</Button>}
            </div>
          </Card>
        ))}
      </div>
    </>
  );
}
