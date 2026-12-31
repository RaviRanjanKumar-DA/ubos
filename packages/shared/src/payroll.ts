/**
 * Indian payroll arithmetic (pure, all money in paise). Statutory rates are defaults kept in PayrollSetting so a CA can
 * change them without a code release. PF is 12% on wages up to ₹25,000 (₹15,000 before 17 Sep 2026), EPS 8.33% of it.
 * The other figures follow FY 2025-26 rules:
 * ESI 0.75% / 3.25% while monthly gross is ₹21,000 or less, new-regime income tax with ₹75,000 standard deduction and
 * the section 87A rebate up to ₹12 lakh, state professional tax slabs.
 */

export const PAYROLL_RUN_STATUSES = ['draft', 'approved', 'paid', 'cancelled'] as const;
export type PayrollRunStatus = (typeof PAYROLL_RUN_STATUSES)[number];
export const PAYROLL_RUN_LABELS: Record<PayrollRunStatus, string> = { draft: 'Draft', approved: 'Approved', paid: 'Paid', cancelled: 'Cancelled' };

export interface PayrollRates {
  pfEmployeeBp: number; // 1200 = 12%
  pfEmployerBp: number;
  epsBp: number; // part of employer PF that goes to pension, 833
  pfWageCeilingPaise: number; // 25,000
  esiEmployeeBp: number; // 75
  esiEmployerBp: number; // 325
  esiGrossLimitPaise: number; // 21,000
  standardDeductionPaise: number; // 75,000 a year
}

export const DEFAULT_PAYROLL_RATES: PayrollRates = {
  pfEmployeeBp: 1200, pfEmployerBp: 1200, epsBp: 833, pfWageCeilingPaise: 2_500_000,
  esiEmployeeBp: 75, esiEmployerBp: 325, esiGrossLimitPaise: 2_100_000, standardDeductionPaise: 7_500_000,
};

/** Monthly professional tax by state. Amounts in rupees on monthly gross in rupees. Your CA should confirm before use. */
export const PT_STATES: Record<string, { name: string; slabs: { upTo: number | null; tax: number }[]; february?: number }> = {
  none: { name: 'No professional tax', slabs: [{ upTo: null, tax: 0 }] },
  MH: { name: 'Maharashtra', slabs: [{ upTo: 7500, tax: 0 }, { upTo: 10000, tax: 175 }, { upTo: null, tax: 200 }], february: 300 },
  KA: { name: 'Karnataka', slabs: [{ upTo: 24999, tax: 0 }, { upTo: null, tax: 200 }] },
  WB: { name: 'West Bengal', slabs: [{ upTo: 10000, tax: 0 }, { upTo: 15000, tax: 110 }, { upTo: 25000, tax: 130 }, { upTo: 40000, tax: 150 }, { upTo: null, tax: 200 }] },
  TS: { name: 'Telangana', slabs: [{ upTo: 15000, tax: 0 }, { upTo: 20000, tax: 150 }, { upTo: null, tax: 200 }] },
  AP: { name: 'Andhra Pradesh', slabs: [{ upTo: 15000, tax: 0 }, { upTo: 20000, tax: 150 }, { upTo: null, tax: 200 }] },
  GJ: { name: 'Gujarat', slabs: [{ upTo: 11999, tax: 0 }, { upTo: null, tax: 200 }] },
  MP: { name: 'Madhya Pradesh', slabs: [{ upTo: 18750, tax: 0 }, { upTo: 25000, tax: 125 }, { upTo: 33333, tax: 167 }, { upTo: null, tax: 208 }] },
};

export function professionalTax(state: string, grossPaise: number, month: string): number {
  const s = PT_STATES[state] ?? PT_STATES.none;
  const rupees = Math.floor(grossPaise / 100);
  const slab = s.slabs.find((x) => x.upTo === null || rupees <= x.upTo)!;
  const tax = slab.tax > 0 && s.february && month.endsWith('-02') && slab.upTo === null ? s.february : slab.tax;
  return tax * 100;
}

