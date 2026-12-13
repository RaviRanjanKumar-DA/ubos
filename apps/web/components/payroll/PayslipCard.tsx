import type { PayLine } from '@ubos/shared';
import { Badge, Button } from '@/components/ui';
import { inr } from '@/lib/money';
import type { PayslipView } from '@/lib/payroll';

function Lines({ title, lines, total }: { title: string; lines: PayLine[]; total?: number }) {
  return (
    <div>
      <h4 className="mb-2 mt-0">{title}</h4>
      {lines.length ? lines.map((l) => <div key={l.code} className="flex justify-between border-b border-line py-1 text-sm"><span>{l.name}</span><span className="tabular-nums">{inr(l.amountPaise, 2)}</span></div>) : <p className="small muted">None</p>}
      {total !== undefined && <div className="flex justify-between py-2 font-bold"><span>Total</span><span className="tabular-nums">{inr(total, 2)}</span></div>}
    </div>
  );
}

/** One payslip, printable (Print button uses the browser; the page hides the app menu when printing). */
export function PayslipCard({ p }: { p: PayslipView }) {
  return (
    <section className="card payslip">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-lg font-bold">{p.organization}</div>
          <div className="small muted">Payslip for {p.monthName}{p.tan ? ` · TAN ${p.tan}` : ''}{p.pfCode ? ` · PF ${p.pfCode}` : ''}</div>
        </div>
        <div className="flex items-center gap-2 print:hidden">{p.hold && <Badge tone="warn">Salary on hold</Badge>}<Button variant="outline" size="sm" onClick={() => window.print()}>Print / save PDF</Button></div>
      </div>
      <div className="mb-4 grid grid-cols-2 gap-2 text-sm md:grid-cols-4">
        <div><div className="muted">Employee</div><b>{p.name}</b></div>
        <div><div className="muted">Code</div>{p.employeeCode}</div>
        <div><div className="muted">Designation</div>{p.designation ?? '—'}</div>
        <div><div className="muted">PAN / bank</div>{p.panLast4 ? `••••${p.panLast4}` : '—'} / {p.bankLast4 ? `••••${p.bankLast4}` : '—'}</div>
        <div><div className="muted">Days in month</div>{p.daysInMonth}</div>
        <div><div className="muted">Paid days</div>{p.payableDays}</div>
        <div><div className="muted">Loss of pay days</div>{p.lopDays}</div>
      </div>
      <div className="grid gap-6 md:grid-cols-2">
        <Lines title="Earnings" lines={p.earnings} total={p.grossPaise} />
        <Lines title="Deductions" lines={p.deductions} total={p.deductionsPaise} />
      </div>
      <div className="mt-4 flex items-center justify-between rounded-lg bg-brand-50 p-3 text-brand"><span className="font-semibold">Net pay</span><span className="text-xl font-bold tabular-nums">{inr(p.netPaise, 2)}</span></div>
      {p.employer.length > 0 && <div className="small muted mt-3">Employer also pays: {p.employer.map((l) => `${l.name} ${inr(l.amountPaise, 2)}`).join(' · ')}</div>}
      {p.payslipNote && <p className="small muted mt-3">{p.payslipNote}</p>}
      <p className="small muted mt-2">This is a computer-generated payslip.</p>
    </section>
  );
}
