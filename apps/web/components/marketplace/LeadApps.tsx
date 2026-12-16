'use client';

import { useEffect, useState } from 'react';
import { Button, Message } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';

interface Tab { installId: string; app: string; color: string; label: string; src: string }
interface Action { installId: string; app: string; key: string; label: string }

/**
 * Tabs and buttons that installed apps add to the lead page (7.4). Tabs are frames from the app's own site:
 * sandboxed, no access to UBOS pages, cookies or tokens; they get a signed 10-minute context with ids only.
 */
export function LeadApps({ leadId, workspace }: { leadId: string; workspace: string }) {
  const [d, setD] = useState<{ tabs: Tab[]; actions: Action[] } | null>(null);
  const [tab, setTab] = useState(0);
  const [msg, setMsg] = useState<{ text: string; link: string | null } | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  useEffect(() => { api<{ tabs: Tab[]; actions: Action[] }>(`/api/v1/apps/lead/${leadId}`, { workspace }).then(setD).catch(() => setD(null)); }, [leadId, workspace]);
  if (!d || (!d.tabs.length && !d.actions.length)) return null;
  async function run(a: Action) {
    setBusy(`${a.installId}:${a.key}`); setErr(''); setMsg(null);
    try { const r = await api<{ message: string; link: string | null }>(`/api/v1/apps/lead/${leadId}/action`, { method: 'POST', workspace, body: { installId: a.installId, key: a.key } }); setMsg({ text: r.message, link: r.link }); }
    catch (e) { setErr(errorText(e)); } finally { setBusy(''); }
  }
  const t = d.tabs[tab];
  return (
    <div className="card mt-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="m-0">Apps</h3>
        <div className="flex flex-wrap gap-1">{d.actions.map((a) => <Button key={`${a.installId}:${a.key}`} size="sm" variant="outline" disabled={!!busy} onClick={() => run(a)} title={a.app}>{busy === `${a.installId}:${a.key}` ? '…' : a.label}</Button>)}</div>
      </div>
      <Message kind="error">{err}</Message>
      {msg && <div className="notice">{msg.text}{msg.link && <> · <a href={msg.link} target="_blank" rel="noopener noreferrer">Open</a></>}</div>}
      {d.tabs.length > 1 && <div className="chips mb-2">{d.tabs.map((x, i) => <button key={x.installId} type="button" className={`chip${i === tab ? ' on' : ''}`} onClick={() => setTab(i)}>{x.label}</button>)}</div>}
      {t && <iframe key={t.installId} title={`${t.app}: ${t.label}`} src={t.src} sandbox="allow-scripts allow-forms allow-popups allow-same-origin" referrerPolicy="no-referrer" className="h-80 w-full rounded-lg border border-line bg-white" />}
    </div>
  );
}
