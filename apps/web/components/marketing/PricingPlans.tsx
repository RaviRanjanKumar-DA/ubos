'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { BILLING_CYCLE, BILLING_CYCLES, FEATURES, cycleDiscountPct, type BillingCycle } from '@ubos/shared';
import { api } from '@/lib/api';

interface Licence { code: string; name: string; description: string | null; monthlyPaise: number | null; quarterlyPaise: number; annualPaise: number; quarterlyDiscountPct: number; annualDiscountPct: number; features: string[]; maxBusinessLines: number | null; recordingRetentionDays: number }
export interface Pricing { gstPct: number; showWithGst: boolean; trialDays: number; signupEnabled: boolean; licences: Licence[]; services: { code: string; name: string; description: string | null; pricePaise: number | null }[] }

/**
 * Plans and prices as set in the Platform Console. The server page passes them in (so they are in the HTML for
 * visitors and search engines, and nothing jumps when they arrive); only if the server could not reach the API does
 * the browser load them itself.
 */
export function PricingPlans({ initial, demoUrl: DEMO_URL }: { initial: Pricing | null; demoUrl: string }) {
  const [p, setP] = useState<Pricing | null>(initial);
  const [err, setErr] = useState(false);
  const [cycle, setCycle] = useState<BillingCycle>('monthly');
  const [gstPick, setGstPick] = useState<boolean | null>(null);
  const withGst = gstPick ?? !!p?.showWithGst;
  /** A price as the visitor wants to see it. The order always lists price and GST separately. */
  const inr = (paise: number) => `₹${Math.round((withGst ? paise * (1 + (p?.gstPct ?? 0) / 100) : paise) / 100).toLocaleString('en-IN')}`;
  const { months, every } = BILLING_CYCLE[cycle];
  const most = (c: BillingCycle) => Math.max(0, ...(p?.licences.map((l) => cycleDiscountPct(l, c)) ?? []));
  useEffect(() => { if (!initial) api<Pricing>('/public/v1/signup/pricing', { tenant: '' }).then(setP).catch(() => setErr(true)); }, [initial]);
  return (
    <>
      <section className="s-page-head"><div className="s-wrap"><h1>Simple pricing per user</h1><p>Pay for the people who use UBOS. Prices {withGst ? 'include' : 'exclude'} GST{p ? ` (${p.gstPct}%)` : ''}.</p>
        <div className="s-toggle" role="group" aria-label="Billing period">{BILLING_CYCLES.map((c) => <button key={c} className={cycle === c ? 'on' : ''} aria-pressed={cycle === c} onClick={() => setCycle(c)}>{BILLING_CYCLE[c].label}{most(c) > 0 && <small>Save {most(c)}%</small>}</button>)}</div>
        <div className="s-gst"><label><input type="checkbox" checked={withGst} onChange={(e) => setGstPick(e.target.checked)} /> Show prices with GST</label></div>
      </div></section>
      <section className="s-sec"><div className="s-wrap">
        {err ? <p className="s-center">Prices could not be loaded. <a href={DEMO_URL}>Ask us for a quote</a>.</p> : !p ? <p className="s-center" style={{ minHeight: 640 }}>Loading…</p> : (
          <>
            <div className="s-plans">
              {p.licences.map((l) => {
                const whole = cycle === 'annual' ? l.annualPaise : cycle === 'quarterly' ? l.quarterlyPaise : l.monthlyPaise;
                const per = whole ? whole / months : null, off = cycleDiscountPct(l, cycle);
                return (
                  <div key={l.code} className="s-plan">
                    <h2>{l.name}</h2>
                    {l.description && <p className="s-muted">{l.description}</p>}
                    <div className="s-price">{per && whole ? <>{off > 0 && l.monthlyPaise && <><s aria-label={`Instead of ${inr(l.monthlyPaise)}`}>{inr(l.monthlyPaise)}</s> </>}<b>{inr(per)}</b><span> / user / month</span><small className="s-muted">{months > 1 ? `${inr(whole)} per user, paid ${every}, ` : ''}{withGst ? 'GST included' : `plus ${p.gstPct}% GST`}</small></> : <b>Ask us</b>}</div>
                    {off > 0 && l.monthlyPaise && whole && <p className="s-save">You save {inr(l.monthlyPaise * months - whole)} per user {every}</p>}
                    <ul>
                      {l.features.map((f) => <li key={f}>{FEATURES[f as keyof typeof FEATURES] ?? f}</li>)}
                      {l.recordingRetentionDays > 0 && <li>Call recordings kept {l.recordingRetentionDays} days</li>}
                      <li>{l.maxBusinessLines ? `Up to ${l.maxBusinessLines} business lines` : 'Unlimited business lines'}</li>
                    </ul>
                    {p.signupEnabled && per ? <a href={`/buy?plan=${encodeURIComponent(l.code)}&cycle=${cycle}`} className="s-btn">Buy now</a> : null}
                    {p.signupEnabled ? <a href="/signup" className={per ? 's-btn ghost' : 's-btn'} style={per ? { marginTop: 8 } : undefined}>Start {p.trialDays}-day free trial</a> : <a href={DEMO_URL} className="s-btn">Request a demo</a>}
                  </div>
                );
              })}
            </div>
            {!!p.services.length && (
              <div className="s-services">
                <h2 className="s-h2">Setup services</h2>
                <div className="s-cards">{p.services.map((s) => <div key={s.code} className="s-card"><h3>{s.name}</h3>{s.description && <p>{s.description}</p>}<p><b>{s.pricePaise ? inr(s.pricePaise) : 'Quoted for your needs'}</b></p></div>)}</div>
              </div>
            )}
          </>
        )}
      </div></section>
    </>
  );
}
