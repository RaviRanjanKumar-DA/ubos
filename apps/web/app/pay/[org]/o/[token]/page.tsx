'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import type { CheckoutStatus } from '@ubos/shared';
import { API_URL } from '@/lib/api';
import { dayText } from '@/lib/checkout';
import { inr } from '@/lib/money';

interface Order {
  organization: string; title: string; status: CheckoutStatus; items: { name: string; pricePaise: number; offPaise: number }[]; offPaise: number; totalPaise: number; firstPaise: number; paidPaise: number; payUrl: string | null; again: string | null;
  plan: { dueAt: string; amountPaise: number; paid: boolean }[]; due: { dueAt: string | null; amountPaise: number } | null; portal: string | null;
}

/** The buyer's own order, behind the private link from their email: what was bought, what is paid, and the next part. */
export default function OrderPage() {
  const { org, token } = useParams<{ org: string; token: string }>();
  const [o, setO] = useState<Order | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [tries, setTries] = useState(0);
  const url = `${API_URL}/public/checkout/${encodeURIComponent(org)}/o/${encodeURIComponent(token)}`;
  const load = useCallback(() => fetch(url).then(async (r) => (r.ok ? setO(await r.json()) : setErr('Order not found.'))).catch(() => setErr('This page could not be loaded.')), [url]);
  useEffect(() => { load(); }, [load]);
  // Back from the payment page: the news of the payment can take a few seconds to reach us.
  const returned = typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('razorpay_payment_id'), back = returned && tries < 10;
  useEffect(() => {
    if (!o || !back) return;
    const id = setTimeout(() => { setTries((n) => n + 1); load(); }, 3000);
    return () => clearTimeout(id);
  }, [o, back, load]);
  if (!o) return <div className="lp-shell">{err ? <div className="lp-section lp-center"><h1>Not available</h1><p>{err}</p></div> : <div className="lp-center lp-muted">Loading…</div>}</div>;
  const payPart = async () => {
    setBusy(true); setErr('');
    const r = await fetch(`${url}/pay`, { method: 'POST' }).catch(() => null);
    const b = await r?.json().catch(() => ({}));
    if (r?.ok && b.payUrl) { window.location.href = b.payUrl; return; }
    setErr(b?.message ?? 'Payment could not be started.'); setBusy(false);
  };
  const paid = o.status === 'paid' || o.status === 'parts';
  return (
    <div className="lp-shell">
      <section className="lp-section">
        <div className="lp-form">
          <p className="ev-kicker">{o.organization}</p>
          <h1 className="mt-0">{o.title}</h1>
          {paid ? <div className="notice" role="status">{o.status === 'paid' ? 'Thank you. Your order is complete.' : `Thank you. ${inr(o.paidPaise)} of ${inr(o.totalPaise)} is paid.`}</div>
            : back ? <div className="notice" role="status">Checking your payment… this page refreshes by itself.</div>
            : returned ? <p>We have not heard about your payment yet. If you have paid, please do not pay again: we email you as soon as it arrives.</p>
            : o.status === 'pending' ? <p>This order is not paid yet.</p> : <p>This payment page has closed, and nothing was taken.</p>}
          <dl className="m-0 mb-4 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
            {o.items.map((i) => <div key={i.name} className="contents"><dt>{i.name}</dt><dd className="m-0 text-right">{inr(i.pricePaise)}</dd></div>)}
            {o.offPaise > 0 && <><dt>Coupon</dt><dd className="m-0 text-right">−{inr(o.offPaise)}</dd></>}
            <dt className="font-bold">Total, GST included</dt><dd className="m-0 text-right font-bold">{inr(o.totalPaise)}</dd>
          </dl>
          {!!o.plan.length && (
            <ul className="m-0 mb-4 list-none p-0 text-sm">
              {o.plan.map((x, i) => <li key={x.dueAt} className="flex justify-between gap-3 border-0 border-t border-solid border-border py-2"><span>Part {i + 1} · {dayText(x.dueAt)}</span><span>{inr(x.amountPaise)} {x.paid ? <span className="badge ok">Paid</span> : <span className="badge grey">To pay</span>}</span></li>)}
            </ul>
          )}
          {err && <div className="error" role="alert">{err}</div>}
          {paid && o.due && !back && <button className="lp-btn" disabled={busy} onClick={payPart}>{busy ? 'Please wait…' : `Pay ${inr(o.due.amountPaise)}`}</button>}
          {!paid && !returned && (o.payUrl ? <a className="lp-btn" href={o.payUrl}>Pay {inr(o.firstPaise)}</a> : o.again && <a className="lp-btn" href={o.again}>Start again</a>)}
          {o.portal && <p className="mb-0">Your bill and what you bought: <a href={o.portal}>sign in here</a> with the mobile number or email you gave.</p>}
        </div>
      </section>
      <footer className="lp-foot">{o.organization}</footer>
    </div>
  );
}
