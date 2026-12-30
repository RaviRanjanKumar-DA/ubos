'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { RETURN_REASONS, STORE_STATES, type ReturnReason, type StoreState } from '@ubos/shared';
import { useCart } from '@/lib/cart';
import { priceInr } from '@/lib/money';
import { shopDay, shopSay, type ShopOrder, type ShopPlace } from '@/lib/shop';
import { orderPost, readOrder, ShopError } from '@/lib/shop-api';
import { FIELD, Labelled, Main, MAIN, Note, Plain, PLAIN_BTN, Wrong } from './bits';
import { ShopSum } from './ShopSum';

const HEAD: Record<StoreState, string> = { unpaid: 'It is not paid yet. We keep the goods for you for 30 minutes.', left: 'This order was not paid, and nothing was taken.', new: 'Thank you! We have your order.', part: 'A part of it is on its way.', sent: 'It is on its way.', delivered: 'It has arrived.', cancelled: 'This order is cancelled.' };
const LOOKS = 10; // how often it looks again after the buyer comes back from paying

/** One order, opened with the private link: pay, follow, cancel, send back. */
export function OrderPage({ place, token, closed = false }: { place: ShopPlace; token: string; /** The shop itself is closed. */ closed?: boolean }) {
  const t = shopSay(place.language), day = (d: string) => shopDay(d, place.language), cart = useCart(place);
  const [o, setO] = useState<ShopOrder | null>(null), [gone, setGone] = useState(false), [wrong, setWrong] = useState(''), [busy, setBusy] = useState(false), [sure, setSure] = useState(false), [back, setBack] = useState(false), [looks, setLooks] = useState(0);
  const cameBack = useRef(false);
  const load = useCallback(() => readOrder<ShopOrder>(place, token).then(setO).catch((e) => (e instanceof ShopError ? setGone(true) : setWrong(shopSay(place.language)('Something went wrong. Please try again.')))), [place, token]);
  useEffect(() => { cameBack.current = /razorpay_/.test(window.location.search); if (cameBack.current) window.history.replaceState(null, '', window.location.pathname); void load(); }, [load]);
  const checking = cameBack.current && o?.state === 'unpaid' && looks < LOOKS;
  useEffect(() => { if (!checking) return; const w = setTimeout(() => { setLooks(looks + 1); void load(); }, 3000); return () => clearTimeout(w); }, [checking, looks, load]);
  const act = async (what: 'cancel' | 'return', body?: unknown) => {
    setBusy(true); setWrong('');
    try { await orderPost(place, token, what, body); setSure(false); setBack(false); await load(); } catch (e) { setWrong(e instanceof ShopError ? e.message : t('Something went wrong. Please try again.')); }
    setBusy(false);
  };
  if (gone) return <p className="text-lg">{t('This order could not be found.')}</p>;
  if (!o) return wrong ? <Wrong>{wrong}</Wrong> : <p>{t('Loading…')}</p>;
  const open = o.state === 'new' || o.state === 'part' || o.state === 'sent', care = [o.store.careName, o.store.careMobile, o.store.careEmail].filter(Boolean).join(', ');
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-8 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div>
        <h1 className="m-0 text-2xl font-bold">{o.number ? t('Order {number}', { number: o.number }) : t('Your order')}</h1>
        <p className="mb-0 mt-2 text-lg">{checking ? t('Checking your payment… this page refreshes by itself.') : o.state === 'unpaid' && cameBack.current ? t('We have not heard about your payment yet. If you have paid, please do not pay again.') : t(HEAD[o.state])}</p>
        <p className="mb-0 mt-1 text-sm text-neutral-600">{day(o.createdAt)} · {t(STORE_STATES[o.state].label)}</p>
        <Wrong>{wrong}</Wrong>
        {o.state === 'unpaid' && o.payUrl && !checking && <p className="mb-0 mt-4"><a className={MAIN} href={o.payUrl}>{t('Pay {amount}', { amount: priceInr(o.totalPaise) })}</a></p>}
        {!closed && (o.state === 'left' || o.state === 'cancelled') && <p className="mb-0 mt-4"><Main onClick={() => { o.lines.forEach((l) => cart.put(l.id, l.qty)); window.location.assign(`${place.base}/cart`); }}>{t('Put it back in the cart')}</Main></p>}
        {o.state === 'new' && (o.way === 'pickup' ? <Note>{t('You can collect it from our shop.')} {o.store.pickupText}</Note> : o.expectedAt && <Note>{t('Should leave our shop by {day}', { day: day(o.expectedAt) })}</Note>)}
        {open && o.pay === 'cod' && !o.paid && <Note>{t('Please keep {amount} ready.', { amount: priceInr(o.totalPaise) })}</Note>}
        {o.owedPaise > 0 ? <Note>{t('You will get {amount} back.', { amount: priceInr(o.owedPaise) })}</Note> : o.refunded && <Note>{t('Your money was paid back.')}</Note>}
        {o.parcels.map((p, i) => (
          <div key={i} className="mt-4 rounded-lg border border-solid border-neutral-200 p-4">
            <b>{p.deliveredAt ? t('Arrived on {day}', { day: day(p.deliveredAt) }) : t('Sent on {day}', { day: day(p.at) })}</b>
            {!p.deliveredAt && p.expectedOn && <span className="block text-sm">{t('Expected on {day}', { day: day(p.expectedOn) })}</span>}
            {(p.carrier || p.trackingNo) && <span className="block text-sm text-neutral-600">{[p.carrier, p.trackingNo].filter(Boolean).join(' · ')}</span>}
            {p.trackingUrl && <a className="mt-2 inline-block text-inherit" href={p.trackingUrl} target="_blank" rel="noopener noreferrer">{t('Track the parcel')}</a>}
          </div>
        ))}
        {o.returns.map((r, i) => <Note key={i}><b className="block">{t('Return asked on {day}', { day: day(r.createdAt) })}</b>{t({ asked: 'We will answer soon.', agreed: 'Please send or bring the goods to us.', refused: 'We cannot take it back.', done: 'The goods are back with us.' }[r.status])}{r.reply && <span className="block">{r.reply}</span>}</Note>)}
        <div className="mt-6 flex flex-wrap items-center gap-3">
          {o.canCancel && (sure ? <><b>{t('Cancel this order?')}</b><Plain disabled={busy} onClick={() => act('cancel')}>{t('Yes, cancel it')}</Plain><Plain onClick={() => setSure(false)}>{t('Back')}</Plain></> : <Plain onClick={() => setSure(true)}>{t('Cancel the order')}</Plain>)}
          {o.returnUntil && !back && <><Plain onClick={() => setBack(true)}>{t('Send something back')}</Plain><span className="text-sm text-neutral-600">{t('Possible until {day}', { day: day(o.returnUntil) })}</span></>}
        </div>
        {back && <ReturnForm t={t} o={o} busy={busy} onSend={(b) => act('return', b)} onClose={() => setBack(false)} />}
        {care && <p className="mb-0 mt-8 text-sm text-neutral-700">{t('If something is not right, please contact {name}. We answer within 48 hours and settle it within a month.', { name: care })}</p>}
      </div>
      <aside className="h-fit rounded-xl bg-neutral-100 p-5">
        <ul className="m-0 mb-4 grid list-none gap-2 p-0">{o.lines.map((l, i) => <li key={i} className="flex justify-between gap-4"><span>{l.qty} × {l.name}</span><span className="whitespace-nowrap">{priceInr(l.qty * l.unitPaise)}</span></li>)}</ul>
        <ShopSum t={t} o={o} />
        {!closed && <a className={`${PLAIN_BTN} mt-5`} href={place.base || '/'}>{t('Look at the products')}</a>}
      </aside>
    </div>
  );
}

