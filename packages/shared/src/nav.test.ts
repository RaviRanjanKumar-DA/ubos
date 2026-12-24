import { describe, expect, it } from 'vitest';
import { isNavLink, NAV, navClosed, navFor, navPageOf } from './nav';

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
