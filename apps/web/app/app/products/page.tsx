'use client';

import { Icon } from '@/components/Icon';
import { PickWorkspace } from '@/components/PickWorkspace';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useShell } from '@/components/AppShell';
import { amountText, inr, money, toAmount, toPaise, type CurrencyInfo } from '@/lib/money';
import type { PriceList, Product, Tier } from '@/components/deals/DealsPanel';

type Tab = 'products' | 'prices' | 'bundles' | 'rules' | 'quotes';
interface Bundle { id: string; name: string; description: string | null; items: { packageId: string; qty: number }[]; discountPct: number; validFrom: string | null; validTo: string | null; isActive: boolean }
interface Rule { name: string; minAmountPaise: number | null; maxAmountPaise: number | null; packageIds: string[]; action: 'new_sale' | 'instalment' }

/** Products & packages of the business line, its price lists, payment rules and quote settings. */
export default function ProductsPage() {
  const { me, can, version } = useShell();
  const ws = me.currentWorkspaceId;
  const wsName = me.workspaces.find((w) => w.id === ws)?.name;
  const [tab, setTab] = useState<Tab>('products');
  const [products, setProducts] = useState<Product[]>([]);
  const [archived, setArchived] = useState<Product[]>([]);
  const [lists, setLists] = useState<PriceList[]>([]);
  const [bundles, setBundles] = useState<Bundle[]>([]);
  const [msg, setMsg] = useState<{ type: 'error' | 'notice'; text: string } | null>(null);
  const manage = can('crm.product.manage');

  const load = useCallback(async () => {
    if (!ws) return;
    const [p, a, l, b] = await Promise.all([
      api<Product[]>('/api/v1/products').catch(() => []),
      api<Product[]>('/api/v1/products?archived=true').catch(() => []),
      api<PriceList[]>('/api/v1/price-lists').catch(() => []),
      api<Bundle[]>('/api/v1/bundles').catch(() => []),
    ]);
    setProducts(p); setArchived(a); setLists(l); setBundles(b);
  }, [ws]);
  useEffect(() => { load(); }, [load, version]);

  const act = async (fn: () => Promise<unknown>, text: string) => {
    setMsg(null);
    try { await fn(); setMsg({ type: 'notice', text }); await load(); return true; } catch (e) { setMsg({ type: 'error', text: e instanceof ApiError ? e.message : 'Failed' }); return false; }
  };

  if (!ws) return (
    <>
      <div className="page-head"><h1>Products & prices</h1></div>
      <PickWorkspace text="Products, prices and payment rules belong to a business line." />
    </>
  );

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Products & prices</h1>
          <p className="muted small" style={{ margin: 0 }}>{wsName}: what you sell, at what price, and how incoming payments are treated.{!manage && ' You can view these; managers of this business line change them.'}</p>
        </div>
      </div>
      <div className="dash-tabs" role="tablist">
        {([['products', `Products & packages (${products.length})`], ['prices', `Price lists (${lists.length})`], ['bundles', `Bundles (${bundles.length})`], ['rules', 'Payment rules'], ['quotes', 'Quote settings']] as [Tab, string][]).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={`dash-tab ${tab === k ? 'on' : ''}`} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>
      {msg && <div className={msg.type}>{msg.text}</div>}
      {tab === 'products' && <ProductsTab products={products} archived={archived} manage={manage} act={act} />}
      {tab === 'prices' && <PriceListsTab lists={lists} products={products} manage={manage} act={act} />}
      {tab === 'bundles' && <BundlesTab bundles={bundles} products={products} manage={manage} act={act} />}
      {tab === 'rules' && <RulesTab ws={ws} products={products} act={act} />}
      {tab === 'quotes' && <QuoteSettingsTab ws={ws} act={act} />}
    </>
  );
}

type Act = (fn: () => Promise<unknown>, text: string) => Promise<boolean>;
const blank = { name: '', code: '', barcode: '', hsnSac: '', category: '', unit: 'unit', mrp: '', gstRate: '18', description: '', accessKind: 'none', validityDays: '', renewBeforeDays: '30', remindCustomer: false, tiers: [] as TierRow[], suggestIds: [] as string[] };
type TierRow = { qty: string; price: string };
const toRows = (t?: Tier[], cur = 'INR'): TierRow[] => (t ?? []).map((x) => ({ qty: String(x.minQty), price: amountText(x.pricePaise, cur) }));
const fromRows = (r: TierRow[], cur = 'INR'): Tier[] => r.filter((x) => x.qty && x.price).map((x) => ({ minQty: Number(x.qty), pricePaise: toAmount(x.price, cur) ?? 0 }));
const tierText = (t?: Tier[], cur = 'INR') => (t ?? []).map((x) => `${x.minQty}+ ${money(x.pricePaise, cur)}`).join(' · ');

