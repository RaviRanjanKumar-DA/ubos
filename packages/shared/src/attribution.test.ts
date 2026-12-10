import { describe, expect, it } from 'vitest';
import { attributionFrom, channelOf, parseSpendRow, roiMetrics } from './attribution';

describe('attribution', () => {
  it('picks UTM tags, click ids and Facebook lead-ad names from any record', () => {
    expect(attributionFrom({ utm_source: ' Facebook ', utm_campaign: 'Diwali', gclid: '', fbclid: 'x1', other: 'y' })).toEqual({ utm_source: 'Facebook', utm_campaign: 'Diwali', fbclid: 'x1' });
    expect(attributionFrom({ campaign_name: 'Lead Gen Nov', ad_name: 'Video 1' })).toEqual({ utm_campaign: 'Lead Gen Nov', utm_content: 'Video 1' });
  });
  it('puts each enquiry under a channel', () => {
    expect(channelOf({ fbclid: 'a' })).toBe('facebook');
    expect(channelOf({ utm_source: 'IG' })).toBe('facebook');
    expect(channelOf({ gclid: 'a', utm_source: 'newsletter' })).toBe('google');
    expect(channelOf({ utm_medium: 'email', utm_source: 'ubos' })).toBe('email');
    expect(channelOf({}, 'indiamart')).toBe('indiamart');
    expect(channelOf({ referrer: 'https://www.google.co.in/' }, 'website_form')).toBe('seo');
    expect(channelOf({}, 'facebook_lead_ads')).toBe('facebook');
    expect(channelOf({}, 'walk_in')).toBe('walk_in');
    expect(channelOf({}, 'website_form')).toBe('website');
    expect(channelOf({ utm_source: 'Partner Site!' })).toBe('partner_site_');
  });
  it('works out cost per lead, cost per sale, ROI and ROAS', () => {
    expect(roiMetrics({ spendPaise: 100_000, leads: 20, won: 4, revenuePaise: 300_000, wonValuePaise: 0 })).toEqual({ cplPaise: 5000, cpsPaise: 25000, conversion: 20, roi: 200, roas: 3 });
    expect(roiMetrics({ spendPaise: 0, leads: 5, won: 1, revenuePaise: 1000, wonValuePaise: 0 })).toEqual({ cplPaise: null, cpsPaise: null, conversion: 20, roi: null, roas: null });
  });
  it('reads ad-spend CSV rows (Indian dates, ₹ amounts) and reports problems', () => {
    expect(parseSpendRow({ Date: '05/11/2026', Channel: 'Facebook', Campaign: 'Diwali', 'Amount': '₹1,250.50', Clicks: '1,200' })).toEqual({ day: '2026-11-05', channel: 'facebook', campaign: 'Diwali', amountPaise: 125050, clicks: 1200, impressions: null, errors: [] });
    expect(parseSpendRow({ date: 'yesterday', source: '', amount: 'x' }).errors.length).toBe(3);
  });
});
