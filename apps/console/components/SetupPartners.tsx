'use client';

import { useCallback, useEffect, useState } from 'react';
import { ApiError, platformApi, rupees } from '@ubos/ui/api';
import { askConfirm, askText } from '@ubos/ui/Dialogs';
import { Badge, Button, Card, DataTable, Field, Input, Message, Select, Stat, StatRow } from '@ubos/ui/kit';
import { SERVICE_KEYS, SERVICE_STATUS, SERVICE_TONE, SETUP_PARTNER, SETUP_PARTNER_KINDS, mayPayCommission, serviceAmounts, type ServiceKey, type ServiceStatus, type SetupPartnerKind } from '@ubos/shared';
import { invoiceUrl } from '../lib/paths';
import { customerHref } from '../lib/nav';

interface Partner { id: string; kind: SetupPartnerKind; name: string; contactName: string | null; email: string; mobile: string | null; city: string | null; membershipNo: string | null; payTo: string | null; commissionPct: number; status: 'active' | 'paused' }
interface Offer { id: string; partnerId: string; stepKey: ServiceKey; title: string; details: string | null; papers: string | null; feePaise: number; chargePaise: number; days: number; isActive: boolean }
interface Order {
  id: string; number: string; title: string; status: ServiceStatus; customer: { id: string; name: string }; partner: string; createdAt: string; closedNote: string | null; feePaise: number; payUbosPaise: number; chargePaid: boolean; invoiceId: string | null;
  feePaidAt: string | null; commissionPaise: number; commissionPaidRef: string | null; refundRef: string | null; commissionDue: boolean; refundDue: boolean;
}
const GST = 18;
const P = '/platform/v1/setup-partners';
const errText = (x: unknown) => {
  const fe = x instanceof ApiError ? (x.details as { fieldErrors?: Record<string, string[]> } | undefined)?.fieldErrors : undefined;
  return fe && Object.keys(fe).length ? Object.values(fe).map((v) => v[0]).join(' · ') : x instanceof Error ? x.message : 'Failed';
};
const toPaise = (v: string) => Math.round(Number(v || 0) * 100);
const day = (d: string) => new Date(d).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' });

/** Setup partners (8.7): who does registrations for customers, what they sell, and the orders with money to settle. */
export function SetupPartners({ tab }: { tab: string }) {
  const [data, setData] = useState<{ partners: Partner[]; offers: Offer[] } | null>(null);
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => Promise.all([platformApi<{ partners: Partner[]; offers: Offer[] }>(P).then(setData), platformApi<Order[]>(`${P}/orders`).then(setOrders)]).then(() => undefined).catch((e) => setErr(errText(e))), []);
  useEffect(() => { load(); }, [load]);
  const run = async (job: () => Promise<unknown>) => { setErr(''); try { await job(); await load(); return true; } catch (e) { setErr(errText(e)); return false; } };
  return (
    <>
      <Message kind="error">{err}</Message>
      {tab === 'partners' && <Partners rows={data?.partners ?? null} run={run} />}
      {tab === 'offers' && <Offers partners={data?.partners ?? []} rows={data?.offers ?? null} run={run} />}
      {tab === 'orders' && <OrdersList rows={orders} run={run} />}
    </>
  );
}
type Run = (job: () => Promise<unknown>) => Promise<boolean>;

