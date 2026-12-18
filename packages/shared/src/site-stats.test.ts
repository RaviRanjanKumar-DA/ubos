import { describe, expect, it } from 'vitest';
import { cleanSitePath, dayList, deviceOf, isBotAgent, parseSiteHit, referrerHost, siteFunnel } from './site-stats';

const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const OWN = ['ubos.in'];

describe('site stats', () => {
  it('leaves out bots and empty agents', () => {
    expect(isBotAgent(CHROME)).toBe(false);
    expect(isBotAgent(IPHONE)).toBe(false);
    expect(isBotAgent('Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)')).toBe(true);
    expect(isBotAgent('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/120 Safari/537.36')).toBe(true);
    expect(isBotAgent('curl/8.0')).toBe(true);
    expect(isBotAgent(undefined)).toBe(true);
  });
  it('tells the device', () => {
    expect(deviceOf(IPHONE)).toBe('mobile');
    expect(deviceOf(CHROME)).toBe('desktop');
    expect(deviceOf('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15')).toBe('tablet');
  });
  it('keeps only a clean path', () => {
    expect(cleanSitePath('/Pricing/?email=a@b.com#x')).toBe('/pricing');
    expect(cleanSitePath('/')).toBe('/');
    expect(cleanSitePath('/sign/3f2a9c1e-4b5d-4e6f-8a9b-0c1d2e3f4a5b')).toBe('/sign/:id');
    expect(cleanSitePath('/x/me@mail.com')).toBe('/x/:id');
    expect(cleanSitePath('https://evil.com/')).toBeNull();
    expect(cleanSitePath('//evil.com')).toBeNull();
    expect(cleanSitePath('/<script>')).toBeNull();
    expect(cleanSitePath(42)).toBeNull();
  });
  it('keeps only the host of another website as referrer', () => {
    expect(referrerHost('https://www.google.com/search?q=crm', OWN)).toBe('google.com');
    expect(referrerHost('https://ubos.in/pricing', OWN)).toBeNull();
    expect(referrerHost('https://api.ubos.in/', OWN)).toBeNull();
    expect(referrerHost('javascript:alert(1)', OWN)).toBeNull();
  });
  it('works out where the visit came from on its first page only', () => {
    expect(parseSiteHit(JSON.stringify({ p: '/', l: 1, r: 'https://www.google.com/' }), OWN)?.source).toBe('Search (SEO)');
    expect(parseSiteHit({ p: '/pricing', l: 1, utm_source: 'google', utm_campaign: 'Diwali', gclid: 'x' }, OWN)).toMatchObject({ source: 'Google Ads', campaign: 'Diwali', landing: true });
    expect(parseSiteHit({ p: '/', l: 1, r: 'https://www.linkedin.com/feed' }, OWN)).toMatchObject({ source: 'Social media', referrer: 'linkedin.com' });
    expect(parseSiteHit({ p: '/', l: 1, r: 'https://somebloggers.in/post' }, OWN)?.source).toBe('somebloggers.in');
    expect(parseSiteHit({ p: '/', l: 1 }, OWN)?.source).toBe('Direct');
    expect(parseSiteHit({ p: '/features', r: 'https://google.com/' }, OWN)).toMatchObject({ source: 'Internal', referrer: null });
    expect(parseSiteHit('not json', OWN)).toBeNull();
    expect(parseSiteHit({ p: 'http://x' }, OWN)).toBeNull();
  });
  it('lists every day in a range', () => {
    expect(dayList('2026-12-30', '2027-01-02')).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
  });
  it('builds the funnel', () => {
    const f = siteFunnel({ visitors: 200, started: 20, orgs: 10, paid: 2 });
    expect(f.map((s) => s.pctOfPrev)).toEqual([100, 10, 50, 20]);
    expect(f[3].pctOfFirst).toBe(1);
    expect(siteFunnel({ visitors: 0, started: 0, orgs: 0, paid: 0 })[1].pctOfPrev).toBe(0);
  });
});
