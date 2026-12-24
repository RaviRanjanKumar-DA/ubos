import { describe, expect, it } from 'vitest';
import { NAV, isNavLink } from './nav';
import { FEATURE_GROUPS, NOT_ON_WEBSITE, SITE_FEATURES, cleanChoices, isNewFeature, isShown, newFeatures, shownGroups } from './site-features';

const menu = NAV.flatMap((g) => g.items.filter(isNavLink).map((i) => i.href));
const find = (id: string) => SITE_FEATURES.find((f) => f.id === id)!;

describe('features on the public website', () => {
  it('every page of the app menu is in a website feature (new page? add it in site-features.ts)', () => {
    const covered = new Set([...SITE_FEATURES.flatMap((f) => f.pages ?? []), ...NOT_ON_WEBSITE]);
    expect(menu.filter((h) => !covered.has(h))).toEqual([]);
    expect([...covered].filter((h) => !menu.includes(h))).toEqual([]);
  });
  it('ids are unique addresses and dates are real days', () => {
    const ids = [...SITE_FEATURES.map((f) => f.id), ...FEATURE_GROUPS.map((g) => `group-${g.id}`)];
    expect(new Set(ids).size).toBe(ids.length);
    for (const f of SITE_FEATURES) {
      expect(f.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(f.points.length).toBeGreaterThan(1);
      if (f.added) expect(new Date(`${f.added}T00:00:00Z`).toISOString().slice(0, 10)).toBe(f.added);
    }
  });
  it('the owner’s choice wins; without one only waiting features stay off', () => {
    expect(isShown(find('courses'), {})).toBe(true);
    expect(isShown(find('courses'), { courses: false })).toBe(false);
    expect(isShown(find('iphone-app'), {})).toBe(false);
    expect(isShown(find('iphone-app'), { 'iphone-app': true })).toBe(true);
    const off = Object.fromEntries(FEATURE_GROUPS[0].features.map((f) => [f.id, false]));
    expect(shownGroups(off).map((g) => g.id)).not.toContain(FEATURE_GROUPS[0].id);
  });
  it('stored choices are cleaned', () => {
    expect(cleanChoices({ courses: false, nope: true, ai: 'no', __proto__: { hr: false } })).toEqual({ courses: false });
    expect(cleanChoices(null)).toEqual({});
  });
  it('a feature is new for 30 days, in India time', () => {
    const f = { ...find('courses'), added: '2026-12-24' };
    expect(isNewFeature(f, new Date('2026-12-23T18:29:00Z'))).toBe(false);
    expect(isNewFeature(f, new Date('2026-12-23T18:30:00Z'))).toBe(true);
    expect(isNewFeature(f, new Date('2027-01-22T18:29:00Z'))).toBe(true);
    expect(isNewFeature(f, new Date('2027-01-22T18:30:00Z'))).toBe(false);
  });
  it('the newest come first, mixed over the groups', () => {
    const list = newFeatures(shownGroups({}), new Date('2026-12-25T06:00:00Z'));
    expect(list.map((f) => f.added)).toEqual(list.map((f) => f.added).toSorted().reverse());
    expect(list.slice(0, 4).map((f) => f.id)).toEqual(['checkout-pages', 'courses', 'start-business', 'surveys']);
    expect(newFeatures(shownGroups({}), new Date('2028-01-01T00:00:00Z'))).toEqual([]);
  });
});
