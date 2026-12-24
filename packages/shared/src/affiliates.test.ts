import { describe, expect, it } from 'vitest';
import { affiliateOrg, cleanRef, commissionWords, newRefCode, withRef } from './affiliates';

describe('affiliate links', () => {
  it('makes codes that are accepted again, also in capitals', () => {
    const c = newRefCode(Math.random);
    expect(cleanRef(c)).toBe(c);
    expect(cleanRef(` ${c.toUpperCase()} `)).toBe(c);
    expect(newRefCode(() => 0.9999)).toHaveLength(7);
    for (const bad of ['', 'abc', 'abcdef!', 'abcdefgh', null, 5, 'abcdefl']) expect(cleanRef(bad)).toBeNull();
  });
  it('knows which pages can be shared', () => {
    expect(affiliateOrg('/e/acme/yoga-class')).toBe('acme');
    expect(affiliateOrg('/lp/acme/offer')).toBe('acme');
    for (const p of ['/e/acme', '/e/acme/t/secret', '/portal/acme', '/app/leads/1', '/']) expect(affiliateOrg(p)).toBeNull();
  });
  it('adds the code to a link and says the commission in words', () => {
    expect(withRef('https://x.in/e/a/b', 'abcdefg')).toBe('https://x.in/e/a/b?ref=abcdefg');
    expect(withRef('https://x.in/e/a/b?x=1', 'abcdefg')).toBe('https://x.in/e/a/b?x=1&ref=abcdefg');
    expect(commissionWords(10, 50_000)).toBe('10% of the sale + ₹500 per sale');
    expect(commissionWords(0, 0)).toBe('');
  });
});
