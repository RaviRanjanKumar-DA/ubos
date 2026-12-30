'use client';

import { useEffect, useState } from 'react';
import { GST_STATES } from '@ubos/shared';
import { ApiError, platformApi, rupees } from '@ubos/ui/api';
import { Badge, Card, Message, Stat } from '@ubos/ui/kit';
import { Can, Editable, useAccess, useCan } from './Access';
import { customerHref, openCustomerTabs, pageHref } from '../lib/nav';
import { BUCKETS, istDate } from '../lib/owner';
import { orgStatus, type Tenant } from '../lib/tenants';
import type { LicenceRow } from './Licences';
import { invoiceUrl } from '../lib/paths';
import { FormPart, LinkTabs, TabPanels } from './layout';
import { TenantCalling } from './TenantCalling';
import { TenantLines } from './TenantLines';
import { TenantUsage } from './Usage';
import { TenantModules } from './TenantModules';

interface Detail {
  id: string; name: string; slug: string; status: string; industry: string | null; isInternal: boolean; createdAt: string; signedUpVia: string;
  gstin: string | null; billingName: string | null; billingAddress: string | null; billingStateCode: string | null;
  contactName: string | null; contactEmail: string | null; contactPhone: string | null; notes: string | null;
  users: number; workspaces: number; revenuePaise: number; billingHidden: boolean;
  subscription: { plan: string; licences: number; status: string; period: string } | null;
  licence: LicenceRow | null;
  orders: { id: string; number: string; status: string; totalPaise: number; createdAt: string; invoiceId: string | null }[];
  invoices: { id: string; number: string; totalPaise: number; issuedAt: string; status: string }[];
  admins: { name: string; email: string | null }[];
}
const FIELDS = ['name', 'industry', 'gstin', 'billingName', 'billingAddress', 'billingStateCode', 'contactName', 'contactEmail', 'contactPhone', 'notes'] as const;
type Form = Record<(typeof FIELDS)[number], string>;

interface Props { id: string; tab: string; tenant: Tenant | undefined; onSaved: () => void; onSubscription: (t: Tenant) => void; onStatus: (t: Tenant, status: 'active' | 'suspended') => void }