function ReturnForm({ t, o, busy, onSend, onClose }: { t: ReturnType<typeof shopSay>; o: ShopOrder; busy: boolean; onSend: (b: unknown) => void; onClose: () => void }) {
  const [qty, setQty] = useState<Record<number, number>>({}), [reason, setReason] = useState<ReturnReason | ''>(''), [note, setNote] = useState('');
  const items = Object.entries(qty).filter(([, n]) => n > 0).map(([line, n]) => ({ line: Number(line), qty: n }));
  return (
    <form onSubmit={(e: FormEvent) => { e.preventDefault(); onSend({ reason, note, items }); }} className="mt-5 grid gap-4 rounded-xl border border-solid border-neutral-200 p-5">
      <b>{t('How many?')}</b>
      {o.lines.map((l, i) => l.canComeBack > 0 && <label key={i} className="flex items-center justify-between gap-4"><span>{l.name}</span><span className="w-24 shrink-0"><select className={FIELD} value={qty[i] ?? 0} onChange={(e) => setQty({ ...qty, [i]: Number(e.target.value) })}>{Array.from({ length: Math.min(l.canComeBack, 100) + 1 }, (_, n) => <option key={n}>{n}</option>)}</select></span></label>)}
      <Labelled label={t('What is the reason?')}><select className={FIELD} required value={reason} onChange={(e) => setReason(e.target.value as ReturnReason)}><option value="">{t('Choose')}</option>{Object.entries(RETURN_REASONS).map(([k, v]) => <option key={k} value={k}>{t(v)}</option>)}</select></Labelled>
      <Labelled label={t('Tell us more')}><textarea className={FIELD} rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></Labelled>
      <div className="flex flex-wrap gap-3"><Main type="submit" disabled={busy || !items.length}>{t('Ask for the return')}</Main><Plain onClick={onClose}>{t('Back')}</Plain></div>
    </form>
  );
}