function OrdersList({ rows, run }: { rows: Order[] | null; run: Run }) {
  const sum = (list: Order[] | undefined, pick: (o: Order) => number) => rupees((list ?? []).reduce((n, o) => n + pick(o), 0));
  const settle = async (o: Order, what: 'commission' | 'refund') => { const ref = await askText(what === 'refund' ? `Reference of the ${rupees(o.payUbosPaise)} you returned to ${o.customer.name}` : `Reference of the ${rupees(o.commissionPaise)} received from ${o.partner}`); if (ref) await run(() => platformApi(`${P}/orders/${o.id}/${what}`, { method: 'POST', body: { ref } })); };
  const cancel = async (o: Order) => { const reason = await askText(`Why cancel ${o.number}? The customer sees this.`); if (reason && await askConfirm(`Cancel ${o.number} for ${o.customer.name}?`, 'Cancel order')) await run(() => platformApi(`${P}/orders/${o.id}/cancel`, { method: 'POST', body: { reason } })); };
  return (
    <>
      <StatRow>
        <Stat label="Service charges received" value={sum(rows?.filter((o) => o.chargePaid && !o.refundRef), (o) => o.payUbosPaise)} note="With GST" />
        <Stat label="Commission to collect" value={sum(rows?.filter((o) => o.commissionDue), (o) => o.commissionPaise)} note="Work done and fee paid" />
        <Stat label="Refunds to make" value={sum(rows?.filter((o) => o.refundDue), (o) => o.payUbosPaise)} />
        <Stat label="Open orders" value={rows?.filter((o) => ['new', 'working', 'needs_papers'].includes(o.status)).length ?? '…'} />
      </StatRow>
      <DataTable rows={rows} rowKey={(o) => o.id} empty="No orders yet. Add a partner and a service first." columns={[
        { key: 'o', label: 'Order', render: (o) => <><b>{o.title}</b><div className="text-xs text-muted-foreground">{o.number} · {day(o.createdAt)}</div></> },
        { key: 'c', label: 'Customer', render: (o) => <a href={customerHref(o.customer.id)}>{o.customer.name}</a> },
        { key: 'p', label: 'Partner', render: (o) => <>{o.partner}<div className="text-xs text-muted-foreground">Fee {rupees(o.feePaise)}{o.feePaidAt ? ', paid' : ''}</div></> },
        { key: 'm', label: 'UBOS', render: (o) => <>{rupees(o.payUbosPaise)}{o.chargePaid ? ' paid' : ''}{o.invoiceId && <> · <a href={invoiceUrl(o.invoiceId)} target="_blank" rel="noreferrer">Invoice</a></>}{o.commissionPaise > 0 && <div className="text-xs text-muted-foreground">Commission {rupees(o.commissionPaise)}{o.commissionPaidRef ? `, received (${o.commissionPaidRef})` : ''}</div>}{o.refundRef && <div className="text-xs text-muted-foreground">Returned ({o.refundRef})</div>}</> },
        { key: 's', label: 'Status', render: (o) => <><Badge tone={SERVICE_TONE[o.status]}>{o.status === 'awaiting_payment' ? 'Service charge not paid' : o.status === 'needs_papers' ? 'Waiting for the customer' : SERVICE_STATUS[o.status]}</Badge>{o.closedNote && <div className="text-xs text-muted-foreground">{o.closedNote}</div>}</> },
        { key: 'a', label: '', align: 'right', render: (o) => <div className="flex flex-wrap justify-end gap-2">{o.commissionDue && <Button size="sm" onClick={() => settle(o, 'commission')}>Commission received</Button>}{o.refundDue && <Button size="sm" onClick={() => settle(o, 'refund')}>Refund made</Button>}{!['done', 'cancelled', 'declined'].includes(o.status) && <Button size="sm" variant="ghost" onClick={() => cancel(o)}>Cancel</Button>}</div> },
      ]} />
      <p className="text-xs text-muted-foreground">A service charge that is not paid online is confirmed under Orders &amp; payments, like any other order.</p>
    </>
  );
}

const NEW_PARTNER: Omit<Partner, 'id'> = { kind: 'firm', name: '', contactName: '', email: '', mobile: '', city: '', membershipNo: '', payTo: '', commissionPct: 0, status: 'active' };

