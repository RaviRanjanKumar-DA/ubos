import { describe, expect, it } from 'vitest';
import { CONSOLE_PERMISSIONS, CONSOLE_ROLES, accessSummary, cleanConsolePermissions, consoleAccess, consoleAllows, consoleRoleName, mayHandle } from './console-access';

describe('console access', () => {
  it('changing includes seeing, unknown names are dropped', () => {
    expect(cleanConsolePermissions(['leads.manage', 'nope.view', 'visitors.manage', 'leads.manage'])).toEqual(['visitors.view', 'leads.view', 'leads.manage']);
  });
  it('owner and admin open everything, an unknown role nothing', () => {
    expect(consoleAccess({ role: 'owner' })).toEqual(CONSOLE_PERMISSIONS);
    expect(consoleAccess({ role: 'admin' })).toEqual(CONSOLE_PERMISSIONS);
    expect(consoleAccess({ role: 'boss' })).toEqual([]);
    expect(consoleAccess({ role: 'custom', ownRole: null })).toEqual([]);
    expect(consoleAccess({ role: 'custom', ownRole: { name: 'X', permissions: ['billing.manage'] } })).toEqual(['billing.view', 'billing.manage']);
  });
  it('the sensitive areas stay with owner and administrator among the ready-made roles', () => {
    for (const r of CONSOLE_ROLES.filter((x) => !['owner', 'admin'].includes(x.key))) {
      for (const p of ['gateway.manage', 'keys.manage', 'staff.manage', 'settings.manage', 'security.manage'] as const) expect(r.permissions).not.toContain(p);
    }
  });
  it('any one of several needs is enough', () => {
    expect(consoleAllows(['offers.view'], ['customers.view', 'offers.view'])).toBe(true);
    expect(consoleAllows(['offers.view'], 'offers.manage')).toBe(false);
  });
  it('nobody hands out more than they have; owners are only for owners', () => {
    const lead = { role: 'custom', ownRole: { name: 'Team lead', permissions: ['staff.manage', 'leads.manage'] } };
    expect(mayHandle({ role: 'owner' }, { role: 'owner' })).toBe(true);
    expect(mayHandle({ role: 'admin' }, { role: 'owner' })).toBe(false);
    expect(mayHandle({ role: 'admin' }, { role: 'admin' })).toBe(true);
    expect(mayHandle(lead, { role: 'admin' })).toBe(false);
    expect(mayHandle(lead, { role: 'finance' })).toBe(false);
    expect(mayHandle(lead, { role: 'custom', ownRole: { name: 'Caller', permissions: ['leads.view'] } })).toBe(true);
  });
  it('names and summaries read well', () => {
    expect(consoleRoleName({ role: 'finance' })).toBe('Accounts');
    expect(consoleRoleName({ role: 'custom', ownRole: { name: 'Caller', permissions: [] } })).toBe('Caller');
    expect(accessSummary(CONSOLE_PERMISSIONS)).toBe('Everything');
    expect(accessSummary(['leads.manage'])).toBe('Sees 1 area, can change 1');
    expect(accessSummary([])).toBe('Nothing yet');
  });
});
