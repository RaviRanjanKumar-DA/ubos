'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { api, ApiError } from '@/lib/api';
import { useShell } from '@/components/AppShell';
import { askConfirm } from '@/components/Dialogs';
import { LotPicker } from '@/components/stock/LotPicker';
import { LotsInput } from '@/components/stock/LotsInput';
import { LotsTab } from '@/components/stock/LotsTab';
import { IncomingGoods } from '@/components/purchases/IncomingGoods';
import { PickWorkspace } from '@/components/PickWorkspace';
import type { LotIn, LotKind } from '@ubos/shared';
import { t } from '@/lib/i18n';
import { cleanLots, LOT_KIND_NAMES, LOTS, MOVE_NAMES, type LotPick, type LotsHere } from '@/lib/lots';
import { useApi } from '@/lib/query';

interface Loc { id: string; name: string; code: string | null; address: string | null; isDefault: boolean; isArchived: boolean }
interface At { locationId: string; onHand: number; reserved: number; available: number; low: boolean }
interface Row { id: string; name: string; code: string | null; unit: string; trackStock: boolean; reorderLevel: number | null; lotKind: LotKind; expiryWarnDays: number | null; locations: At[]; onHand: number; reserved: number; available: number; low: boolean }
interface Stock { locations: { id: string; name: string }[]; rows: Row[]; canManage: boolean }
interface Move { id: string; kind: string; qty: number; onHandAfter: number; reservedAfter: number; product: string | null; location: string | null; user: string | null; order: string | null; note: string | null; createdAt: string }
type Tab = 'stock' | 'receive' | 'count' | 'transfer' | 'products' | 'locations' | 'ledger' | 'lots';
const when = (d: string) => new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Inventory (6.11): stock per product and location, receiving, counts, transfers, reorder levels and the ledger. */
function InventoryInner() {
  const { me, version } = useShell();
  const ws = me.currentWorkspaceId;
  const params = useSearchParams();
  const [tab, setTab] = useState<Tab>('stock');
  const [low, setLow] = useState(params.get('low') === '1');
  const [q, setQ] = useState('');
  const [stock, setStock] = useState<Stock | null>(null);
  const [all, setAll] = useState<Stock | null>(null);
  const [locs, setLocs] = useState<Loc[]>([]);
  const [moves, setMoves] = useState<Move[] | null>(null);
  const [msg, setMsg] = useState<{ kind: 'notice' | 'error'; text: string } | null>(null);
  const [f, setF] = useState<Record<string, string>>({});
  const [lotsIn, setLotsIn] = useState<LotIn[]>([]);
  const [picks, setPicks] = useState<LotPick[]>([]);
  const [round, setRound] = useState(0); // a fresh set of number fields after each save
  const numbers = me.features.includes('svc.lots');
  const from = tab === 'transfer' ? f.from : tab === 'count' ? f.loc : '';
  const { data: here } = useApi<LotsHere>(ws && numbers && f.packageId && from ? `${LOTS}/at?packageId=${f.packageId}&locationId=${from}` : null, { deps: [version, round] });
  useEffect(() => { if (numbers && params.get('tab') === 'lots') setTab('lots'); }, [numbers, params]);
  const set = (k: string, v: string) => setF((x) => ({ ...x, [k]: v }));

  const load = useCallback(() => {
    if (!ws) return;
    api<Stock>(`/api/v1/inventory/stock?${new URLSearchParams({ ...(low ? { low: '1' } : {}), ...(q.trim() ? { q: q.trim() } : {}) })}`).then(setStock).catch((e) => setMsg({ kind: 'error', text: e instanceof ApiError ? e.message : 'Failed' }));
    api<Loc[]>('/api/v1/inventory/locations').then(setLocs).catch(() => setLocs([]));
  }, [ws, low, q]);
  useEffect(() => { const t = setTimeout(load, q ? 250 : 0); return () => clearTimeout(t); }, [load, q, version]);
  useEffect(() => { if (ws && tab === 'products') api<Stock>('/api/v1/inventory/stock?all=1').then(setAll).catch(() => setAll(null)); }, [ws, tab, version]);
  useEffect(() => { if (ws && tab === 'ledger') api<Move[]>('/api/v1/inventory/moves?limit=200').then(setMoves).catch(() => setMoves([])); }, [ws, tab, version]);
  if (!ws) return <><div className="page-head"><h1>Inventory</h1></div><PickWorkspace text="Stock belongs to a business line." /></>;

  const manage = !!stock?.canManage;
  const live = locs.filter((l) => !l.isArchived);
  const tracked = stock?.rows ?? [];
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setMsg(null);
    try { await fn(); setMsg({ kind: 'notice', text: ok }); setF({}); setLotsIn([]); setPicks([]); setRound((n) => n + 1); load(); } catch (e) { setMsg({ kind: 'error', text: e instanceof ApiError ? e.message : 'Failed' }); }
  };
  const csv = async () => {
    try {
      const text = await api<string>('/api/v1/inventory/stock.csv');
      const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
      const a = document.createElement('a'); a.href = url; a.download = 'stock.csv'; a.click(); URL.revokeObjectURL(url);
    } catch (e) { setMsg({ kind: 'error', text: e instanceof ApiError ? e.message : 'Failed' }); }
  };
  const kind: LotKind = (numbers && tracked.find((p) => p.id === f.packageId)?.lotKind) || 'none';
  const LocSelect = ({ k, label }: { k: string; label: string }) => <label>{label}<select className="input" value={f[k] ?? ''} onChange={(e) => set(k, e.target.value)} required><option value="">Choose…</option>{live.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>;
  const ProdSelect = ({ k = 'packageId' }: { k?: string }) => <label>Product<select className="input" value={f[k] ?? ''} onChange={(e) => set(k, e.target.value)} required><option value="">Choose…</option>{tracked.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>;
  const tabs: [Tab, string][] = [['stock', 'Stock'], ...(numbers ? [['lots', t('Batches & expiry')]] as [Tab, string][] : []), ...(manage ? [['receive', 'Receive'], ['count', 'Count'], ['transfer', 'Transfer'], ['products', 'Products'], ['locations', 'Locations']] as [Tab, string][] : []), ['ledger', 'Ledger']];

  return (
    <>
      <div className="page-head">
        <div><h1>Inventory</h1><p className="small muted page-note">Stock of counted products per location. “Held” is promised to confirmed orders; “Available” can still be sold.</p></div>
        <div className="row"><button className="btn outline" onClick={csv}>Download CSV</button></div>
      </div>
      {msg && <div className={msg.kind}>{msg.text}</div>}
      {stock && !live.length && <div className="notice">Add a stock location first{manage ? ' (Locations tab).' : '. Ask your manager.'}</div>}
      <div className="chips" style={{ marginBottom: 12 }}>{tabs.map(([k, label]) => <button key={k} type="button" className={`chip${tab === k ? ' on' : ''}`} onClick={() => { setTab(k); setMsg(null); setF({}); setLotsIn([]); setPicks([]); }}>{label}</button>)}</div>

      {tab === 'stock' && (
        <div className="card table-wrap">
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
            <label className="row small"><input type="checkbox" checked={low} onChange={(e) => setLow(e.target.checked)} /> Only low stock</label>
            <input className="input" style={{ maxWidth: 240 }} placeholder="Product or code" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          {!stock ? <p className="muted">Loading…</p> : !stock.rows.length ? <p className="small muted">{low ? 'Nothing is low.' : 'No counted products yet. Switch on “Count stock” for a product in the Products tab.'}</p> : (
            <table className="table">
              <thead><tr><th>Product</th>{stock.locations.map((l) => <th key={l.id}>{l.name}</th>)}<th>Held</th><th>Available</th><th>Reorder at</th></tr></thead>
              <tbody>{stock.rows.map((r) => (
                <tr key={r.id}>
                  <td><b>{r.name}</b>{r.code && <div className="small muted">{r.code}</div>}</td>
                  {r.locations.map((a) => <td key={a.locationId}>{a.onHand}{a.reserved > 0 && <span className="small muted"> ({a.reserved} held)</span>}</td>)}
                  <td>{r.reserved}</td>
                  <td><b>{r.available}</b> {r.low && <span className="badge bad">Low</span>}</td>
                  <td className="small">{r.reorderLevel ?? '—'}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'lots' && <LotsTab version={version} onChange={load} />}
      {tab === 'receive' && <IncomingGoods locations={live} onDone={load} />}
      {tab === 'receive' && (
        <form className="card" onSubmit={(e) => { e.preventDefault(); run(() => api('/api/v1/inventory/receive', { method: 'POST', body: { locationId: f.loc, items: [{ packageId: f.packageId, qty: Number(f.qty), lots: kind === 'none' ? [] : cleanLots(lotsIn) }], reference: f.ref || null, note: f.note || null } }), 'Stock received.'); }}>
          <h2 className="form-head">Receive stock</h2>
          <div className="grid cols-2"><LocSelect k="loc" label="Into" /><ProdSelect /><label>Quantity<input className="input" type="number" min={1} value={f.qty ?? ''} onChange={(e) => set('qty', e.target.value)} required /></label><label>Bill / GRN number<input className="input" maxLength={80} value={f.ref ?? ''} onChange={(e) => set('ref', e.target.value)} /></label></div>
          <div className="my-3"><LotsInput key={`${f.packageId}${round}`} kind={kind} qty={Number(f.qty) || 0} value={lotsIn} onChange={setLotsIn} /></div>
          <label>Note<input className="input" maxLength={500} value={f.note ?? ''} onChange={(e) => set('note', e.target.value)} /></label>
          <div className="row"><button className="btn">Receive</button></div>
        </form>
      )}

      {tab === 'count' && (
        <form className="card" onSubmit={(e) => { e.preventDefault(); run(() => api('/api/v1/inventory/adjust', { method: 'POST', body: { locationId: f.loc, packageId: f.packageId, lotId: f.lot || null, countedQty: Number(f.qty), reason: f.reason ?? '' } }), 'Count saved. The difference is in the ledger.'); }}>
          <h2 className="form-head">Stock count</h2>
          <p className="small muted">Enter what you counted. UBOS records the difference with your reason.</p>
          <div className="grid cols-2"><LocSelect k="loc" label="Location" /><ProdSelect />{kind !== 'none' && <label>{t('Which pieces')}<select className="input" value={f.lot ?? ''} onChange={(e) => set('lot', e.target.value)}><option value="">{t('Without a number ({n})', { n: here?.loose ?? 0 })}</option>{here?.lots.map((l) => <option key={l.lotId} value={l.lotId}>{l.code} ({l.qty})</option>)}</select></label>}<label>Counted quantity<input className="input" type="number" min={0} value={f.qty ?? ''} onChange={(e) => set('qty', e.target.value)} required /></label><label>Reason<input className="input" minLength={3} maxLength={500} value={f.reason ?? ''} onChange={(e) => set('reason', e.target.value)} required placeholder="Monthly count, damaged, …" /></label></div>
          <div className="row"><button className="btn">Save count</button></div>
        </form>
      )}

      {tab === 'transfer' && (
        <form className="card" onSubmit={(e) => { e.preventDefault(); run(() => api('/api/v1/inventory/transfer', { method: 'POST', body: { fromLocationId: f.from, toLocationId: f.to, packageId: f.packageId, qty: Number(f.qty), lots: picks, note: f.note || null } }), 'Stock moved.'); }}>
          <h2 className="form-head">Move stock between locations</h2>
          <div className="grid cols-2"><LocSelect k="from" label="From" /><LocSelect k="to" label="To" /><ProdSelect /><label>Quantity<input className="input" type="number" min={1} value={f.qty ?? ''} onChange={(e) => set('qty', e.target.value)} required /></label></div>
          {here && <div className="my-3"><LotPicker kind={kind} here={here} need={Number(f.qty) || 0} value={picks} onChange={setPicks} /></div>}
          <label>Note<input className="input" maxLength={500} value={f.note ?? ''} onChange={(e) => set('note', e.target.value)} /></label>
          <div className="row"><button className="btn">Move</button></div>
        </form>
      )}

      {tab === 'products' && (
        <div className="card table-wrap">
          <p className="small muted">Switch on counting for products you keep in stock. Services stay off. You get a low-stock alert when what can be sold falls to the reorder level.</p>
          {!all ? <p className="muted">Loading…</p> : (
            <table className="table">
              <thead><tr><th>Product</th><th>Count stock</th><th>Reorder at</th>{numbers && <><th>{t('Numbers')}</th><th>{t('Warn before expiry (days)')}</th></>}</tr></thead>
              <tbody>{all.rows.map((p) => (
                <tr key={p.id}>
                  <td>{p.name}</td>
                  <td><input type="checkbox" checked={p.trackStock} onChange={(e) => run(async () => { await api(`/api/v1/inventory/products/${p.id}`, { method: 'PUT', body: { trackStock: e.target.checked } }); setAll(await api<Stock>('/api/v1/inventory/stock?all=1')); }, 'Saved.')} /></td>
                  <td><input className="input" type="number" min={0} style={{ width: 100 }} defaultValue={p.reorderLevel ?? ''} disabled={!p.trackStock} onBlur={(e) => { const v = e.target.value.trim(); if (v === String(p.reorderLevel ?? '')) return; run(() => api(`/api/v1/inventory/products/${p.id}`, { method: 'PUT', body: { reorderLevel: v === '' ? null : Number(v) } }), 'Reorder level saved.'); }} /></td>
                  {numbers && <>
                    <td><select className="input" aria-label={t('Numbers')} value={p.lotKind} disabled={!p.trackStock} onChange={(e) => { const lotKind = e.target.value as LotKind; run(async () => { if (lotKind === 'none' && !(await askConfirm(t('Switch the numbers off? The stock stays, but it is no longer known which batch or serial number lies where.')))) return; await api(`/api/v1/inventory/products/${p.id}`, { method: 'PUT', body: { lotKind } }); setAll(await api<Stock>('/api/v1/inventory/stock?all=1')); }, 'Saved.'); }}>{LOT_KIND_NAMES.map(([k, n]) => <option key={k} value={k}>{t(n)}</option>)}</select></td>
                    <td><input className="input" type="number" min={1} max={365} style={{ width: 90 }} aria-label={t('Warn before expiry (days)')} placeholder="30" defaultValue={p.expiryWarnDays ?? ''} disabled={p.lotKind === 'none'} onBlur={(e) => { const v = e.target.value.trim(); if (v === String(p.expiryWarnDays ?? '')) return; run(() => api(`/api/v1/inventory/products/${p.id}`, { method: 'PUT', body: { expiryWarnDays: v === '' ? null : Number(v) } }), 'Saved.'); }} /></td>
                  </>}
                </tr>
              ))}</tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'locations' && (
        <div className="card">
          <h2 className="form-head">Locations</h2>
          <table className="table"><tbody>{locs.map((l) => (
            <tr key={l.id}>
              <td><b>{l.name}</b> {l.isDefault && <span className="badge brand">Default</span>} {l.isArchived && <span className="badge grey">Archived</span>}<div className="small muted">{[l.code, l.address].filter(Boolean).join(' · ')}</div></td>
              <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                {!l.isArchived && !l.isDefault && <button className="btn sm ghost" onClick={() => run(() => api(`/api/v1/inventory/locations/${l.id}`, { method: 'PUT', body: { isDefault: true } }), 'Default changed.')}>Make default</button>}
                <button className="btn sm ghost" onClick={() => run(() => api(`/api/v1/inventory/locations/${l.id}`, { method: 'PUT', body: { isArchived: !l.isArchived } }), l.isArchived ? 'Location back in use.' : 'Location archived.')}>{l.isArchived ? 'Restore' : 'Archive'}</button>
              </td>
            </tr>
          ))}</tbody></table>
          <form onSubmit={(e) => { e.preventDefault(); run(() => api('/api/v1/inventory/locations', { method: 'POST', body: { name: f.name ?? '', code: f.code || null, address: f.address || null } }), 'Location added.'); }}>
            <div className="grid cols-3"><label>Name<input className="input" minLength={2} maxLength={80} value={f.name ?? ''} onChange={(e) => set('name', e.target.value)} required placeholder="Main warehouse" /></label><label>Code<input className="input" maxLength={20} pattern="[A-Za-z0-9_-]*" value={f.code ?? ''} onChange={(e) => set('code', e.target.value)} /></label><label>Address<input className="input" maxLength={500} value={f.address ?? ''} onChange={(e) => set('address', e.target.value)} /></label></div>
            <div className="row"><button className="btn">Add location</button></div>
          </form>
        </div>
      )}

      {tab === 'ledger' && (
        <div className="card table-wrap">
          {!moves ? <p className="muted">Loading…</p> : !moves.length ? <p className="small muted">No stock changes yet.</p> : (
            <table className="table">
              <thead><tr><th>When</th><th>Product</th><th>Location</th><th>Change</th><th>After</th><th>By</th><th>Note</th></tr></thead>
              <tbody>{moves.map((m) => (
                <tr key={m.id}>
                  <td className="small">{when(m.createdAt)}</td><td>{m.product}</td><td className="small">{m.location}</td>
                  <td>{MOVE_NAMES[m.kind] ?? m.kind} <b>{m.qty > 0 ? `+${m.qty}` : m.qty}</b></td>
                  <td className="small">{m.onHandAfter} on hand · {m.reservedAfter} held</td>
                  <td className="small">{m.user}</td><td className="small">{[m.order, m.note].filter(Boolean).join(' · ')}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </div>
      )}
    </>
  );
}

export default function InventoryPage() {
  return <Suspense fallback={null}><InventoryInner /></Suspense>;
}
