import { describe, expect, it } from 'vitest';
import { cleanDomain, cleanUrl, companyFromDomain, companyFromEmail, emailDomain, hostAllowed, isNewVisit, parseGstin, validVisitorId } from './enrich';

describe('enrichment', () => {
  it('guesses a company from business email only', () => {
    expect(emailDomain('A@Sharma-Traders.co.in')).toBe('sharma-traders.co.in');
    expect(companyFromEmail('a@sharma-traders.co.in')).toEqual({ domain: 'sharma-traders.co.in', company: 'Sharma Traders' });
    expect(companyFromEmail('x@gmail.com')).toBeNull();
    expect(companyFromEmail('bad')).toBeNull();
    expect(companyFromDomain('https://www.acme.com/about')).toBe('Acme');
    expect(companyFromDomain('mail.infotech.in')).toBe('Infotech');
    expect(cleanDomain('ftp')).toBeNull();
  });
  it('reads a GSTIN', () => {
    const g = parseGstin('27AAPFU0939F1ZV');
    expect(g.valid).toBe(true);
    if (g.valid) { expect(g.state).toBe('Maharashtra'); expect(g.pan).toBe('AAPFU0939F'); expect(g.holderType).toBe('Firm / LLP'); }
    expect(parseGstin('27AAPFU0939F1ZX').valid).toBe(false);
  });
  it('cleans page addresses and checks hosts', () => {
    expect(cleanUrl('https://Acme.com/p?a=1&utm_source=fb&email=x@y.com#top')).toBe('https://acme.com/p?utm_source=fb');
    expect(cleanUrl('javascript:alert(1)')).toBeNull();
    expect(hostAllowed('shop.acme.com', ['acme.com'])).toBe(true);
    expect(hostAllowed('acme.com.evil.io', ['acme.com'])).toBe(false);
    expect(hostAllowed('notacme.com', ['acme.com'])).toBe(false);
  });
  it('counts visits and checks ids', () => {
    const t = new Date('2026-12-10T10:00:00Z');
    expect(isNewVisit(null, t)).toBe(true);
    expect(isNewVisit(new Date(t.getTime() - 10 * 60000), t)).toBe(false);
    expect(isNewVisit(new Date(t.getTime() - 31 * 60000), t)).toBe(true);
    expect(validVisitorId('abc')).toBe(false);
    expect(validVisitorId('0f8e2a6c-1b3d-4c5e-9f70-1234567890ab')).toBe(true);
  });
});