/** Volume prices: from this many units, this price per unit. */
function TierRows({ rows, onChange, disabled }: { rows: TierRow[]; onChange: (r: TierRow[]) => void; disabled?: boolean }) {
  return (
    <div className="tier-rows">
      {rows.map((r, i) => (
        <div key={i} className="row" style={{ gap: 6, flexWrap: 'nowrap', marginBottom: 4 }}>
          <input className="input" type="number" min={2} placeholder="From qty" value={r.qty} disabled={disabled} aria-label="From quantity" onChange={(e) => onChange(rows.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} />
          <input className="input" type="number" min={0} step="0.01" placeholder="₹ each" value={r.price} disabled={disabled} aria-label="Price each" onChange={(e) => onChange(rows.map((x, j) => (j === i ? { ...x, price: e.target.value } : x)))} />
          <button type="button" className="btn sm ghost" disabled={disabled} aria-label="Remove tier" onClick={() => onChange(rows.filter((_, j) => j !== i))}>✕</button>
        </div>
      ))}
      {!disabled && rows.length < 10 && <button type="button" className="btn sm ghost" onClick={() => onChange([...rows, { qty: '', price: '' }])}>+ Volume price</button>}
    </div>
  );
}
type Codes = { barcode?: string | null; hsnSac?: string | null };
type AccessFields = { accessKind?: string; validityDays?: number | null; renewBeforeDays?: number; remindCustomer?: boolean };

function ProductsTab({ products, archived, manage, act }: { products: Product[]; archived: Product[]; manage: boolean; act: Act }) {
  const [form, setForm] = useState<typeof blank & { id?: string }>(blank);
  const [showArchived, setShowArchived] = useState(false);
  const edit = (p: Product) => setForm({ id: p.id, name: p.name, code: p.code ?? '', barcode: (p as Product & Codes).barcode ?? '', hsnSac: (p as Product & Codes).hsnSac ?? '', category: p.category ?? '', unit: p.unit, mrp: String(p.mrpPaise / 100), gstRate: String(p.gstRate), description: p.description ?? '', accessKind: (p as Product & AccessFields).accessKind ?? 'none', validityDays: (p as Product & AccessFields).validityDays ? String((p as Product & AccessFields).validityDays) : '', renewBeforeDays: String((p as Product & AccessFields).renewBeforeDays ?? 30), remindCustomer: (p as Product & AccessFields).remindCustomer ?? false, tiers: toRows(p.priceTiers), suggestIds: p.suggestIds ?? [] });
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    const body = { name: form.name, code: form.code || null, barcode: form.barcode.trim() || null, hsnSac: form.hsnSac.trim() || null, category: form.category || null, unit: form.unit || 'unit', mrpPaise: toPaise(form.mrp) ?? 0, gstRate: Number(form.gstRate), description: form.description || null, accessKind: form.accessKind, validityDays: form.validityDays ? Number(form.validityDays) : null, renewBeforeDays: Number(form.renewBeforeDays) || 30, remindCustomer: form.remindCustomer, priceTiers: fromRows(form.tiers), suggestIds: form.suggestIds };
    act(() => api(form.id ? `/api/v1/products/${form.id}` : '/api/v1/products', { method: form.id ? 'PATCH' : 'POST', body }), form.id ? 'Product saved.' : 'Product added.').then((ok) => ok && setForm(blank));
  };
  const rows = showArchived ? archived : products;
  return (
    <div className={manage ? 'prod-grid' : ''}>
      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0 }}>{showArchived ? 'Archived products' : 'Products & packages'}</h2>
          {archived.length > 0 && <button className="btn sm ghost" onClick={() => setShowArchived(!showArchived)}>{showArchived ? 'Show active' : `Archived (${archived.length})`}</button>}
        </div>
        {!rows.length ? <p className="small muted">{showArchived ? 'Nothing archived.' : 'No products yet. Add what this business line sells — courses, packages, audits, services.'}</p> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Product</th><th>Category</th><th style={{ textAlign: 'right' }}>MRP</th><th>GST</th><th>Sold</th><th /></tr></thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.id}>
                    <td><b>{p.name}</b>{p.code && <span className="small muted"> · {p.code}</span>}{p.description && <div className="small muted">{p.description}</div>}</td>
                    <td className="small">{p.category ?? '—'}</td>
                    <td style={{ textAlign: 'right' }}>{inr(p.mrpPaise)}<span className="small muted"> / {p.unit}</span>{!!p.priceTiers?.length && <div className="small muted">{tierText(p.priceTiers)}</div>}</td>
                    <td className="small">{p.gstRate}%</td>
                    <td className="small">{(p as Product & { soldCount?: number }).soldCount ?? 0}</td>
                    <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                      {manage && !showArchived && <button className="btn sm ghost" onClick={() => edit(p)}>Edit</button>}
                      {manage && <button className="btn sm ghost" onClick={() => act(() => api(`/api/v1/products/${p.id}`, { method: 'PATCH', body: { isArchived: !showArchived } }), showArchived ? 'Product restored.' : 'Product archived (kept for old quotes and sales).')}>{showArchived ? 'Restore' : 'Archive'}</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {manage && (
        <form className="card" onSubmit={save}>
          <h2>{form.id ? 'Edit product' : 'Add a product'}</h2>
          <div className="field"><label>Name</label><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required minLength={2} placeholder="e.g. Vastu Audit — 3 BHK" /></div>
          <div className="grid cols-2">
            <div className="field"><label>Code / SKU</label><input className="input" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} /></div>
            <div className="field"><label>Category</label><input className="input" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} list="cats" /></div>
          </div>
          <div className="grid cols-2">
            <div className="field"><label htmlFor="p-bc">Barcode</label><input id="p-bc" className="input" maxLength={40} value={form.barcode} onChange={(e) => setForm({ ...form, barcode: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} placeholder="Scan it here" /></div>
            <div className="field"><label htmlFor="p-hsn">HSN / SAC</label><input id="p-hsn" className="input" inputMode="numeric" maxLength={8} value={form.hsnSac} onChange={(e) => setForm({ ...form, hsnSac: e.target.value.replace(/\D/g, '') })} /></div>
          </div>
          <datalist id="cats">{[...new Set(products.map((p) => p.category).filter(Boolean))].map((c) => <option key={c!} value={c!} />)}</datalist>
          <div className="grid cols-3">
            <div className="field"><label>MRP (₹)</label><input className="input" type="number" min={0} step="0.01" value={form.mrp} onChange={(e) => setForm({ ...form, mrp: e.target.value })} required /></div>
            <div className="field"><label>GST %</label><select className="input" value={form.gstRate} onChange={(e) => setForm({ ...form, gstRate: e.target.value })}>{['0', '5', '12', '18', '28'].map((g) => <option key={g}>{g}</option>)}</select></div>
            <div className="field"><label>Unit</label><input className="input" value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} placeholder="unit / visit / month" /></div>
          </div>
          <div className="field"><label>Description</label><textarea className="input" style={{ height: 60, paddingTop: 8 }} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></div>
          <div className="field"><label>Volume prices on the MRP <span className="muted">(optional)</span></label><TierRows rows={form.tiers} onChange={(tiers) => setForm({ ...form, tiers })} /></div>
          {products.filter((p) => p.id !== form.id).length > 0 && (
            <div className="field"><label>Suggest on quotes with this product</label>
              <div className="chips">{products.filter((p) => p.id !== form.id).map((p) => <button type="button" key={p.id} className={`chip ${form.suggestIds.includes(p.id) ? 'on' : ''}`} onClick={() => setForm({ ...form, suggestIds: form.suggestIds.includes(p.id) ? form.suggestIds.filter((x) => x !== p.id) : [...form.suggestIds, p.id].slice(0, 10) })}>{p.name}</button>)}</div>
            </div>
          )}
          <div className="field"><label htmlFor="p-ak">Gives access to</label><select id="p-ak" className="input" value={form.accessKind} onChange={(e) => setForm({ ...form, accessKind: e.target.value })}><option value="none">Nothing (one-off sale)</option><option value="course">A course</option><option value="software">Software</option><option value="service">A service plan</option></select></div>
          {form.accessKind !== 'none' && (
            <>
              <div className="grid cols-2">
                <div className="field"><label htmlFor="p-vd">Valid for (days)</label><input id="p-vd" className="input" type="number" min={1} max={3660} placeholder="No end date" value={form.validityDays} onChange={(e) => setForm({ ...form, validityDays: e.target.value })} /></div>
                <div className="field"><label htmlFor="p-rb">Open renewal lead before end (days)</label><input id="p-rb" className="input" type="number" min={1} max={180} value={form.renewBeforeDays} onChange={(e) => setForm({ ...form, renewBeforeDays: e.target.value })} /></div>
              </div>
              <label className="row small" style={{ marginBottom: 12 }}><input type="checkbox" checked={form.remindCustomer} onChange={(e) => setForm({ ...form, remindCustomer: e.target.checked })} /> Email the customer before it ends</label>
            </>
          )}
          <div className="row end">
            {form.id && <button type="button" className="btn ghost" onClick={() => setForm(blank)}>Cancel</button>}
            <button className="btn">{form.id ? 'Save' : 'Add product'}</button>
          </div>
        </form>
      )}
    </div>
  );
}

