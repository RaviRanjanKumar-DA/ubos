import { describe, expect, it } from 'vitest';
import { EMPTY_CONTACT, LOGO_ICON_KEYS, LOGO_PALETTES, cardVcard, iconsFor, initials, letterheadMissing, logoSvg, quickLogos, quickNames, readLogoIdeas, readNameIdeas, type LogoSpec } from './brand-kit';

const measure = (t: string, size: number) => t.length * size * 0.6;
const spec: LogoSpec = { name: 'Asha Sweets', tagline: 'Since 1990', icon: 'food', shape: 'circle', font: 'poppins', layout: 'side', color: '#7a1f2b', accent: '#c79a3b' };
const lum = (hex: string) => { const [r, g, b] = [1, 3, 5].map((i) => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };

describe('logo', () => {
  it('escapes the name, so text can never become drawing code', () => {
    const { svg } = logoSvg({ ...spec, name: '<script>x</script>&"', tagline: "a'<b>" }, measure);
    expect(svg).not.toMatch(/<script|<b>/);
    expect(svg).toContain('&#60;script&#62;');
  });
  it('fits the name and tagline in every layout', () => {
    for (const layout of ['side', 'stacked', 'text'] as const) expect(logoSvg({ ...spec, layout, name: 'A long business name here' }, measure).width).toBeGreaterThan(measure('A long business name here', 72));
  });
  it('one-colour versions use no other colour', () => {
    expect(logoSvg(spec, measure, { ink: 'black' }).svg).not.toMatch(/7a1f2b|c79a3b/);
    expect(logoSvg({ ...spec, shape: 'none' }, measure, { ink: 'white' }).svg).not.toMatch(/#111111|7a1f2b/);
  });
  it('takes initials in English and Hindi', () => {
    expect(initials('Asha Sweets Pvt')).toBe('AS');
    expect(initials('(shree) ganesh')).toBe('SG');
    expect(initials('मीरा किचन')).toBe('मीकि');
  });
  it('makes different logos every round, with pictures that fit', () => {
    const a = quickLogos('Gyan', '', 'coaching classes'), b = quickLogos('Gyan', '', 'coaching classes', 1);
    expect(new Set([...a, ...b].map((s) => JSON.stringify(s))).size).toBe(16);
    expect(a[0].icon).toBe('study');
    expect(iconsFor('xyz').every((i) => LOGO_ICON_KEYS.includes(i))).toBe(true);
  });
  it('main colours read well on white (4.5:1)', () => { for (const [c] of Object.values(LOGO_PALETTES)) expect(1.05 / (lum(c) + 0.05)).toBeGreaterThan(4.5); });
});

describe('ideas', () => {
  it('drops repeated and empty names and markup', () => {
    expect(readNameIdeas({ ideas: [{ name: ' Gyan  Setu ', meaning: 'x', tagline: 'y' }, { name: 'gyan setu' }, { name: '' }, null, { name: '<b>Hi</b>' }] }).map((i) => i.name)).toEqual(['Gyan Setu', 'b Hi /b']);
    expect(readNameIdeas({} as never)).toEqual([]);
  });
  it('drops logo choices that are not on our lists', () => {
    const ok = { icon: 'study', shape: 'circle', font: 'mukta', layout: 'side', palette: 'blue', why: 'w' };
    expect(readLogoIdeas({ ideas: [ok, { ...ok, icon: 'constructor' }, { ...ok, palette: 'toString' }, null] }, 'Gyan', '')).toHaveLength(1);
  });
  it('makes simple names without AI', () => { expect(new Set(quickNames('gyan').map((n) => n.name)).size).toBe(8); expect(quickNames(' ')).toEqual([]); });
});

describe('paper', () => {
  it('knows what a company and an LLP must print', () => {
    expect(letterheadMissing('private_limited', EMPTY_CONTACT)).toContain('regNo');
    expect(letterheadMissing('llp', EMPTY_CONTACT)).toEqual(['legalName', 'address', 'regNo']);
    expect(letterheadMissing('proprietorship', EMPTY_CONTACT)).toEqual([]);
  });
  it('keeps line breaks and separators inside their field in the QR contact', () => {
    const v = cardVcard({ name: 'Ravi;K\nTEL:999', title: '', phone: '+91 94000-11111', email: 'r@x.in' }, 'A, B', { website: 'x.in' });
    expect(v).toContain('FN:Ravi\\;K\\nTEL:999'); expect(v).toContain('TEL:+919400011111'); expect(v).toContain('URL:https://x.in'); expect(v.split('\n').filter((l) => l.startsWith('TEL'))).toHaveLength(1);
  });
});
