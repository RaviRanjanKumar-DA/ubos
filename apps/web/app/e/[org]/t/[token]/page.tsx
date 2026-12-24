'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { API_URL } from '@/lib/api';
import { istWhen } from '@/lib/ist';

interface Ticket {
  organization: string; name: string; status: 'confirmed' | 'pending' | 'expired' | 'cancelled'; amountPaise: number; paidAt: string | null; checkedInAt: string | null; code: string;
  qrSvg: string | null; joinUrl: string | null; payUrl: string | null;
  event: { title: string; kindLabel: string; mode: string; venue: string | null; startsAt: string; endsAt: string | null; brandColor: string; state: string; message: string | null; recorded: boolean };
}

/** An attendee's ticket (the private link from their email): QR for the door, join link, or the payment step. */
export default function TicketPage() {
  const { org, token } = useParams<{ org: string; token: string }>();
  const [t, setT] = useState<Ticket | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const base = `${API_URL}/public/events/${encodeURIComponent(org)}/t/${encodeURIComponent(token)}`;
  const load = useCallback(() => fetch(base).then(async (r) => (r.ok ? setT(await r.json()) : setErr('Ticket not found.'))).catch(() => setErr('This page could not be loaded.')), [base]);
  useEffect(() => { load(); }, [load]);
  // Back from the payment page: the payment can take a few seconds to reach us.
  useEffect(() => {
    if (!t || t.status !== 'pending' || !new URLSearchParams(window.location.search).get('razorpay_payment_id')) return;
    const id = setTimeout(load, 3000);
    return () => clearTimeout(id);
  }, [t, load]);
  if (err) return <div className="lp-shell"><div className="lp-section lp-center"><h1>Not available</h1><p>{err}</p></div></div>;
  if (!t) return <div className="lp-shell"><div className="lp-center lp-muted">Loading…</div></div>;
  const e = t.event;
  const payAgain = async () => {
    setBusy(true);
    const r = await fetch(`${base}/pay`, { method: 'POST' });
    const b = await r.json().catch(() => ({}));
    if (r.ok && b.payUrl) { window.location.href = b.payUrl; return; }
    setErr(b.message ?? 'Payment could not be started.'); setBusy(false);
  };
  const paidBack = !!(typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('razorpay_payment_id'));
  return (
    <div className="lp-shell" style={{ '--lp': e.brandColor } as React.CSSProperties}>
      <section className="lp-section">
        <div className="lp-form ev-ticket">
          <p className="ev-kicker">{t.organization} · {e.kindLabel}</p>
          <h1>{e.title}</h1>
          <p><b>{istWhen(e.startsAt)}</b> (India time)<br />{e.mode === 'online' ? 'Online' : e.venue ?? 'In person'}</p>
          <p className="ev-dim">Ticket for <b>{t.name}</b></p>
          {e.state === 'cancelled' ? <div className="error">This event was cancelled.</div>
            : t.status === 'confirmed' ? (
              <>
                {t.checkedInAt ? <div className="notice">Checked in at {istWhen(t.checkedInAt).split(', ').slice(-1)[0]}. Enjoy!</div> : <p className="ev-dim">Show this QR code at the entrance.</p>}
                {t.qrSvg && <div className="ev-qr" role="img" aria-label="Ticket QR code" dangerouslySetInnerHTML={{ __html: t.qrSvg }} />}
                <p className="ev-code">{t.code}</p>
                {t.joinUrl && <a className="lp-btn" href={t.joinUrl} target="_blank" rel="noopener">Join online</a>}
                {e.recorded && <p className="ev-dim small">This class is recorded. The recording is shown to students of the course.</p>}
                {e.mode === 'online' && !t.joinUrl && <p className="ev-dim small">The join link will appear here and in your reminder email before it starts.</p>}
              </>
            ) : t.status === 'pending' ? (
              <>
                <p>{paidBack ? 'Checking your payment… this page refreshes by itself.' : `Pay ₹${(t.amountPaise / 100).toLocaleString('en-IN')} to confirm your seat.`}</p>
                {t.payUrl && !paidBack && <a className="lp-btn" href={t.payUrl}>Pay now</a>}
                {paidBack && <button className="lp-btn" onClick={load}>Refresh</button>}
              </>
            ) : t.status === 'expired' ? (
              <>
                <p>The time to pay ran out and the seat was released.</p>
                {e.state === 'open' ? <button className="lp-btn" disabled={busy} onClick={payAgain}>{busy ? 'Please wait…' : 'Pay now'}</button> : <p className="ev-dim">{e.message}</p>}
              </>
            ) : <div className="error">This registration was cancelled.</div>}
        </div>
      </section>
      <footer className="lp-foot">{t.organization}</footer>
    </div>
  );
}