function PriceListsTab({ lists, products, manage, act }: { lists: PriceList[]; products: Product[]; manage: boolean; act: Act }) {
  const [currencies, setCurrencies] = useState<string[]>(['INR']);
  useEffect(() => { api<CurrencyInfo>('/api/v1/currencies').then((c) => setCurrencies(c.enabled)).catch(() => undefined); }, []);
  const [edit, setEdit] = useState<{ id?: string; currency: string; name: string; isDefault: boolean; validFrom: string; validTo: string; customerGroup: string; items: Record<string, { price: string; min: string; tiers: TierRow[] }> } | null>(null);
  const [tiersFor, setTiersFor] = useState<string | null>(null);
  const open = (l?: PriceList) => setEdit(l
    ? { id: l.id, currency: l.currency ?? 'INR', name: l.name, isDefault: l.isDefault, validFrom: l.validFrom?.slice(0, 10) ?? '', validTo: l.validTo?.slice(0, 10) ?? '', customerGroup: l.customerGroup ?? '', items: Object.fromEntries(l.items.map((i) => [i.packageId, { price: amountText(i.pricePaise, l.currency ?? 'INR'), min: i.minPricePaise == null ? '' : amountText(i.minPricePaise, l.currency ?? 'INR'), tiers: toRows(i.tiers, l.currency ?? 'INR') }])) }
    : { currency: 'INR', name: '', isDefault: !lists.length, validFrom: '', validTo: '', customerGroup: '', items: {} });
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (!edit) return;
    const cur = edit.currency;
    const items = Object.entries(edit.items).filter(([, v]) => v.price !== '').map(([packageId, v]) => ({ packageId, pricePaise: toAmount(v.price, cur) ?? 0, minPricePaise: v.min === '' ? null : toAmount(v.min, cur), tiers: fromRows(v.tiers, cur) }));
    const body = { currency: cur, name: edit.name, isDefault: edit.isDefault, customerGroup: edit.customerGroup.trim() || null, validFrom: edit.validFrom ? new Date(edit.validFrom).toISOString() : null, validTo: edit.validTo ? new Date(`${edit.validTo}T23:59:00`).toISOString() : null, items };
    act(() => api(edit.id ? `/api/v1/price-lists/${edit.id}` : '/api/v1/price-lists', { method: edit.id ? 'PUT' : 'POST', body }), 'Price list saved.').then((ok) => ok && setEdit(null));
  };
  return (
    <div className="card">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div><h2 style={{ margin: 0 }}>Price lists</h2><p className="small muted" style={{ margin: '4px 0 0' }}>Quotes use the customer’s group list, else the default list (or MRP). Volume prices apply by quantity. A “lowest price” means anything below it needs a manager’s approval.</p></div>
        {manage && products.length > 0 && <button className="btn sm" onClick={() => open()}>+ New price list</button>}
      </div>
      {!lists.length && <p className="small muted">No price list yet — quotes use the MRP.</p>}
      {lists.map((l) => (
        <div key={l.id} className="run-card" style={{ marginTop: 10 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <span><b>{l.name}</b> {l.currency && l.currency !== 'INR' && <span className="badge">{l.currency}</span>} {l.isDefault && <span className="badge ok">Default</span>} {l.customerGroup && <span className="badge grey">Group: {l.customerGroup}</span>} <span className="small muted">{l.validFrom || l.validTo ? `${l.validFrom ? new Date(l.validFrom).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' }) : '…'} – ${l.validTo ? new Date(l.validTo).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' }) : '…'}` : 'Always valid'}</span></span>
            <span className="row" style={{ gap: 6 }}>
              {manage && <button className="btn sm ghost" onClick={() => open(l)}>Edit</button>}
              {manage && !l.isDefault && <button className="btn sm ghost" onClick={() => act(() => api(`/api/v1/price-lists/${l.id}`, { method: 'PUT', body: { isDefault: true } }), `${l.name} is now the default.`)}>Make default</button>}
              {manage && <button className="btn sm ghost" onClick={() => act(() => api(`/api/v1/price-lists/${l.id}`, { method: 'PUT', body: { isArchived: true } }), 'Price list archived.')}>Archive</button>}
            </span>
          </div>
          <div className="small" style={{ marginTop: 6 }}>
            {l.items.map((i) => { const p = products.find((x) => x.id === i.packageId); return p ? <span key={i.packageId} className="badge grey" style={{ marginRight: 6, marginBottom: 4 }}>{p.name}: {money(i.pricePaise, l.currency)}{i.minPricePaise != null ? ` (lowest ${money(i.minPricePaise, l.currency)})` : ''}{i.tiers?.length ? ` · ${tierText(i.tiers, l.currency)}` : ''}</span> : null; })}
            {!l.items.length && <span className="muted">No prices set — MRP applies.</span>}
          </div>
        </div>
      ))}
      {edit && (
        <div className="modal-bg" onClick={() => setEdit(null)}>
          <form className="modal" style={{ maxWidth: 680, maxHeight: '92vh', overflowY: 'auto' }} onClick={(e) => e.stopPropagation()} onSubmit={save}>
            <h2>{edit.id ? 'Edit price list' : 'New price list'}</h2>
            <div className="grid cols-3">
              <div className="field"><label>Name</label><input className="input" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} required minLength={2} placeholder="Standard / Diwali offer" /></div>
              <div className="field"><label>Valid from</label><input className="input" type="date" value={edit.validFrom} onChange={(e) => setEdit({ ...edit, validFrom: e.target.value })} /></div>
              <div className="field"><label>Valid to</label><input className="input" type="date" value={edit.validTo} onChange={(e) => setEdit({ ...edit, validTo: e.target.value })} /></div>
            </div>
            <div className="grid cols-2">
              <div className="field"><label>Customer group <span className="muted">(optional)</span></label><input className="input" list="price-groups" value={edit.customerGroup} onChange={(e) => setEdit({ ...edit, customerGroup: e.target.value })} placeholder="e.g. Dealer, Wholesale" maxLength={40} />
                <div className="small muted">Customers in this group get this list on new quotes.</div></div>
              <label className="row small" style={{ alignSelf: 'center' }}><input type="checkbox" checked={edit.isDefault} onChange={(e) => setEdit({ ...edit, isDefault: e.target.checked })} /> Default for new quotes{edit.currency !== 'INR' ? ` in ${edit.currency}` : ''}</label>
              {currencies.length > 1 && <div className="field"><label htmlFor="pl-cur">Currency</label><select id="pl-cur" className="input" value={edit.currency} onChange={(e) => setEdit({ ...edit, currency: e.target.value })}>{currencies.map((c) => <option key={c} value={c}>{c}</option>)}</select>
                <div className="small muted">{edit.currency === 'INR' ? 'Rupees, with GST.' : `Quotes from this list are in ${edit.currency}, without GST (export). Products without a price here use the MRP at the day's rate.`}</div></div>}
            </div>
            <datalist id="price-groups">{[...new Set(lists.map((x) => x.customerGroup).filter(Boolean))].map((g) => <option key={g!} value={g!} />)}</datalist>
            <table className="table quote-lines">
              <thead><tr><th>Product</th><th>MRP</th><th>Price ({edit.currency})</th><th>Lowest without approval ({edit.currency})</th><th>Volume prices</th></tr></thead>
              <tbody>
                {products.map((p) => {
                  const v = edit.items[p.id] ?? { price: '', min: '', tiers: [] };
                  const set = (patch: Partial<typeof v>) => setEdit({ ...edit, items: { ...edit.items, [p.id]: { ...v, ...patch } } });
                  return (
                    <Fragment key={p.id}>
                      <tr>
                        <td>{p.name}</td><td className="small">{inr(p.mrpPaise)}</td>
                        <td><input className="input" type="number" min={0} step="0.01" placeholder="MRP" value={v.price} onChange={(e) => set({ price: e.target.value })} aria-label={`Price of ${p.name}`} /></td>
                        <td><input className="input" type="number" min={0} step="0.01" placeholder="No limit" value={v.min} onChange={(e) => set({ min: e.target.value })} disabled={v.price === ''} aria-label={`Lowest price of ${p.name}`} /></td>
                        <td><button type="button" className="btn sm ghost" disabled={v.price === ''} onClick={() => setTiersFor(tiersFor === p.id ? null : p.id)}>{v.tiers.length ? `${v.tiers.length} set` : 'Add'}</button></td>
                      </tr>
                      {tiersFor === p.id && v.price !== '' && <tr><td colSpan={5}><TierRows rows={v.tiers} onChange={(tiers) => set({ tiers })} /></td></tr>}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
            <div className="row end" style={{ marginTop: 12 }}><button type="button" className="btn ghost" onClick={() => setEdit(null)}>Cancel</button><button className="btn">Save</button></div>
          </form>
        </div>
      )}
    </div>
  );
}

function BundlesTab({ bundles, products, manage, act }: { bundles: Bundle[]; products: Product[]; manage: boolean; act: Act }) {
  const empty = { name: '', description: '', discountPct: '10', validFrom: '', validTo: '', items: [] as { packageId: string; qty: number }[] };
  const [edit, setEdit] = useState<(typeof empty & { id?: string }) | null>(null);
  const name = (id: string) => products.find((p) => p.id === id)?.name ?? 'Archived product';
  const listValue = (items: { packageId: string; qty: number }[]) => items.reduce((s, i) => s + (products.find((p) => p.id === i.packageId)?.mrpPaise ?? 0) * i.qty, 0);
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (!edit) return;
    const body = { name: edit.name, description: edit.description || null, discountPct: Number(edit.discountPct), items: edit.items, validFrom: edit.validFrom ? new Date(edit.validFrom).toISOString() : null, validTo: edit.validTo ? new Date(`${edit.validTo}T23:59:00`).toISOString() : null };
    act(() => api(edit.id ? `/api/v1/bundles/${edit.id}` : '/api/v1/bundles', { method: edit.id ? 'PATCH' : 'POST', body }), 'Bundle saved.').then((ok) => ok && setEdit(null));
  };
  return (
    <div className="card">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div><h2 style={{ margin: 0 }}>Bundles</h2><p className="small muted" style={{ margin: '4px 0 0' }}>When a quote has every product of a bundle, its percentage comes off those products by itself. Quotes one product short suggest adding it.</p></div>
        {manage && products.length > 1 && <button className="btn sm" onClick={() => setEdit({ ...empty })}>+ New bundle</button>}
      </div>
      {!bundles.length && <p className="small muted">No bundles yet.</p>}
      {bundles.map((b) => {
        const lv = listValue(b.items);
        return (
          <div key={b.id} className="run-card" style={{ marginTop: 10 }}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span><b>{b.name}</b> <span className="badge ok">−{b.discountPct}%</span> {!b.isActive && <span className="badge grey">Off</span>} <span className="small muted">{b.validFrom || b.validTo ? `${b.validFrom ? new Date(b.validFrom).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' }) : '…'} – ${b.validTo ? new Date(b.validTo).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' }) : '…'}` : ''}</span></span>
              {manage && <span className="row" style={{ gap: 6 }}>
                <button className="btn sm ghost" onClick={() => setEdit({ id: b.id, name: b.name, description: b.description ?? '', discountPct: String(b.discountPct), validFrom: b.validFrom?.slice(0, 10) ?? '', validTo: b.validTo?.slice(0, 10) ?? '', items: b.items })}>Edit</button>
                <button className="btn sm ghost" onClick={() => act(() => api(`/api/v1/bundles/${b.id}`, { method: 'PATCH', body: { isActive: !b.isActive } }), b.isActive ? 'Bundle turned off.' : 'Bundle turned on.')}>{b.isActive ? 'Turn off' : 'Turn on'}</button>
                <button className="btn sm ghost" onClick={() => act(() => api(`/api/v1/bundles/${b.id}`, { method: 'PATCH', body: { isArchived: true } }), 'Bundle archived.')}>Archive</button>
              </span>}
            </div>
            <div className="small" style={{ marginTop: 6 }}>{b.items.map((i) => `${i.qty > 1 ? `${i.qty} × ` : ''}${name(i.packageId)}`).join(' + ')}{lv > 0 && <span className="muted"> · MRP {inr(lv)} → {inr(Math.round((lv * (100 - b.discountPct)) / 100))}</span>}</div>
            {b.description && <div className="small muted">{b.description}</div>}
          </div>
        );
      })}
      {edit && (
        <div className="modal-bg" onClick={() => setEdit(null)}>
          <form className="modal" style={{ maxWidth: 600 }} onClick={(e) => e.stopPropagation()} onSubmit={save}>
            <h2>{edit.id ? 'Edit bundle' : 'New bundle'}</h2>
            <div className="grid cols-2">
              <div className="field"><label>Name</label><input className="input" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} required minLength={2} placeholder="e.g. Audit + site visit" /></div>
              <div className="field"><label>Discount %</label><input className="input" type="number" min={0.5} max={90} step="0.5" value={edit.discountPct} onChange={(e) => setEdit({ ...edit, discountPct: e.target.value })} required /></div>
              <div className="field"><label>Valid from</label><input className="input" type="date" value={edit.validFrom} onChange={(e) => setEdit({ ...edit, validFrom: e.target.value })} /></div>
              <div className="field"><label>Valid to</label><input className="input" type="date" value={edit.validTo} onChange={(e) => setEdit({ ...edit, validTo: e.target.value })} /></div>
            </div>
            <div className="field"><label>Products in the bundle (at least two)</label>
              {edit.items.map((it, i) => (
                <div key={it.packageId} className="row" style={{ gap: 6, marginBottom: 4, flexWrap: 'nowrap' }}>
                  <span style={{ flex: 1 }}>{name(it.packageId)}</span>
                  <input className="input" style={{ width: 80 }} type="number" min={1} value={it.qty} aria-label={`Quantity of ${name(it.packageId)}`} onChange={(e) => setEdit({ ...edit, items: edit.items.map((x, j) => (j === i ? { ...x, qty: Math.max(1, Number(e.target.value) || 1) } : x)) })} />
                  <button type="button" className="btn sm ghost" aria-label="Remove" onClick={() => setEdit({ ...edit, items: edit.items.filter((_, j) => j !== i) })}>✕</button>
                </div>
              ))}
              <select className="input" value="" onChange={(e) => e.target.value && setEdit({ ...edit, items: [...edit.items, { packageId: e.target.value, qty: 1 }] })}>
                <option value="">Add a product…</option>
                {products.filter((p) => !edit.items.some((i) => i.packageId === p.id)).map((p) => <option key={p.id} value={p.id}>{p.name} · {inr(p.mrpPaise)}</option>)}
              </select>
            </div>
            <div className="field"><label>Description <span className="muted">(optional)</span></label><input className="input" value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} maxLength={500} /></div>
            <div className="row end"><button type="button" className="btn ghost" onClick={() => setEdit(null)}>Cancel</button><button className="btn" disabled={edit.items.length < 2}>Save</button></div>
          </form>
        </div>
      )}
    </div>
  );
}

function RulesTab({ ws, products, act }: { ws: string; products: Product[]; act: Act }) {
  const [rules, setRules] = useState<Rule[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    api<{ canManage: boolean; rules: Rule[] }>(`/api/v1/workspaces/${ws}/payment-rules`).then((r) => { setRules(r.rules); setCanManage(r.canManage); setDirty(false); }).catch(() => setRules([]));
  }, [ws]);
  const set = (i: number, patch: Partial<Rule>) => { setRules(rules.map((r, j) => (j === i ? { ...r, ...patch } : r))); setDirty(true); };
  const move = (i: number, d: number) => { const n = [...rules]; const [x] = n.splice(i, 1); n.splice(i + d, 0, x); setRules(n); setDirty(true); };
  return (
    <div className="card" style={{ maxWidth: 980 }}>
      <h2>Payment rules</h2>
      <p className="small muted" style={{ marginTop: -6 }}>
        When a payment comes in without a lead (payment gateway, bank statement, walk-in), the first matching rule decides what it is: a <b>new sale</b> (a won lead is created and its after-sale process starts)
        or an <b>instalment</b> of the customer’s running process. With no matching rule: instalment if a process is running, otherwise a new sale.
      </p>
      {rules.map((r, i) => (
        <div key={i} className="tpl-step">
          <div className="tpl-step-head">
            <span className="step-num">{i + 1}</span>
            <input className="input" value={r.name} onChange={(e) => set(i, { name: e.target.value })} disabled={!canManage} aria-label="Rule name" style={{ maxWidth: 320 }} />
            <select className="input" style={{ maxWidth: 170 }} value={r.action} onChange={(e) => set(i, { action: e.target.value as Rule['action'] })} disabled={!canManage} aria-label="Action">
              <option value="new_sale">→ New sale</option><option value="instalment">→ Instalment</option>
            </select>
            {canManage && <span className="row" style={{ gap: 2, marginLeft: 'auto' }}>
              <button className="btn sm ghost" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up"><Icon name="up" className="ic" /></button>
              <button className="btn sm ghost" disabled={i === rules.length - 1} onClick={() => move(i, 1)} aria-label="Move down"><Icon name="down" className="ic" /></button>
              <button className="btn sm ghost" onClick={() => { setRules(rules.filter((_, j) => j !== i)); setDirty(true); }} aria-label="Remove rule"><Icon name="close" className="ic" /></button>
            </span>}
          </div>
          <div className="grid cols-3" style={{ marginTop: 8 }}>
            <div className="field"><label>Amount at least (₹)</label><input className="input" type="number" min={0} value={r.minAmountPaise == null ? '' : r.minAmountPaise / 100} onChange={(e) => set(i, { minAmountPaise: toPaise(e.target.value) })} disabled={!canManage} placeholder="Any" /></div>
            <div className="field"><label>Amount at most (₹)</label><input className="input" type="number" min={0} value={r.maxAmountPaise == null ? '' : r.maxAmountPaise / 100} onChange={(e) => set(i, { maxAmountPaise: toPaise(e.target.value) })} disabled={!canManage} placeholder="Any" /></div>
            <div className="field"><label>Only for these products</label>
              <div className="chips">{products.map((p) => <button type="button" key={p.id} disabled={!canManage} className={`chip ${r.packageIds.includes(p.id) ? 'on' : ''}`} onClick={() => set(i, { packageIds: r.packageIds.includes(p.id) ? r.packageIds.filter((x) => x !== p.id) : [...r.packageIds, p.id] })}>{p.name}</button>)}{!products.length && <span className="small muted">Any product</span>}</div>
            </div>
          </div>
        </div>
      ))}
      {!rules.length && <p className="small muted">No rules — the default applies.</p>}
      {canManage && (
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <button className="btn sm ghost" onClick={() => { setRules([...rules, { name: `Rule ${rules.length + 1}`, minAmountPaise: null, maxAmountPaise: null, packageIds: [], action: 'new_sale' }]); setDirty(true); }}>+ Add rule</button>
          <button className="btn" disabled={!dirty} onClick={() => act(() => api(`/api/v1/workspaces/${ws}/payment-rules`, { method: 'PUT', body: { rules } }), 'Payment rules saved.').then((ok) => ok && setDirty(false))}>Save rules</button>
        </div>
      )}
      <IncomingTest products={products} act={act} />
    </div>
  );
}

