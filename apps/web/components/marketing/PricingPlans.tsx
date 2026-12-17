'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { FEATURES } from '@ubos/shared';
import { api } from '@/lib/api';
import { DEMO_URL } from '@/lib/site';

interface Licence { code: string; name: string; description: string | null; monthlyPaise: number | null; annualPaise: number | null; annualDiscountPct: number; features: string[]; maxBusinessLines: number | null; recordingRetentionDays: number }
export interface Pricing { gstPct: number; trialDays: number; signupEnabled: boolean; licences: Licence[]; services: { code: string; name: string; description: string | null; pricePaise: number | null }[] }
const inr = (p: number) => `₹${Math.round(p / 100).toLocaleString('en-IN')}`;

/**
 * Plans and prices as set in the Platform Console. The server page passes them in (so they are in the HTML for
 * visitors and search engines, and nothing jumps when they arrive); only if the server could not reach the API does
 * the browser load them itself.
 */
export function PricingPlans({ initial }: { initial: Pricing | null }) {
  const [p, setP] = useState<Pricing | null>(initial);
  const [err, setErr] = useState(false);
  const [yearly, setYearly] = useState(false);
  useEffect(() => { if (!initial) api<Pricing>('/public/v1/signup/pricing', { tenant: '' }).then(setP).catch(() => setErr(true)); }, [initial]);
  return (
    <>
      <section className="s-page-head"><div className="s-wrap"><h1>Simple pricing per user</h1><p>Pay for the people who use UBOS. Prices exclude GST{p ? ` (${p.gstPct}%)` : ''}.</p>
        <div className="s-toggle" role="group" aria-label="Billing period"><button className={!yearly ? 'on' : ''} onClick={() => setYearly(false)}>Monthly</button><button className={yearly ? 'on' : ''} onClick={() => setYearly(true)}>Yearly</button></div>
      </div></section>
      <section className="s-sec"><div className="s-wrap">
        {err ? <p className="s-center">Prices could not be loaded. <a href={DEMO_URL}>Ask us for a quote</a>.</p> : !p ? <p className="s-center" style={{ minHeight: 640 }}>Loading…</p> : (
          <>
            <div className="s-plans">
              {p.licences.map((l) => {
                const per = yearly ? (l.annualPaise ? l.annualPaise / 12 : null) : l.monthlyPaise;
                return (
                  <div key={l.code} className="s-plan">
                    <h2>{l.name}</h2>
                    {l.description && <p className="s-muted">{l.description}</p>}
                    <div className="s-price">{per ? <><b>{inr(per)}</b><span> / user / month</span>{yearly && l.annualPaise && <small className="s-muted"> · billed {inr(l.annualPaise)} per user yearly</small>}</> : <b>Ask us</b>}</div>
                    {yearly && l.annualDiscountPct > 0 && <p className="s-save">Save {l.annualDiscountPct}% with yearly billing</p>}
                    <ul>
                      {l.features.map((f) => <li key={f}>{FEATURES[f as keyof typeof FEATURES] ?? f}</li>)}
                      {l.recordingRetentionDays > 0 && <li>Call recordings kept {l.recordingRetentionDays} days</li>}
                      <li>{l.maxBusinessLines ? `Up to ${l.maxBusinessLines} business lines` : 'Unlimited business lines'}</li>
                    </ul>
                    {p.signupEnabled && per ? <Link href={`/buy?plan=${encodeURIComponent(l.code)}&cycle=${yearly ? 'annual' : 'quarterly'}`} className="s-btn">Buy now</Link> : null}
                    {p.signupEnabled ? <Link href="/signup" className={per ? 's-btn ghost' : 's-btn'} style={per ? { marginTop: 8 } : undefined}>Start {p.trialDays}-day free trial</Link> : <a href={DEMO_URL} className="s-btn">Request a demo</a>}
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
