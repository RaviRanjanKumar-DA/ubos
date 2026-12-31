import { describe, expect, it } from 'vitest';
import { DEFAULT_PAYROLL_RATES, bankSafe, computePayslip, newRegimeTax, payrollMonthProblem, pfCeilingWage, professionalTax, structureProblems, type SalaryInput } from './payroll';

const R = (n: number) => n * 100;
const base: SalaryInput = { basicPaise: R(20000), hraPaise: R(8000), specialPaise: R(7000), others: [], pf: 'capped', esi: true, ptState: 'MH', tds: 'auto', tdsFixedPaise: 0 };

describe('income tax (new regime FY 2025-26)', () => {
  it('zero up to 12 lakh, marginal relief just above, slabs beyond', () => {
    expect(newRegimeTax(R(1200000))).toBe(0);
    expect(newRegimeTax(R(1210000))).toBe(R(10400)); // relief: 10,000 + 4% cess
    expect(newRegimeTax(R(1600000))).toBe(R(Math.round(120000 * 1.04)));
    expect(newRegimeTax(R(2500000))).toBe(R(Math.round((20000 + 40000 + 60000 + 80000 + 100000 + 30000) * 1.04)));
  });
});

describe('payslip', () => {
  it('full month: PF on basic under the ceiling, no ESI above 21,000, PT, no TDS under 12 lakh', () => {
    const p = computePayslip(base, { month: '2026-11', daysInMonth: 30, payableDays: 30 });
    expect(p.grossPaise).toBe(R(35000));
    expect(p.deductions.find((d) => d.code === 'PF')!.amountPaise).toBe(R(2400));
    expect(p.employer.find((d) => d.code === 'EPS')!.amountPaise).toBe(R(1666));
    expect(p.employer.find((d) => d.code === 'EPF_ER')!.amountPaise).toBe(R(734));
    expect(p.deductions.some((d) => d.code === 'ESI')).toBe(false);
    expect(p.deductions.find((d) => d.code === 'PT')!.amountPaise).toBe(R(200));
    expect(p.deductions.some((d) => d.code === 'TDS')).toBe(false);
    expect(p.netPaise).toBe(R(35000 - 2400 - 200));
  });
  it('PF wage ceiling: 15,000 before 17 Sep 2026, both in September, 25,000 after; an own ceiling stays', () => {
    const pf = (basic: number, month: string, daysInMonth: number, ceiling = R(25000)) => {
      const p = computePayslip({ ...base, basicPaise: R(basic) }, { month, daysInMonth, payableDays: daysInMonth }, [], { ...DEFAULT_PAYROLL_RATES, pfWageCeilingPaise: ceiling });
      return [p.deductions.find((d) => d.code === 'PF')!, ...p.employer.filter((d) => d.code.startsWith('EP'))].map((l) => l.amountPaise / 100);
    };
    expect(pf(30000, '2026-08', 31)).toEqual([1800, 1250, 550]);
    expect(pf(20000, '2026-09', 30)).toEqual([2080, 1444, 636]); // EPFO's own example: wage 17,333.33
    expect(pf(30000, '2026-10', 31)).toEqual([3000, 2083, 917]);
    expect(pf(12000, '2026-09', 30)).toEqual(pf(12000, '2026-10', 31));
    expect(pf(30000, '2026-08', 31, R(20000))).toEqual(pf(30000, '2026-11', 30, R(20000)));
    expect(pfCeilingWage(R(20000), '2026-09', R(25000))).toBe(1733333);
  });
  it('loss of pay prorates, ESI applies to small salaries, February PT', () => {
    const s = { ...base, basicPaise: R(10000), hraPaise: R(4000), specialPaise: R(4000) };
    const p = computePayslip(s, { month: '2027-02', daysInMonth: 28, payableDays: 21 }, [{ kind: 'earning', name: 'Bonus', amountPaise: R(1000) }]);
    expect(p.lopDays).toBe(7);
    expect(p.grossPaise).toBe(R(7500 + 3000 + 3000 + 1000));
    expect(p.deductions.find((d) => d.code === 'ESI')!.amountPaise).toBe(R(109)); // 0.75% of 14,500 = 108.75, rounded up to the rupee
    expect(p.deductions.find((d) => d.code === 'PT')!.amountPaise).toBe(R(300));
  });
  it('never pays below zero and high earners get TDS', () => {
    const p = computePayslip(base, { month: '2026-11', daysInMonth: 30, payableDays: 1 }, [{ kind: 'deduction', name: 'Advance', amountPaise: R(50000) }]);
    expect(p.netPaise).toBe(0);
    const rich = computePayslip({ ...base, basicPaise: R(100000), pf: 'full' }, { month: '2026-11', daysInMonth: 30, payableDays: 30 });
    expect(rich.deductions.find((d) => d.code === 'TDS')!.amountPaise).toBeGreaterThan(0);
    expect(rich.deductions.find((d) => d.code === 'PF')!.amountPaise).toBe(R(12000));
  });
  it('PT tables and checks', () => {
    expect(professionalTax('KA', R(24999), '2026-11')).toBe(0);
    expect(professionalTax('WB', R(30000), '2026-11')).toBe(R(150));
    expect(structureProblems({ ...base, basicPaise: 0, ptState: 'XX' }).length).toBe(2);
    expect(payrollMonthProblem('2026-12', '2026-12-11')).toMatch(/ended/);
    expect(payrollMonthProblem('2026-11', '2026-12-11')).toBeNull();
    expect(payrollMonthProblem('2024-11', '2026-12-11')).toMatch(/far/);
    expect(bankSafe('Rāvi, "=cmd"|x')).toBe('Ravi cmdx');
  });
});