/** Record a payment that arrived without a lead; the rules decide what happens. */
function IncomingTest({ products, act }: { products: Product[]; act: Act }) {
  const { can } = useShell();
  const [f, setF] = useState({ mobile: '', name: '', amount: '', packageId: '', mode: 'online', reference: '' });
  const [result, setResult] = useState<{ action: string; rule: string | null; leadId: string; fallback: boolean } | null>(null);
  if (!can('process.payment')) return null;
  return (
    <form style={{ marginTop: 18, borderTop: '1px solid var(--line)', paddingTop: 14 }} onSubmit={(e) => {
      e.preventDefault();
      act(async () => {
        const r = await api<{ action: string; rule: string | null; leadId: string; fallback: boolean }>('/api/v1/payments/incoming', { method: 'POST', body: { mobile: f.mobile, name: f.name || undefined, amountPaise: toPaise(f.amount), packageId: f.packageId || null, mode: f.mode, reference: f.reference || null } });
        setResult(r);
      }, 'Payment recorded.');
    }}>
      <h3 style={{ fontSize: 14, margin: '0 0 8px' }}>Record a payment that came in without a lead</h3>
      <div className="grid cols-3">
        <div className="field"><label>Customer mobile</label><input className="input" value={f.mobile} onChange={(e) => setF({ ...f, mobile: e.target.value })} required /></div>
        <div className="field"><label>Name (if new)</label><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
        <div className="field"><label>Amount (₹)</label><input className="input" type="number" min={1} value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} required /></div>
        <div className="field"><label>Product</label><select className="input" value={f.packageId} onChange={(e) => setF({ ...f, packageId: e.target.value })}><option value="">—</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
        <div className="field"><label>Mode</label><select className="input" value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })}>{['online', 'upi', 'bank', 'card', 'cash', 'cheque'].map((m) => <option key={m}>{m}</option>)}</select></div>
        <div className="field"><label>Reference</label><input className="input" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></div>
      </div>
      <div className="row end"><button className="btn outline">Record payment</button></div>
      {result && <div className="notice">{result.action === 'new_sale' ? 'New sale' : 'Instalment'}{result.rule ? ` (rule: ${result.rule})` : ' (default)'}{result.fallback ? ' — nothing was running, so it became a new sale' : ''}. <a href={`/app/leads/${result.leadId}?tab=process`}>Open the lead →</a></div>}
    </form>
  );
}

