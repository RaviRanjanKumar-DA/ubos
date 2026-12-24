import { describe, expect, it } from 'vitest';
import { FEATURES, PERMISSION_FEATURE } from './permissions';
import {
  cleanModulePrices, cleanModuleTiers, isFeatureKey, moduleQuote, LICENCE_MODULES, MODULE_FEATURES, moduleEntitlements, moduleMonthlyPaise, modulesLabel, modulesOn, normaliseModules, SERVICE_MODULE, servicesOff, withServices, withoutOrphans,
} from './licence-modules';

describe('licence modules', () => {
  it('only uses known features, each in one module', () => {
    const all = LICENCE_MODULES.flatMap((m) => [...m.features, ...(m.services ?? []).map((x) => x.key)]);
    expect(all.every(isFeatureKey)).toBe(true);
    expect(new Set(all).size).toBe(all.length);
  });

  it('every permission tied to a feature is tied to a sellable module or a plan-only feature', () => {
    for (const f of Object.values(PERMISSION_FEATURE)) expect(f && f in FEATURES).toBe(true);
    expect(MODULE_FEATURES.has('module.crm')).toBe(true);
  });

  it('always keeps Leads & Sales and drops unknown keys', () => {
    expect(normaliseModules(['hr', 'nope'])).toEqual(['sales', 'hr']);
    expect(normaliseModules([])).toEqual(['sales']);
  });

  it('writes an on/off row for every module feature', () => {
    const rows = moduleEntitlements(['hr']);
    expect(rows.length).toBe(MODULE_FEATURES.size);
    expect(rows.find((r) => r.featureKey === 'module.hrms')?.enabled).toBe(true);
    expect(rows.find((r) => r.featureKey === 'module.crm')?.enabled).toBe(true);
    expect(rows.find((r) => r.featureKey === 'module.followups')?.enabled).toBe(false);
    expect(rows.find((r) => r.featureKey === 'module.whatsapp')?.enabled).toBe(false);
    expect(rows.find((r) => r.featureKey === 'svc.hr_payroll')?.enabled).toBe(true);
    expect(rows.find((r) => r.featureKey === 'svc.invoices')?.enabled).toBe(false);
  });

  it('switches services off inside a module that stays on', () => {
    const rows = moduleEntitlements(['hr'], ['svc.hr_payroll', 'svc.hr_assets', 'svc.invoices']);
    const on = new Set(rows.filter((r) => r.enabled).map((r) => r.featureKey));
    expect(on.has('module.hrms') && on.has('svc.hr_attendance') && on.has('svc.hr_employees')).toBe(true);
    expect(on.has('svc.hr_payroll') || on.has('svc.hr_assets')).toBe(false);
    expect(modulesOn(on)).toEqual(['sales', 'hr']);
    expect(servicesOff(on)).toEqual(expect.arrayContaining(['svc.hr_payroll', 'svc.hr_assets']));
    expect(servicesOff(on)).not.toContain('svc.invoices'); // its module is off, not the service
  });

  it('switches off what cannot work without invoices', () => {
    const on = moduleEntitlements(['finance'], ['svc.invoices']).filter((r) => r.enabled).map((r) => r.featureKey);
    expect(on).toContain('svc.expenses');
    for (const k of ['svc.invoices', 'svc.memberships', 'svc.checkout', 'svc.loyalty']) expect(on).not.toContain(k);
    expect(withoutOrphans(['module.finance', 'svc.checkout', 'svc.pnl'])).toEqual(['module.finance', 'svc.pnl']);
  });

  it('adds the new services to plans that have their module, never older features', () => {
    const f = withServices(['module.crm', 'module.hrms', 'module.followups']);
    expect(f).toEqual(expect.arrayContaining(['svc.hr_payroll', 'svc.orders']));
    expect(f).not.toContain('module.telephony');
    expect(f).not.toContain('svc.invoices');
  });

  it('every permission tied to a service belongs to a module', () => {
    for (const f of Object.values(PERMISSION_FEATURE)) if (f?.startsWith('svc.')) expect(SERVICE_MODULE.has(f)).toBe(true);
  });

  it('a module is on only when all of its features are on', () => {
    expect(modulesOn(['module.crm'])).toEqual(['sales']);
    expect(modulesOn(['module.crm', 'module.followups'])).toEqual(['sales', 'followups']);
  });

  it('prices the chosen modules, capped at the full price', () => {
    const prices = { sales: 40_000, followups: 20_000, hr: 15_000, finance: 25_000 };
    expect(moduleMonthlyPaise(99_900, ['sales'], prices)).toBe(40_000);
    expect(moduleMonthlyPaise(99_900, ['hr', 'followups'], prices)).toBe(75_000);
    expect(moduleMonthlyPaise(99_900, ['followups', 'hr', 'finance'], prices)).toBe(99_900);
    expect(moduleMonthlyPaise(99_900, LICENCE_MODULES.map((m) => m.key), prices)).toBe(99_900);
    expect(moduleMonthlyPaise(99_900, ['sales'], {})).toBe(99_900);
  });

  it('gives the combo discount for several modules', () => {
    // Ravie's example: four modules adding up to ₹1,700 cost ₹1,500 together.
    const prices = { sales: 500_00, followups: 400_00, hr: 400_00, finance: 400_00 };
    const tiers = [{ minModules: 4, discountPct: 12 }, { minModules: 3, discountPct: 5 }];
    expect(moduleQuote(5000_00, ['followups', 'hr', 'finance'], prices, tiers)).toMatchObject({ sumPaise: 1700_00, discountPct: 12, monthlyPaise: 1496_00 });
    expect(moduleQuote(5000_00, ['followups', 'hr'], prices, tiers)).toMatchObject({ sumPaise: 1300_00, discountPct: 5, monthlyPaise: 1235_00 });
    expect(moduleQuote(5000_00, ['hr'], prices, tiers)).toMatchObject({ discountPct: 0, monthlyPaise: 900_00 });
    expect(moduleQuote(1000_00, ['followups', 'hr', 'finance'], prices, tiers).monthlyPaise).toBe(1000_00);
  });

  it('cleans combo steps', () => {
    expect(cleanModuleTiers([{ minModules: 4, discountPct: 12 }, { minModules: 1, discountPct: 50 }, { minModules: 3, discountPct: 95 }, { minModules: 3, discountPct: 8 }, 'x']))
      .toEqual([{ minModules: 3, discountPct: 8 }, { minModules: 4, discountPct: 12 }]);
    expect(cleanModuleTiers(null)).toEqual([]);
  });

  it('cleans posted prices', () => {
    expect(cleanModulePrices({ sales: 100.4, hr: -5, bogus: 9, ai: 'x', finance: 1e12 })).toEqual({ sales: 100, hr: 0, finance: 10_000_000 });
    expect(cleanModulePrices(null)).toEqual({});
  });

  it('labels a choice', () => {
    expect(modulesLabel(['hr'])).toBe('Leads & Sales + HR & Payroll');
  });
});
