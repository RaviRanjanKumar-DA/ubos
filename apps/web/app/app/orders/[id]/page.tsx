'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { ORDER_STATUS_LABELS, type LotKind, type OrderStatus } from '@ubos/shared';
import { useShell } from '@/components/AppShell';
import { BookForm } from '@/components/courier/BookForm';
import { ParcelActions } from '@/components/courier/ParcelActions';
import { ParcelState } from '@/components/courier/ParcelState';
import { LotPicker } from '@/components/stock/LotPicker';
import { api, ApiError } from '@/lib/api';
import { SHIPMENTS, type Parcel } from '@/lib/courier';
import { t } from '@/lib/i18n';
import type { LotPick, LotsHere } from '@/lib/lots';
import { money } from '@/lib/money';
import { DISPATCH_TONE, ORDER_TONE } from '@/lib/orders';

interface Item { id: string; name: string; qty: number; pricePaise: number; gstRate: number; trackStock: boolean; reservedQty: number; dispatchedQty: number; packageId: string | null }
interface Dispatch { id: string; number: string; status: 'shipped' | 'delivered' | 'returned'; carrier: string | null; trackingNo: string | null; trackingUrl: string | null; items: { itemId: string; qty: number }[]; note: string | null; shippedAt: string; deliveredAt: string | null }
interface Order {
  id: string; number: string; status: OrderStatus; workspaceId: string; leadId: string; currency: string; subtotalPaise: number; taxPaise: number; totalPaise: number; shipTo: string | null; expectedAt: string | null; notes: string | null; locationId: string | null; cancelReason: string | null; createdAt: string;
  lots: { dispatchId: string; packageId: string; code: string; qty: number }[];
  items: Item[]; dispatches: Dispatch[]; customer?: { name: string; code: string }; location: { id: string; name: string } | null; invoice: { id: string; number: string | null; status: string } | null; quote: { id: string; number: string } | null;
  can: { manage: boolean; dispatch: boolean; invoice: boolean };
  /** It came from the online store (8.33). */ storeOrderId: string | null;
}
interface Loc { id: string; name: string; isArchived: boolean }
const when = (d: string | null) => (d ? new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');

/** One sales order: confirm (holds stock), dispatch in parts with tracking, delivered / returned, cancel, invoice. */
export default function OrderPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [o, setO] = useState<Order | null>(null);
  const [locs, setLocs] = useState<Loc[]>([]);
  const [msg, setMsg] = useState<{ kind: 'notice' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [send, setSend] = useState<Record<string, string> | null>(null);
  const [ship, setShip] = useState({ carrier: '', trackingNo: '', trackingUrl: '', note: '' });
  const [choice, setChoice] = useState<(LotsHere & { packageId: string; lotKind: LotKind })[]>([]);
  const [picks, setPicks] = useState<Record<string, LotPick[]>>({});
  const [parcels, setParcels] = useState<Parcel[]>([]);
  const [booking, setBooking] = useState('');
  const courier = useShell().me.features.includes('svc.courier');
  const load = useCallback(() => {
    if (courier) api<Parcel[]>(`${SHIPMENTS}/order/${id}`).then(setParcels).catch(() => setParcels([]));
    api<Order>(`/api/v1/orders/${id}`).then((r) => { setO(r); api<Loc[]>('/api/v1/inventory/locations', { workspace: r.workspaceId }).then(setLocs).catch(() => setLocs([])); })
      .catch((e) => setMsg({ kind: 'error', text: e instanceof ApiError ? e.message : 'Failed' }));
  }, [id, courier]);
  useEffect(() => { load(); }, [load]);
  const live = (d: Dispatch) => parcels.find((x) => x.dispatchId === d.id && x.status !== 'cancelled');
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true); setMsg(null);
    try { await fn(); setMsg({ kind: 'notice', text: ok }); load(); } catch (e) { setMsg({ kind: 'error', text: e instanceof ApiError ? e.message : 'Failed' }); } finally { setBusy(false); }
  };
  const call = (path: string, body?: unknown, method = 'POST') => api(path, { method, body, workspace: o?.workspaceId });
  if (!o) return <>{msg ? <div className="error">{msg.text}</div> : <p className="muted">Loading…</p>}</>;
  const open = ['confirmed', 'partially_dispatched'].includes(o.status);
  const left = (i: Item) => i.qty - i.dispatchedQty;
  const reason = (q: string) => { const r = window.prompt(q); return r && r.trim().length >= 3 ? r.trim() : null; };

  return (
    <>
      <div className="page-head">
        <div>
          <div className="row" style={{ alignItems: 'center' }}><h1>{o.number}</h1><span className={`badge ${ORDER_TONE[o.status] ?? 'grey'}`}>{ORDER_STATUS_LABELS[o.status] ?? o.status}</span></div>
          <p className="small muted page-note">
            <Link href={`/app/leads/${o.leadId}`}>{o.customer?.name ?? 'Lead'}</Link>
            {o.storeOrderId && <> · <Link href={`/app/store?order=${o.storeOrderId}`}>{t('Order in the online store')}</Link></>}
            {o.quote && <> · from quote {o.quote.number}</>}
            {o.invoice && <> · invoice <Link href={`/app/invoices/${o.invoice.id}`}>{o.invoice.number ?? 'draft'}</Link></>}
            {' · '}made {when(o.createdAt)}
          </p>
        </div>
        <div className="row">
          {o.can.manage && o.status === 'draft' && <button className="btn" disabled={busy} onClick={() => act(() => call(`/api/v1/orders/${o.id}/confirm`), 'Confirmed. Stock is held for this order.')}>Confirm order</button>}
          {o.can.manage && o.can.invoice && !o.storeOrderId && !o.invoice && o.status !== 'draft' && o.status !== 'cancelled' && <button className="btn outline" disabled={busy} onClick={() => act(async () => { const inv = await call(`/api/v1/orders/${o.id}/invoice`) as { id: string }; router.push(`/app/invoices/${inv.id}`); }, 'Draft invoice made.')}>Make invoice</button>}
          {o.can.manage && !o.storeOrderId && ['draft', 'confirmed'].includes(o.status) && <button className="btn ghost" disabled={busy} onClick={() => { const r = reason('Why is this order cancelled? (at least 3 letters)'); if (r) act(() => call(`/api/v1/orders/${o.id}/cancel`, { reason: r }), 'Order cancelled. Held stock is free again.'); }}>Cancel order</button>}
        </div>
      </div>
      {msg && <div className={msg.kind}>{msg.text}</div>}
      {o.status === 'cancelled' && <div className="notice">Cancelled: {o.cancelReason}</div>}

      <div className="card">
        <h2 className="form-head">Items</h2>
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Item</th><th>Qty</th><th>Sent</th><th>Held</th><th style={{ textAlign: 'right' }}>Price</th><th style={{ textAlign: 'right' }}>Amount</th></tr></thead>
          <tbody>{o.items.map((i) => (
            <tr key={i.id}><td>{i.name}{!i.trackStock && o.status !== 'draft' && <div className="small muted">stock not counted</div>}</td><td>{i.qty}</td><td>{i.dispatchedQty}</td><td>{i.trackStock ? i.reservedQty : '—'}</td><td style={{ textAlign: 'right' }}>{money(i.pricePaise, o.currency)}<div className="small muted">GST {i.gstRate}%</div></td><td style={{ textAlign: 'right' }}>{money(i.qty * i.pricePaise, o.currency)}</td></tr>
          ))}</tbody>
          <tfoot><tr><td colSpan={5} style={{ textAlign: 'right' }}>Subtotal<br />Tax<br /><b>Total</b></td><td style={{ textAlign: 'right' }}>{money(o.subtotalPaise, o.currency)}<br />{money(o.taxPaise, o.currency)}<br /><b>{money(o.totalPaise, o.currency)}</b></td></tr></tfoot>
        </table></div>
        <div className="row small" style={{ gap: 16, flexWrap: 'wrap' }}>
          <label>Sent from{' '}
            {o.can.manage && o.status === 'draft'
              ? <select className="input" value={o.locationId ?? ''} onChange={(e) => act(() => call(`/api/v1/orders/${o.id}`, { locationId: e.target.value || null }, 'PUT'), 'Location saved.')}>
                  <option value="">Choose…</option>{locs.filter((l) => !l.isArchived).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
              : <b>{o.location?.name ?? '—'}</b>}
          </label>
          {o.shipTo && <span>Ship to: <b>{o.shipTo}</b></span>}
          {o.expectedAt && <span>Expected: <b>{when(o.expectedAt)}</b></span>}
        </div>
        {o.notes && <p className="small muted" style={{ whiteSpace: 'pre-wrap' }}>{o.notes}</p>}
      </div>

      {o.can.dispatch && open && (
        <div className="card">
          <h2 className="form-head">Dispatch</h2>
          {!send ? <button className="btn" onClick={() => { setSend(Object.fromEntries(o.items.filter((i) => left(i) > 0).map((i) => [i.id, String(left(i))]))); setPicks({}); api<typeof choice>(`/api/v1/orders/${o.id}/lots`, { workspace: o.workspaceId }).then(setChoice).catch(() => setChoice([])); }}>Send items…</button> : (
            <form onSubmit={(e) => { e.preventDefault(); act(async () => { await call(`/api/v1/orders/${o.id}/dispatches`, { items: Object.entries(send).map(([itemId, q]) => ({ itemId, qty: Number(q) || 0, lots: Number(q) ? picks[itemId] ?? [] : [] })), carrier: ship.carrier || null, trackingNo: ship.trackingNo || null, trackingUrl: ship.trackingUrl || null, note: ship.note || null }); setSend(null); setShip({ carrier: '', trackingNo: '', trackingUrl: '', note: '' }); }, 'Dispatched.'); }}>
              <table className="table"><tbody>{o.items.filter((i) => left(i) > 0).map((i) => (
                <tr key={i.id}><td>{i.name}{choice.filter((c) => c.packageId === i.packageId).map((c) => <LotPicker key={c.packageId} kind={c.lotKind} here={c} need={Number(send[i.id]) || 0} value={picks[i.id] ?? []} onChange={(v) => setPicks({ ...picks, [i.id]: v })} />)}</td><td className="small muted">{left(i)} left</td><td><input className="input" type="number" min={0} max={left(i)} value={send[i.id] ?? '0'} onChange={(e) => setSend({ ...send, [i.id]: e.target.value })} style={{ width: 90 }} /></td></tr>
              ))}</tbody></table>
              <div className="grid cols-2">
                <label>Carrier<input className="input" maxLength={80} value={ship.carrier} onChange={(e) => setShip({ ...ship, carrier: e.target.value })} placeholder="Delhivery, Blue Dart, own van…" /></label>
                <label>Tracking number<input className="input" maxLength={80} value={ship.trackingNo} onChange={(e) => setShip({ ...ship, trackingNo: e.target.value })} /></label>
                <label>Tracking link (https)<input className="input" maxLength={500} value={ship.trackingUrl} onChange={(e) => setShip({ ...ship, trackingUrl: e.target.value })} placeholder="https://" /></label>
                <label>Note<input className="input" maxLength={1000} value={ship.note} onChange={(e) => setShip({ ...ship, note: e.target.value })} /></label>
              </div>
              <div className="row"><button className="btn" disabled={busy}>Dispatch</button><button type="button" className="btn ghost" onClick={() => setSend(null)}>Close</button></div>
            </form>
          )}
        </div>
      )}

      {booking && <BookForm key={booking} dispatchId={booking} onDone={(text) => { setBooking(''); if (text) setMsg({ kind: 'notice', text }); load(); }} />}

      {o.dispatches.length > 0 && (
        <div className="card">
          <h2 className="form-head">Dispatches</h2>
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Dispatch</th><th>Items</th><th>Carrier</th><th>Status</th><th /></tr></thead>
            <tbody>{o.dispatches.map((d) => (
              <tr key={d.id}>
                <td><b>{d.number}</b><div className="small muted">{when(d.shippedAt)}</div></td>
                <td className="small">{d.items.map((t) => `${o.items.find((i) => i.id === t.itemId)?.name ?? 'Item'} × ${t.qty}`).join(', ')}{o.lots.some((l) => l.dispatchId === d.id) && <div className="muted">{t('Numbers')}: {o.lots.filter((l) => l.dispatchId === d.id).map((l) => (l.qty > 1 ? `${l.code} × ${l.qty}` : l.code)).join(', ')}</div>}</td>
                <td className="small">{d.carrier ?? '—'}{d.trackingNo && <div>{d.trackingNo}</div>}{d.trackingUrl && <a href={d.trackingUrl} target="_blank" rel="noopener noreferrer nofollow">Track</a>}{live(d) && <div className="mt-1"><ParcelState p={live(d)!} /></div>}</td>
                <td><span className={`badge ${DISPATCH_TONE[d.status] ?? 'grey'}`}>{d.status === 'shipped' ? 'On the way' : d.status === 'delivered' ? 'Delivered' : 'Returned'}</span>{d.deliveredAt && <div className="small muted">{when(d.deliveredAt)}</div>}{d.note && <div className="small muted" style={{ whiteSpace: 'pre-wrap' }}>{d.note}</div>}</td>
                <td style={{ textAlign: 'right' }}>
                  {courier && o.can.dispatch && d.status === 'shipped' && (!live(d) || live(d)!.status === 'new') && <button className="btn sm" disabled={busy} onClick={() => setBooking(d.id)}>{t('Book courier')}</button>}
                  {live(d) && <ParcelActions p={live(d)!} canSend={o.can.dispatch} onDone={(m) => { setMsg(m); load(); }} />}
                  {o.can.dispatch && d.status === 'shipped' && <button className="btn sm outline" disabled={busy} onClick={() => act(() => call(`/api/v1/dispatches/${d.id}/delivered`), 'Marked delivered.')}>Delivered</button>}
                  {o.can.dispatch && d.status !== 'returned' && <button className="btn sm ghost" disabled={busy} onClick={() => { const r = reason('Why did it come back? (at least 3 letters)'); if (r) act(() => call(`/api/v1/dispatches/${d.id}/returned`, { reason: r }), 'Marked returned. The goods are back in stock, held for this order.'); }}>Returned</button>}
                </td>
              </tr>
            ))}</tbody>
          </table></div>
        </div>
      )}
    </>
  );
}