function QuoteSettingsTab({ ws, act }: { ws: string; act: Act }) {
  const [s, setS] = useState<{ quoteMaxDiscountPct: number; quoteTerms: string | null; canManage: boolean } | null>(null);
  useEffect(() => { api<{ quoteMaxDiscountPct: number; quoteTerms: string | null; canManage: boolean }>(`/api/v1/workspaces/${ws}/quote-settings`).then(setS).catch(() => setS(null)); }, [ws]);
  if (!s) return null;
  return (
    <form className="card" style={{ maxWidth: 720 }} onSubmit={(e) => { e.preventDefault(); act(() => api(`/api/v1/workspaces/${ws}/quote-settings`, { method: 'PUT', body: { quoteMaxDiscountPct: s.quoteMaxDiscountPct, quoteTerms: s.quoteTerms || null } }), 'Quote settings saved.'); }}>
      <h2>Quote settings</h2>
      <div className="field" style={{ maxWidth: 280 }}><label>Discount allowed without approval (%)</label>
        <input className="input" type="number" min={0} max={100} value={s.quoteMaxDiscountPct} onChange={(e) => setS({ ...s, quoteMaxDiscountPct: Number(e.target.value) })} disabled={!s.canManage} />
        <div className="small muted">This is the salesperson’s own discount, on top of volume and bundle prices (those never need approval). A role can have its own limit under Roles; approvers can approve up to their role’s limit.</div>
      </div>
      <div className="field"><label>Default terms printed on quotes</label>
        <textarea className="input" style={{ height: 110, paddingTop: 8 }} value={s.quoteTerms ?? ''} onChange={(e) => setS({ ...s, quoteTerms: e.target.value })} disabled={!s.canManage} placeholder="e.g. 50% advance to start; balance before delivery. Prices exclude GST." />
      </div>
      {s.canManage && <div className="row end"><button className="btn">Save</button></div>}
    </form>
  );
}
