import { describe, expect, it } from 'vitest';
import { LICENCE_MODULES, moduleEntitlements } from './licence-modules';
import { isNavLink, modulePages, NAV, navClosed, navFor, navPageOf, navSections } from './nav';

const hrefs = (groups: ReturnType<typeof navFor>) => groups.flatMap((g) => g.items.filter(isNavLink).map((i) => i.href));

describe('the menu a person sees', () => {
  it('shows only pages the role opens', () => {
    const seen = hrefs(navFor(NAV, ['module.crm'], (p) => p === 'crm.lead.view'));
    expect(seen).toContain('/app/leads');
    expect(seen).not.toContain('/app/customers');
    expect(seen).not.toContain('/app/users');
  });

  it('hides modules the licence does not include and leaves no empty group', () => {
    const groups = navFor(NAV, [], () => true);
    expect(hrefs(groups)).not.toContain('/app/leads');
    expect(hrefs(groups)).toContain('/app/users');
    expect(groups.every((g) => g.items.length > 0)).toBe(true);
  });

  it("an item's own module replaces the group's", () => {
    expect(hrefs(navFor(NAV, ['module.finance'], () => true))).not.toContain('/app/inventory');
    expect(hrefs(navFor(NAV, ['module.inventory'], () => true))).toContain('/app/inventory');
  });

  it('lists every page once', () => {
    const all = NAV.flatMap((g) => g.items.filter(isNavLink).map((i) => i.href));
    expect(new Set(all).size).toBe(all.length);
  });

  it('keeps the menu in modules and sections', () => {
    expect(new Set(NAV.map((g) => g.id)).size).toBe(NAV.length);
    for (const g of NAV.slice(1)) {
      expect(g.title && g.icon, g.id).toBeTruthy();
      const parts = navSections(g.items);
      // In a module with sections, every page is in one.
      if (parts.length > 1) for (const p of parts) expect(p.title, g.id).toBeTruthy();
      // The menu order is the section order: no section is split in two.
      expect(parts.flatMap((p) => p.items), g.id).toEqual(g.items);
      // A long module needs sections.
      if (g.items.length > 5) expect(parts.length, g.id).toBeGreaterThan(1);
    }
  });

  it('gives every licence module its own pages for the owner to see', () => {
    const on = (keys: string[], off: string[] = []) => moduleEntitlements(keys, off).filter((e) => e.enabled).map((e) => e.featureKey);
    const all = on(LICENCE_MODULES.map((m) => m.key));
    for (const m of LICENCE_MODULES) expect(modulePages(m.key, all).length, m.key).toBeGreaterThan(0);
    const pages = (key: string, features: string[]) => modulePages(key, features).map((i) => i.href);
    expect(pages('finance', on(['finance']))).toContain('/app/inventory');
    expect(pages('finance', on(['finance'], ['module.inventory']))).not.toContain('/app/inventory');
    expect(pages('sales', on(['sales'], ['svc.orders']))).not.toContain('/app/orders');
    // Support calls need both the help desk and calling.
    expect(pages('support', on(['support', 'followups']))).toContain('/app/support-calls');
    expect(pages('support', on(['support']))).not.toContain('/app/support-calls');
    expect(pages('hr', on(['sales']))).toEqual([]);
    expect(pages('unknown', all)).toEqual([]);
  });

  it('finds the page a link belongs to, the closest one first', () => {
    expect(navPageOf('/app/leads/123?tab=calls')).toBe('/app/leads');
    expect(navPageOf('/app/hr/leave')).toBe('/app/hr/leave');
    expect(navPageOf('/app/hr/9')).toBe('/app/hr');
    expect(navPageOf('/app/leads-archive')).toBeNull();
    expect(navPageOf('/app/settings/profile')).toBeNull();
  });

  it('names the pages a person cannot open', () => {
    const closed = navClosed(['module.finance'], (p) => p === 'finance.invoice.view');
    expect(closed).toContain('/app/leads');
    expect(closed).toContain('/app/pnl');
    expect(closed).not.toContain('/app/invoices');
    expect(closed).not.toContain('/app/chat');
  });
});
