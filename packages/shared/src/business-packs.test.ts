import { describe, expect, it } from 'vitest';
import { BUSINESS_PACKS, missingOf, packByKey, packHidden, stageKinds } from './business-packs';
import { BUSINESS_LINES } from './catalog';
import { FIELD_TYPE_KEYS } from './fields';
import { BUSINESS_PAGES, MENU_ALWAYS, NAV, cleanHidden, hiddenFor, navPageOf, shorterNav } from './nav';

describe('business packs', () => {
  it('has the four asked for, and every ready business line except "other" has one', () => {
    for (const k of ['education', 'healthcare', 'retail', 'design_services']) expect(packByKey(k)).not.toBeNull();
    for (const l of BUSINESS_LINES) if (l.template !== 'other') expect(packByKey(l.template), l.name).not.toBeNull();
    expect(packByKey('nothing')).toBeNull();
  });
  for (const p of BUSINESS_PACKS) {
    it(`${p.key}: fits the limits of the app`, () => {
      const names = p.stages.map((s) => s.name.toLowerCase());
      expect(new Set(names).size).toBe(names.length);
      expect(p.stages.every((s) => s.name.length <= 40)).toBe(true);
      const k = stageKinds(p);
      expect(k.filter((s) => s.isWon)).toHaveLength(1);
      expect(k.filter((s) => s.isLost)).toHaveLength(1);
      const win = k.filter((s) => !s.isWon && !s.isLost).map((s) => s.win!);
      expect(win).toEqual([...win].sort((a, b) => a - b));
      for (const f of p.fields) { expect(FIELD_TYPE_KEYS).toContain(f.type); expect(!!f.options?.length).toBe(['dropdown', 'multiselect'].includes(f.type)); }
      expect(p.fields.filter((f) => f.dealValue).map((f) => f.type)).toEqual(['currency']);
      expect(p.email.name).toMatch(/^[a-z0-9_]{2,80}$/);
      for (const b of [...p.email.subject, ...p.email.body, ...p.script.body, ...p.replies.flatMap((r) => [...r.title, ...r.body])]) expect(b.length).toBeGreaterThan(3);
      expect(p.email.body.every((b) => (b.match(/\{\{1\}\}/g) ?? []).length === 1)).toBe(true);
      const days = p.process.steps.map((s) => s.days);
      expect(days).toEqual([...days].sort((a, b) => a - b));
      for (const h of p.pages) expect(BUSINESS_PAGES, h).toContain(h);
    });
  }
  it('names real menu pages only', () => { for (const h of [...BUSINESS_PAGES, ...MENU_ALWAYS]) expect(navPageOf(h), h).toBe(h); });
  it('puts away what a business does not use, never the main pages', () => {
    const clinic = packHidden(packByKey('healthcare')!);
    expect(clinic).toContain('/app/field');
    expect(clinic).not.toContain('/app/booking');
    expect(cleanHidden(['/app/leads', '/app/field', '/app/field', '/nowhere'])).toEqual(['/app/field']);
  });
  it('for all lines, puts away only what every line puts away', () => {
    const l = [{ id: 'a', menuHidden: ['/app/field', '/app/orders'] }, { id: 'b', menuHidden: ['/app/field'] }];
    expect(hiddenFor(l, 'a')).toEqual(['/app/field', '/app/orders']);
    expect(hiddenFor(l, null)).toEqual(['/app/field']);
    expect(hiddenFor([...l, { id: 'c' }], null)).toEqual([]);
    expect(hiddenFor([], null)).toEqual([]);
  });
  it('shortens the menu but keeps the open page', () => {
    const all = NAV.flatMap((g) => g.items).length, r = shorterNav(NAV, ['/app/field', '/app/orders'], '/app/orders');
    expect(r.left).toBe(1);
    expect(r.nav.flatMap((g) => g.items).length).toBe(all - 1);
    expect(shorterNav(NAV, []).left).toBe(0);
  });
  it('finds what is missing', () => expect(missingOf(['Budget', 'Topic'], ['budget '])).toEqual(['Topic']));
});
