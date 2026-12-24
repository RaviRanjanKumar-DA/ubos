'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { API_URL } from '@/lib/api';
import { HumanCheck, useHumanCheck } from '@/components/HumanCheck';
import { istWhen } from '@/lib/ist';

interface Pub {
  organization: string; title: string; kindLabel: string; mode: string; description: string | null; venue: string | null; startsAt: string; endsAt: string | null;
  pricePaise: number; brandColor: string; state: string; message: string | null; seatsLeft: number | null; recorded: boolean;
}
const price = (p: number) => (p ? `₹${(p / 100).toLocaleString('en-IN')}` : 'Free');

/** An event's public registration page (no sign-in). */
export default function EventRegistrationPage() {
  const { org, slug } = useParams<{ org: string; slug: string }>();
  const [ev, setEv] = useState<Pub | null>(null);
  const [gone, setGone] = useState('');
  const [f, setF] = useState({ name: '', mobile: '', email: '', website: '' });
  const human = useHumanCheck();
  const [state, setState] = useState<{ kind: 'idle' | 'sending' | 'done' | 'error'; text?: string; ticketUrl?: string }>({ kind: 'idle' });
  const url = `${API_URL}/public/events/${encodeURIComponent(org)}/${encodeURIComponent(slug)}`;
  useEffect(() => {
    fetch(url).then(async (r) => {
      if (!r.ok) return setGone('This event is not available.');
      const b = (await r.json()) as Pub;
      setEv(b); document.title = `${b.title} · ${b.organization}`;
    }).catch(() => setGone('This page could not be loaded.'));
  }, [url]);
  if (gone) return <div className="lp-shell"><div className="lp-section lp-center"><h1>Not available</h1><p>{gone}</p></div></div>;
  if (!ev) return <div className="lp-shell"><div className="lp-center lp-muted">Loading…</div></div>;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setState({ kind: 'sending' });
    try {
      const r = await fetch(`${url}/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...f, ...human.fields() }) });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) human.reset();
      if (!r.ok) return setState({ kind: 'error', text: b.message ?? 'Please check your details and try again.' });
      if (b.payUrl) { window.location.href = b.payUrl; return; }
      setState({ kind: 'done', text: b.message, ticketUrl: b.ticketUrl });
    } catch { setState({ kind: 'error', text: 'Could not send. Please try again.' }); }
  };
  return (
    <div className="lp-shell" style={{ '--lp': ev.brandColor } as React.CSSProperties}>
      <header className="lp-hero">
        <div className="lp-section">
          <p className="ev-kicker">{ev.kindLabel} · {ev.mode === 'online' ? 'Online' : 'In person'}</p>
          <h1>{ev.title}</h1>
          <p>{istWhen(ev.startsAt)}{ev.endsAt ? ` to ${istWhen(ev.endsAt).split(', ').slice(-1)[0]}` : ''} (India time)</p>
          {ev.venue && <p>{ev.venue}</p>}
          <p className="ev-price">{price(ev.pricePaise)}{ev.seatsLeft !== null && ev.state === 'open' ? ` · ${ev.seatsLeft} seat${ev.seatsLeft === 1 ? '' : 's'} left` : ''}</p>
        </div>
      </header>
      {ev.description && <section className="lp-section"><p className="lp-text">{ev.description}</p></section>}
      <section className="lp-section">
        {state.kind === 'done' ? (
          <div className="lp-form lp-center"><div className="lp-tick">✓</div><h2>{state.text}</h2>{state.ticketUrl && <a className="lp-btn" href={state.ticketUrl}>See my ticket</a>}</div>
        ) : ev.state !== 'open' ? (
          <div className="lp-form lp-center"><h2>{ev.message}</h2></div>
        ) : (
          <form className="lp-form" onSubmit={submit}>
            <h2 style={{ marginTop: 0 }}>Register</h2>
            {state.kind === 'error' && <div className="error" role="alert">{state.text}</div>}
            <div className="field"><label htmlFor="r-n">Name *</label><input id="r-n" className="input" required minLength={2} maxLength={120} autoComplete="name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
            <div className="field"><label htmlFor="r-m">Mobile *</label><input id="r-m" className="input" required inputMode="tel" minLength={8} maxLength={20} autoComplete="tel" value={f.mobile} onChange={(e) => setF({ ...f, mobile: e.target.value })} /></div>
            <div className="field"><label htmlFor="r-e">Email * (your ticket is sent here)</label><input id="r-e" className="input" type="email" required maxLength={160} autoComplete="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></div>
            <input className="ev-hp" tabIndex={-1} autoComplete="off" aria-hidden="true" name="website" value={f.website} onChange={(e) => setF({ ...f, website: e.target.value })} />
            <HumanCheck check={human} />
            {ev.recorded && <p className="ev-dim small">This class is recorded. The recording is shown to students of the course.</p>}
            <button className="lp-btn" disabled={state.kind === 'sending'}>{state.kind === 'sending' ? 'Please wait…' : ev.pricePaise ? `Pay ${price(ev.pricePaise)} and register` : 'Register'}</button>
          </form>
        )}
      </section>
      <footer className="lp-foot">{ev.organization}</footer>
    </div>
  );
}