function Partners({ rows, run }: { rows: Partner[] | null; run: Run }) {
  const [f, setF] = useState<(Omit<Partner, 'id'> & { id?: string }) | null>(null);
  const set = (patch: Partial<Partner>) => setF((x) => x && { ...x, ...patch });
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); if (!f) return;
    const { id, kind, name, contactName, email, mobile, city, membershipNo, payTo, commissionPct, status } = f;
    if (await run(() => platformApi(id ? `${P}/partners/${id}` : `${P}/partners`, { method: id ? 'PUT' : 'POST', body: { kind, name, contactName, email, mobile, city, membershipNo, payTo, commissionPct, status } }))) setF(null);
  };
  const text = (key: 'name' | 'contactName' | 'email' | 'mobile' | 'city' | 'membershipNo' | 'payTo', label: string, extra: { hint?: string; type?: string; required?: boolean; maxLength: number }) =>
    <Field label={label} hint={extra.hint}><Input type={extra.type} required={extra.required} maxLength={extra.maxLength} value={f?.[key] ?? ''} onChange={(e) => set({ [key]: e.target.value })} /></Field>;
  return (
    <>
      {f ? (
        <Card title={f.id ? 'Change partner' : 'Add a partner'}>
          <form onSubmit={save} className="grid gap-3 md:grid-cols-3">
            <Field label="Kind"><Select value={f.kind} onChange={(e) => { const kind = e.target.value as SetupPartnerKind; set({ kind, ...(mayPayCommission(kind) ? {} : { commissionPct: 0 }) }); }} options={Object.entries(SETUP_PARTNER_KINDS)} /></Field>
            {text('name', 'Name', { required: true, maxLength: 120, hint: mayPayCommission(f.kind) ? undefined : 'Customers see the name only after ordering, so a professional is not advertised.' })}
            {text('contactName', 'Contact person', { maxLength: 120 })}
            {text('email', 'Email', { type: 'email', required: true, maxLength: 160, hint: 'They sign in with it and get new work there.' })}
            {text('mobile', 'Mobile', { type: 'tel', maxLength: 20 })}
            {text('city', 'City', { maxLength: 80 })}
            {!mayPayCommission(f.kind) && text('membershipNo', 'Membership number', { maxLength: 40 })}
            {text('payTo', 'How customers pay them', { maxLength: 300, hint: 'UPI id or bank account. Shown after they take the work.' })}
            {mayPayCommission(f.kind)
              ? <Field label="Commission to UBOS (%)" hint="Of their fee, when the work is done and the fee is paid."><Input type="number" min={0} max={SETUP_PARTNER.maxCommissionPct} value={f.commissionPct} onChange={(e) => set({ commissionPct: Math.round(Number(e.target.value)) })} /></Field>
              : <p className="m-0 self-center text-sm text-muted-foreground">Their institute does not allow sharing fees, so there is no commission. UBOS earns its service charge.</p>}
            <Field label="Status"><Select value={f.status} onChange={(e) => set({ status: e.target.value as Partner['status'] })} options={[['active', 'Active'], ['paused', 'Paused (no new orders, signed out)']]} /></Field>
            <div className="flex items-end gap-2"><Button type="submit">Save</Button><Button variant="ghost" onClick={() => setF(null)}>Cancel</Button></div>
          </form>
        </Card>
      ) : <div className="mb-3"><Button onClick={() => setF(NEW_PARTNER)}>Add a partner</Button></div>}
      <DataTable rows={rows} rowKey={(p) => p.id} empty="No partners yet." columns={[
        { key: 'n', label: 'Partner', render: (p) => <><b>{p.name}</b><div className="text-xs text-muted-foreground">{SETUP_PARTNER_KINDS[p.kind]}{p.city && ` · ${p.city}`}</div></> },
        { key: 'e', label: 'Contact', render: (p) => <span className="break-words">{p.email}{p.mobile && <div className="text-xs text-muted-foreground">{p.mobile}</div>}</span> },
        { key: 'c', label: 'Commission', render: (p) => (mayPayCommission(p.kind) ? `${p.commissionPct}%` : 'Not allowed') },
        { key: 's', label: 'Status', render: (p) => <Badge tone={p.status === 'active' ? 'ok' : 'grey'}>{p.status === 'active' ? 'Active' : 'Paused'}</Badge> },
        { key: 'a', label: '', align: 'right', render: (p) => <Button size="sm" variant="outline" onClick={() => setF(p)}>Edit</Button> },
      ]} />
    </>
  );
}

interface OfferForm { id?: string; partnerId: string; stepKey: ServiceKey; title: string; details: string; papers: string; fee: string; charge: string; days: string; isActive: boolean }

