'use client';

import { useEffect, useState } from 'react';
import { LogoMark } from '@/components/Logo';

const SLIDES = [
  { title: 'Every lead in one place', text: 'Website forms, Facebook and Instagram ads, WhatsApp, calls and walk-ins land in one list, assigned by your rules.' },
  { title: 'Call, message and follow up', text: 'Click-to-call with recordings, WhatsApp and SMS templates, and follow-ups that never slip.' },
  { title: 'Run the whole business', text: 'Quotes, invoices and payments, HR and attendance, field visits and reports — one login for every business line.' },
];
const WORKS_WITH = ['Website', 'Facebook', 'Instagram', 'WhatsApp', 'Razorpay', 'Gmail'];

/** The brand side of the sign-in page: rotating highlights and what UBOS connects to. */
export function AuthAside() {
  const [i, setI] = useState(0);
  useEffect(() => { const t = setInterval(() => setI((n) => (n + 1) % SLIDES.length), 6000); return () => clearInterval(t); }, [i]);
  const go = (by: number) => setI((n) => (n + by + SLIDES.length) % SLIDES.length);
  return (
    <aside className="auth-aside">
      <div className="auth-logo"><LogoMark tone="dark" size={44} className="logo" /> <span className="ubos-word">UBOS</span></div>
      <div className="auth-slides">
        <button type="button" className="auth-arrow" aria-label="Previous" onClick={() => go(-1)}>‹</button>
        <div className="auth-slide" aria-live="polite">
          <b>{SLIDES[i].title}</b>
          <p>{SLIDES[i].text}</p>
        </div>
        <button type="button" className="auth-arrow" aria-label="Next" onClick={() => go(1)}>›</button>
      </div>
      <div className="auth-dots">{SLIDES.map((s, n) => <button key={s.title} type="button" aria-label={`Show ${s.title}`} className={n === i ? 'on' : ''} onClick={() => setI(n)} />)}</div>
      <h2 className="auth-int">Integrations</h2>
      <div className="auth-works">{WORKS_WITH.map((w) => <span key={w}>{w}</span>)}</div>
    </aside>
  );
}
