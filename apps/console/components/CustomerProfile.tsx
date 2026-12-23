'use client';

import { useEffect, useState } from 'react';
import { GST_STATES } from '@ubos/shared';
import { ApiError, platformApi, rupees } from '@ubos/ui/api';
import { Badge, Message } from '@ubos/ui/kit';
import { BUCKETS, istDate } from '../lib/owner';
import type { LicenceRow } from './Licences';
import { invoiceUrl } from '../lib/paths';
import { TenantCalling } from './TenantCalling';
import { TenantLines } from './TenantLines';
import { TenantModules } from './TenantModules';

interface Detail {
  id: string; name: string; slug: string; status: string; industry: string | null; isInternal: boolean; createdAt: string; signedUpVia: string;
  gstin: string | null; billingName: string | null; billingAddress: string | null; billingStateCode: string | null;
  contactName: string | null; contactEmail: string | null; contactPhone: string | null; notes: string | null;
  users: number; workspaces: number; revenuePaise: number;
  subscription: { plan: string; licences: number; status: string; period: string } | null;
  licence: LicenceRow | null;
  orders: { id: string; number: string; status: string; totalPaise: number; createdAt: string; invoiceId: string | null }[];
  invoices: { id: string; number: string; totalPaise: number; issuedAt: string; status: string }[];
  admins: { name: string; email: string | null }[];
}
const FIELDS = ['name', 'industry', 'gstin', 'billingName', 'billingAddress', 'billingStateCode', 'contactName', 'contactEmail', 'contactPhone', 'notes'] as const;
type Form = Record<(typeof FIELDS)[number], string>;

