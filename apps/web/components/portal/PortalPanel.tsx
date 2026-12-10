'use client';

import { useCallback, useEffect, useState } from 'react';
import { askConfirm } from '@/components/Dialogs';
import { useShell } from '@/components/AppShell';
import { api, apiUpload, ApiError } from '@/lib/api';

interface Doc { id: string; name: string; contentType: string; size: number; viewedAt: string | null; isArchived: boolean; createdAt: string; uploadedBy: string }
interface Data { enabled: boolean; url: string; canInvite: boolean; lastSeenAt: string | null; devices: number; documents: Doc[] }
const day = (d: string) => new Date(d).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });

/** Customer 360: the customer's portal — last visit, invite, sign out, and documents shared with them. */
export function PortalPanel({ customerId }: { customerId: string }) {
  const { can } = useShell();
  const [d, setD] = useState<Data | null>(null);
  const [msg, setMsg] = useState<{ type: 'error' | 'notice'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api<Data>(`/api/v1/customers/${customerId}/portal`).then(setD).catch(() => setD(null)), [customerId]);
  useEffect(() => { load(); }, [load]);
  if (!d) return null;
  const edit = can('crm.customer.update');
  const run = async (fn: () => Promise<string>) => {
    setBusy(true); setMsg(null);
    try { setMsg({ type: 'notice', text: await fn() }); await load(); } catch (e) { setMsg({ type: 'error', text: e instanceof ApiError ? e.message : 'Failed' }); }
    setBusy(false);
  };
  const shown = d.documents.filter((x) => !x.isArchived);
  return (
    <div className="card" style={{ marginTop: 14 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2 style={{ margin: 0 }}>Customer portal</h2>
        <span className="small muted">{!d.enabled ? 'Portal is off' : d.lastSeenAt ? `Last visit ${day(d.lastSeenAt)} · ${d.devices} device(s)` : 'Not signed in yet'}</span>
      </div>
      {msg && <div className={msg.type} style={{ marginTop: 8 }}>{msg.text}</div>}
      {edit && d.enabled && (
        <div className="row" style={{ marginTop: 10, flexWrap: 'wrap', gap: 6 }}>
          <button className="btn sm outline" disabled={busy || !d.canInvite} title={d.canInvite ? '' : 'Add the customer’s email first'} onClick={() => run(async () => { const r = await api<{ sentTo: string }>(`/api/v1/customers/${customerId}/portal/invite`, { method: 'POST' }); return `Portal link emailed to ${r.sentTo}.`; })}>Email portal link</button>
          <label className={`btn sm outline ${busy ? 'disabled' : ''}`}>Share a document<input hidden type="file" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={(e) => {
            const file = e.target.files?.[0]; e.target.value = '';
            if (file) run(async () => { await apiUpload(`/api/v1/customers/${customerId}/portal/documents?name=${encodeURIComponent(file.name)}`, file); return `“${file.name}” is now in the customer’s portal.`; });
          }} /></label>
          {d.devices > 0 && <button className="btn sm ghost" disabled={busy} onClick={async () => { if (await askConfirm('Sign this customer out of the portal on every device?')) run(async () => { const r = await api<{ devices: number }>(`/api/v1/customers/${customerId}/portal/sign-out`, { method: 'POST' }); return `Signed out of ${r.devices} device(s).`; }); }}>Sign out everywhere</button>}
        </div>
      )}
      {shown.length > 0 && (
        <ul className="portal-doclist">
          {shown.map((x) => (
            <li key={x.id}>
              <span><b>{x.name}</b> <span className="small muted">· {day(x.createdAt)} · {x.uploadedBy} · {x.viewedAt ? `opened ${day(x.viewedAt)}` : 'not opened yet'}</span></span>
              {edit && <button className="btn sm ghost" disabled={busy} onClick={async () => { if (await askConfirm(`Stop showing “${x.name}” in the portal? The file is kept.`)) run(async () => { await api(`/api/v1/portal-documents/${x.id}/archive`, { method: 'POST' }); return 'Document removed from the portal.'; }); }}>Remove</button>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
