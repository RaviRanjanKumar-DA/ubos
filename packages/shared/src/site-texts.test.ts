import { describe, expect, it } from 'vitest';
import { CONNECTION_FIELDS, CONNECTION_KEY_NAMES } from './connection-keys';
import { FAQS, HERO_CHIPS, INDUSTRIES } from './site-content';
import { FEATURE_GROUPS, SITE_FEATURES } from './site-features';
import { SITE_TEXT_LIMITS, cleanSiteTexts, isSiteLink, shownFaqs, shownIndustries, withOwnWords } from './site-texts';

describe('the owner’s own words on the website', () => {
  it('without any the website keeps its texts', () => {
    const t = cleanSiteTexts(null);
    expect(shownFaqs(t)).toBe(FAQS);
    expect(shownIndustries(t)).toEqual(INDUSTRIES);
    expect(withOwnWords(FEATURE_GROUPS, t)).toEqual(FEATURE_GROUPS);
  });
  it('the texts that come with UBOS fit the same limits', () => {
    for (const f of FAQS) { expect(f.q.length).toBeLessThanOrEqual(SITE_TEXT_LIMITS.q); expect(f.a.length).toBeLessThanOrEqual(SITE_TEXT_LIMITS.a); }
    for (const f of SITE_FEATURES) { expect(f.title.length).toBeLessThanOrEqual(SITE_TEXT_LIMITS.title); expect(f.text.length).toBeLessThanOrEqual(SITE_TEXT_LIMITS.text); }
    expect(FAQS.length).toBeLessThanOrEqual(SITE_TEXT_LIMITS.faqs);
    for (const c of HERO_CHIPS) expect(SITE_FEATURES.some((f) => f.id === c.id)).toBe(true);
  });
  it('own words replace only what they name', () => {
    const t = cleanSiteTexts({ features: { courses: { title: 'Classes', text: '' }, nope: { title: 'x' } }, hidden: ['travel', 'nope'], faqs: [] });
    const f = withOwnWords(FEATURE_GROUPS, t).flatMap((g) => g.features).find((x) => x.id === 'courses')!;
    expect([f.title, f.text]).toEqual(['Classes', SITE_FEATURES.find((x) => x.id === 'courses')!.text]);
    expect(Object.keys(t.features)).toEqual(['courses']);
    expect(t.hidden).toEqual(['travel']);
    expect(shownFaqs(t)).toEqual([]);
  });
  it('only real links stay', () => {
    for (const ok of ['/f/my/demo', 'https://example.com/a?b=c']) expect(isSiteLink(ok)).toBe(true);
    for (const bad of ['javascript:alert(1)', '//evil.example', 'http://example.com', '/\\evil.example', 'https://a@b.c', 'data:text/html,x', '']) expect(isSiteLink(bad)).toBe(false);
    expect(cleanSiteTexts({ demoUrl: 'javascript:alert(1)' }).demoUrl).toBe('');
  });
});
describe('connection keys', () => {
  it('never includes a setting that protects the server itself', () => {
    for (const n of CONNECTION_KEY_NAMES) expect(n).not.toMatch(/DATABASE|JWT|ENCRYPTION|LOOKUP|COOKIE|PROXY|APP_ENV|NODE|STANDIN/);
  });
  it('takes proper values and refuses line breaks', () => {
    for (const f of Object.values(CONNECTION_FIELDS).flat()) expect(f.match!.test('abc\r\nBcc: x')).toBe(false);
    const from = CONNECTION_FIELDS.email.find((f) => f.name === 'MAIL_FROM')!;
    expect(from.match!.test('UBOS <no-reply@ubos.in>')).toBe(true);
    expect(from.match!.test('no-reply')).toBe(false);
  });
});