/** One customer company: profile and invoice details (editable), owner-only contact and notes, licence, orders and invoices. */
export function CustomerProfile({ id, onClose, onSaved }: { id: string; onClose: () => void; onSaved: () => void }) {
  const [d, setD] = useState<Detail | null>(null);
  const [f, setF] = useState<Form | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => platformApi<Detail>(`/platform/v1/tenants/${id}`).then((x) => { setD(x); setF(Object.fromEntries(FIELDS.map((k) => [k, x[k] ?? ''])) as Form); }).catch((e) => setMsg({ kind: 'error', text: e.message }));
  useEffect(() => { load(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => f && setF({ ...f, [k]: k === 'gstin' ? e.target.value.toUpperCase() : e.target.value });
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!f) return;
    setBusy(true); setMsg(null);
    try {
      await platformApi(`/platform/v1/tenants/${id}/profile`, { method: 'PATCH', body: f });
      setMsg({ kind: 'notice', text: 'Saved.' });
      load(); onSaved();
    } catch (x) {
      const details = x instanceof ApiError ? (x.details as { fieldErrors?: Record<string, string[]> } | undefined)?.fieldErrors : undefined;
      setMsg({ kind: 'error', text: details ? Object.entries(details).map(([k, v]) => `${k}: ${v[0]}`).join(' · ') : x instanceof ApiError ? x.message : 'Failed' });
    } finally { setBusy(false); }
  };
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal" style={{ maxWidth: 820, maxHeight: '92vh', overflowY: 'auto' }} onClick={(e) => e.stopPropagation()}>
        {!d || !f ? <><Message kind={msg?.kind}>{msg?.text}</Message>{!msg && <p className="muted">Loading…</p>}</> : <>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="m-0">{d.name} {d.isInternal && <Badge>Your company</Badge>}</h2>
              <div className="small muted">{d.slug} · since {istDate(d.createdAt)} · {d.signedUpVia === 'self_serve' ? 'signed up online' : 'onboarded by you'} · {d.users} active users · {d.workspaces} business lines</div>
            </div>
            <button className="btn ghost sm" onClick={onClose}>Close</button>
          </div>
          {d.licence && (
            <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">
              <div className="card m-0"><div className="small muted">Plan</div><b>{d.licence.plan}</b><div className="small muted">{d.licence.subscriptionStatus === 'trialing' ? 'free trial' : d.licence.period}</div></div>
              <div className="card m-0"><div className="small muted">Users</div><b>{d.licence.usedUsers} / {d.licence.licences}</b></div>
              <div className="card m-0"><div className="small muted">Ends</div><b>{istDate(d.licence.endsAt)}</b><div><Badge tone={BUCKETS[d.licence.bucket].tone}>{BUCKETS[d.licence.bucket].label}</Badge></div></div>
              <div className="card m-0"><div className="small muted">Paid so far</div><b>{rupees(d.revenuePaise)}</b><div className="small muted">before GST</div></div>
            </div>
          )}
          <form onSubmit={save} className="mt-4">
            <h3 className="mb-2 text-base">Company and invoice details</h3>
            <div className="grid gap-x-3 md:grid-cols-2">
              <div className="field"><label htmlFor="cp-n">Company name</label><input id="cp-n" className="input" required minLength={2} maxLength={100} value={f.name} onChange={set('name')} /></div>
              <div className="field"><label htmlFor="cp-i">Industry</label><input id="cp-i" className="input" maxLength={40} value={f.industry} onChange={set('industry')} /></div>
              <div className="field"><label htmlFor="cp-bn">Name on invoices</label><input id="cp-bn" className="input" maxLength={160} placeholder={f.name} value={f.billingName} onChange={set('billingName')} /></div>
              <div className="field"><label htmlFor="cp-g">GSTIN</label><input id="cp-g" className="input" maxLength={15} value={f.gstin} onChange={(e) => setF({ ...f, gstin: e.target.value.toUpperCase(), billingStateCode: e.target.value.length >= 2 && GST_STATES[e.target.value.slice(0, 2)] ? e.target.value.slice(0, 2) : f.billingStateCode })} /></div>
              <div className="field"><label htmlFor="cp-s">State</label><select id="cp-s" className="input" value={f.billingStateCode} onChange={set('billingStateCode')}><option value="">Choose</option>{Object.entries(GST_STATES).map(([c, n]) => <option key={c} value={c}>{n}</option>)}</select></div>
            </div>
            <div className="field"><label htmlFor="cp-a">Billing address</label><textarea id="cp-a" className="input" maxLength={500} style={{ height: 64, paddingTop: 8 }} value={f.billingAddress} onChange={set('billingAddress')} /></div>
            <h3 className="mb-2 mt-2 text-base">Contact person (only you see this)</h3>
            <div className="grid gap-x-3 md:grid-cols-3">
              <div className="field"><label htmlFor="cp-cn">Name</label><input id="cp-cn" className="input" maxLength={80} value={f.contactName} onChange={set('contactName')} /></div>
              <div className="field"><label htmlFor="cp-ce">Email</label><input id="cp-ce" className="input" type="email" maxLength={160} value={f.contactEmail} onChange={set('contactEmail')} /></div>
              <div className="field"><label htmlFor="cp-cp">Phone</label><input id="cp-cp" className="input" maxLength={20} value={f.contactPhone} onChange={set('contactPhone')} /></div>
            </div>
            <div className="field"><label htmlFor="cp-no">Notes (only you see this)</label><textarea id="cp-no" className="input" maxLength={2000} style={{ height: 70, paddingTop: 8 }} value={f.notes} onChange={set('notes')} /></div>
            <Message kind={msg?.kind}>{msg?.text}</Message>
            <div className="row end"><button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Save profile'}</button></div>
          </form>
          <TenantModules tenantId={d.id} onChanged={onSaved} />
          <TenantCalling tenantId={d.id} />
          <TenantLines tenantId={d.id} onChanged={() => { load(); onSaved(); }} />
          {d.admins.length > 0 && <p className="small mt-3"><b>Billing admins:</b> {d.admins.map((a) => `${a.name}${a.email ? ` (${a.email})` : ''}`).join(', ')}</p>}
          <div className="mt-3 grid gap-4 md:grid-cols-2">
            <div>
              <h3 className="mb-2 text-base">Orders</h3>
              {d.orders.length ? <table className="table"><tbody>{d.orders.map((o) => <tr key={o.id}><td>{o.number}<div className="small muted">{istDate(o.createdAt)}</div></td><td className="text-right tabular-nums">{rupees(o.totalPaise)}</td><td><Badge tone={o.status === 'paid' ? 'ok' : o.status === 'pending' ? 'warn' : 'grey'}>{o.status}</Badge></td></tr>)}</tbody></table> : <p className="small muted">No orders yet.</p>}
            </div>
            <div>
              <h3 className="mb-2 text-base">Invoices</h3>
              {d.invoices.length ? <table className="table"><tbody>{d.invoices.map((i) => <tr key={i.id}><td><a href={invoiceUrl(i.id)} target="_blank" rel="noreferrer">{i.number}</a><div className="small muted">{istDate(i.issuedAt)}</div></td><td className="text-right tabular-nums">{rupees(i.totalPaise)}</td></tr>)}</tbody></table> : <p className="small muted">No invoices yet.</p>}
            </div>
          </div>
          <p className="small muted mt-2">Changes to invoice details apply to this company&apos;s next invoices; issued invoices stay as they were.</p>
        </>}
      </div>
    </div>
  );
}
