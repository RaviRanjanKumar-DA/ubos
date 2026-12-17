/**
 * Platform Owner sales pipeline (website sign-ups). Pure functions, so the console list, its filters and the
 * tests agree on who counts as paid, on trial, lapsed or never finished signing up.
 */
import { channelOf, type Attribution } from './attribution';

export const SALES_FOLLOW = ['new', 'contacted', 'interested', 'not_interested'] as const;
export type SalesFollow = (typeof SALES_FOLLOW)[number];

/** paid: has a paid UBOS invoice · trial: free trial running · lapsed: trial or plan ended unpaid · started: asked for a code, never created the organization. */
export type SalesStage = 'paid' | 'trial' | 'lapsed' | 'started';
export const SALES_STAGES: Record<SalesStage, { label: string; tone: 'ok' | 'warn' | 'bad' | 'grey' }> = {
  paid: { label: 'Paid', tone: 'ok' },
  trial: { label: 'On trial (unpaid)', tone: 'warn' },
  lapsed: { label: 'Trial ended (unpaid)', tone: 'bad' },
  started: { label: 'Did not finish sign-up', tone: 'grey' },
};

export interface SalesStageInput {
  hasTenant: boolean; paidInvoices: number; subscriptionStatus: string | null; tenantStatus: string | null; endsAt: Date | null;
}

export function salesStage(i: SalesStageInput, now = new Date()): SalesStage {
  if (!i.hasTenant) return 'started';
  if (i.paidInvoices > 0) return 'paid';
  const ended = i.tenantStatus === 'suspended' || i.tenantStatus === 'cancelled' || i.subscriptionStatus === 'past_due' || i.subscriptionStatus === 'cancelled' || (!!i.endsAt && i.endsAt.getTime() < now.getTime());
  return ended ? 'lapsed' : 'trial';
}

/** The list filters in the console. "Needs follow-up" = everyone who has not paid and was not marked not interested. */
export type SalesFilter = 'follow' | 'due' | 'paid' | 'trial' | 'lapsed' | 'started' | 'all';
export interface SalesFilterRow { stage: SalesStage; followStatus: string; nextFollowUpAt: Date | string | null }
export function salesFilterTest(f: SalesFilter, r: SalesFilterRow, now = new Date()): boolean {
  switch (f) {
    case 'follow': return r.stage !== 'paid' && r.followStatus !== 'not_interested';
    case 'due': return r.stage !== 'paid' && r.followStatus !== 'not_interested' && !!r.nextFollowUpAt && new Date(r.nextFollowUpAt).getTime() <= now.getTime();
    case 'all': return true;
    default: return r.stage === f;
  }
}

/** Where the visitor first came from, in words ("Google", "Facebook / Instagram", "Search (SEO)", "Direct"). */
const CHANNEL_WORDS: Record<string, string> = { google: 'Google Ads', facebook: 'Facebook / Instagram', seo: 'Search (SEO)', social: 'Social media', email: 'Email' };
export function salesSource(a: Attribution | null | undefined): string {
  if (!a || !Object.keys(a).length) return 'Direct';
  const c = channelOf(a);
  if (c === 'other') return a.referrer ? hostOf(a.referrer) ?? 'Referral' : 'Direct';
  return CHANNEL_WORDS[c] ?? c.replace(/_/g, ' ').replace(/^\w/, (x) => x.toUpperCase());
}
const hostOf = (u: string) => { try { return new URL(u).host.replace(/^www\./, ''); } catch { return null; } };

/**
 * Cleans the first-visit details the website sends with a sign-up: only known attribution keys, short values,
 * and the referrer and landing page as bare http(s) addresses without query strings (they can carry personal data).
 */
export function cleanSignupAttribution(raw: unknown): Attribution | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const out: Attribution = {};
  for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'gclid', 'fbclid'] as const) {
    const v = r[k];
    if (typeof v === 'string' && v.trim()) out[k] = v.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, k.endsWith('clid') ? 200 : 100);
  }
  for (const k of ['referrer', 'landing_page'] as const) {
    const v = r[k];
    if (typeof v !== 'string' || v.length > 2000) continue;
    try { const u = new URL(v); if (u.protocol === 'http:' || u.protocol === 'https:') out[k] = `${u.origin}${u.pathname}`.slice(0, 300); } catch { /* not an address */ }
  }
  return Object.keys(out).length ? out : null;
}

export interface FunnelStep { visitors: number | null; signups: number; trials: number; paid: number; signupPct: number | null; paidPct: number }
export interface SalesFunnel { last30: FunnelStep; all: FunnelStep; trackingOn: boolean }
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0);

/**
 * Website funnel for the owner dashboard: visitors (from your own workspace's website tracking) → started a sign-up →
 * created a trial → paid. Counted by when the person first came (a cohort), for the last 30 days and all time.
 */
export function salesFunnel(leads: { stage: SalesStage; createdAt: Date }[], visitors: { last30: number; all: number } | null, now = new Date()): SalesFunnel {
  const since = now.getTime() - 30 * 86_400_000;
  const step = (inWindow: (d: Date) => boolean, seen: number | null): FunnelStep => {
    const l = leads.filter((x) => inWindow(x.createdAt));
    const signups = l.length, trials = l.filter((x) => x.stage !== 'started').length, paid = l.filter((x) => x.stage === 'paid').length;
    const visitors = seen;
    return { visitors, signups, trials, paid, signupPct: visitors === null ? null : pct(signups, visitors), paidPct: pct(paid, signups) };
  };
  return { last30: step((d) => d.getTime() >= since, visitors?.last30 ?? null), all: step(() => true, visitors?.all ?? null), trackingOn: !!visitors };
}
