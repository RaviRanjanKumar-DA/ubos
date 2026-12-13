import { monthlyGross, PAYROLL_RUN_LABELS, type PayLine, type PayrollRunStatus, type SalaryInput } from '@ubos/shared';
import type { Tone } from '@/components/ui';
import { toPaise } from '@/lib/money';

/** Web helpers for payroll pages. The pay arithmetic itself is in @ubos/shared (payroll.ts). */

export const RUN_TONE: Record<PayrollRunStatus, Tone> = { draft: 'warn', approved: 'brand', paid: 'ok', cancelled: 'grey' };
export const runLabel = (s: string) => PAYROLL_RUN_LABELS[s as PayrollRunStatus] ?? s;

export interface RunTotals { employees: number; held: number; grossPaise: number; deductionsPaise: number; netPaise: number; employerCostPaise: number; payNowPaise: number }
export interface Run { id: string; month: string; status: PayrollRunStatus; createdAt: string; approvedAt: string | null; paidAt: string | null; paymentRef: string | null; cancelReason: string | null; totals: RunTotals }
export interface PayslipRow {
  id: string; employeeId: string; employeeCode: string; name: string; designation: string | null; month: string; daysInMonth: number; payableDays: number; lopDays: number;
  earnings: PayLine[]; deductions: PayLine[]; employer: PayLine[]; grossPaise: number; deductionsPaise: number; netPaise: number; employerCostPaise: number; hold: boolean; holdReason: string | null;
  panLast4?: string | null; bankLast4?: string | null;
}
export interface RunDetail extends Run { monthName: string; createdBy: string | null; preparedBy: string | null; approvedBy: string | null; paidBy: string | null; canApprove: boolean; requireSecondApprover: boolean; payslips: PayslipRow[]; bankFileAt: string | null }
export interface PayslipView extends PayslipRow { monthName: string; organization: string; payslipNote: string | null; pfCode: string | null; esiCode: string | null; tan: string | null; run: { status: string; month: string } }

/** "2026-11" → "Nov 2026". */
export const monthLabel = (m: string) => new Date(`${m}-15T00:00:00Z`).toLocaleString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });

/** Months for pickers, newest first, from `back` months ago up to `ahead` months ahead of today (IST). */
export function monthOptions(back = 24, ahead = 0): string[] {
  const now = new Date(Date.now() + 5.5 * 3_600_000);
  const out: string[] = [];
  for (let i = -ahead; i <= back; i++) out.push(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1)).toISOString().slice(0, 7));
  return out;
}
export const lastMonth = () => monthOptions(1)[1];

/** Salary form as typed (rupees as text) ⇄ API body (paise). */
export interface SalaryForm { effectiveFrom: string; basic: string; hra: string; special: string; others: { name: string; amount: string }[]; pf: SalaryInput['pf']; esi: boolean; ptState: string; tds: SalaryInput['tds']; tdsFixed: string; note: string }
export const emptySalaryForm = (effectiveFrom: string, ptState = 'none'): SalaryForm => ({ effectiveFrom, basic: '', hra: '', special: '', others: [], pf: 'capped', esi: true, ptState, tds: 'auto', tdsFixed: '', note: '' });
export function salaryBody(f: SalaryForm) {
  return {
    effectiveFrom: f.effectiveFrom, basicPaise: toPaise(f.basic) ?? 0, hraPaise: toPaise(f.hra) ?? 0, specialPaise: toPaise(f.special) ?? 0,
    others: f.others.filter((o) => o.name.trim()).map((o) => ({ name: o.name.trim(), amountPaise: toPaise(o.amount) ?? 0 })),
    pf: f.pf, esi: f.esi, ptState: f.ptState, tds: f.tds, tdsFixedPaise: f.tds === 'fixed' ? toPaise(f.tdsFixed) ?? 0 : 0, note: f.note.trim() || null,
  };
}
const rupeeText = (p: number) => (p ? String(p / 100) : '');
export function salaryForm(s: { effectiveFrom: string; basicPaise: number; hraPaise: number; specialPaise: number; others: { name: string; amountPaise: number }[]; pf: string; esi: boolean; ptState: string; tds: string; tdsFixedPaise: number; note: string | null }, effectiveFrom = s.effectiveFrom): SalaryForm {
  return { effectiveFrom, basic: rupeeText(s.basicPaise), hra: rupeeText(s.hraPaise), special: rupeeText(s.specialPaise), others: s.others.map((o) => ({ name: o.name, amount: rupeeText(o.amountPaise) })), pf: s.pf as SalaryInput['pf'], esi: s.esi, ptState: s.ptState, tds: s.tds as SalaryInput['tds'], tdsFixed: rupeeText(s.tdsFixedPaise), note: s.note ?? '' };
}
export const formMonthlyGross = (f: SalaryForm) => { const b = salaryBody(f); return monthlyGross({ basicPaise: b.basicPaise, hraPaise: b.hraPaise, specialPaise: b.specialPaise, others: b.others }); };
