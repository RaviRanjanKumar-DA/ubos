'use client';

import { useEffect, useState } from 'react';
import { ApiError, platformApi } from '@ubos/ui/api';
import { Card, Message } from '@ubos/ui/kit';
import { webPath } from '../lib/paths';

interface Inbox {
  tenantId: string | null; workspaceId: string | null; leadIdentifier: string | null; linked: number; waiting: number;
  tenants: { id: string; name: string; slug: string; isInternal: boolean; workspaces: { id: string; name: string }[] }[];
}

/**
 * Run UBOS's own sales in UBOS: pick your company's organization and business line, and every website sign-up also
 * becomes a lead in that CRM (calls, WhatsApp, follow-ups, pipeline, reports), with a button for the older ones.
 */
export function SalesInbox({ onSynced }: { onSynced: () => void }) {
  const [d, setD] = useState<Inbox | null>(null);
  const [f, setF] = useState({ tenantId: '', workspaceId: '' });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const show = (x: Inbox) => { setD(x); setF({ tenantId: x.tenantId ?? '', workspaceId: x.workspaceId ?? '' }); };
  useEffect(() => { platformApi<Inbox>('/platform/v1/sales-inbox').then(show).catch((e) => setMsg({ kind: 'error', text: e.message })); }, []);
  const fail = (x: unknown) => setMsg({ kind: 'error', text: x instanceof ApiError ? x.message : 'Failed' });

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      show(await platformApi<Inbox>('/platform/v1/sales-inbox', { method: 'PUT', body: { tenantId: f.tenantId || null, workspaceId: f.workspaceId || null } }));
      setMsg({ kind: 'notice', text: f.tenantId ? 'Saved. New website sign-ups now also go into this CRM.' : 'Turned off.' });
    } catch (x) { fail(x); } finally { setBusy(false); }
  };
  const sync = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await platformApi<Inbox & { tried: number; added: number }>('/platform/v1/sales-inbox/sync', { method: 'POST' });
      show(r);
      setMsg({ kind: r.added === r.tried ? 'notice' : 'error', text: `${r.added} of ${r.tried} sign-ups added to your CRM.${r.added < r.tried ? ' The rest have no mobile number while your CRM uses mobile as the Lead ID (see the note below).' : ''}` });
      onSynced();
    } catch (x) { fail(x); } finally { setBusy(false); }
  };

  const org = d?.tenants.find((t) => t.id === f.tenantId);
  const saved = d?.tenants.find((t) => t.id === d.tenantId);
  return (
    <Card title="Your own CRM for these leads" className="mb-3">
      <p className="small muted mt-0">Run UBOS sales in UBOS: choose your company&apos;s organization and the business line for UBOS sales. Everyone who asks for a sign-up code or starts a trial on the website then also becomes a lead there, with assignment, calls, WhatsApp, follow-ups and reports. No organization yet? Use <b>Onboard company</b> on the Organizations tab first (for example &quot;UBOS&quot; with a business line &quot;UBOS Sales&quot;).</p>
      <Message kind={msg?.kind}>{msg?.text}</Message>
      {d && (
        <form className="flex flex-wrap items-end gap-3" onSubmit={save}>
          <div className="field m-0"><label htmlFor="si-org">Organization</label>
            <select id="si-org" className="input" value={f.tenantId} onChange={(e) => setF({ tenantId: e.target.value, workspaceId: d.tenants.find((t) => t.id === e.target.value)?.workspaces[0]?.id ?? '' })}>
              <option value="">Off: keep leads only here</option>
              {d.tenants.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.slug}){t.isInternal ? ' · your company' : ''}</option>)}
            </select>
          </div>
          {org && (
            <div className="field m-0"><label htmlFor="si-ws">Business line</label>
              <select id="si-ws" className="input" value={f.workspaceId} onChange={(e) => setF({ ...f, workspaceId: e.target.value })}>
                {org.workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </div>
          )}
          <button className="btn" disabled={busy || (!!f.tenantId && !f.workspaceId)}>{busy ? 'Saving…' : 'Save'}</button>
          {d.tenantId && d.waiting > 0 && <button type="button" className="btn ghost" disabled={busy} onClick={sync}>Add {d.waiting} older {d.waiting === 1 ? 'sign-up' : 'sign-ups'} to the CRM</button>}
        </form>
      )}
      {saved && (
        <p className="small muted mb-0">
          {d!.linked} {d!.linked === 1 ? 'sign-up is' : 'sign-ups are'} in {saved.name}&apos;s CRM. Work them at <a href={webPath('/login')} target="_blank" rel="noopener noreferrer">sign in</a> → organization <code>{saved.slug}</code> → Leads (source &quot;website&quot;).
          {' '}The organization you choose counts as your company: it is left out of sales figures and never expires.
          {d!.leadIdentifier === 'mobile' && <><br /><b>Note:</b> this organization uses mobile number as the Lead ID, so sign-ups without a mobile are skipped. Set Lead ID to email there (Business lines → open the line → Fields → Lead ID) to receive all of them.</>}
        </p>
      )}
    </Card>
  );
}
