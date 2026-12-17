import { describe, expect, it } from 'vitest';
import { FEATURES, PERMISSION_FEATURE } from './permissions';
import {
  cleanModulePrices, isFeatureKey, LICENCE_MODULES, MODULE_FEATURES, moduleEntitlements, moduleMonthlyPaise, modulesLabel, modulesOn, normaliseModules,
} from './licence-modules';

describe('licence modules', () => {
  it('only uses known features, each in one module', () => {
    const all = LICENCE_MODULES.flatMap((m) => m.features);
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
  });

  it('a module is on only when all of its features are on', () => {
    expect(modulesOn(['module.crm', 'module.followups'])).toEqual(['sales']);
    expect(modulesOn(['module.crm', 'module.followups', 'module.telephony', 'module.sim_calling', 'module.whatsapp'])).toEqual(['sales', 'followups']);
  });

  it('prices the chosen modules, capped at the full price', () => {
    const prices = { sales: 40_000, followups: 20_000, hr: 15_000, finance: 25_000 };
    expect(moduleMonthlyPaise(99_900, ['sales'], prices)).toBe(40_000);
    expect(moduleMonthlyPaise(99_900, ['hr', 'followups'], prices)).toBe(75_000);
    expect(moduleMonthlyPaise(99_900, ['followups', 'hr', 'finance'], prices)).toBe(99_900);
    expect(moduleMonthlyPaise(99_900, LICENCE_MODULES.map((m) => m.key), prices)).toBe(99_900);
    expect(moduleMonthlyPaise(99_900, ['sales'], {})).toBe(99_900);
  });

  it('cleans posted prices', () => {
    expect(cleanModulePrices({ sales: 100.4, hr: -5, bogus: 9, ai: 'x', finance: 1e12 })).toEqual({ sales: 100, hr: 0, finance: 10_000_000 });
    expect(cleanModulePrices(null)).toEqual({});
  });

  it('labels a choice', () => {
    expect(modulesLabel(['hr'])).toBe('Leads & Sales + HR & Payroll');
  });
});
