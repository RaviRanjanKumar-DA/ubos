'use client';

import { Icon } from '@/components/Icon';
import { askConfirm } from '@/components/Dialogs';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, rupees } from '@/lib/api';
import { ADD_USER_MODE, BILLING_CYCLE, BILLING_CYCLES, GST_STATES, cycleDiscountPct, cycleLabel, type AddUserMode, type BillingCycle } from '@ubos/shared';
import { useShell } from '@/components/AppShell';
import { CyclePicker } from '@/components/CyclePicker';
import { payLicenceOrder, type Quote } from '@/lib/licence-pay';

interface LicenceProduct { code: string; name: string; description: string | null; planCode: string; monthlyPaise: number; quarterlyPaise: number; annualPaise: number; quarterlyDiscountPct: number; annualDiscountPct: number; features: string[]; recordingRetentionDays: number }
interface Service { code: string; name: string; description: string | null; pricePaise: number }
interface Catalog {
  gstPct: number; licences: LicenceProduct[]; services: Service[];
  subscription: { plan: string; planCode: string; status: string; licences: number; used: number; expiresAt: string; trialEndsAt: string | null } | null;
}
interface OrderItem { productCode: string; name: string; kind: string; quantity: number; unitPaise: number; amountPaise: number }
interface Order {
  id: string; number: string; cycle: string; items: OrderItem[]; subtotalPaise: number; gstPaise: number; totalPaise: number;
  status: 'pending' | 'paid' | 'cancelled'; createdAt: string; paidAt: string | null; paymentRef: string | null; note: string | null; paidVia: string | null; invoiceId: string | null;
  purpose?: string; discountPaise: number; offerCode: string | null;
}
const ORDER_PURPOSE: Record<string, string> = { renewal: 'Renewal', add_users: 'Users added', extend: 'Users added, all extended' };
const priceFor = (l: LicenceProduct, c: BillingCycle) => (c === 'annual' ? l.annualPaise : c === 'quarterly' ? l.quarterlyPaise : l.monthlyPaise);
const fmt = (d: string | null) => (d ? new Date(d).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const STATUS_BADGE: Record<Order['status'], string> = { pending: 'warn', paid: 'ok', cancelled: 'grey' };

export default function BillingPage() {
  const { can } = useShell();
  const [tab, setTab] = useState<'buy' | 'history' | 'usage' | 'details'>('buy');
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  // Back from Razorpay: show the order history with a thank-you note.
  useEffect(() => { const n = new URLSearchParams(window.location.search).get('paid'); if (n) { setTab('history'); setNotice(`Thank you. Payment for order ${n} is being confirmed; it shows as paid here within a minute.`); } }, []);

  const loadCatalog = useCallback(() => api<Catalog>('/api/v1/billing/catalog', { noWorkspace: true }).then(setCatalog).catch((e) => setError(e.message)), []);
  useEffect(() => { loadCatalog(); }, [loadCatalog]);

  if (!can('org.billing.manage')) return <div className="notice">Only people with billing access can buy licences or see transactions.</div>;
  const sub = catalog?.subscription;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Billing &amp; licences</h1>
          {sub && (
            <div className="small muted">
              {sub.plan} · {sub.used} of {sub.licences} licences used · {sub.status === 'trialing' ? `trial ends ${fmt(sub.trialEndsAt ?? sub.expiresAt)}` : `valid till ${fmt(sub.expiresAt)}`}
            </div>
          )}
        </div>
      </div>
      <div className="row" style={{ gap: 2, marginBottom: 14, borderBottom: '1px solid var(--line)' }}>
        {([['buy', sub && sub.status !== 'trialing' ? 'Renew or buy' : 'Buy licences'], ['usage', 'Usage'], ['history', 'Transaction history'], ['details', 'Invoice details']] as const).map(([k, l]) => (
          <button key={k} className="btn ghost" onClick={() => { setTab(k); setNotice(''); }}
            style={{ borderRadius: 0, borderBottom: tab === k ? '2px solid var(--brand)' : '2px solid transparent', color: tab === k ? 'var(--brand)' : undefined }}>{l}</button>
        ))}
      </div>
      {error && <div className="error">{error}</div>}
      {notice && <div className="notice">{notice}</div>}
      {tab === 'buy' && catalog && sub && sub.status !== 'trialing' && <Renew catalog={catalog} onOrdered={(n) => { setNotice(`Renewal order ${n} placed. Pay it under Transaction history; your licences are extended as soon as the payment is confirmed.`); setTab('history'); }} />}
      {tab === 'buy' && catalog && <Buy catalog={catalog} onOrdered={(n) => { setNotice(`Order ${n} placed. It becomes active as soon as the payment is confirmed — see Transaction history.`); setTab('history'); loadCatalog(); }} />}
      {tab === 'history' && <History />}
      {tab === 'usage' && <Usage />}
      {tab === 'details' && <InvoiceDetails />}
    </>
  );
}