/** New-regime yearly tax for FY 2025-26 on taxable income (after standard deduction), with 87A rebate and 4% cess. Surcharge (over ₹50 lakh) is not handled: use a fixed TDS for those people. */
export function newRegimeTax(taxablePaise: number): number {
  const inc = Math.max(0, Math.floor(taxablePaise / 100));
  const bands: [number, number][] = [[400000, 0], [800000, 5], [1200000, 10], [1600000, 15], [2000000, 20], [2400000, 25], [Infinity, 30]];
  let tax = 0, prev = 0;
  for (const [top, pct] of bands) { if (inc > prev) tax += ((Math.min(inc, top) - prev) * pct) / 100; prev = top; }
  if (inc <= 1200000) tax = 0;
  else tax = Math.min(tax, inc - 1200000); // marginal relief just above ₹12 lakh
  return Math.round(tax * 1.04) * 100;
}

export interface SalaryComponent { name: string; amountPaise: number }
export interface SalaryInput {
  basicPaise: number; hraPaise: number; specialPaise: number; others: SalaryComponent[];
  pf: 'none' | 'capped' | 'full'; esi: boolean; ptState: string; tds: 'auto' | 'fixed' | 'none'; tdsFixedPaise: number;
}
export interface PayLine { code: string; name: string; amountPaise: number }
export interface OneOff { kind: 'earning' | 'deduction'; name: string; amountPaise: number }
export interface Payslip {
  daysInMonth: number; payableDays: number; lopDays: number;
  earnings: PayLine[]; deductions: PayLine[]; employer: PayLine[];
  grossPaise: number; deductionsPaise: number; netPaise: number; employerCostPaise: number; monthlyGrossPaise: number;
}

export const monthlyGross = (s: Pick<SalaryInput, 'basicPaise' | 'hraPaise' | 'specialPaise' | 'others'>) => s.basicPaise + s.hraPaise + s.specialPaise + s.others.reduce((n, o) => n + o.amountPaise, 0);
const pro = (amt: number, payable: number, days: number) => Math.round((amt * payable) / days);
const rupee = (p: number) => Math.round(p / 100) * 100;
const bp = (amt: number, b: number) => (amt * b) / 10000;

/** The PF wage ceiling before 17 September 2026, when S.O. 5109(E) raised it to ₹25,000. */
export const OLD_PF_CEILING_PAISE = 1_500_000;

/**
 * The part of a month's PF wage that the ceiling lets through. The law's own ceiling follows the month: ₹15,000 up to
 * August 2026, ₹25,000 from October 2026, and September 2026 in two parts (16 days under the old one, 14 under the new
 * one, as in EPFO's FAQ). A ceiling the organization chose itself applies to every month.
 */
export function pfCeilingWage(wagePaise: number, month: string, ceilingPaise: number): number {
  const now = Math.min(wagePaise, ceilingPaise);
  if (ceilingPaise !== DEFAULT_PAYROLL_RATES.pfWageCeilingPaise || month > '2026-09') return now;
  const before = Math.min(wagePaise, OLD_PF_CEILING_PAISE);
  return month < '2026-09' ? before : Math.round((before * 16 + now * 14) / 30);
}

