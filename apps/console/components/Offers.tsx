'use client';

import { useCallback, useEffect, useState } from 'react';
import { ApiError, platformApi, rupees } from '@ubos/ui/api';
import { Message } from '@ubos/ui/kit';
import { BILLING_CYCLE, BILLING_CYCLES, MAX_OFFER_PCT, cycleLabel, offerLabel } from '@ubos/shared';
import { webPath } from '../lib/paths';
import { useCan } from './Access';

interface Offer {
  id: string; code: string; name: string; kind: 'percent' | 'amount'; value: number; productCodes: string[]; cycles: string[];
  tenantId: string | null; tenantName: string | null; autoApply: boolean; minUsers: number | null; validUntil: string | null;
  maxUses: number | null; usedCount: number; isActive: boolean; note: string | null; createdAt: string;
}
interface Product { code: string; name: string; kind: string; isActive: boolean }
type Msg = { kind: 'error' | 'notice'; text: string } | null;
const errText = (x: unknown) => {
  const fe = x instanceof ApiError ? (x.details as { fieldErrors?: Record<string, string[]> } | undefined)?.fieldErrors : undefined;
  return fe ? Object.values(fe).map((v) => v[0]).join(' · ') : x instanceof ApiError ? x.message : 'Failed';
};
const istDay = (d: string | null) => (d ? new Date(new Date(d).getTime() + 330 * 60_000).toISOString().slice(0, 10) : '');
const fmtDay = (d: string | null) => (d ? new Date(d).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' }) : '');

interface Form { code: string; name: string; kind: 'percent' | 'amount'; value: string; productCodes: string[]; cycles: string[]; tenantId: string; autoApply: boolean; minUsers: string; validUntil: string; maxUses: string; isActive: boolean; note: string }
const blank = (tenantId = ''): Form => ({ code: '', name: '', kind: 'percent', value: '', productCodes: [], cycles: [], tenantId, autoApply: !!tenantId, minUsers: '', validUntil: '', maxUses: '', isActive: true, note: '' });
const toForm = (o: Offer): Form => ({
  code: o.code, name: o.name, kind: o.kind, value: String(o.kind === 'amount' ? o.value / 100 : o.value), productCodes: o.productCodes, cycles: o.cycles, tenantId: o.tenantId ?? '',
  autoApply: o.autoApply, minUsers: o.minUsers ? String(o.minUsers) : '', validUntil: istDay(o.validUntil), maxUses: o.maxUses ? String(o.maxUses) : '', isActive: o.isActive, note: o.note ?? '',
});

/**
 * Offers tab: discount codes for the website and Billing, and special prices for one organization (applied to its orders on
 * their own, so a customer who is about to leave can be kept with a better price). Discounts come off licences, before GST.
 */
export function Offers({ tenants }: { tenants: { id: string; name: string; isInternal: boolean }[] }) {
  const canEdit = useCan('offers.manage');
  const [offers, setOffers] = useState<Offer[] | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [editing, setEditing] = useState<{ id: string | null; f: Form } | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const load = useCallback(() => platformApi<Offer[]>('/platform/v1/offers').then(setOffers).catch((e) => setMsg({ kind: 'error', text: errText(e) })), []);
  useEffect(() => { load(); platformApi<Product[]>('/platform/v1/products').then((p) => setProducts(p.filter((x) => x.kind === 'licence'))).catch(() => {}); }, [load]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    const f = editing.f;
    const value = Number(f.value);
    const body = {
      code: f.code, name: f.name, kind: f.kind, value: f.kind === 'amount' ? Math.round(value * 100) : Math.round(value), productCodes: f.productCodes, cycles: f.cycles,
      tenantId: f.tenantId || null, autoApply: !!f.tenantId && f.autoApply, minUsers: f.minUsers ? Number(f.minUsers) : null, validUntil: f.validUntil || null,
      maxUses: f.maxUses ? Number(f.maxUses) : null, isActive: f.isActive, note: f.note.trim() || null,
    };
    setMsg(null);
    try {
      await platformApi(editing.id ? `/platform/v1/offers/${editing.id}` : '/platform/v1/offers', { method: editing.id ? 'PUT' : 'POST', body });
      setEditing(null); setMsg({ kind: 'notice', text: 'Offer saved.' }); load();
    } catch (x) { setMsg({ kind: 'error', text: errText(x) }); }
  };
  const toggle = async (o: Offer) => {
    const f = toForm(o);
    try {
      await platformApi(`/platform/v1/offers/${o.id}`, { method: 'PUT', body: { ...f, value: o.value, tenantId: o.tenantId, minUsers: o.minUsers, maxUses: o.maxUses, validUntil: f.validUntil || null, note: o.note, isActive: !o.isActive } });
      load();
    } catch (x) { setMsg({ kind: 'error', text: errText(x) }); }
  };
  const status = (o: Offer) => !o.isActive ? <span className="badge grey">Off</span>
    : o.validUntil && new Date(o.validUntil) < new Date() ? <span className="badge grey">Ended</span>
    : o.maxUses !== null && o.usedCount >= o.maxUses ? <span className="badge grey">Used up</span>
    : <span className="badge ok"><span className="dot" />Live</span>;
  const shareLink = (o: Offer) => { const p = webPath(`/buy?offer=${encodeURIComponent(o.code)}`); return p.startsWith('/') ? `${window.location.origin}${p}` : p; };

  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
        <p className="small muted" style={{ margin: 0, maxWidth: 640 }}>
          A <b>code</b> works for anyone who types it on the website or in Billing. A <b>special price for one organization</b> applies to that customer's next orders and renewals on its own; nobody else can use it.
        </p>
        {canEdit && <button className="btn" onClick={() => setEditing({ id: null, f: blank() })}>New offer</button>}
      </div>
      <Message kind={msg?.kind}>{msg?.text}</Message>
      {editing && <OfferForm editing={editing} setEditing={setEditing} products={products} tenants={tenants} onSubmit={save} />}
      <div className="card" style={{ padding: 0 }}>
        <div className="table-wrap">
          <table className="table" style={{ minWidth: 760 }}>
            <thead><tr><th>Code</th><th>Offer</th><th>For</th><th>Used</th><th>Ends</th><th>Status</th><th /></tr></thead>
            <tbody>
              {offers?.map((o) => (
                <tr key={o.id}>
                  <td><b>{o.code}</b></td>
                  <td>{o.name}<div className="small muted">{offerLabel(o)}{o.cycles.length && o.cycles.length < BILLING_CYCLES.length ? ` · ${o.cycles.map(cycleLabel).join(' and ')} only` : ''}{o.minUsers ? ` · ${o.minUsers}+ users` : ''}{o.productCodes.length ? ` · ${o.productCodes.length} plan(s)` : ''}</div>{o.note && <div className="small muted">Note: {o.note}</div>}</td>
                  <td className="small">{o.tenantId ? <>{o.tenantName ?? 'Organization'}{o.autoApply && <div className="muted">Applies on its own</div>}</> : 'Anyone with the code'}</td>
                  <td className="small">{o.usedCount}{o.maxUses ? ` / ${o.maxUses}` : ''}</td>
                  <td className="small">{fmtDay(o.validUntil) || '—'}</td>
                  <td>{status(o)}</td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    {!o.tenantId && <button className="btn sm ghost" title="Copy a website link with this code filled in" onClick={() => navigator.clipboard?.writeText(shareLink(o)).then(() => setMsg({ kind: 'notice', text: 'Offer link copied. Send it to the customer.' }))}>Copy link</button>}
                    {canEdit && <button className="btn sm ghost" onClick={() => setEditing({ id: o.id, f: toForm(o) })}>Edit</button>}
                    {canEdit && <button className="btn sm ghost" onClick={() => toggle(o)}>{o.isActive ? 'Turn off' : 'Turn on'}</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {offers && !offers.length && <div className="empty">No offers yet. Create one to give a special price.</div>}
        </div>
      </div>
    </>
  );
}

function OfferForm({ editing, setEditing, products, tenants, onSubmit }: {
  editing: { id: string | null; f: Form }; setEditing: (e: { id: string | null; f: Form } | null) => void; products: Product[];
  tenants: { id: string; name: string; isInternal: boolean }[]; onSubmit: (e: React.FormEvent) => void;
}) {
  const f = editing.f;
  const set = (patch: Partial<Form>) => setEditing({ ...editing, f: { ...f, ...patch } });
  const toggleIn = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const preview = Number(f.value) > 0 ? (f.kind === 'percent' ? `${Math.min(Number(f.value), MAX_OFFER_PCT)}% off licences` : `${rupees(Math.round(Number(f.value) * 100))} off each order`) : '';
  return (
    <form className="card" style={{ maxWidth: 760, marginBottom: 16 }} onSubmit={onSubmit}>
      <h2>{editing.id ? 'Edit offer' : 'New offer'}</h2>
      <div className="grid gap-x-3 md:grid-cols-2">
        <div className="field"><label htmlFor="of-c">Code</label><input id="of-c" className="input" required maxLength={30} placeholder="DIWALI20" value={f.code} onChange={(e) => set({ code: e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '') })} /></div>
        <div className="field"><label htmlFor="of-n">Name the customer sees</label><input id="of-n" className="input" required minLength={2} maxLength={80} placeholder="Diwali offer" value={f.name} onChange={(e) => set({ name: e.target.value })} /></div>
        <div className="field"><label htmlFor="of-k">Discount</label>
          <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
            <select id="of-k" className="input" style={{ width: 'auto' }} value={f.kind} onChange={(e) => set({ kind: e.target.value as Form['kind'] })}><option value="percent">% off</option><option value="amount">₹ off</option></select>
            <input className="input" required type="number" min={f.kind === 'amount' ? 1 : 1} max={f.kind === 'percent' ? MAX_OFFER_PCT : undefined} step={f.kind === 'amount' ? '0.01' : '1'} aria-label="Discount value" value={f.value} onChange={(e) => set({ value: e.target.value })} />
          </div>
          <span className="small muted">{preview || `Up to ${MAX_OFFER_PCT}%. Comes off licences, before GST; services are not discounted.`}</span>
        </div>
        <div className="field"><label htmlFor="of-t">Who can use it</label>
          <select id="of-t" className="input" value={f.tenantId} onChange={(e) => set({ tenantId: e.target.value, autoApply: !!e.target.value })}>
            <option value="">Anyone with the code</option>
            {tenants.filter((t) => !t.isInternal).map((t) => <option key={t.id} value={t.id}>Only {t.name}</option>)}
          </select>
          {f.tenantId && <label className="row small" style={{ gap: 6, marginTop: 4 }}><input type="checkbox" checked={f.autoApply} onChange={(e) => set({ autoApply: e.target.checked })} /> Apply on its own (no code to type)</label>}
        </div>
        <div className="field"><label>Plans</label>
          <div className="row small" style={{ gap: 10 }}>{products.map((p) => <label key={p.code} className="row" style={{ gap: 4 }}><input type="checkbox" checked={f.productCodes.includes(p.code)} onChange={() => set({ productCodes: toggleIn(f.productCodes, p.code) })} />{p.name}</label>)}</div>
          <span className="small muted">None ticked = every plan.</span>
        </div>
        <div className="field"><label>Billing period</label>
          <div className="row small" style={{ gap: 10 }}>{BILLING_CYCLES.map((c) => <label key={c} className="row" style={{ gap: 4 }}><input type="checkbox" checked={f.cycles.includes(c)} onChange={() => set({ cycles: toggleIn(f.cycles, c) })} />{BILLING_CYCLE[c].label}</label>)}</div>
          <span className="small muted">None ticked = every period.</span>
        </div>
        <div className="field"><label htmlFor="of-u">Minimum users (optional)</label><input id="of-u" className="input" type="number" min={1} value={f.minUsers} onChange={(e) => set({ minUsers: e.target.value })} /></div>
        <div className="field"><label htmlFor="of-v">Last day (optional)</label><input id="of-v" className="input" type="date" value={f.validUntil} onChange={(e) => set({ validUntil: e.target.value })} /></div>
        <div className="field"><label htmlFor="of-m">How many paid orders in all (optional)</label><input id="of-m" className="input" type="number" min={1} value={f.maxUses} onChange={(e) => set({ maxUses: e.target.value })} /></div>
        <div className="field"><label htmlFor="of-o">Your note (only you see it)</label><input id="of-o" className="input" maxLength={500} placeholder="Promised on call, 17 Dec" value={f.note} onChange={(e) => set({ note: e.target.value })} /></div>
      </div>
      <div className="row" style={{ gap: 8 }}>
        <button className="btn">Save offer</button>
        <button type="button" className="btn ghost" onClick={() => setEditing(null)}>Cancel</button>
      </div>
    </form>
  );
}
