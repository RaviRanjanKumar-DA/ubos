import { describe, expect, it } from 'vitest';
import { cleanSignupAttribution, salesFilterTest, salesSource, salesStage } from './sales-leads';

const now = new Date('2027-01-10T06:00:00Z');
const base = { hasTenant: true, paidInvoices: 0, subscriptionStatus: 'trialing', tenantStatus: 'trial', endsAt: new Date('2027-01-20T00:00:00Z') };

describe('sales leads', () => {
  it('works out paid, trial, lapsed and unfinished sign-ups', () => {
    expect(salesStage({ ...base, hasTenant: false }, now)).toBe('started');
    expect(salesStage(base, now)).toBe('trial');
    expect(salesStage({ ...base, endsAt: new Date('2027-01-09T00:00:00Z') }, now)).toBe('lapsed');
    expect(salesStage({ ...base, tenantStatus: 'suspended' }, now)).toBe('lapsed');
    expect(salesStage({ ...base, paidInvoices: 1, tenantStatus: 'suspended' }, now)).toBe('paid');
  });
  it('filters the follow-up list', () => {
    const r = (stage: 'paid' | 'trial' | 'started', followStatus = 'new', nextFollowUpAt: string | null = null) => ({ stage, followStatus, nextFollowUpAt });
    expect(salesFilterTest('follow', r('trial'), now)).toBe(true);
    expect(salesFilterTest('follow', r('paid'), now)).toBe(false);
    expect(salesFilterTest('follow', r('started', 'not_interested'), now)).toBe(false);
    expect(salesFilterTest('due', r('trial', 'contacted', '2027-01-10T05:00:00Z'), now)).toBe(true);
    expect(salesFilterTest('due', r('trial', 'contacted', '2027-01-11T05:00:00Z'), now)).toBe(false);
    expect(salesFilterTest('started', r('started'), now)).toBe(true);
  });
  it('names where the visitor came from', () => {
    expect(salesSource(null)).toBe('Direct');
    expect(salesSource({ gclid: 'x' })).toBe('Google Ads');
    expect(salesSource({ utm_source: 'instagram' })).toBe('Facebook / Instagram');
    expect(salesSource({ referrer: 'https://www.google.com/' })).toBe('Search (SEO)');
    expect(salesSource({ referrer: 'https://www.partner-blog.in/post' })).toBe('partner-blog.in');
    expect(salesSource({ utm_source: 'newsletter_dec' })).toBe('Newsletter dec');
  });
  it('keeps only safe first-visit details', () => {
    expect(cleanSignupAttribution('x')).toBeNull();
    expect(cleanSignupAttribution({ evil: 'x' })).toBeNull();
    expect(cleanSignupAttribution({ utm_source: ' google<script> ', referrer: 'https://a.com/p?email=me@x.com', landing_page: 'javascript:alert(1)', other: 1 }))
      .toEqual({ utm_source: 'googlescript', referrer: 'https://a.com/p' });
    expect(cleanSignupAttribution({ utm_campaign: 'x'.repeat(500) })?.utm_campaign).toHaveLength(100);
  });
});

import { salesFunnel } from './sales-leads';
describe('sales funnel', () => {
  it('counts visitors, sign-ups, trials and paid for 30 days and all time', () => {
    const d = (days: number) => new Date(now.getTime() - days * 86_400_000);
    const leads = [{ stage: 'paid' as const, createdAt: d(2) }, { stage: 'trial' as const, createdAt: d(5) }, { stage: 'started' as const, createdAt: d(40) }, { stage: 'paid' as const, createdAt: d(90) }];
    const f = salesFunnel(leads, { last30: 4, all: 5 }, now);
    expect(f.last30).toEqual({ visitors: 4, signups: 2, trials: 2, paid: 1, signupPct: 50, paidPct: 50 });
    expect(f.all).toEqual({ visitors: 5, signups: 4, trials: 3, paid: 2, signupPct: 80, paidPct: 50 });
    expect(salesFunnel(leads, null, now).last30.visitors).toBeNull();
  });
});