/** One month's payslip from the salary structure, payable days from attendance, and one-off earnings or deductions. */
export function computePayslip(s: SalaryInput, a: { month: string; daysInMonth: number; payableDays: number }, oneOffs: OneOff[] = [], rates: PayrollRates = DEFAULT_PAYROLL_RATES): Payslip {
  const days = a.daysInMonth, payable = Math.max(0, Math.min(days, a.payableDays));
  const earnings: PayLine[] = [
    { code: 'BASIC', name: 'Basic', amountPaise: pro(s.basicPaise, payable, days) },
    { code: 'HRA', name: 'House rent allowance', amountPaise: pro(s.hraPaise, payable, days) },
    { code: 'SPECIAL', name: 'Special allowance', amountPaise: pro(s.specialPaise, payable, days) },
    ...s.others.map((o, i) => ({ code: `OTHER${i + 1}`, name: o.name, amountPaise: pro(o.amountPaise, payable, days) })),
    ...oneOffs.filter((o) => o.kind === 'earning').map((o, i) => ({ code: `ADD${i + 1}`, name: o.name, amountPaise: o.amountPaise })),
  ].filter((l) => l.amountPaise > 0);
  const gross = earnings.reduce((n, l) => n + l.amountPaise, 0);
  const fullGross = monthlyGross(s);
  const deductions: PayLine[] = [], employer: PayLine[] = [];

  const basic = earnings.find((l) => l.code === 'BASIC')?.amountPaise ?? 0;
  if (s.pf !== 'none' && basic > 0) {
    const ceilingWage = pfCeilingWage(basic, a.month, rates.pfWageCeilingPaise);
    const wage = s.pf === 'capped' ? ceilingWage : basic;
    const ee = rupee(bp(wage, rates.pfEmployeeBp));
    const eps = rupee(bp(ceilingWage, rates.epsBp));
    const er = rupee(bp(wage, rates.pfEmployerBp));
    deductions.push({ code: 'PF', name: 'Provident fund', amountPaise: ee });
    employer.push({ code: 'EPS', name: 'Pension (EPS)', amountPaise: eps }, { code: 'EPF_ER', name: 'Employer PF', amountPaise: Math.max(0, er - eps) });
  }
  if (s.esi && fullGross <= rates.esiGrossLimitPaise && gross > 0) {
    deductions.push({ code: 'ESI', name: 'ESI', amountPaise: Math.ceil(bp(gross, rates.esiEmployeeBp) / 100) * 100 });
    employer.push({ code: 'ESI_ER', name: 'Employer ESI', amountPaise: Math.ceil(bp(gross, rates.esiEmployerBp) / 100) * 100 });
  }
  const pt = gross > 0 ? professionalTax(s.ptState, gross, a.month) : 0;
  if (pt) deductions.push({ code: 'PT', name: 'Professional tax', amountPaise: pt });
  const tds = s.tds === 'fixed' ? s.tdsFixedPaise : s.tds === 'auto' ? rupee(newRegimeTax(fullGross * 12 - rates.standardDeductionPaise) / 12) : 0;
  if (tds > 0 && gross > 0) deductions.push({ code: 'TDS', name: 'Income tax (TDS)', amountPaise: tds });
  for (const [i, o] of oneOffs.filter((x) => x.kind === 'deduction').entries()) deductions.push({ code: `LESS${i + 1}`, name: o.name, amountPaise: o.amountPaise });

  // Never pay less than zero: deductions beyond gross are cut, last first, and noted.
  let total = deductions.reduce((n, l) => n + l.amountPaise, 0);
  for (let i = deductions.length - 1; i >= 0 && total > gross; i--) {
    const cut = Math.min(deductions[i].amountPaise, total - gross);
    deductions[i] = { ...deductions[i], amountPaise: deductions[i].amountPaise - cut };
    total -= cut;
  }
  const ded = deductions.filter((l) => l.amountPaise > 0);
  const employerCost = gross + employer.reduce((n, l) => n + l.amountPaise, 0);
  return { daysInMonth: days, payableDays: payable, lopDays: days - payable, earnings, deductions: ded, employer, grossPaise: gross, deductionsPaise: total, netPaise: gross - total, employerCostPaise: employerCost, monthlyGrossPaise: fullGross };
}

/** Problems that stop a salary structure from being saved. */
export function structureProblems(s: SalaryInput): string[] {
  const p: string[] = [];
  const all = [s.basicPaise, s.hraPaise, s.specialPaise, s.tdsFixedPaise, ...s.others.map((o) => o.amountPaise)];
  if (all.some((n) => !Number.isInteger(n) || n < 0 || n > 100_000_000_00)) p.push('Amounts must be whole paise between 0 and ₹10 crore');
  if (s.basicPaise <= 0) p.push('Basic must be more than zero');
  if (!(s.ptState in PT_STATES)) p.push('Unknown professional tax state');
  if (s.others.length > 10) p.push('At most 10 other allowances');
  if (new Set(s.others.map((o) => o.name.trim().toLowerCase())).size !== s.others.length) p.push('Allowance names must be different');
  return p;
}

/** A month a run can be made for: a finished month, at most 24 months back. */
export function payrollMonthProblem(month: string, today: string): string | null {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return 'Choose a month';
  const cur = today.slice(0, 7);
  if (month >= cur) return 'Payroll can only be run for a month that has ended';
  const [y, m] = cur.split('-').map(Number);
  const oldest = `${y - 2}-${String(m).padStart(2, '0')}`;
  if (month < oldest) return 'That month is too far back';
  return null;
}

/** Bank transfer file safe text: letters, digits, space and . - / only (bank portals reject the rest). */
export const bankSafe = (s: string, max = 35) => s.normalize('NFKD').replace(/[^A-Za-z0-9 .\-/]/g, '').trim().slice(0, max);
export const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
