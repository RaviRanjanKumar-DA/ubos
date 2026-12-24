import { describe, expect, it } from 'vitest';
import { businessSteps, dueDates, dueStage, expiryStage, gstLimitLakh, gstRequired, ownDueDates, setupProgress, type BusinessProfileInput } from './business-setup';

const base: BusinessProfileInput = { entity: 'proprietorship', stateCode: '27', supply: 'services', turnoverLakh: 10, employees: 0, interstate: false, marketplace: false, food: false, importExport: false, premises: false, gstScheme: 'none', deductsTds: false, taxAudit: false, startedOn: null };
const on = (p: Partial<BusinessProfileInput>, from: string, to: string) => Object.fromEntries(dueDates({ ...base, ...p }, from, to).map((d) => [d.key, d.dueOn]));
const keys = (p: Partial<BusinessProfileInput>) => businessSteps({ ...base, ...p }).map((s) => s.key);
const level = (p: Partial<BusinessProfileInput>, key: string) => businessSteps({ ...base, ...p }).find((s) => s.key === key)?.level;

describe('GST limit', () => {
  it('is 40 lakh only for goods alone, outside the excluded states', () => {
    expect([gstLimitLakh('goods', '27'), gstLimitLakh('both', '27'), gstLimitLakh('services', '27')]).toEqual([40, 20, 20]);
    expect([gstLimitLakh('goods', '36'), gstLimitLakh('goods', '14'), gstLimitLakh('services', '16')]).toEqual([20, 10, 10]);
  });
  it('goods sold to other states or on marketplaces need GST at any turnover; services do not', () => {
    expect(gstRequired({ ...base, supply: 'goods', interstate: true })).toBe(true);
    expect(gstRequired({ ...base, supply: 'goods', marketplace: true })).toBe(true);
    expect(gstRequired({ ...base, interstate: true })).toBe(false);
    expect(gstRequired({ ...base, turnoverLakh: 20 })).toBe(false);
    expect(gstRequired({ ...base, turnoverLakh: 21 })).toBe(true);
  });
});

describe('registrations', () => {
  it('follow the kind of business', () => {
    expect(keys({})).toEqual(['pan', 'bank', 'gst', 'udyam', 'trademark']);
    expect(keys({ entity: 'private_limited' })).toEqual(expect.arrayContaining(['incorporation', 'commencement', 'first_auditor', 'tan', 'startup_india']));
    expect(keys({ entity: 'llp' })).toContain('llp_agreement');
    expect(keys({ food: true, importExport: true, premises: true })).toEqual(expect.arrayContaining(['fssai', 'iec', 'shop_act', 'trade_licence']));
    expect(level({}, 'gst')).toBe('suggested');
    expect(level({ turnoverLakh: 25 }, 'gst')).toBe('must');
  });
  it('PF starts at 20 employees and ESI at 10', () => {
    expect(keys({ employees: 9 })).not.toContain('esi');
    expect(keys({ employees: 10 })).toContain('esi');
    expect(keys({ employees: 19 })).not.toContain('epf');
    expect(keys({ employees: 20 })).toContain('epf');
  });
  it('progress counts the compulsory steps only', () => {
    const steps = businessSteps(base);
    expect(setupProgress(steps, { pan: 'done', udyam: 'done' })).toEqual({ done: 1, total: 2, pct: 50 });
    expect(setupProgress(steps, { pan: 'done', bank: 'not_needed' }).pct).toBe(100);
  });
});

