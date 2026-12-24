'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { MEMBERSHIP_EVERY, membershipTerms, needsApprovalEachTime, type MembershipEvery } from '@ubos/shared';
import { API_URL } from '@/lib/api';
import { inr } from '@/lib/money';
import { HumanCheck, useHumanCheck } from '@/components/HumanCheck';

interface Pub { organization: string; name: string; description: string | null; pricePaise: number; every: MembershipEvery; cycles: number | null; trialDays: number }

/** The public page of a membership plan (no sign-in). Approval and payment happen at Razorpay. */
export default function JoinPage() {
  const { org, slug } = useParams<{ org: string; slug: string }>();
  const [p, setP] = useState<Pub | null>(null);
  const [gone, setGone] = useState('');
  const [f, setF] = useState({ name: '', mobile: '', email: '', website: '', agreed: false });
  const [state, setState] = useState<{ kind: 'idle' | 'sending' | 'done' | 'error'; text?: string }>({ kind: 'idle' });
  const human = useHumanCheck();
  const url = `${API_URL}/public/memberships/${encodeURIComponent(org)}/${encodeURIComponent(slug)}`;
  useEffect(() => {
    fetch(url).then(async (r) => {
      if (!r.ok) return setGone('This membership is not available.');
      const b = (await r.json()) as Pub;
      setP(b); document.title = `${b.name} · ${b.organization}`;
    }).catch(() => setGone('This page could not be loaded.'));
  }, [url]);
  if (gone) return <div className="lp-shell"><div className="lp-section lp-center"><h1>Not available</h1><p>{gone}</p></div></div>;
  if (!p) return <div className="lp-shell"><div className="lp-center lp-muted">Loading…</div></div>;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setState({ kind: 'sending' });
    try {
      const r = await fetch(`${url}/join`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...f, ...human.fields() }) });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) { human.reset(); return setState({ kind: 'error', text: b.message ?? 'Please check your details and try again.' }); }
      if (b.payUrl) { window.location.href = b.payUrl; return; }
      setState({ kind: 'done', text: b.message });
    } catch { setState({ kind: 'error', text: 'Could not send. Please try again.' }); }
  };
  const terms = membershipTerms({ price: inr(p.pricePaise), every: p.every, cycles: p.cycles, trialDays: p.trialDays });
  return (
    <div className="lp-shell">
      <header className="lp-hero">
        <div className="lp-section">
          <p className="ev-kicker">{p.organization}</p>
          <h1>{p.name}</h1>
          <p className="ev-price">{inr(p.pricePaise)} every {MEMBERSHIP_EVERY[p.every].per}{p.trialDays ? ` · first ${p.trialDays} days free` : ''}</p>
        </div>
      </header>
      {p.description && <section className="lp-section"><p className="lp-text whitespace-pre-line">{p.description}</p></section>}
      <section className="lp-section">
        {state.kind === 'done' ? <div className="lp-form lp-center"><div className="lp-tick">✓</div><h2>{state.text}</h2></div> : (
          <form className="lp-form" onSubmit={submit}>
            <h2 className="mt-0">Join</h2>
            {state.kind === 'error' && <div className="error" role="alert">{state.text}</div>}
            <div className="field"><label htmlFor="j-n">Name *</label><input id="j-n" className="input" required minLength={2} maxLength={120} autoComplete="name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
            <div className="field"><label htmlFor="j-m">Mobile *</label><input id="j-m" className="input" required inputMode="tel" minLength={8} maxLength={20} autoComplete="tel" value={f.mobile} onChange={(e) => setF({ ...f, mobile: e.target.value })} /></div>
            <div className="field"><label htmlFor="j-e">Email *</label><input id="j-e" className="input" type="email" required maxLength={160} autoComplete="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></div>
            <input className="ev-hp" tabIndex={-1} autoComplete="off" aria-hidden="true" name="website" value={f.website} onChange={(e) => setF({ ...f, website: e.target.value })} />
            <label className="mb-4 flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" required checked={f.agreed} onChange={(e) => setF({ ...f, agreed: e.target.checked })} /><span>I agree: {terms}{needsApprovalEachTime(p.pricePaise) ? ' Your bank asks you to approve each payment.' : ' Your bank tells you before each payment.'}</span></label>
            <HumanCheck check={human} />
            <button className="lp-btn" disabled={state.kind === 'sending'}>{state.kind === 'sending' ? 'Please wait…' : 'Go to payment'}</button>
          </form>
        )}
      </section>
      <footer className="lp-foot">{p.organization}</footer>
    </div>
  );
}