function Buy({ catalog, onOrdered }: { catalog: Catalog; onOrdered: (number: string) => void }) {
  const [cycle, setCycle] = useState<BillingCycle>('annual');
  const [plan, setPlan] = useState(catalog.licences.find((l) => l.planCode === catalog.subscription?.planCode)?.code ?? catalog.licences[0]?.code ?? '');
  const [qty, setQty] = useState(Math.max(1, catalog.subscription?.status === 'trialing' ? catalog.subscription.used : 1));
  const [services, setServices] = useState<Record<string, number>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [offerCode, setOfferCode] = useState('');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [mode, setMode] = useState<AddUserMode | undefined>();
  const onlinePay = useOnlinePay();
  const { months, every } = BILLING_CYCLE[cycle];
  const lic = catalog.licences.find((l) => l.code === plan);
  const unit = lic ? priceFor(lic, cycle) : 0;
  const lines = [
    ...(lic && qty > 0 ? [{ code: lic.code, name: `${lic.name} · ${qty} user(s) × ${months} month${months > 1 ? 's' : ''}`, amount: unit * qty, quantity: qty }] : []),
    ...catalog.services.filter((s) => services[s.code]).map((s) => ({ code: s.code, name: `${s.name}${services[s.code] > 1 ? ` × ${services[s.code]}` : ''}`, amount: s.pricePaise * services[s.code], quantity: services[s.code] })),
  ];
  const cart = JSON.stringify({ cycle, items: lines.map((l) => ({ productCode: l.code, quantity: l.quantity })), offerCode: offerCode.trim() || null, adding: mode });
  // Prices (with an offer code, or this organization's special price) always come from the server.
  useEffect(() => {
    if (!lines.length) { setQuote(null); return; }
    const t = setTimeout(() => { api<Quote>('/api/v1/billing/quote', { method: 'POST', noWorkspace: true, body: JSON.parse(cart) }).then(setQuote).catch(() => setQuote(null)); }, 300);
    return () => clearTimeout(t);
  }, [cart, lines.length]);
  const subtotal = quote?.grossPaise ?? lines.reduce((n, l) => n + l.amount, 0);
  const adding = quote?.adding;
  const shown = quote ? quote.lines.map((l, i) => ({ key: `${l.productCode}${i}`, name: `${l.quantity} × ${l.name}${l.kind === 'licence' && !l.name.includes(' until ') ? ` · ${months} month${months > 1 ? 's' : ''}` : ''}`, amount: l.amountPaise })) : lines.map((l) => ({ key: l.code, ...l }));
  const discount = quote?.discountPaise ?? 0;
  const gst = quote?.gstPaise ?? Math.round((subtotal * catalog.gstPct) / 100);
  const total = quote?.totalPaise ?? subtotal + gst;

  async function place() {
    setBusy(true); setError('');
    try {
      const o = await api<Order>('/api/v1/billing/orders', { method: 'POST', noWorkspace: true, body: JSON.parse(cart) });
      if (onlinePay) await payLicenceOrder(o.id).catch(() => onOrdered(o.number)); else onOrdered(o.number);
    } catch (e) { setError(e instanceof ApiError ? e.message : 'Failed'); setBusy(false); }
  }

  return (
    <div className="billing-grid" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 320px', gap: 14, alignItems: 'start' }}>
      <div style={{ display: 'grid', gap: 14 }}>
        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <h2 style={{ margin: 0 }}>User licences</h2>
            <CyclePicker value={cycle} onChange={setCycle} saves={(c) => (lic ? cycleDiscountPct(lic, c) : 0)} />
          </div>
          <p className="small muted">One licence per active user. Prices are per user, before {catalog.gstPct}% GST.</p>
          <div className="grid cols-2">
            {catalog.licences.map((l) => {
              const price = priceFor(l, cycle), off = cycleDiscountPct(l, cycle);
              return (
                <label key={l.code} className="card" style={{ cursor: 'pointer', borderColor: plan === l.code ? 'var(--brand)' : undefined, borderWidth: plan === l.code ? 2 : 1, padding: 14 }}>
                  <div className="row" style={{ justifyContent: 'space-between' }}>
                    <b>{l.name}</b>
                    <input type="radio" name="plan" checked={plan === l.code} onChange={() => setPlan(l.code)} />
                  </div>
                  {l.description && <div className="small muted" style={{ margin: '4px 0' }}>{l.description}</div>}
                  <div className="small" style={{ margin: '4px 0' }}>
                    <span style={{ opacity: l.features.includes('module.telephony') ? 1 : 0.4 }}>{l.features.includes('module.telephony') ? <Icon name="tick" className="ic" /> : <Icon name="close" className="ic" />} Cloud calling</span>{'  '}
                    <span style={{ opacity: l.features.includes('module.sim_calling') ? 1 : 0.4 }}>{l.features.includes('module.sim_calling') ? <Icon name="tick" className="ic" /> : <Icon name="close" className="ic" />} SIM calling</span>
                    {l.recordingRetentionDays > 0 && <div className="muted">Call recordings kept {l.recordingRetentionDays} days</div>}
                  </div>
                  <div style={{ fontSize: 22, fontWeight: 700, marginTop: 6 }}>{rupees(Math.round(price / months))}<span className="small muted" style={{ fontWeight: 500 }}> / user / month</span></div>
                  <div className="small muted">{rupees(price)} per user {every}{off > 0 && <> · <span style={{ color: 'var(--ok)' }}>save {off}%</span></>}</div>
                </label>
              );
            })}
          </div>
          <div className="row" style={{ marginTop: 12 }}>
            <span>Number of users</span>
            <button className="btn sm outline" onClick={() => setQty(Math.max(1, qty - 1))} aria-label="Fewer">−</button>
            <input className="input" style={{ width: 80, textAlign: 'center' }} type="number" min={1} max={10000} value={qty} onChange={(e) => setQty(Math.max(1, Math.min(10000, Number(e.target.value) || 1)))} aria-label="Number of users" />
            <button className="btn sm outline" onClick={() => setQty(qty + 1)} aria-label="More">+</button>
            {catalog.subscription && <span className="small muted">You have {catalog.subscription.licences} today ({catalog.subscription.used} in use).</span>}
          </div>
          {adding && (
            <fieldset className="mt-3 grid gap-2 border-0 p-0">
              <legend className="small mb-1 font-semibold">These users are added to your {adding.licences}. How long should you pay for?</legend>
              {adding.modes.map((m) => (
                <label key={m} className="card flex cursor-pointer items-start gap-2 p-3" style={{ borderColor: adding.mode === m ? 'var(--brand)' : undefined }}>
                  <input type="radio" name="adding" className="mt-1" checked={(mode ?? adding.mode) === m} onChange={() => setMode(m)} />
                  <span><b>{ADD_USER_MODE[m].label}{m === 'till_end' ? ` (${fmt(adding.endsAt)})` : ` by ${months} month${months > 1 ? 's' : ''}`}</b><span className="small muted block">{ADD_USER_MODE[m].note}</span></span>
                </label>
              ))}
            </fieldset>
          )}
        </div>

        {catalog.services.length > 0 && (
          <div className="card">
            <h2>Services</h2>
            <p className="small muted" style={{ marginTop: -6 }}>One-time help from our team. Add them to the same order.</p>
            {catalog.services.map((s) => (
              <div key={s.code} className="row" style={{ justifyContent: 'space-between', padding: '8px 0', borderBottom: '1px solid var(--line)', flexWrap: 'nowrap' }}>
                <div style={{ minWidth: 0 }}><b>{s.name}</b>{s.description && <div className="small muted">{s.description}</div>}</div>
                <div className="row" style={{ flexWrap: 'nowrap' }}>
                  <span style={{ whiteSpace: 'nowrap' }}>{rupees(s.pricePaise)}</span>
                  {services[s.code]
                    ? <button className="btn sm outline" onClick={() => { const n = { ...services }; delete n[s.code]; setServices(n); }}>Remove</button>
                    : <button className="btn sm" onClick={() => setServices({ ...services, [s.code]: 1 })}>Add</button>}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card" style={{ position: 'sticky', top: 74 }}>
        <h2>Order summary</h2>
        {error && <div className="error">{error}</div>}
        {!lines.length && <p className="small muted">Choose licences or services.</p>}
        {shown.map((l) => (
          <div key={l.key} className="row small" style={{ justifyContent: 'space-between', padding: '4px 0', flexWrap: 'nowrap' }}>
            <span>{l.name}</span><span style={{ whiteSpace: 'nowrap' }}>{rupees(l.amount)}</span>
          </div>
        ))}
        <div style={{ borderTop: '1px solid var(--line)', margin: '8px 0', paddingTop: 8 }}>
          <div className="row small" style={{ justifyContent: 'space-between' }}><span>Subtotal</span><span>{rupees(subtotal)}</span></div>
          {discount > 0 && <div className="row small" style={{ justifyContent: 'space-between', color: 'var(--ok)' }}><span>{quote?.offer?.name ?? 'Offer'} ({quote?.offer?.label})</span><span>−{rupees(discount)}</span></div>}
          <div className="row small" style={{ justifyContent: 'space-between' }}><span>GST ({catalog.gstPct}%)</span><span>{rupees(gst)}</span></div>
          <div className="row" style={{ justifyContent: 'space-between', fontWeight: 700, fontSize: 16, marginTop: 6 }}><span>Total</span><span>{rupees(total)}</span></div>
        </div>
        <OfferField value={offerCode} onChange={setOfferCode} quote={quote} />
        <button className="btn" style={{ width: '100%' }} disabled={!lines.length || !quote || busy || !!quote.offerError} onClick={place}>{busy ? 'Please wait…' : onlinePay ? 'Place order & pay' : 'Place order'}</button>
        <p className="small muted" style={{ marginTop: 8 }}>{onlinePay ? 'You pay on the secure payment page (card, UPI or net banking). Licences are added the moment the payment goes through.' : 'After you place the order, pay by bank transfer / UPI; licences are added as soon as the payment is confirmed.'}</p>
      </div>
      <style>{`@media (max-width: 900px) { .billing-grid { grid-template-columns: 1fr !important; } }`}</style>
    </div>
  );
}

/** Whether UBOS takes online payment right now (a gateway is set up in the Platform Console). */
function useOnlinePay() {
  const [on, setOn] = useState(false);
  useEffect(() => { api<{ onlinePay: boolean }>('/api/v1/billing/details', { noWorkspace: true }).then((d) => setOn(d.onlinePay)).catch(() => setOn(false)); }, []);
  return on;
}

/** Offer code box: shows the offer that applies (typed, or this organization's own special price) or why a code does not work. */
function OfferField({ value, onChange, quote }: { value: string; onChange: (v: string) => void; quote: Quote | null }) {
  const [open, setOpen] = useState(!!value);
  return (
    <div style={{ margin: '4px 0 10px' }}>
      {quote?.offer && !quote.offer.code && <div className="small" style={{ color: 'var(--ok)' }}>Your special price is applied: {quote.offer.name}</div>}
      {open
        ? <input className="input" placeholder="Offer code" aria-label="Offer code" maxLength={30} value={value} onChange={(e) => onChange(e.target.value.toUpperCase())} />
        : <button type="button" className="btn sm ghost" style={{ padding: 0 }} onClick={() => setOpen(true)}>Have an offer code?</button>}
      {value && quote?.offerError && <div className="small kpi-bad">{quote.offerError.message}</div>}
      {value && quote?.offer?.code && <div className="small" style={{ color: 'var(--ok)' }}>{quote.offer.name}: {quote.offer.label}</div>}
    </div>
  );
}

/** Renew: the same plan and number of licences for another month, quarter or year, paid online or by transfer. */
function Renew({ catalog, onOrdered }: { catalog: Catalog; onOrdered: (number: string) => void }) {
  const sub = catalog.subscription!;
  const [cycle, setCycle] = useState<BillingCycle>('annual');
  const [offerCode, setOfferCode] = useState('');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const onlinePay = useOnlinePay();
  const body = JSON.stringify({ cycle, offerCode: offerCode.trim() || null });
  useEffect(() => {
    const t = setTimeout(() => { api<Quote>('/api/v1/billing/renew/quote', { method: 'POST', noWorkspace: true, body: JSON.parse(body) }).then((q) => { setQuote(q); setError(''); }).catch((e) => setError(e instanceof ApiError ? e.message : 'Failed')); }, 300);
    return () => clearTimeout(t);
  }, [body]);
  const mine = catalog.licences.find((l) => l.planCode === sub.planCode);
  const ended = new Date(sub.expiresAt) < new Date();
  async function renew() {
    setBusy(true); setError('');
    try {
      const o = await api<Order>('/api/v1/billing/renew', { method: 'POST', noWorkspace: true, body: JSON.parse(body) });
      if (onlinePay) await payLicenceOrder(o.id).catch(() => onOrdered(o.number)); else onOrdered(o.number);
    } catch (e) { setError(e instanceof ApiError ? e.message : 'Failed'); setBusy(false); }
  }
  return (
    <div className="card" style={{ marginBottom: 14, borderColor: ended ? 'var(--bad)' : undefined }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div>
          <h2 style={{ margin: 0 }}>Renew your licence</h2>
          <div className="small muted">{sub.plan} · {sub.licences} user(s) · {ended ? <b className="kpi-bad">ended {fmt(sub.expiresAt)}</b> : <>valid till {fmt(sub.expiresAt)}</>}. Renewing adds the time after your current end date, so nothing is lost by renewing early.</div>
        </div>
        <CyclePicker value={cycle} onChange={setCycle} saves={(c) => (mine ? cycleDiscountPct(mine, c) : 0)} />
      </div>
      {error && <div className="error mt-1">{error}</div>}
      {quote && (
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-end', marginTop: 10 }}>
          <div className="small" style={{ minWidth: 220 }}>
            <div>{quote.lines[0]?.quantity} × {quote.lines[0]?.name} = {rupees(quote.grossPaise)}</div>
            {quote.discountPaise > 0 && <div style={{ color: 'var(--ok)' }}>{quote.offer?.name} ({quote.offer?.label}): −{rupees(quote.discountPaise)}</div>}
            <div className="muted">GST {quote.gstPct}%: {rupees(quote.gstPaise)}</div>
            <div style={{ fontWeight: 700, fontSize: 16 }}>Total {rupees(quote.totalPaise)}</div>
          </div>
          <div style={{ minWidth: 220 }}>
            <OfferField value={offerCode} onChange={setOfferCode} quote={quote} />
            <button className="btn" style={{ width: '100%' }} disabled={busy || !!quote.offerError} onClick={renew}>{busy ? 'Please wait…' : onlinePay ? `Renew & pay ${rupees(quote.totalPaise)}` : 'Place renewal order'}</button>
          </div>
        </div>
      )}
      <p className="small muted" style={{ marginTop: 8, marginBottom: 0 }}>Need more users? Choose them below; the new licences are added to these.</p>
    </div>
  );
}

function History() {
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [f, setF] = useState({ status: '', cycle: '', from: '', to: '' });
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [onlinePay, setOnlinePay] = useState(false);
  const [payTo, setPayTo] = useState<PayTo | null>(null);
  useEffect(() => { api<{ onlinePay: boolean; payTo: PayTo | null }>('/api/v1/billing/details', { noWorkspace: true }).then((d) => { setOnlinePay(d.onlinePay); setPayTo(d.payTo); }).catch(() => setOnlinePay(false)); }, []);
  const pay = async (o: Order) => { setError(''); try { await payLicenceOrder(o.id); } catch (e) { setError(e instanceof ApiError ? e.message : 'Failed'); } };
  const load = useCallback(() => {
    const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
    api<Order[]>(`/api/v1/billing/orders${qs ? `?${qs}` : ''}`, { noWorkspace: true }).then(setOrders).catch((e) => setError(e.message));
  }, [f]);
  useEffect(() => { load(); }, [load]);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });

  async function cancel(o: Order) {
    if (!await askConfirm(`Cancel order ${o.number}?`)) return;
    try { await api(`/api/v1/billing/orders/${o.id}/cancel`, { method: 'POST', noWorkspace: true }); load(); } catch (e) { setError(e instanceof ApiError ? e.message : 'Failed'); }
  }

  return (
    <>
      <div className="card row" style={{ padding: 12, marginBottom: 12, gap: 8 }}>
        <select className="input" style={{ width: 'auto' }} value={f.status} onChange={set('status')} aria-label="Status">
          <option value="">All statuses</option><option value="pending">Pending payment</option><option value="paid">Paid</option><option value="cancelled">Cancelled</option>
        </select>
        <select className="input" style={{ width: 'auto' }} value={f.cycle} onChange={set('cycle')} aria-label="Billing cycle">
          <option value="">Any cycle</option>{BILLING_CYCLES.map((c) => <option key={c} value={c}>{cycleLabel(c)}</option>)}<option value="one_time">Services only</option>
        </select>
        <label className="row small" style={{ gap: 4 }}>From <input className="input" type="date" value={f.from} onChange={set('from')} /></label>
        <label className="row small" style={{ gap: 4 }}>To <input className="input" type="date" value={f.to} onChange={set('to')} /></label>
        {Object.values(f).some(Boolean) && <button className="btn sm ghost" onClick={() => setF({ status: '', cycle: '', from: '', to: '' })}>Clear</button>}
      </div>
      {error && <div className="error">{error}</div>}
      <div className="card" style={{ padding: 0 }}>
        <div className="table-wrap">
          <table className="table" style={{ minWidth: 720 }}>
            <thead><tr><th>Order</th><th>Date</th><th>Items</th><th>Cycle</th><th>Total (incl. GST)</th><th>Status</th><th /></tr></thead>
            <tbody>
              {orders?.map((o) => [
                <tr key={o.id} className="clickable" onClick={() => setOpen(open === o.id ? null : o.id)}>
                  <td><b>{o.number}</b>{o.purpose && ORDER_PURPOSE[o.purpose] && <div className="small muted">{ORDER_PURPOSE[o.purpose]}</div>}</td>
                  <td className="small">{fmt(o.createdAt)}</td>
                  <td className="small">{o.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')}</td>
                  <td className="small">{cycleLabel(o.cycle)}</td>
                  <td>{rupees(o.totalPaise)}</td>
                  <td><span className={`badge ${STATUS_BADGE[o.status]}`}>{o.status === 'pending' ? 'Pending payment' : o.status === 'paid' ? 'Paid' : 'Cancelled'}</span>
                    {o.paidAt && <div className="small muted">{fmt(o.paidAt)}</div>}</td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>{o.status === 'pending' && onlinePay && <button className="btn sm" onClick={() => pay(o)}>Pay online</button>}{o.status === 'pending' && <button className="btn sm ghost" onClick={() => cancel(o)}>Cancel</button>}{o.invoiceId && <a className="btn sm ghost" href={`/print/ubos-invoice/${o.invoiceId}`} target="_blank" rel="noreferrer">Invoice</a>}</td>
                </tr>,
                open === o.id && (
                  <tr key={`${o.id}-d`}>
                    <td colSpan={7} style={{ background: 'var(--surface-2)' }}>
                      {o.items.map((i, n) => (
                        <div key={n} className="row small" style={{ justifyContent: 'space-between', maxWidth: 520 }}>
                          <span>{i.quantity} × {i.name} @ {rupees(i.unitPaise)}</span><span>{rupees(i.amountPaise)}</span>
                        </div>
                      ))}
                      {o.discountPaise > 0 && <div className="row small" style={{ justifyContent: 'space-between', maxWidth: 520 }}><span>{o.offerCode ? `Offer ${o.offerCode}` : 'Special price'}</span><span>−{rupees(o.discountPaise)}</span></div>}
                      <div className="row small" style={{ justifyContent: 'space-between', maxWidth: 520, marginTop: 4 }}><span>Subtotal · GST</span><span>{rupees(o.subtotalPaise)} · {rupees(o.gstPaise)}</span></div>
                      {o.paymentRef && <div className="small muted">Payment reference: {o.paymentRef}{o.paidVia === 'online' ? ' (paid online)' : ''}</div>}
                      {o.status === 'pending' && <div className="small muted">{onlinePay ? 'Pay online by card, UPI or net banking, or ' : ''}Pay by bank transfer or UPI and share the reference with us; we mark it paid and the licences start straight away.</div>}
                      {o.status === 'pending' && payTo && <PayToLine p={payTo} />}
                      {o.note && <div className="small muted">Note: {o.note}</div>}
                    </td>
                  </tr>
                ),
              ])}
            </tbody>
          </table>
          {orders && !orders.length && <div className="empty">No transactions yet.</div>}
          {!orders && !error && <div className="empty">Loading…</div>}
        </div>
      </div>
    </>
  );
}

interface UsageView { month: string; usage: Record<string, number>; allowance: { users: number; storageMb: number } | null; billing: { phase: string; endsAt: string; graceEndsAt: string; daysLeft: number; status: string } | null }
const USAGE_ROWS: [string, string, (a: NonNullable<UsageView['allowance']>) => number | null][] = [
  ['active_users', 'Active users', (a) => a.users], ['storage_mb', 'Storage (MB)', (a) => a.storageMb], ['calls', 'Calls', () => null], ['call_minutes', 'Call minutes', () => null],
  ['whatsapp_out', 'WhatsApp messages sent', () => null], ['sms_out', 'SMS sent', () => null], ['email_out', 'Emails sent', () => null],
];
const PHASE: Record<string, [string, string]> = { trial: ['warn', 'Free trial'], active: ['ok', 'Active'], grace: ['warn', 'Ended, in grace days'], expired: ['bad', 'Paused'] };

/** This month's usage against what the licences include, and where the trial or subscription stands. */
function Usage() {
  const [v, setV] = useState<UsageView | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { api<UsageView>('/api/v1/billing/usage', { noWorkspace: true }).then(setV).catch((e) => setErr(e.message)); }, []);
  if (err) return <div className="error">{err}</div>;
  if (!v) return null;
  const b = v.billing;
  return (
    <div className="hr-grid">
      {b && (
        <div className="card">
          <h2>Subscription</h2>
          <div className="hr-row"><span>Status</span><span><span className={`badge ${PHASE[b.phase]?.[0]}`}>{PHASE[b.phase]?.[1]}</span></span></div>
          <div className="hr-row"><span>{b.status === 'trialing' ? 'Trial ends' : 'Valid till'}</span><span>{fmt(b.endsAt)}</span></div>
          {(b.phase === 'grace' || b.phase === 'expired') && <div className="hr-row"><span>Pauses on</span><span>{fmt(b.graceEndsAt)}</span></div>}
          {(b.phase === 'trial' || b.phase === 'grace') && <div className="hr-row"><span>Days left</span><span>{b.daysLeft}</span></div>}
          <p className="small muted">Buy licences before the end date to keep going without a break. After it ends there are a few grace days, then only Billing stays open until you renew. Nothing is deleted.</p>
        </div>
      )}
      <div className="card" style={{ padding: 0 }}>
        <div style={{ padding: '16px 18px 0' }}><h2>Usage this month</h2></div>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Item</th><th>Used</th><th>Included</th></tr></thead>
            <tbody>
              {USAGE_ROWS.map(([k, label, inc]) => {
                const cap = v.allowance ? inc(v.allowance) : null, used = v.usage[k] ?? 0;
                return <tr key={k}><td>{label}</td><td className={cap !== null && used > cap ? 'kpi-bad' : ''}>{used.toLocaleString('en-IN')}</td><td>{cap === null ? '—' : cap.toLocaleString('en-IN')}</td></tr>;
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/** Who UBOS invoices are made out to: legal name, GSTIN (if registered), state and address. */
function InvoiceDetails() {
  const [f, setF] = useState<{ billingName: string; gstin: string; billingStateCode: string; billingAddress: string } | null>(null);
  const [msg, setMsg] = useState<{ type: 'error' | 'notice'; text: string } | null>(null);
  useEffect(() => { api<{ billingName: string; gstin: string | null; billingStateCode: string | null; billingAddress: string | null }>('/api/v1/billing/details', { noWorkspace: true }).then((d) => setF({ billingName: d.billingName ?? '', gstin: d.gstin ?? '', billingStateCode: d.billingStateCode ?? '', billingAddress: d.billingAddress ?? '' })).catch((e) => setMsg({ type: 'error', text: e.message })); }, []);
  if (!f) return msg ? <div className={msg.type}>{msg.text}</div> : null;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    try { await api('/api/v1/billing/details', { method: 'PUT', noWorkspace: true, body: { ...f, gstin: f.gstin.trim() || null } }); setMsg({ type: 'notice', text: 'Saved. New invoices use these details.' }); } catch (x) { setMsg({ type: 'error', text: x instanceof ApiError ? x.message : 'Failed' }); }
  };
  return (
    <form className="card" style={{ maxWidth: 640 }} onSubmit={save}>
      <h2>Invoice details</h2>
      <p className="small muted" style={{ marginTop: -6 }}>UBOS invoices are made out to these details. With a GSTIN you can claim the GST back.</p>
      {msg && <div className={msg.type}>{msg.text}</div>}
      <div className="field"><label htmlFor="bd-n">Legal name</label><input id="bd-n" className="input" required minLength={2} maxLength={160} value={f.billingName} onChange={(e) => setF({ ...f, billingName: e.target.value })} /></div>
      <div className="grid cols-2">
        <div className="field"><label htmlFor="bd-g">GSTIN (optional)</label><input id="bd-g" className="input" maxLength={15} value={f.gstin} onChange={(e) => { const g = e.target.value.toUpperCase(); setF({ ...f, gstin: g, billingStateCode: g.length >= 2 && GST_STATES[g.slice(0, 2)] ? g.slice(0, 2) : f.billingStateCode }); }} /></div>
        <div className="field"><label htmlFor="bd-s">State</label><select id="bd-s" className="input" required value={f.billingStateCode} onChange={(e) => setF({ ...f, billingStateCode: e.target.value })}><option value="">Choose</option>{Object.entries(GST_STATES).map(([c, n]) => <option key={c} value={c}>{n}</option>)}</select></div>
      </div>
      <div className="field"><label htmlFor="bd-a">Address</label><textarea id="bd-a" className="input" required minLength={5} maxLength={500} style={{ height: 80, paddingTop: 8 }} value={f.billingAddress} onChange={(e) => setF({ ...f, billingAddress: e.target.value })} /></div>
      <button className="btn">Save</button>
    </form>
  );
}

interface PayTo { name: string | null; bank: string | null; accountNumber: string | null; ifsc: string | null; upiId: string | null }
/** UBOS's bank account / UPI ID for paying an order by transfer. */
function PayToLine({ p }: { p: PayTo }) {
  return (
    <div className="small mt-1">
      <b>Pay to:</b> {p.name}
      {p.accountNumber && <> · A/c {p.accountNumber}{p.ifsc && <> · IFSC {p.ifsc}</>}{p.bank && <> · {p.bank}</>}</>}
      {p.upiId && <> · UPI {p.upiId}</>}
    </div>
  );
}
