'use client';

import { useState } from 'react';
import { commissionWords } from '@ubos/shared';
import { inr } from '@/lib/money';
import { portalApi } from '@/lib/portal';
import { ShareLinks, type Sharing } from '@/components/partners/ShareLinks';
import { Badge, Button, Message, Stat, StatRow } from '@/components/ui';

interface Earnings { leads: number; pendingPaise: number; approvedPaise: number; paidPaise: number; commissions: { id: string; who: string; what: string | null; amountPaise: number; status: string; createdAt: string; paidRef: string | null }[] }
interface Offer { commissionPct: number; commissionFlatPaise: number; terms: string | null; review: boolean }
export type AffiliateState = { status: 'off' } | ({ status: 'none' | 'requested' | 'declined' | 'paused' } & Offer) | ({ status: 'active'; sharing: Sharing; earnings: Earnings } & Offer);
const STATUS: Record<string, [string, 'warn' | 'ok' | 'grey']> = { pending: ['Being checked', 'warn'], approved: ['To be paid', 'ok'], paid: ['Paid', 'ok'], cancelled: ['Cancelled', 'grey'] };
const NOTE: Record<string, string> = { requested: 'We have your request. You will get an email when it is accepted.', declined: 'Your request was not accepted this time. Please contact us if you have a question.', paused: 'Your links are paused just now. Please contact us.' };

/** Customer portal, "Earn with us" (8.5): join the affiliate program, share links and follow the earnings. */
export function PortalAffiliate({ org, state, reload }: { org: string; state: AffiliateState; reload: () => Promise<unknown> }) {
  const [agreed, setAgreed] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  if (state.status === 'off') return null;
  const rate = commissionWords(state.commissionPct, state.commissionFlatPaise);
  const join = async () => {
    setBusy(true); setErr('');
    try { await portalApi(org, '/affiliate/join', { method: 'POST', body: { accept: true } }); await reload(); } catch (e) { setErr(e instanceof Error ? e.message : 'Could not join'); }
    setBusy(false);
  };
  if (state.status === 'none') return (
    <div className="flex flex-col items-start gap-3">
      <h2 className="m-0 text-lg">Share and earn {rate}</h2>
      <p className="m-0">Share your own link with friends and followers. When someone buys through it, you earn.</p>
      {state.terms && <div className="max-h-60 w-full overflow-y-auto rounded-md border border-solid border-border p-3 text-sm whitespace-pre-wrap">{state.terms}</div>}
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />{state.terms ? 'I have read the rules above and agree' : 'I want to join and share links'}</label>
      <Message kind="error">{err}</Message>
      <Button disabled={!agreed || busy} onClick={join}>{busy ? 'Joining…' : 'Join'}</Button>
      {state.review && <span className="text-xs text-muted-foreground">We look at each request before links start working.</span>}
    </div>
  );
  if (state.status !== 'active') return <p className="m-0">{NOTE[state.status]}</p>;
  const e = state.earnings;
  return (
    <div className="flex flex-col gap-4">
      {rate && <p className="m-0">You earn <b>{rate}</b>.</p>}
      <StatRow><Stat label="People you brought" value={e.leads} /><Stat label="Being checked" value={inr(e.pendingPaise)} /><Stat label="To be paid" value={inr(e.approvedPaise)} /><Stat label="Paid" value={inr(e.paidPaise)} /></StatRow>
      {state.sharing.on && <ShareLinks sharing={state.sharing} onPayTo={(payTo) => portalApi(org, '/affiliate/pay-to', { method: 'PUT', body: { payTo } })} />}
      {!!e.commissions.length && (
        <ul className="m-0 list-none divide-y divide-border p-0">
          {e.commissions.map((c) => <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"><span>{c.who}{c.what && ` · ${c.what}`}<span className="block text-xs text-muted-foreground">{new Date(c.createdAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' })}{c.paidRef && ` · ${c.paidRef}`}</span></span><span><b>{inr(c.amountPaise)}</b> <Badge tone={STATUS[c.status]?.[1] ?? 'grey'}>{STATUS[c.status]?.[0] ?? c.status}</Badge></span></li>)}
        </ul>
      )}
    </div>
  );
}
