import { describe, expect, it } from 'vitest';
import { apexOf, cleanHost, dnsRecords, inkOn, isOwnHost, pageSlug, picturesIn, readSiteWords, siteLink, siteMeta, sitePicture, starterPages, validateSiteBlocks, videoEmbed, whatsappLink } from './website';

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
describe('blocks', () => {
  it('keeps known fields only', () => {
    const r = validateSiteBlocks([{ type: 'hero', headline: ' Hi ', html: '<script>', link: '/contact' }, { type: 'gallery', items: [{ image: `file:${ID}`, x: 1 }] }]);
    expect(r.blocks).toEqual([{ type: 'hero', headline: 'Hi', link: '/contact' }, { type: 'gallery', items: [{ image: `file:${ID}` }] }]);
    expect(picturesIn(r.blocks)).toEqual([ID]);
  });
  it('says what is wrong', () => {
    expect(validateSiteBlocks([{ type: 'text' }]).error).toMatch(/Block 1 \(Text\).*empty/);
    expect(validateSiteBlocks([{ type: 'faq', items: [] }]).error).toMatch(/at least one/);
    expect(validateSiteBlocks([{ type: 'button', label: 'x', link: 'javascript:alert(1)' }]).error).toMatch(/must start/);
    expect(validateSiteBlocks([{ type: 'constructor' }]).error).toMatch(/unknown/);
    expect(validateSiteBlocks([{ type: 'form', formSlug: 'ab' }, { type: 'form', formSlug: 'cd' }]).error).toMatch(/one enquiry form/);
  });
  it('allows only safe links, pictures and videos', () => {
    for (const x of ['javascript:alert(1)', 'data:text/html,x', '//evil.in', '/\\evil.in', 'http://x.in', 'https://a:b@x.in', '/a/../b', 'mailto:a@b.in?cc=x']) expect(siteLink(x)).toBeNull();
    expect(['/', '/about', 'tel:+91 98220-12345', 'mailto:a@b.in', 'https://x.in/a'].map(siteLink)).toEqual(['/', '/about', 'tel:+919822012345', 'mailto:a@b.in', 'https://x.in/a']);
    expect(sitePicture('file:../../x')).toBeNull(); expect(sitePicture('data:image/svg+xml,x')).toBeNull();
    expect(videoEmbed('https://youtu.be/dQw4w9WgXcQ')).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
    expect(videoEmbed('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3')).toContain('/dQw4w9WgXcQ'); expect(videoEmbed('https://vimeo.com/76979871')).toContain('76979871');
    expect(videoEmbed('https://evil.in/embed/dQw4w9WgXcQ')).toBeNull(); expect(videoEmbed('https://youtube.com.evil.in/watch?v=dQw4w9WgXcQ')).toBeNull();
  });
});
describe('starting pages', () => {
  it('are valid in both languages, with and without AI words', () => {
    const words = readSiteWords({ headline: '<b>Sweets</b>', sub: 's', about: 'a', services: [{ title: 'Laddu', text: 'Fresh' }, { title: 'x' }, null], points: ['p', 3], faq: [{ q: 'q', a: 'a' }] });
    expect(words.services).toHaveLength(1); expect(words.points).toEqual(['p']); expect(words.headline).not.toContain('<');
    for (const l of ['en', 'hi'] as const) for (const w of [undefined, words, readSiteWords(null)]) for (const p of starterPages('Shop', l, 'contact-form', w)) expect(validateSiteBlocks(p.blocks)).toEqual({ blocks: p.blocks });
  });
  it('gives free addresses and a search text', () => {
    expect(pageSlug('About us', ['about-us'])).toBe('about-us-2'); expect(pageSlug('हमारे', ['page'])).toBe('page-2');
    const [home, about] = starterPages('Shop', 'en', null);
    const site = { name: 'Shop', info: { tagline: 'Best' } as never };
    expect(siteMeta(site, home).title).toBe('Shop | Best'); expect(siteMeta(site, about).title).toBe('About us | Shop');
    expect(siteMeta(site, { ...about, seoDescription: 'x'.repeat(300) }).description).toHaveLength(158);
  });
});
describe('domains', () => {
  it('reads what people type', () => {
    expect(cleanHost(' https://www.Shop.co.in/abc ')).toBe('shop.co.in'); expect(cleanHost('दुकान.भारत')).toMatch(/^xn--.*\.xn--/);
    for (const x of ['', 'shop', '1.2.3.4', 'a@b.in', 'shop.in:8080', 'x.localhost', '-a.in', 'a..in', '127.0.0.1.', 'x.local']) expect(cleanHost(x)).toBeNull();
  });
  it('gives the DNS records for a main domain and a part of one', () => {
    expect(apexOf('a.shop.co.in')).toBe('shop.co.in'); expect(apexOf('a.shop.in')).toBe('shop.in');
    expect(dnsRecords('shop.co.in', '1.1.1.1', 't').map((r) => `${r.type} ${r.name} ${r.value}`)).toEqual(['A @ 1.1.1.1', 'CNAME www shop.co.in', 'TXT _ubos ubos-verify=t']);
    expect(dnsRecords('offers.shop.in', '1.1.1.1', 't').map((r) => `${r.type} ${r.name}`)).toEqual(['A offers', 'TXT _ubos.offers']);
  });
  it('knows our own addresses', () => {
    for (const h of ['ubos.in', 'www.ubos.in', 'admin.ubos.in', 'UBOS.in:443', 'localhost:3030', '10.0.0.4:3030', 'pc']) expect(isOwnHost(h, 'https://ubos.in')).toBe(true);
    for (const h of ['shop.in', 'ubos.in.evil.com', 'notubos.in']) expect(isOwnHost(h, 'https://ubos.in')).toBe(false);
    expect(isOwnHost('shop.in', 'http://localhost:3030')).toBe(true);
  });
});
it('small helpers', () => {
  expect(whatsappLink('098220 12345')).toBe('https://wa.me/919822012345'); expect(whatsappLink('12')).toBeNull();
  expect(inkOn('#0f5c4a')).toBe('#ffffff'); expect(inkOn('#ffd400')).toBe('#111111');
});
