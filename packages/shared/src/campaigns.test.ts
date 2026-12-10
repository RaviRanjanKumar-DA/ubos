import { describe, expect, it } from 'vitest';
import { bestHour, fillTags, nextAtHour, renderEmail, slugify, validateEmailBlocks, validateLandingBlocks, withUtm } from './campaigns';

describe('email campaigns', () => {
  it('validates builder blocks and refuses unsafe links', () => {
    expect(validateEmailBlocks([]).error).toBeTruthy();
    expect(validateEmailBlocks([{ type: 'button', label: 'Go', url: 'javascript:alert(1)' }]).error).toMatch(/https/);
    expect(validateEmailBlocks([{ type: 'heading', text: 'Hi' }, { type: 'spacer', size: 500 }]).blocks).toEqual([{ type: 'heading', text: 'Hi' }, { type: 'spacer', size: 80 }]);
  });
  it('fills merge tags', () => {
    expect(fillTags('Hi {{first_name}} from {{org}} {{bad}}', { name: 'Ravi Kumar', org: 'Batraa' })).toBe('Hi Ravi from Batraa ');
    expect(fillTags('Hi {{first_name}}', { name: '' })).toBe('Hi there');
  });
  it('renders escaped HTML with tracked links, open pixel and unsubscribe', () => {
    const { html, text } = renderEmail([
      { type: 'heading', text: 'Hello {{first_name}} <script>' },
      { type: 'text', text: 'Read **this** [here](https://x.test/a?b=1&c=2)' },
      { type: 'button', label: 'Book', url: 'https://x.test/book' },
    ], { org: 'Batraa', person: { name: 'Ravi K' }, wrapLink: (u) => `https://t.test/c?u=${encodeURIComponent(u)}`, openPixelUrl: 'https://t.test/o.gif', unsubscribeUrl: 'https://t.test/u' });
    expect(html).toContain('Hello Ravi &lt;script&gt;');
    expect(html).not.toContain('<script>');
    expect(html).toContain('<strong>this</strong>');
    expect(html).toContain('https://t.test/c?u=' + encodeURIComponent('https://x.test/a?b=1&c=2').replace(/&/g, '&amp;'));
    expect(html).toContain('https://t.test/o.gif');
    expect(html).toContain('Unsubscribe');
    expect(text).toContain('Book: https://x.test/book');
    expect(text).toContain('Unsubscribe: https://t.test/u');
  });
  it('adds UTM tags without overwriting', () => {
    expect(withUtm('https://x.test/p?utm_source=fb', 'diwali')).toBe('https://x.test/p?utm_source=fb&utm_medium=email&utm_campaign=diwali');
  });
  it('picks the best hour and the next time at that hour (India time)', () => {
    expect(bestHour([19, 19, 9])).toBe(19);
    expect(bestHour([], [14, 14, 11])).toBe(14);
    expect(bestHour([2, 2])).toBe(8);
    expect(bestHour([])).toBe(10);
    expect(nextAtHour(new Date('2026-11-28T03:00:00Z'), 10).toISOString()).toBe('2026-11-28T04:30:00.000Z'); // 8:30 → 10:00 IST
    expect(nextAtHour(new Date('2026-11-28T06:00:00Z'), 10).toISOString()).toBe('2026-11-29T04:30:00.000Z'); // after 10 → tomorrow
  });
});

describe('landing pages', () => {
  it('validates blocks: one form, safe links', () => {
    expect(validateLandingBlocks([{ type: 'hero', headline: 'Vastu audit' }, { type: 'form', formSlug: 'enquiry' }]).blocks.length).toBe(2);
    expect(validateLandingBlocks([{ type: 'form', formSlug: 'a1' }, { type: 'form', formSlug: 'b2' }]).error).toMatch(/one enquiry form/);
    expect(validateLandingBlocks([{ type: 'image', url: 'data:image/png;base64,xx' }]).error).toMatch(/https/);
  });
  it('makes slugs', () => { expect(slugify('Diwali Offer 2026 — Vastu!')).toBe('diwali-offer-2026-vastu'); });
});
