'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { GST_STATES, validGstin } from '@ubos/shared';
import { api, ApiError, rupees, session } from '@/lib/api';
import { payLicenceOrder, type Quote } from '@/lib/licence-pay';
import { HumanCheck, useHumanCheck } from '@/components/HumanCheck';
import { BusinessLinePicker, type PickedLine } from '@ubos/ui/BusinessLinePicker';

interface Licence { code: string; name: string; description: string | null; monthlyPaise: number | null; annualPaise: number | null; annualDiscountPct: number }
interface Pricing { gstPct: number; signupEnabled: boolean; licences: Licence[] }
type Cycle = 'quarterly' | 'annual';
const toSlug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const full = { width: '100%', justifyContent: 'center' } as const;

/**
 * Website checkout for a new customer: choose plan, users and period (with an offer code), create the organization,
 * then pay on the payment gateway's own page. Prices come from the server, so the quote is what gets charged.
 */
export default function BuyPage() {
  return <Suspense fallback={null}><Buy /></Suspense>;
}

function Buy() {
  const router = useRouter();
  const params = useSearchParams();
  const [pricing, setPricing] = useState<Pricing | null>(null);
  const [step, setStep] = useState<'plan' | 'email' | 'details'>('plan');
  const [plan, setPlan] = useState(params.get('plan') ?? '');
  const [cycle, setCycle] = useState<Cycle>(params.get('cycle') === 'quarterly' ? 'quarterly' : 'annual');
  const [users, setUsers] = useState(Math.min(10_000, Math.max(1, Number(params.get('users')) || 5)));
  const [offerCode, setOfferCode] = useState((params.get('offer') ?? '').toUpperCase().slice(0, 30));
  const [quote, setQuote] = useState<(Quote & { onlinePay: boolean }) | null>(null);
  const [email, setEmail] = useState('');
  const human = useHumanCheck();
  const [f, setF] = useState({ code: '', name: '', orgName: '', slug: '', password: '', mobile: '', gstin: '', state: '', address: '' });
  const [slugTouched, setSlugTouched] = useState(false);
  const [slugState, setSlugState] = useState<{ available: boolean; reason?: string } | null>(null);
  const [lines, setLines] = useState<PickedLine[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api<Pricing>('/public/v1/signup/pricing', { tenant: '' }).then((p) => { setPricing(p); setPlan((cur) => (p.licences.some((l) => l.code === cur) ? cur : p.licences[0]?.code ?? '')); }).catch(() => setError('Prices could not be loaded. Try again in a minute.'));
  }, []);
  useEffect(() => {
    if (!plan) return;
    const t = setTimeout(() => {
      api<Quote & { onlinePay: boolean }>('/public/v1/checkout/quote', { method: 'POST', tenant: '', body: { productCode: plan, users, cycle, offerCode: offerCode.trim() || null } }).then(setQuote).catch((e) => setError(e instanceof ApiError ? e.message : 'Failed'));
    }, 350);
    return () => clearTimeout(t);
  }, [plan, users, cycle, offerCode]);
  useEffect(() => {
    if (!f.slug) return setSlugState(null);
    const t = setTimeout(() => { api<{ available: boolean; reason?: string }>(`/public/v1/signup/slug?slug=${encodeURIComponent(f.slug)}`, { tenant: '' }).then(setSlugState).catch(() => setSlugState(null)); }, 300);
    return () => clearTimeout(t);
  }, [f.slug]);

  const run = async (fn: () => Promise<void>) => { setBusy(true); setError(''); try { await fn(); } catch (e) { setError(e instanceof ApiError ? e.message : 'Something went wrong. Try again.'); } setBusy(false); };
  const sendCode = (e: React.FormEvent) => { e.preventDefault(); run(async () => { await api('/public/v1/signup/code', { method: 'POST', tenant: '', body: { email, ...human.fields() } }).catch((e) => { human.reset(); throw e; }); setStep('details'); }); };
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });

  const buy = (e: React.FormEvent) => {
    e.preventDefault();
    if (!lines.length) return setError('Pick at least one business line');
    const gstin = f.gstin.trim().toUpperCase();
    if (gstin && (!validGstin(gstin) || gstin.slice(0, 2) !== f.state)) return setError('Check the GSTIN: it must be valid and belong to the chosen state');
    const mobile = f.mobile.replace(/\s+/g, '');
    if (mobile && !/^(\+91)?[6-9]\d{9}$/.test(mobile)) return setError('Enter a 10-digit mobile number');
    run(async () => {
      const r = await api<{ slug: string }>('/public/v1/signup', { method: 'POST', tenant: '', body: { email, code: f.code, name: f.name, orgName: f.orgName, slug: f.slug, password: f.password, businessLines: lines } });
      await api('/api/v1/auth/login', { method: 'POST', tenant: r.slug, body: { identifier: email, password: f.password } });
      session.set({ tenant: r.slug, workspaceId: null });
      // From here the account exists: if anything below fails, Billing has the same order and pay buttons.
      try {
        await api('/api/v1/billing/details', { method: 'PUT', noWorkspace: true, body: { billingName: f.orgName, gstin: gstin || null, billingStateCode: f.state, billingAddress: f.address } });
        const o = await api<{ id: string }>('/api/v1/billing/orders', { method: 'POST', noWorkspace: true, body: { cycle, items: [{ productCode: plan, quantity: users }], offerCode: offerCode.trim() || null } });
        if (quote?.onlinePay) { await payLicenceOrder(o.id, mobile || undefined); return; }
      } catch { /* fall through to Billing */ }
      router.push('/app/billing');
    });
  };

  const lic = pricing?.licences.find((l) => l.code === plan);
  // The order, shown on every step (the side panel is hidden on phones).
  const summary = quote && (
    <div style={{ border: '1px solid var(--line)', borderRadius: 10, padding: '10px 12px', margin: '6px 0 14px', background: 'var(--surface-2)' }}>
      <div className="row small" style={{ justifyContent: 'space-between' }}><span>{users} × {lic?.name} ({cycle === 'annual' ? '12' : '3'} months)</span><span>{rupees(quote.grossPaise)}</span></div>
      {quote.discountPaise > 0 && <div className="row small" style={{ justifyContent: 'space-between', color: 'var(--ok)' }}><span>{quote.offer?.name} ({quote.offer?.label})</span><span>−{rupees(quote.discountPaise)}</span></div>}
      <div className="row small" style={{ justifyContent: 'space-between' }}><span>GST {quote.gstPct}%</span><span>{rupees(quote.gstPaise)}</span></div>
      <div className="row" style={{ justifyContent: 'space-between', fontWeight: 700 }}><span>Total</span><span>{rupees(quote.totalPaise)}</span></div>
    </div>
  );
  return (
    <div className="auth">
      <div className="pitch">
        <h1>Buy UBOS licences</h1>
        <ul>
          <li>Pay per user, monthly price shown, billed {cycle === 'annual' ? 'yearly' : 'every 3 months'}</li>
          <li>Pay securely by card, UPI or net banking</li>
          <li>GST tax invoice in your Billing page straight away</li>
        </ul>
      </div>
      <div className="form">
        <div className="card" style={{ maxWidth: 460 }}>
          {pricing && !pricing.signupEnabled && <><h2>Online purchase is closed right now</h2><p className="small muted">Contact us and we will set up your organization.</p></>}
          {pricing?.signupEnabled && step === 'plan' && (
            <form onSubmit={(e) => { e.preventDefault(); if (!quote?.offerError) setStep('email'); }}>
              <h2>Choose your plan</h2>
              {error && <div className="error">{error}</div>}
              <div className="field"><label htmlFor="b-p">Plan</label>
                <select id="b-p" className="input" value={plan} onChange={(e) => setPlan(e.target.value)}>
                  {pricing.licences.map((l) => <option key={l.code} value={l.code}>{l.name}{l.monthlyPaise ? ` · ${rupees(l.monthlyPaise)} / user / month` : ''}</option>)}
                </select>
                {lic?.description && <span className="small muted">{lic.description}</span>}
              </div>
              <div className="field"><label htmlFor="b-u">Number of users</label><input id="b-u" className="input" type="number" min={1} max={10000} required value={users} onChange={(e) => setUsers(Math.max(1, Math.min(10_000, Number(e.target.value) || 1)))} /></div>
              <div className="field"><label>Billing period</label>
                <div className="row" style={{ gap: 0, border: '1px solid var(--line)', borderRadius: 8, overflow: 'hidden', width: 'fit-content' }}>
                  {(['annual', 'quarterly'] as Cycle[]).map((c) => <button type="button" key={c} className={`btn sm ${cycle === c ? '' : 'ghost'}`} style={{ borderRadius: 0 }} onClick={() => setCycle(c)}>{c === 'annual' ? `Yearly${lic?.annualDiscountPct ? ` (save ${lic.annualDiscountPct}%)` : ''}` : 'Quarterly'}</button>)}
                </div>
              </div>
              <div className="field"><label htmlFor="b-o">Offer code (optional)</label><input id="b-o" className="input" maxLength={30} value={offerCode} onChange={(e) => setOfferCode(e.target.value.toUpperCase())} />
                {offerCode && quote?.offerError && <span className="small kpi-bad">{quote.offerError.message}</span>}
                {offerCode && quote?.offer && <span className="small" style={{ color: 'var(--ok)' }}>{quote.offer.name}: {quote.offer.label}</span>}
              </div>
              {summary}
              <button className="btn" style={full} disabled={!quote || !!quote.offerError}>{quote ? `Continue · ${rupees(quote.totalPaise)}` : 'Loading…'}</button>
              <p className="small muted" style={{ marginTop: 10 }}>Want to try first? <Link href="/signup">Start a free trial</Link></p>
            </form>
          )}
          {pricing?.signupEnabled && step === 'email' && (
            <form onSubmit={sendCode}>
              <h2>Create your account</h2>
              <p className="small muted" style={{ marginTop: 0 }}>We will email you a 6-digit code to confirm it is you. · <a href="#" onClick={(e) => { e.preventDefault(); setStep('plan'); }}>change plan</a></p>
              {error && <div className="error">{error}</div>}
              <div className="field"><label htmlFor="b-e">Work email</label><input id="b-e" className="input" type="email" required autoFocus autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
              {summary}
              <HumanCheck check={human} />
              <button className="btn" style={full} disabled={busy}>{busy ? 'Sending…' : 'Send code'}</button>
            </form>
          )}
          {pricing?.signupEnabled && step === 'details' && (
            <form onSubmit={buy}>
              <h2 style={{ marginBottom: 2 }}>Your organization</h2>
              <p className="small muted" style={{ marginTop: 0 }}>Code sent to {email} · <a href="#" onClick={(e) => { e.preventDefault(); setStep('email'); setError(''); }}>change</a></p>
              {error && <div className="error">{error}</div>}
              <div className="field"><label htmlFor="b-c">6-digit code</label><input id="b-c" className="input" inputMode="numeric" maxLength={6} required autoFocus value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.replace(/\D/g, '') })} /></div>
              <div className="field"><label htmlFor="b-n">Your name</label><input id="b-n" className="input" required minLength={2} maxLength={80} autoComplete="name" value={f.name} onChange={set('name')} /></div>
              <div className="field"><label htmlFor="b-m">Mobile (for the payment page)</label><input id="b-m" className="input" inputMode="tel" maxLength={14} autoComplete="tel" value={f.mobile} onChange={set('mobile')} /></div>
              <div className="field"><label htmlFor="b-on">Company name (as on the invoice)</label><input id="b-on" className="input" required minLength={2} maxLength={100} value={f.orgName} onChange={(e) => setF({ ...f, orgName: e.target.value, slug: slugTouched ? f.slug : toSlug(e.target.value) })} /></div>
              <div className="field">
                <label htmlFor="b-s">Organization code</label>
                <input id="b-s" className="input" required minLength={3} maxLength={40} value={f.slug} onChange={(e) => { setSlugTouched(true); setF({ ...f, slug: toSlug(e.target.value) }); }} />
                <span className={`small ${slugState && !slugState.available ? 'kpi-bad' : 'muted'}`}>{slugState ? (slugState.available ? 'Available. Your team signs in with this code.' : slugState.reason) : 'Your team signs in with this code.'}</span>
              </div>
              <div className="field"><label htmlFor="b-st">State</label><select id="b-st" className="input" required value={f.state} onChange={set('state')}><option value="">Choose</option>{Object.entries(GST_STATES).map(([c, n]) => <option key={c} value={c}>{n}</option>)}</select></div>
              <div className="field"><label htmlFor="b-g">GSTIN (optional, to claim GST back)</label><input id="b-g" className="input" maxLength={15} value={f.gstin} onChange={(e) => { const g = e.target.value.toUpperCase(); setF({ ...f, gstin: g, state: g.length >= 2 && GST_STATES[g.slice(0, 2)] ? g.slice(0, 2) : f.state }); }} /></div>
              <div className="field"><label htmlFor="b-a">Billing address</label><textarea id="b-a" className="input" required minLength={5} maxLength={500} style={{ height: 70, paddingTop: 8 }} value={f.address} onChange={set('address')} /></div>
              <div className="field"><label>Business lines</label><BusinessLinePicker value={lines} onChange={setLines} max={5} /></div>
              <div className="field"><label htmlFor="b-pw">Password</label><input id="b-pw" className="input" type="password" required minLength={10} autoComplete="new-password" value={f.password} onChange={set('password')} /><span className="small muted">At least 10 characters, with letters and numbers.</span></div>
              {summary}
              <button className="btn" style={full} disabled={busy || (slugState !== null && !slugState.available)}>{busy ? 'Please wait…' : quote?.onlinePay ? `Create account & pay ${quote ? rupees(quote.totalPaise) : ''}` : 'Create account & place order'}</button>
              {!quote?.onlinePay && <p className="small muted" style={{ marginTop: 8 }}>You will pay by bank transfer or UPI; the details are on your Billing page.</p>}
            </form>
          )}
          <p className="small muted" style={{ marginTop: 16 }}>Already a customer? <Link href="/login">Sign in</Link> and renew under Billing.</p>
        </div>
      </div>
    </div>
  );
}