function Offers({ partners, rows, run }: { partners: Partner[]; rows: Offer[] | null; run: Run }) {
  const [f, setF] = useState<OfferForm | null>(null);
  const set = (patch: Partial<OfferForm>) => setF((x) => x && { ...x, ...patch });
  const by = new Map(partners.map((p) => [p.id, p]));
  const chosen = f && by.get(f.partnerId);
  const money = f && chosen ? serviceAmounts({ feePaise: toPaise(f.fee), chargePaise: toPaise(f.charge), kind: chosen.kind, commissionPct: chosen.commissionPct }, GST) : null;
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); if (!f) return;
    const body = { partnerId: f.partnerId, stepKey: f.stepKey, title: f.title, details: f.details, papers: f.papers, feePaise: toPaise(f.fee), chargePaise: toPaise(f.charge), days: Number(f.days), isActive: f.isActive };
    if (await run(() => platformApi(f.id ? `${P}/offers/${f.id}` : `${P}/offers`, { method: f.id ? 'PUT' : 'POST', body }))) setF(null);
  };
  const edit = (o: Offer) => setF({ id: o.id, partnerId: o.partnerId, stepKey: o.stepKey, title: o.title, details: o.details ?? '', papers: o.papers ?? '', fee: String(o.feePaise / 100), charge: String(o.chargePaise / 100), days: String(o.days), isActive: o.isActive });
  return (
    <>
      {f ? (
        <Card title={f.id ? 'Change service' : 'Add a service'}>
          <form onSubmit={save} className="grid gap-3 md:grid-cols-3">
            <Field label="Work"><Select value={f.stepKey} onChange={(e) => { const k = e.target.value as ServiceKey; set({ stepKey: k, ...(!f.title || f.title === SERVICE_KEYS[f.stepKey] ? { title: SERVICE_KEYS[k] } : {}) }); }} options={Object.entries(SERVICE_KEYS)} /></Field>
            <Field label="Name the customer sees"><Input required minLength={3} maxLength={120} value={f.title} onChange={(e) => set({ title: e.target.value })} /></Field>
            <Field label="Partner"><Select required value={f.partnerId} onChange={(e) => set({ partnerId: e.target.value })} options={[['', 'Choose'], ...partners.map((p) => [p.id, `${p.name}${p.status === 'paused' ? ' (paused)' : ''}`] as [string, string])]} /></Field>
            <Field label="Partner’s fee (₹)" hint="All included. The customer pays it to the partner."><Input required type="number" min={0} step="0.01" value={f.fee} onChange={(e) => set({ fee: e.target.value })} /></Field>
            <Field label="UBOS service charge (₹, before GST)" hint="The customer pays it to UBOS before the work goes to the partner. 0 for none."><Input required type="number" min={0} step="0.01" value={f.charge} onChange={(e) => set({ charge: e.target.value })} /></Field>
            <Field label="Days it takes"><Input required type="number" min={1} max={365} value={f.days} onChange={(e) => set({ days: e.target.value })} /></Field>
            <Field label="What is included (optional)"><Input maxLength={1000} value={f.details} onChange={(e) => set({ details: e.target.value })} /></Field>
            <Field label="Papers to keep ready (optional)"><Input maxLength={500} value={f.papers} onChange={(e) => set({ papers: e.target.value })} /></Field>
            <Field label="On sale"><Select value={f.isActive ? 'yes' : 'no'} onChange={(e) => set({ isActive: e.target.value === 'yes' })} options={[['yes', 'Yes'], ['no', 'No']]} /></Field>
            {money && <p className="m-0 text-sm md:col-span-3">The customer pays {rupees(money.feePaise)} to the partner and {rupees(money.payUbosPaise)} to UBOS (with {GST}% GST). {money.commissionPaise > 0 && `Commission from the partner: ${rupees(money.commissionPaise)}.`}</p>}
            <div className="flex items-end gap-2"><Button type="submit">Save</Button><Button variant="ghost" onClick={() => setF(null)}>Cancel</Button></div>
          </form>
        </Card>
      ) : <div className="mb-3"><Button disabled={!partners.length} onClick={() => setF({ partnerId: partners[0].id, stepKey: 'gst', title: SERVICE_KEYS.gst, details: '', papers: '', fee: '', charge: '', days: '7', isActive: true })}>Add a service</Button>{!partners.length && <span className="ml-3 text-sm text-muted-foreground">Add a partner first.</span>}</div>}
      <DataTable rows={rows} rowKey={(o) => o.id} empty="No services yet. Customers see nothing about partners until you add one." columns={[
        { key: 't', label: 'Service', render: (o) => <><b>{o.title}</b><div className="text-xs text-muted-foreground">{SERVICE_KEYS[o.stepKey]} · {o.days} days</div></> },
        { key: 'p', label: 'Partner', render: (o) => by.get(o.partnerId)?.name ?? '' },
        { key: 'f', label: 'Partner’s fee', align: 'right', render: (o) => rupees(o.feePaise) },
        { key: 'c', label: 'Service charge', align: 'right', render: (o) => rupees(o.chargePaise) },
        { key: 's', label: 'On sale', render: (o) => { const paused = by.get(o.partnerId)?.status !== 'active'; return <Badge tone={o.isActive && !paused ? 'ok' : 'grey'}>{o.isActive ? (paused ? 'Partner paused' : 'Yes') : 'No'}</Badge>; } },
        { key: 'a', label: '', align: 'right', render: (o) => <Button size="sm" variant="outline" onClick={() => edit(o)}>Edit</Button> },
      ]} />
    </>
  );
}