describe('filing dates', () => {
  it('monthly GST: 11th and 20th of the next month', () => {
    expect(on({ gstScheme: 'monthly' }, '2027-01-01', '2027-01-31')).toEqual({ 'gstr1:2026-12': '2027-01-11', 'gstr3b:2026-12': '2027-01-20' });
  });
  it('quarterly GST: 13th, then 22nd or 24th by state; tax on the 25th in between', () => {
    const mh = on({ gstScheme: 'quarterly' }, '2027-01-01', '2027-02-28');
    expect(mh).toEqual({ 'gstr1:2026-12': '2027-01-13', 'gstr3b:2026-12': '2027-01-22', 'pmt06:2027-01': '2027-02-25' });
    expect(on({ gstScheme: 'quarterly', stateCode: '07' }, '2027-01-01', '2027-01-31')['gstr3b:2026-12']).toBe('2027-01-24');
  });
  it('composition: CMP-08 on the 18th and GSTR-4 on 30 June', () => {
    const d = on({ gstScheme: 'composition' }, '2027-04-01', '2027-07-31');
    expect([d['cmp08:2027-03'], d['gstr4:2027-03'], d['cmp08:2027-06']]).toEqual(['2027-04-18', '2027-06-30', '2027-07-18']);
  });
  it('TDS: the 7th, but 30 April for March; returns by quarter', () => {
    const d = on({ deductsTds: true }, '2027-01-01', '2027-12-31');
    expect([d['tds_pay:2026-12'], d['tds_pay:2027-03'], d['tds_return:2026-12'], d['tds_return:2027-03'], d['tds_return:2027-06'], d['tds_return:2027-09']]).toEqual(['2027-01-07', '2027-04-30', '2027-01-31', '2027-05-31', '2027-07-31', '2027-10-31']);
  });
  it('income tax: advance tax, and the return by kind of business', () => {
    const d = on({}, '2027-04-01', '2028-03-31');
    expect([d['advance_tax:2027-06'], d['advance_tax:2027-09'], d['advance_tax:2027-12'], d['advance_tax:2028-03']]).toEqual(['2027-06-15', '2027-09-15', '2027-12-15', '2028-03-15']);
    expect(d['itr:2027-03']).toBe('2027-08-31');
    expect(on({ entity: 'private_limited' }, '2027-04-01', '2028-03-31')['itr:2027-03']).toBe('2027-10-31');
    expect(on({ taxAudit: true }, '2027-04-01', '2028-03-31')['tax_audit:2027-03']).toBe('2027-09-30');
  });
  it('company and LLP yearly filings', () => {
    const llp = on({ entity: 'llp' }, '2027-04-01', '2028-03-31');
    expect([llp['llp11:2027-03'], llp['llp8:2027-03']]).toEqual(['2027-05-30', '2027-10-30']);
    const co = on({ entity: 'private_limited' }, '2027-04-01', '2028-03-31');
    expect([co['agm:2027-03'], co['aoc4:2027-03'], co['mgt7:2027-03']]).toEqual(['2027-09-30', '2027-10-30', '2027-11-29']);
    expect(on({ entity: 'opc' }, '2027-04-01', '2028-03-31')['aoc4:2027-03']).toBe('2027-09-27');
  });
  it('GSTR-9 only above 2 crore, on 31 December', () => {
    expect(on({ gstScheme: 'monthly', turnoverLakh: 200 }, '2027-12-01', '2027-12-31')['gstr9:2027-03']).toBeUndefined();
    expect(on({ gstScheme: 'monthly', turnoverLakh: 201 }, '2027-12-01', '2027-12-31')['gstr9:2027-03']).toBe('2027-12-31');
  });
  it('nothing for periods that ended before the business started', () => {
    expect(on({ gstScheme: 'monthly', startedOn: '2027-01-05' }, '2027-01-01', '2027-02-28')).toEqual({ 'gstr1:2027-01': '2027-02-11', 'gstr3b:2027-01': '2027-02-20' });
  });
  it('keys are unique', () => {
    const all = dueDates({ ...base, entity: 'private_limited', gstScheme: 'monthly', deductsTds: true, taxAudit: true, employees: 30, turnoverLakh: 900 }, '2026-04-01', '2028-03-31');
    expect(new Set(all.map((d) => d.key)).size).toBe(all.length);
  });
});

describe('own dates and reminders', () => {
  it('repeat, and keep to the last day of short months', () => {
    expect(ownDueDates({ id: 'a', title: 'Rent', firstOn: '2027-01-31', repeat: 'monthly' }, '2027-02-01', '2027-04-30').map((d) => d.dueOn)).toEqual(['2027-02-28', '2027-03-31', '2027-04-30']);
    expect(ownDueDates({ id: 'a', title: 'x', firstOn: '2027-01-31', repeat: 'none' }, '2027-02-01', '2027-04-30')).toEqual([]);
    expect(ownDueDates({ id: 'a', title: 'x', firstOn: '2024-02-29', repeat: 'yearly' }, '2027-01-01', '2028-12-31').map((d) => d.dueOn)).toEqual(['2027-02-28', '2028-02-29']);
  });
  it('stages', () => {
    expect([8, 7, 2, 1, 0, -1, -3, -4].map(dueStage)).toEqual([null, 'week', 'week', 'tomorrow', 'today', 'missed', 'missed', null]);
    expect([31, 30, 8, 7, 0, -1, -90].map(expiryStage)).toEqual([null, 'month', 'month', 'week', 'today', 'expired', 'expired']);
  });
});