/** One customer company as its own page, a tab per subject: licence at a glance, details and notes, modules, calling, lines, billing. */
export function CustomerProfile({ id, tab, tenant, onSaved, onSubscription, onStatus }: Props) {
  const tabs = openCustomerTabs(useAccess());
  const canLicence = useCan('licences.manage');
  const [d, setD] = useState<Detail | null>(null);
  const [f, setF] = useState<Form | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = (keepForm = false) => platformApi<Detail>(`/platform/v1/tenants/${id}`).then((x) => { setD(x); if (!keepForm) setF(Object.fromEntries(FIELDS.map((k) => [k, x[k] ?? ''])) as Form); }).catch((e) => setMsg({ kind: 'error', text: e.message }));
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
  if (!d || !f) return msg ? <Message kind={msg.kind}>{msg.text}</Message> : <p className="muted">Loading…</p>;
  const status = tenant ? orgStatus(tenant) : null;
  return (
    <>
      <a className="small mb-3 inline-block font-semibold" href={pageHref('organizations')}>← All organizations</a>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex flex-wrap items-center gap-2">{d.name} {d.isInternal && <Badge>Your company</Badge>} {status && <Badge tone={status.tone}>{status.label}</Badge>}</h1>
          <div className="small muted">{d.slug} · since {istDate(d.createdAt)} · {d.signedUpVia === 'self_serve' ? 'signed up online' : 'onboarded by you'}</div>
        </div>
        {tenant && !tenant.isInternal && canLicence && (
          <div className="flex flex-wrap gap-2">
            <button className="btn outline" onClick={() => onSubscription(tenant)}>Change subscription</button>
            {tenant.status === 'suspended'
              ? <button className="btn" onClick={() => onStatus(tenant, 'active')}>Reactivate</button>
              : <button className="btn danger" onClick={() => onStatus(tenant, 'suspended')}>Suspend</button>}
          </div>
        )}
      </div>
      <LinkTabs label={d.name} tabs={tabs} active={tab} href={(t) => customerHref(id, t)} />
      <TabPanels active={tab} panels={{
        overview: () => (
          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
              <Stat label="Plan" value={d.licence?.plan ?? d.subscription?.plan ?? '—'} note={d.licence ? (d.licence.subscriptionStatus === 'trialing' ? 'free trial' : d.licence.period) : d.isInternal ? 'your own company, never expires' : undefined} />
              <Stat label="Users" value={d.licence ? `${d.licence.usedUsers} / ${d.licence.licences}` : d.users} note={`${d.workspaces} business ${d.workspaces === 1 ? 'line' : 'lines'}`} />
              {d.licence && <Stat label="Ends" value={istDate(d.licence.endsAt)} note={<Badge tone={BUCKETS[d.licence.bucket].tone}>{BUCKETS[d.licence.bucket].label}</Badge>} />}
              {!d.billingHidden && <Stat label="Paid so far" value={rupees(d.revenuePaise)} note="before GST" />}
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <Card title="Contact person" actions={<Can need="customers.manage"><a className="text-sm font-semibold" href={customerHref(id, 'details')}>Edit</a></Can>}>
                {d.contactName || d.contactEmail || d.contactPhone ? (
                  <p className="m-0">{d.contactName && <b className="block">{d.contactName}</b>}{d.contactPhone && <a className="block" href={`tel:${d.contactPhone.replace(/[^\d+]/g, '')}`}>{d.contactPhone}</a>}{d.contactEmail && <a className="block" href={`mailto:${d.contactEmail}`}>{d.contactEmail}</a>}</p>
                ) : <p className="small muted m-0">Not added yet.</p>}
                {d.notes && <p className="small mb-0 mt-3 whitespace-pre-wrap">{d.notes}</p>}
              </Card>
              <Card title="Billing admins">
                {d.admins.length ? <ul className="m-0 list-none p-0">{d.admins.map((a, i) => <li key={i} className="py-1">{a.name}{a.email && <span className="small muted"> · {a.email}</span>}</li>)}</ul> : <p className="small muted m-0">No billing admin.</p>}
              </Card>
            </div>
          </div>
        ),
        details: () => (
          <Editable need="customers.manage"><form onSubmit={save} className="card max-w-4xl">
            <FormPart title="Company and invoices" note="Changes apply to this company's next invoices; issued invoices stay as they were.">
            <div className="grid gap-x-3 gap-y-0 md:grid-cols-2">
              <div className="field"><label htmlFor="cp-n">Company name</label><input id="cp-n" className="input" required minLength={2} maxLength={100} value={f.name} onChange={set('name')} /></div>
              <div className="field"><label htmlFor="cp-i">Industry</label><input id="cp-i" className="input" maxLength={40} value={f.industry} onChange={set('industry')} /></div>
              <div className="field"><label htmlFor="cp-bn">Name on invoices</label><input id="cp-bn" className="input" maxLength={160} placeholder={f.name} value={f.billingName} onChange={set('billingName')} /></div>
              <div className="field"><label htmlFor="cp-g">GSTIN</label><input id="cp-g" className="input" maxLength={15} value={f.gstin} onChange={(e) => setF({ ...f, gstin: e.target.value.toUpperCase(), billingStateCode: e.target.value.length >= 2 && GST_STATES[e.target.value.slice(0, 2)] ? e.target.value.slice(0, 2) : f.billingStateCode })} /></div>
              <div className="field"><label htmlFor="cp-s">State</label><select id="cp-s" className="input" value={f.billingStateCode} onChange={set('billingStateCode')}><option value="">Choose</option>{Object.entries(GST_STATES).map(([c, n]) => <option key={c} value={c}>{n}</option>)}</select></div>
            </div>
            <div className="field"><label htmlFor="cp-a">Billing address</label><textarea id="cp-a" className="input" maxLength={500} rows={2} value={f.billingAddress} onChange={set('billingAddress')} /></div>
            </FormPart>
            <FormPart title="Contact and notes" note="Only your team sees this.">
            <div className="grid gap-x-3 gap-y-0 md:grid-cols-3">
              <div className="field"><label htmlFor="cp-cn">Name</label><input id="cp-cn" className="input" maxLength={80} value={f.contactName} onChange={set('contactName')} /></div>
              <div className="field"><label htmlFor="cp-ce">Email</label><input id="cp-ce" className="input" type="email" maxLength={160} value={f.contactEmail} onChange={set('contactEmail')} /></div>
              <div className="field"><label htmlFor="cp-cp">Phone</label><input id="cp-cp" className="input" maxLength={20} value={f.contactPhone} onChange={set('contactPhone')} /></div>
            </div>
            <div className="field"><label htmlFor="cp-no">Notes (only your team sees this)</label><textarea id="cp-no" className="input" maxLength={2000} rows={3} value={f.notes} onChange={set('notes')} /></div>
            </FormPart>
            <Message kind={msg?.kind}>{msg?.text}</Message>
            <div className="row end"><button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Save details'}</button></div>
          </form></Editable>
        ),
        modules: () => <Editable need="licences.manage"><TenantModules tenantId={d.id} onChanged={onSaved} /></Editable>,
        usage: () => <Editable need="usage.manage"><TenantUsage tenantId={d.id} onChanged={onSaved} /></Editable>,
        calling: () => <div className="max-w-4xl"><Editable need="licences.manage"><TenantCalling tenantId={d.id} /></Editable></div>,
        lines: () => <div className="max-w-4xl"><Editable need="customers.manage"><TenantLines tenantId={d.id} onChanged={() => { load(true); onSaved(); }} /></Editable></div>,
        billing: () => (
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <Card title="Orders">{d.orders.length ? <table className="table"><tbody>{d.orders.map((o) => <tr key={o.id}><td>{o.number}<div className="small muted">{istDate(o.createdAt)}</div></td><td className="text-right tabular-nums">{rupees(o.totalPaise)}</td><td><Badge tone={o.status === 'paid' ? 'ok' : o.status === 'pending' ? 'warn' : 'grey'}>{o.status}</Badge></td></tr>)}</tbody></table> : <p className="small muted">No orders yet.</p>}</Card>
            <Card title="Invoices">{d.invoices.length ? <table className="table"><tbody>{d.invoices.map((i) => <tr key={i.id}><td><a href={invoiceUrl(i.id)} target="_blank" rel="noreferrer">{i.number}</a><div className="small muted">{istDate(i.issuedAt)}</div></td><td className="text-right tabular-nums">{rupees(i.totalPaise)}</td></tr>)}</tbody></table> : <p className="small muted">No invoices yet.</p>}</Card>
          </div>
        ),
      }} />
    </>
  );
}
