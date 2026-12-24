'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { canSplit, GST_STATES, splitParts } from '@ubos/shared';
import { API_URL } from '@/lib/api';
import { inr } from '@/lib/money';
import { HumanCheck, useHumanCheck } from '@/components/HumanCheck';

interface Pub { organization: string; title: string; description: string | null; product: string; pricePaise: number; wasPaise: number | null; takesCoupons: boolean; parts: number | null; gapDays: number; holdsAccess: boolean; offer: { name: string; text: string | null; pricePaise: number } | null }
interface Price { coupon: string | null; subtotalPaise: number; offPaise: number; totalPaise: number }
const STATES = Object.entries(GST_STATES).sort((a, b) => a[1].localeCompare(b[1]));

/** A product to buy (no sign-in). The server works out the price again; payment happens at Razorpay. */
export default function CheckoutPage() {
  const { org, slug } = useParams<{ org: string; slug: string }>();
  const [p, setP] = useState<Pub | null>(null);
  const [gone, setGone] = useState('');
  const [f, setF] = useState({ name: '', mobile: '', email: '', stateCode: '', gstin: '', address: '', website: '' });
  const [offer, setOffer] = useState(false);
  const [inParts, setInParts] = useState(false);
  const [business, setBusiness] = useState(false);
  const [code, setCode] = useState('');
  const [price, setPrice] = useState<Price | null>(null); // from the server, while a coupon is on
  const [couponMsg, setCouponMsg] = useState('');
  const [state, setState] = useState<{ kind: 'idle' | 'sending' | 'done' | 'error'; text?: string }>({ kind: 'idle' });
  const human = useHumanCheck();
  const url = `${API_URL}/public/checkout/${encodeURIComponent(org)}/${encodeURIComponent(slug)}`;
  const send = useCallback((path: string, body: unknown) => fetch(`${url}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => ({ ok: r.ok, body: await r.json().catch(() => ({})) })), [url]);
  const applyCoupon = useCallback(async (coupon: string, withOffer: boolean) => {
    setCouponMsg('');
    const r = await send('/price', { coupon, offer: withOffer }).catch(() => null);
    if (r?.ok) return setPrice(r.body as Price);
    setPrice(null); setCouponMsg(r?.body.message ?? 'The coupon could not be checked. Please try again.');
  }, [send]);
  useEffect(() => {
    fetch(url).then(async (r) => {
      if (!r.ok) return setGone('This page is not available.');
      const b = (await r.json()) as Pub;
      setP(b); document.title = `${b.title} · ${b.organization}`;
      const shared = new URLSearchParams(location.search).get('coupon');
      if (shared && b.takesCoupons) { setCode(shared.toUpperCase()); applyCoupon(shared, false); }
    }).catch(() => setGone('This page could not be loaded.'));
  }, [url, applyCoupon]);
  if (gone) return <div className="lp-shell"><div className="lp-section lp-center"><h1>Not available</h1><p>{gone}</p></div></div>;
  if (!p) return <div className="lp-shell"><div className="lp-center lp-muted">Loading…</div></div>;

  const subtotal = p.pricePaise + (offer && p.offer ? p.offer.pricePaise : 0);
  const total = price?.totalPaise ?? subtotal, off = price?.offPaise ?? 0;
  const split = canSplit(total, p.parts) ? splitParts(total, p.parts) : null, parts = !!split && inParts;
  const field = (k: 'name' | 'mobile' | 'email' | 'address' | 'gstin', label: string, attrs: React.InputHTMLAttributes<HTMLInputElement>) => (
    <div className="field"><label htmlFor={`c-${k}`}>{label}</label><input id={`c-${k}`} className="input" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...attrs} /></div>
  );
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setState({ kind: 'sending' });
    const r = await send('/order', { ...f, gstin: business ? f.gstin : '', address: business ? f.address : '', offer, coupon: price?.coupon ?? null, inParts: parts, seenPaise: total, ...human.fields() }).catch(() => null);
    if (r?.ok && r.body.payUrl) { window.location.href = r.body.payUrl; return; }
    if (r?.ok) return setState({ kind: 'done', text: r.body.message });
    human.reset(); setState({ kind: 'error', text: r?.body.message ?? 'Could not send. Please try again.' });
  };
  const choice = (on: boolean, pick: () => void, title: string, note?: string) => (
    <label className={`flex cursor-pointer items-start gap-3 rounded-lg border border-solid p-3 ${on ? 'border-primary' : 'border-border'}`}><input type="radio" name="how" className="mt-1" checked={on} onChange={pick} /><span><b>{title}</b>{note && <span className="block text-sm text-muted-foreground">{note}</span>}</span></label>
  );
  return (
    <div className="lp-shell">
      <header className="lp-hero">
        <div className="lp-section">
          <p className="ev-kicker">{p.organization}</p>
          <h1>{p.title}</h1>
          <p className="ev-price">{inr(p.pricePaise)}{p.wasPaise && <s className="ml-2 text-base font-normal opacity-70">{inr(p.wasPaise)}</s>}</p>
        </div>
      </header>
      {p.description && <section className="lp-section"><p className="lp-text whitespace-pre-line">{p.description}</p></section>}
      <section className="lp-section">
        {state.kind === 'done' ? <div className="lp-form lp-center"><div className="lp-tick">✓</div><h2>{state.text}</h2></div> : (
          <form className="lp-form" onSubmit={submit}>
            <h2 className="mt-0">Your details</h2>
            {field('name', 'Name *', { required: true, minLength: 2, maxLength: 120, autoComplete: 'name' })}
            {field('mobile', 'Mobile *', { required: true, inputMode: 'tel', minLength: 8, maxLength: 20, autoComplete: 'tel' })}
            {field('email', 'Email *', { type: 'email', required: true, maxLength: 160, autoComplete: 'email' })}
            <div className="field"><label htmlFor="c-state">State *</label><select id="c-state" className="input" required value={f.stateCode} onChange={(e) => setF({ ...f, stateCode: e.target.value })}><option value="">Choose… (needed for the GST bill)</option>{STATES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
            <label className="mb-4 flex items-center gap-2 text-sm"><input type="checkbox" checked={business} onChange={(e) => setBusiness(e.target.checked)} />I need a bill with my GSTIN</label>
            {business && <>{field('gstin', 'GSTIN *', { required: true, minLength: 15, maxLength: 15 })}{field('address', 'Address on the bill *', { required: true, minLength: 5, maxLength: 500, autoComplete: 'street-address' })}</>}
            <input className="ev-hp" tabIndex={-1} autoComplete="off" aria-hidden="true" name="website" value={f.website} onChange={(e) => setF({ ...f, website: e.target.value })} />

            {p.offer && (
              <label className="mb-4 flex cursor-pointer items-start gap-3 rounded-lg border border-dashed border-primary p-3"><input type="checkbox" className="mt-1" checked={offer} onChange={(e) => { setOffer(e.target.checked); if (price?.coupon) applyCoupon(price.coupon, e.target.checked); }} />
                <span><b>Add {p.offer.name} for {inr(p.offer.pricePaise)}</b>{p.offer.text && <span className="block text-sm text-muted-foreground">{p.offer.text}</span>}</span>
              </label>
            )}
            {split && (
              <div className="mb-4 flex flex-col gap-2" role="radiogroup" aria-label="How to pay">
                {choice(!parts, () => setInParts(false), `Pay ${inr(total)} now`)}
                {choice(parts, () => setInParts(true), `Pay in ${split.length} parts, no extra charge`, `${inr(split[0])} now, then ${inr(split[1])} every ${p.gapDays} days${split.length > 2 ? `, ${split.length - 1} times` : ''}. You pay each part yourself; we remind you by email.${p.holdsAccess ? ' If a part is late, access closes until it is paid.' : ''}`)}
              </div>
            )}
            {p.takesCoupons && (price?.coupon
              ? <p className="mb-4 mt-0 text-sm">Coupon <b>{price.coupon}</b>: {inr(off)} off <button type="button" className="btn sm ghost" onClick={() => { setPrice(null); setCode(''); }}>Remove</button></p>
              : <div className="field"><label htmlFor="c-coupon">Coupon</label><div className="flex gap-2"><input id="c-coupon" className="input uppercase" maxLength={40} value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (code.trim()) applyCoupon(code, offer); } }} /><button type="button" className="btn outline" disabled={!code.trim()} onClick={() => applyCoupon(code, offer)}>Apply</button></div>{couponMsg && <div className="mt-1 text-sm text-destructive" role="alert">{couponMsg}</div>}</div>)}

            <dl className="m-0 mb-4 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm" aria-live="polite">
              <dt>{p.product}</dt><dd className="m-0 text-right">{inr(p.pricePaise)}</dd>
              {offer && p.offer && <><dt>{p.offer.name}</dt><dd className="m-0 text-right">{inr(p.offer.pricePaise)}</dd></>}
              {off > 0 && <><dt>Coupon {price?.coupon}</dt><dd className="m-0 text-right">−{inr(off)}</dd></>}
              <dt className="font-bold">Total, GST included</dt><dd className="m-0 text-right font-bold">{inr(total)}</dd>
              {parts && <><dt className="font-bold">To pay now</dt><dd className="m-0 text-right font-bold">{inr(split[0])}</dd></>}
            </dl>
            {state.kind === 'error' && <div className="error" role="alert">{state.text}</div>}
            <HumanCheck check={human} />
            <button className="lp-btn" disabled={state.kind === 'sending'}>{state.kind === 'sending' ? 'Please wait…' : total ? `Pay ${inr(parts ? split[0] : total)}` : 'Get it now'}</button>
          </form>
        )}
      </section>
      <footer className="lp-foot">{p.organization}</footer>
    </div>
  );
}
