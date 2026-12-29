'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { GST_STATES, productPath, type StoreProduct } from '@ubos/shared';
import { HumanCheck, useHumanCheck } from '@/components/HumanCheck';
import { useCart, usePastOrders } from '@/lib/cart';
import { priceInr } from '@/lib/money';
import { shopDay, shopSay, type ShopInfo, type ShopPlace, type ShopQuote } from '@/lib/shop';
import { shopPost, ShopError } from '@/lib/shop-api';
import { FIELD, Labelled, Main, MAIN, Plain, Stepper, Wrong } from './bits';
import { ShopSum } from './ShopSum';

const EMPTY = { name: '', mobile: '', email: '', address: '', city: '', pincode: '', stateCode: '', gstin: '', note: '' };
/** Cart and checkout on one page. All sums come from the server, which checks them once more when the order is placed. */
export function CartPage({ place, store: s, products }: { place: ShopPlace; store: ShopInfo; products: StoreProduct[] }) {
  const t = shopSay(place.language), cart = useCart(place), { past, add } = usePastOrders(place), human = useHumanCheck();
  const [way, setWay] = useState<'ship' | 'pickup'>(s.ships ? 'ship' : 'pickup'), [pay, setPay] = useState<'online' | 'cod'>(s.takesOnline ? 'online' : 'cod');
  const [f, setF] = useState(EMPTY), [business, setBusiness] = useState(false), [typed, setTyped] = useState(''), [coupon, setCoupon] = useState<string | null>(null);
  const [quote, setQuote] = useState<ShopQuote | null>(null), [round, setRound] = useState(0), [busy, setBusy] = useState(false), [wrong, setWrong] = useState('');
  const pin = way === 'ship' && /^[1-9]\d{5}$/.test(f.pincode) ? f.pincode : null, stateCode = way === 'ship' ? f.stateCode || null : null;
  const ask = JSON.stringify({ items: cart.items, coupon, way, pay, pincode: pin, stateCode });
  useEffect(() => {
    if (!cart.items.length) return setQuote(null);
    let old = false;
    const wait = setTimeout(() => shopPost<ShopQuote>(place, 'quote', JSON.parse(ask)).then((q) => { if (!old) { setQuote(q); setWrong(''); } }).catch((e) => { if (!old) setWrong(e instanceof ShopError ? e.message : t('Something went wrong. Please try again.')); }), 200);
    return () => { old = true; clearTimeout(wait); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `ask` holds everything the price depends on
  }, [ask, round]);

  const set = (k: keyof typeof EMPTY) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const blocked = !quote || !!quote.gone.length || !!quote.short.length || !!quote.problem;
  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || blocked) return;
    setBusy(true); setWrong('');
    try {
      const { gstin, ...rest } = f;
      const r = await shopPost<{ token?: string; payUrl?: string }>(place, 'order', { ...JSON.parse(ask), ...rest, pincode: pin, stateCode, gstin: business ? gstin : '', seenPaise: quote.totalPaise, ...human.fields() });
      if (!r.token) { setBusy(false); return setWrong(t('Something went wrong. Please try again.')); }
      add(r.token); cart.clear();
      window.location.assign(r.payUrl ?? `${place.base}/o/${r.token}`);
    } catch (x) {
      setBusy(false); human.reset(); setRound(round + 1);
      setWrong(x instanceof ShopError ? x.message : t('Something went wrong. Please try again.'));
    }
  };
  const earlier = past.length > 0 && <section className="mt-10"><h2 className="m-0 mb-2 text-lg font-bold">{t('Your earlier orders')}</h2><ul className="m-0 grid list-none gap-2 p-0">{past.map((o) => <li key={o.token}><a className="text-inherit" href={`${place.base}/o/${o.token}`}>{shopDay(o.at, place.language)}</a></li>)}</ul></section>;
  if (!cart.ready) return <p>{t('Loading…')}</p>;
  if (!cart.items.length) return busy ? <p>{t('Please wait…')}</p> : <><p className="text-lg">{t('Your cart is empty.')}</p><a className={MAIN} href={place.base || '/'}>{t('Look at the products')}</a>{earlier}</>;

  const pick = (on: boolean, onPick: () => void, name: string, title: string, sub: string | null) => <label className={`flex cursor-pointer items-start gap-3 rounded-lg border-2 border-solid p-3 ${on ? 'border-[var(--shop)]' : 'border-neutral-300'}`}><input type="radio" name={name} checked={on} onChange={onPick} className="mt-1" /><span><b className="block">{title}</b>{sub && <span className="text-sm text-neutral-600">{sub}</span>}</span></label>;
  return (
    <form onSubmit={send} className="grid grid-cols-[minmax(0,1fr)] gap-8 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-7">
        <section>
          <h1 className="m-0 mb-3 text-2xl font-bold">{t('Cart')}</h1>
          <ul className="m-0 list-none p-0">
            {cart.items.map((i) => {
              const p = products.find((x) => x.id === i.id), line = quote?.lines.find((l) => l.id === i.id), short = quote?.short.find((x) => x.id === i.id), gone = quote?.gone.includes(i.id);
              return (
                <li key={i.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-0 border-b border-solid border-neutral-200 py-3">
                  <span className="min-w-0 flex-1 basis-40">{p ? <a className="font-medium text-inherit no-underline" href={`${place.base}${productPath(p)}`}>{line?.name ?? p.name}</a> : t('No longer sold')}{line && <span className="block text-sm text-neutral-600">{priceInr(line.unitPaise)}</span>}{(short || gone) && <b className="block text-sm text-red-700">{gone ? t('No longer sold') : short!.left ? t('Only {n} left', { n: short!.left }) : t('Sold out')}</b>}</span>
                  {p && !gone && <Stepper value={i.qty} max={Math.max(1, Math.min(1000, p.left ?? 1000))} onChange={(n) => cart.put(i.id, n)} less={t('Less')} more={t('More')} />}
                  {line && <b className="min-w-20 text-right">{priceInr(line.unitPaise * line.qty)}</b>}
                  <button type="button" onClick={() => cart.put(i.id, 0)} className="cursor-pointer border-0 bg-transparent p-1 text-sm text-neutral-700 underline [font-family:inherit]">{t('Remove')}</button>
                </li>
              );
            })}
          </ul>
        </section>
        {s.ships && s.pickup && <fieldset className="m-0 grid gap-3 border-0 p-0 sm:grid-cols-2"><legend className="mb-2 p-0 text-lg font-bold">{t('How would you like to get it?')}</legend>{pick(way === 'ship', () => setWay('ship'), 'way', t('Bring it to me'), null)}{pick(way === 'pickup', () => setWay('pickup'), 'way', t('Collect from our shop'), s.pickupText)}</fieldset>}
        <fieldset className="m-0 grid min-w-0 gap-3 border-0 p-0 sm:grid-cols-2">
          <legend className="mb-2 p-0 text-lg font-bold">{t('Your details')}</legend>
          <Labelled label={t('Name')}><input className={FIELD} required minLength={2} maxLength={120} autoComplete="name" value={f.name} onChange={set('name')} /></Labelled>
          <Labelled label={t('Mobile number')}><input className={FIELD} required type="tel" minLength={8} maxLength={20} autoComplete="tel" value={f.mobile} onChange={set('mobile')} /></Labelled>
          <Labelled label={t('Email (for the bill and the order link)')} className="sm:col-span-2"><input className={FIELD} type="email" maxLength={160} autoComplete="email" value={f.email} onChange={set('email')} /></Labelled>
          {way === 'ship' && (
            <>
              <Labelled label={t('House, street, landmark')} className="sm:col-span-2"><input className={FIELD} required minLength={8} maxLength={300} autoComplete="street-address" value={f.address} onChange={set('address')} /></Labelled>
              <Labelled label={t('PIN code')}><input className={FIELD} required inputMode="numeric" pattern="[1-9][0-9]{5}" maxLength={6} autoComplete="postal-code" value={f.pincode} onChange={set('pincode')} /></Labelled>
              <Labelled label={t('City')}><input className={FIELD} required maxLength={60} autoComplete="address-level2" value={f.city} onChange={set('city')} /></Labelled>
              <Labelled label={t('State')} className="sm:col-span-2"><select className={FIELD} required value={f.stateCode} onChange={set('stateCode')}><option value="">{t('Choose')}</option>{Object.entries(GST_STATES).sort((a, b) => a[1].localeCompare(b[1])).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Labelled>
            </>
          )}
          <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={business} onChange={(e) => setBusiness(e.target.checked)} />{t('I need a bill with my GSTIN')}</label>
          {business && <Labelled label="GSTIN" className="sm:col-span-2"><input className={`${FIELD} uppercase`} required minLength={15} maxLength={15} value={f.gstin} onChange={set('gstin')} /></Labelled>}
          <Labelled label={t('Note for the shop')} className="sm:col-span-2"><textarea className={FIELD} rows={2} maxLength={500} value={f.note} onChange={set('note')} /></Labelled>
        </fieldset>
        <fieldset className="m-0 grid gap-3 border-0 p-0 sm:grid-cols-2">
          <legend className="mb-2 p-0 text-lg font-bold">{t('How would you like to pay?')}</legend>
          {s.takesOnline && pick(pay === 'online', () => setPay('online'), 'pay', t('Pay now'), t('UPI, card or net banking'))}
          {s.takesCod && pick(pay === 'cod', () => setPay('cod'), 'pay', t('Cash on delivery'), [t('Pay when it arrives'), s.codFeePaise > 0 && t('fee {amount}', { amount: priceInr(s.codFeePaise) })].filter(Boolean).join(', '))}
        </fieldset>
        {earlier}
      </div>
      <aside className="h-fit rounded-xl bg-neutral-100 p-5 lg:sticky lg:top-20">
        <div className="mb-4 flex items-end gap-2"><Labelled label={t('Coupon')} className="min-w-0 flex-1"><input className={`${FIELD} uppercase`} maxLength={40} value={typed} onChange={(e) => setTyped(e.target.value)} /></Labelled><Plain className="h-[46px]" onClick={() => setCoupon(typed.trim() || null)}>{t('Apply')}</Plain></div>
        {quote?.couponProblem && <Wrong>{quote.couponProblem}</Wrong>}
        {quote && <ShopSum t={t} o={{ ...quote, way }} gst />}
        {quote?.problem && <Wrong>{quote.problem.message}</Wrong>}
        <Wrong>{wrong}</Wrong>
        <HumanCheck check={human} />
        <Main type="submit" className="mt-4 w-full" disabled={busy || blocked || !human.ready}>{busy ? t('Please wait…') : quote ? (!quote.totalPaise ? t('Place the order') : pay === 'online' ? t('Pay {amount}', { amount: priceInr(quote.totalPaise) }) : t('Order now, pay {amount} on delivery', { amount: priceInr(quote.totalPaise) })) : t('Please wait…')}</Main>
        <p className="mb-0 mt-3 text-xs text-neutral-600">{t('With your order you accept our terms on delivery, returns and refunds.')} <a className="text-inherit" href={`${place.base}/terms`} target="_blank">{t('Delivery, returns and contact')}</a></p>
      </aside>
    </form>
  );
}
