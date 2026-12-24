import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '../../http/exceptions';
import { z } from 'zod';
import {
  DEFAULT_PAYROLL_RATES, IFSC_RE, PT_STATES, bankSafe, computePayslip, istToday, monthDays, payrollMonthProblem, structureProblems, toCsv,
  type OneOff, type PayLine, type PayrollRates, type SalaryInput,
} from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { DbService } from '../../common/db.service';
import { auth, tenantId } from '../../common/context';
import { parse, parsePatch } from '../../common/errors';
import { notify } from '../../common/notify';
import { decrypt } from '../../auth/crypto';
import { EMP, attendanceSettings, monthRows } from './attendance.controller';
import { controller, param, query } from '../../http/router';

const VIEW = 'payroll.view', MANAGE = 'payroll.manage', APPROVE = 'payroll.approve';
const id = z.string().uuid();
const Month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Choose a month');
const Paise = z.number().int().min(0).max(10_000_000_000);
const Name = z.string().trim().min(2).max(60).regex(/^[\p{L}\p{N} .,&()/'-]+$/u, 'Use letters, digits and simple punctuation');
const Structure = z.object({
  effectiveFrom: Month, basicPaise: Paise, hraPaise: Paise.default(0), specialPaise: Paise.default(0),
  others: z.array(z.object({ name: Name, amountPaise: Paise })).max(10).default([]),
  pf: z.enum(['none', 'capped', 'full']).default('capped'), esi: z.boolean().default(true), ptState: z.string().max(10).default('none'),
  tds: z.enum(['auto', 'fixed', 'none']).default('auto'), tdsFixedPaise: Paise.default(0), note: z.string().trim().max(300).nullable().optional(),
}).strict();
const Settings = z.object({
  daysFrom: z.enum(['attendance', 'leave_only']), ptState: z.string().max(10),
  pfEmployeeBp: z.number().int().min(0).max(2500), pfEmployerBp: z.number().int().min(0).max(2500), epsBp: z.number().int().min(0).max(2500),
  pfWageCeilingPaise: Paise, esiEmployeeBp: z.number().int().min(0).max(1000), esiEmployerBp: z.number().int().min(0).max(1000), esiGrossLimitPaise: Paise,
  standardDeductionPaise: Paise, requireSecondApprover: z.boolean(),
  pfCode: z.string().trim().max(30).regex(/^[A-Za-z0-9/ -]*$/).nullable().optional(), esiCode: z.string().trim().max(30).regex(/^[A-Za-z0-9/ -]*$/).nullable().optional(),
  tan: z.string().trim().toUpperCase().regex(/^([A-Z]{4}\d{5}[A-Z])?$/, 'TAN looks like ABCD12345E').nullable().optional(), payslipNote: z.string().trim().max(300).nullable().optional(),
}).partial().strict();
const Adjustment = z.object({ employeeId: id, month: Month, kind: z.enum(['earning', 'deduction']), name: Name, amountPaise: Paise.refine((n) => n > 0, 'Enter an amount'), note: z.string().trim().max(300).nullable().optional() }).strict();
const NewRun = z.object({ month: Month }).strict();
const Hold = z.object({ hold: z.boolean(), reason: z.string().trim().min(3).max(200).optional() }).strict().refine((h) => !h.hold || !!h.reason, { message: 'Say why the salary is held' });
const Paid = z.object({ paymentRef: z.string().trim().max(60).regex(/^[A-Za-z0-9 ./-]*$/).optional() }).strict();
const Cancel = z.object({ reason: z.string().trim().min(3).max(300) }).strict();

const bad = (code: string, message: string) => new BadRequestException({ code, message });
/** Nobody sets their own salary or one-off pay (another payroll manager must). */
const notSelf = (e: { userId: string | null }) => {
  if (e.userId && e.userId === auth().userId) throw new ForbiddenException({ code: 'OWN_SALARY', message: 'Someone else has to change your own pay' });
};
const monthName = (m: string) => new Date(`${m}-15T00:00:00Z`).toLocaleString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const rupees = (p: number) => (p / 100).toFixed(2);

/** Settings row, created with defaults the first time. */
async function settingsOf(tx: Tx) {
  return (await tx.payrollSetting.findUnique({ where: { tenantId: tenantId() } })) ?? tx.payrollSetting.create({ data: { tenantId: tenantId() } });
}
const ratesOf = (s: Awaited<ReturnType<typeof settingsOf>>): PayrollRates => ({ ...DEFAULT_PAYROLL_RATES, ...Object.fromEntries(Object.keys(DEFAULT_PAYROLL_RATES).map((k) => [k, (s as never)[k]])) });

type Structure = Prisma.SalaryStructureGetPayload<object>;
const salaryInput = (s: Structure): SalaryInput => ({ basicPaise: s.basicPaise, hraPaise: s.hraPaise, specialPaise: s.specialPaise, others: (s.others as { name: string; amountPaise: number }[]) ?? [], pf: s.pf as SalaryInput['pf'], esi: s.esi, ptState: s.ptState, tds: s.tds as SalaryInput['tds'], tdsFixedPaise: s.tdsFixedPaise });

/** Latest structure at or before the month, per employee. */
async function structuresFor(tx: Tx, employeeIds: string[], month: string) {
  const rows = await tx.salaryStructure.findMany({ where: { employeeId: { in: employeeIds }, effectiveFrom: { lte: month } }, orderBy: { effectiveFrom: 'desc' } });
  const out = new Map<string, Structure>();
  for (const r of rows) if (!out.has(r.employeeId)) out.set(r.employeeId, r);
  return out;
}

async function slipView(tx: Tx, payslipId: string, employeeId: string | null) {
  const p = id.safeParse(payslipId).success ? await tx.payslip.findFirst({ where: { id: payslipId, ...(employeeId ? { employeeId, run: { status: { in: ['approved', 'paid'] } } } : {}) }, include: { run: { select: { status: true, month: true } } } }) : null;
  if (!p) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Payslip not found' });
  const [org, s] = await Promise.all([tx.tenant.findUnique({ where: { id: tenantId() }, select: { name: true } }), settingsOf(tx)]);
  return { ...p, monthName: monthName(p.month), organization: org?.name ?? '', payslipNote: s.payslipNote, pfCode: s.pfCode, esiCode: s.esiCode, tan: s.tan };
}

const totalsOf = (slips: { grossPaise: number; deductionsPaise: number; netPaise: number; employerCostPaise: number; hold: boolean }[]) => ({
  employees: slips.length, held: slips.filter((s) => s.hold).length,
  grossPaise: slips.reduce((n, s) => n + s.grossPaise, 0), deductionsPaise: slips.reduce((n, s) => n + s.deductionsPaise, 0),
  netPaise: slips.reduce((n, s) => n + s.netPaise, 0), employerCostPaise: slips.reduce((n, s) => n + s.employerCostPaise, 0),
  payNowPaise: slips.filter((s) => !s.hold).reduce((n, s) => n + s.netPaise, 0),
});

/**
 * Payroll (6.13): salary structures with effective months, one-off pay, monthly runs computed from the attendance register
 * (or from unpaid leave only), PF / ESI / professional tax / new-regime TDS, maker-checker approval, a bank transfer file,
 * statutory and salary registers, and payslips employees can see for themselves once a run is approved.
 * Payroll is organization-wide: every route needs a payroll permission (salaries are not shown by business line or team).
 */
export class PayrollController {
  constructor(private db: DbService) {}

  private async run(tx: Tx, runId: string) {
    const r = id.safeParse(runId).success ? await tx.payrollRun.findUnique({ where: { id: runId } }) : null;
    if (!r) throw new NotFoundException({ code: 'RUN_NOT_FOUND', message: 'Payroll run not found' });
    return r;
  }
  private async lock(tx: Tx, month: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`PAYROLL:${tenantId()}:${month}`}))`;
  }
  /** A live (not cancelled) run that has been approved or paid freezes that month's one-off pay. */
  private async frozen(tx: Tx, month: string) {
    return !!(await tx.payrollRun.findFirst({ where: { month, status: { in: ['approved', 'paid'] } }, select: { id: true } }));
  }

  // ── Settings ──

  settings() {
    return this.db.tenant(async (tx) => ({ settings: await settingsOf(tx), ptStates: Object.entries(PT_STATES).map(([code, s]) => ({ code, name: s.name })), defaults: DEFAULT_PAYROLL_RATES }));
  }

  saveSettings(body: unknown) {
    const input = parsePatch(Settings, body);
    if (input.ptState && !(input.ptState in PT_STATES)) throw bad('BAD_STATE', 'Unknown professional tax state');
    return this.db.tenant(async (tx) => {
      const before = await settingsOf(tx);
      const s = await tx.payrollSetting.update({ where: { id: before.id }, data: { ...input, updatedById: auth().userId } });
      await this.db.audit(tx, { entity: 'payroll_setting', entityId: s.id, action: 'payroll.settings_changed', oldValue: Object.fromEntries(Object.keys(input).map((k) => [k, (before as never)[k]])), newValue: input });
      return s;
    });
  }

  // ── Salary structures ──

  /** Everyone on the payroll list (not exited before the month) with the structure that applies this month. */
  employees(month?: string) {
    const m = parse(Month, month ?? istToday().slice(0, 7));
    return this.db.tenant(async (tx) => {
      const emps = await tx.employee.findMany({ where: { status: { not: 'exited' } }, select: { ...EMP, designation: true, bankLast4: true, panLast4: true }, orderBy: { employeeCode: 'asc' }, take: 5000 });
      const st = await structuresFor(tx, emps.map((e) => e.id), m);
      return emps.map((e) => {
        const s = st.get(e.id);
        return { id: e.id, name: e.name, employeeCode: e.employeeCode, designation: e.designation, status: e.status, hasBank: !!e.bankLast4, hasPan: !!e.panLast4, structure: s ? { id: s.id, effectiveFrom: s.effectiveFrom, monthlyGrossPaise: s.basicPaise + s.hraPaise + s.specialPaise + salaryInput(s).others.reduce((n, o) => n + o.amountPaise, 0) } : null };
      });
    });
  }

  structures(employeeId: string) {
    return this.db.tenant(async (tx) => {
      const e = id.safeParse(employeeId).success ? await tx.employee.findUnique({ where: { id: employeeId }, select: { id: true, name: true, employeeCode: true } }) : null;
      if (!e) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found' });
      const rows = await tx.salaryStructure.findMany({ where: { employeeId: e.id }, orderBy: { effectiveFrom: 'desc' }, take: 60 });
      return { employee: e, structures: rows };
    });
  }

  /** Save the structure from a month on (replaces one already set for that same month). Months with an approved run keep their frozen payslips. */
  saveStructure(employeeId: string, body: unknown) {
    const input = parse(Structure, body);
    const problems = structureProblems(input as SalaryInput);
    if (problems.length) throw bad('BAD_STRUCTURE', problems.join('. '));
    return this.db.tenant(async (tx) => {
      const e = id.safeParse(employeeId).success ? await tx.employee.findUnique({ where: { id: employeeId }, select: { id: true, status: true, userId: true } }) : null;
      if (!e) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found' });
      notSelf(e);
      const data = { basicPaise: input.basicPaise, hraPaise: input.hraPaise, specialPaise: input.specialPaise, others: input.others, pf: input.pf, esi: input.esi, ptState: input.ptState, tds: input.tds, tdsFixedPaise: input.tdsFixedPaise, note: input.note ?? null, createdById: auth().userId };
      const before = await tx.salaryStructure.findUnique({ where: { tenantId_employeeId_effectiveFrom: { tenantId: tenantId(), employeeId: e.id, effectiveFrom: input.effectiveFrom } } });
      const s = await tx.salaryStructure.upsert({ where: { tenantId_employeeId_effectiveFrom: { tenantId: tenantId(), employeeId: e.id, effectiveFrom: input.effectiveFrom } }, create: { tenantId: tenantId(), employeeId: e.id, effectiveFrom: input.effectiveFrom, ...data }, update: data });
      // Amounts stay out of the audit trail (people who read audit logs may not see salaries); the trail says who changed what month.
      await this.db.audit(tx, { entity: 'employee', entityId: e.id, action: before ? 'payroll.structure_changed' : 'payroll.structure_set', newValue: { effectiveFrom: s.effectiveFrom } });
      return s;
    });
  }

  /** Preview of one month's payslip for a structure before saving it. */
  preview(body: unknown) {
    const input = parse(Structure, body);
    const problems = structureProblems(input as SalaryInput);
    if (problems.length) throw bad('BAD_STRUCTURE', problems.join('. '));
    return this.db.tenant(async (tx) => {
      const days = monthDays(input.effectiveFrom).length;
      return computePayslip(input as SalaryInput, { month: input.effectiveFrom, daysInMonth: days, payableDays: days }, [], ratesOf(await settingsOf(tx)));
    });
  }

  // ── One-off pay ──

  adjustments(month: string) {
    const m = parse(Month, month ?? '');
    return this.db.tenant(async (tx) => {
      const rows = await tx.payrollAdjustment.findMany({ where: { month: m }, include: { employee: { select: { name: true, employeeCode: true } } }, orderBy: { createdAt: 'asc' }, take: 2000 });
      return { month: m, frozen: await this.frozen(tx, m), rows };
    });
  }

  addAdjustment(body: unknown) {
    const input = parse(Adjustment, body);
    return this.db.tenant(async (tx) => {
      await this.lock(tx, input.month);
      if (await this.frozen(tx, input.month)) throw new ConflictException({ code: 'MONTH_CLOSED', message: 'Payroll for that month is already approved' });
      const e = await tx.employee.findUnique({ where: { id: input.employeeId }, select: { id: true, userId: true } });
      if (!e) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found' });
      notSelf(e);
      const a = await tx.payrollAdjustment.create({ data: { tenantId: tenantId(), ...input, note: input.note ?? null, createdById: auth().userId } });
      await this.db.audit(tx, { entity: 'employee', entityId: e.id, action: 'payroll.adjustment_added', newValue: { month: a.month, kind: a.kind, name: a.name } });
      return a;
    });
  }

  removeAdjustment(adjId: string) {
    return this.db.tenant(async (tx) => {
      const a = id.safeParse(adjId).success ? await tx.payrollAdjustment.findUnique({ where: { id: adjId }, include: { employee: { select: { userId: true } } } }) : null;
      if (!a) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
      notSelf(a.employee);
      await this.lock(tx, a.month);
      if (await this.frozen(tx, a.month)) throw new ConflictException({ code: 'MONTH_CLOSED', message: 'Payroll for that month is already approved' });
      await tx.payrollAdjustment.delete({ where: { id: a.id } });
      await this.db.audit(tx, { entity: 'employee', entityId: a.employeeId, action: 'payroll.adjustment_removed', oldValue: { month: a.month, kind: a.kind, name: a.name } });
      return { ok: true };
    });
  }

  // ── Runs ──

  runs() {
    return this.db.tenant(async (tx) => {
      const runs = await tx.payrollRun.findMany({ orderBy: [{ month: 'desc' }, { createdAt: 'desc' }], take: 60 });
      const slips = await tx.payslip.findMany({ where: { runId: { in: runs.map((r) => r.id) } }, select: { runId: true, grossPaise: true, deductionsPaise: true, netPaise: true, employerCostPaise: true, hold: true } });
      return runs.map((r) => ({ ...r, totals: totalsOf(slips.filter((s) => s.runId === r.id)) }));
    });
  }

  /** Work out every payslip of the month. Used to start a run and to recalculate a draft. */
  private async calculate(tx: Tx, run: { id: string; month: string }) {
    const m = run.month;
    const days = monthDays(m), first = days[0], last = days[days.length - 1];
    const s = await settingsOf(tx), rates = ratesOf(s);
    const emps = await tx.employee.findMany({
      where: { joiningDate: { lte: new Date(`${last}T23:59:59+05:30`) }, OR: [{ exitDate: null }, { exitDate: { gte: new Date(`${first}T00:00:00+05:30`) } }] },
      select: { ...EMP, designation: true, panLast4: true, bankLast4: true }, orderBy: { employeeCode: 'asc' }, take: 5000,
    });
    const st = await structuresFor(tx, emps.map((e) => e.id), m);
    const paid = emps.filter((e) => st.has(e.id));
    const rows = await monthRows(tx, paid, m, await attendanceSettings(tx));
    const adj = await tx.payrollAdjustment.findMany({ where: { month: m, employeeId: { in: paid.map((e) => e.id) } }, orderBy: { createdAt: 'asc' } });
    // Payslips keep their ids (and holds) across recalculations; people no longer on the run are removed.
    await tx.payslip.deleteMany({ where: { runId: run.id, employeeId: { notIn: paid.map((e) => e.id) } } });
    for (const e of paid) {
      const dayRows = rows.get(e.id)!;
      const employed = dayRows.filter((d) => d.kind !== 'not_employed');
      const payable = s.daysFrom === 'leave_only'
        ? employed.length - employed.reduce((n, d) => n + (d.leavePaid === false ? (d.kind === 'leave' ? 1 : d.kind === 'half_leave' ? 0.5 : 0) : 0), 0)
        : employed.reduce((n, d) => n + d.payable, 0);
      const oneOffs: OneOff[] = adj.filter((a) => a.employeeId === e.id).map((a) => ({ kind: a.kind as OneOff['kind'], name: a.name, amountPaise: a.amountPaise }));
      const structure = st.get(e.id)!;
      const p = computePayslip(salaryInput(structure), { month: m, daysInMonth: days.length, payableDays: payable }, oneOffs, rates);
      const data = {
        month: m, employeeCode: e.employeeCode, name: e.name, designation: e.designation, panLast4: e.panLast4, bankLast4: e.bankLast4, structureId: structure.id,
        daysInMonth: p.daysInMonth, payableDays: p.payableDays, lopDays: p.lopDays, earnings: p.earnings as never, deductions: p.deductions as never, employer: p.employer as never,
        grossPaise: p.grossPaise, deductionsPaise: p.deductionsPaise, netPaise: p.netPaise, employerCostPaise: p.employerCostPaise,
      };
      await tx.payslip.upsert({ where: { runId_employeeId: { runId: run.id, employeeId: e.id } }, create: { tenantId: tenantId(), runId: run.id, employeeId: e.id, ...data }, update: data });
    }
    return { missing: emps.filter((e) => !st.has(e.id)).map((e) => ({ id: e.id, name: e.name, employeeCode: e.employeeCode })) };
  }

  create(body: unknown) {
    const { month } = parse(NewRun, body);
    const problem = payrollMonthProblem(month, istToday());
    if (problem) throw bad('BAD_MONTH', problem);
    return this.db.tenant(async (tx) => {
      await this.lock(tx, month);
      if (await tx.payrollRun.findFirst({ where: { month, status: { not: 'cancelled' } }, select: { id: true } })) throw new ConflictException({ code: 'RUN_EXISTS', message: `There is already a payroll run for ${monthName(month)}` });
      const run = await tx.payrollRun.create({ data: { tenantId: tenantId(), month, createdById: auth().userId, preparedById: auth().userId } });
      const r = await this.calculate(tx, run);
      await this.db.audit(tx, { entity: 'payroll_run', entityId: run.id, action: 'payroll.run_created', newValue: { month } });
      return { ...run, ...r };
    });
  }

  recalculate(runId: string) {
    return this.db.tenant(async (tx) => {
      const pre = await this.run(tx, runId);
      await this.lock(tx, pre.month);
      const run = await this.run(tx, runId);
      if (run.status !== 'draft') throw new ConflictException({ code: 'NOT_DRAFT', message: 'Only a draft run can be recalculated' });
      const r = await this.calculate(tx, run);
      await tx.payrollRun.update({ where: { id: run.id }, data: { preparedById: auth().userId } });
      await this.db.audit(tx, { entity: 'payroll_run', entityId: run.id, action: 'payroll.run_recalculated', newValue: { month: run.month } });
      return r;
    });
  }

  detail(runId: string) {
    return this.db.tenant(async (tx) => {
      const run = await this.run(tx, runId);
      const slips = await tx.payslip.findMany({ where: { runId: run.id }, orderBy: { employeeCode: 'asc' } });
      const people = await tx.user.findMany({ where: { id: { in: [run.createdById, run.preparedById, run.approvedById, run.paidById].filter(Boolean) as string[] } }, select: { id: true, name: true } });
      const who = (u: string | null) => people.find((p) => p.id === u)?.name ?? null;
      const s = await settingsOf(tx);
      const me = auth().userId;
      const canApprove = !!auth().permissions[APPROVE] && run.status === 'draft' && (!s.requireSecondApprover || run.preparedById !== me);
      return { ...run, createdBy: who(run.createdById), preparedBy: who(run.preparedById), approvedBy: who(run.approvedById), paidBy: who(run.paidById), monthName: monthName(run.month), canApprove, requireSecondApprover: s.requireSecondApprover, totals: totalsOf(slips), payslips: slips };
    });
  }

  hold(runId: string, payslipId: string, body: unknown) {
    const input = parse(Hold, body);
    return this.db.tenant(async (tx) => {
      const run = await this.run(tx, runId);
      if (run.status !== 'draft') throw new ConflictException({ code: 'NOT_DRAFT', message: 'Hold or release salaries before the run is approved' });
      const p = id.safeParse(payslipId).success ? await tx.payslip.findFirst({ where: { id: payslipId, runId: run.id } }) : null;
      if (!p) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Payslip not found' });
      const u = await tx.payslip.update({ where: { id: p.id }, data: { hold: input.hold, holdReason: input.hold ? input.reason! : null } });
      await this.db.audit(tx, { entity: 'payroll_run', entityId: run.id, action: input.hold ? 'payroll.salary_held' : 'payroll.salary_released', newValue: { employeeId: p.employeeId, reason: input.reason ?? null } });
      return u;
    });
  }

  /** Maker-checker: the person who last prepared the run cannot approve it (unless the organization turned that off). */
  approve(runId: string) {
    return this.db.tenant(async (tx) => {
      const pre = await this.run(tx, runId);
      await this.lock(tx, pre.month);
      const run = await this.run(tx, runId);
      if (run.status !== 'draft') throw new ConflictException({ code: 'NOT_DRAFT', message: 'This run is not waiting for approval' });
      const s = await settingsOf(tx);
      if (s.requireSecondApprover && run.preparedById === auth().userId) throw new ForbiddenException({ code: 'SECOND_APPROVER', message: 'Someone other than the person who prepared this run must approve it' });
      if (!(await tx.payslip.count({ where: { runId: run.id } }))) throw bad('EMPTY_RUN', 'This run has no payslips. Set salary structures first.');
      const u = await tx.payrollRun.update({ where: { id: run.id }, data: { status: 'approved', approvedById: auth().userId, approvedAt: new Date() } });
      const slips = await tx.payslip.findMany({ where: { runId: run.id }, select: { employee: { select: { userId: true } } } });
      await notify(tx, slips.map((x) => x.employee.userId).filter(Boolean) as string[], { type: 'payslip', title: `Your payslip for ${monthName(run.month)} is ready`, link: '/app/my-payslips' });
      await this.db.audit(tx, { entity: 'payroll_run', entityId: run.id, action: 'payroll.run_approved', newValue: { month: run.month, payslips: slips.length } });
      return u;
    });
  }

  markPaid(runId: string, body: unknown) {
    const input = parse(Paid, body ?? {});
    return this.db.tenant(async (tx) => {
      const r = await tx.payrollRun.updateMany({ where: { id: id.safeParse(runId).success ? runId : '00000000-0000-0000-0000-000000000000', status: 'approved' }, data: { status: 'paid', paidById: auth().userId, paidAt: new Date(), paymentRef: input.paymentRef || null } });
      if (!r.count) throw new ConflictException({ code: 'NOT_APPROVED', message: 'Only an approved run can be marked paid' });
      await this.db.audit(tx, { entity: 'payroll_run', entityId: runId, action: 'payroll.run_paid', newValue: { paymentRef: input.paymentRef ?? null } });
      return this.run(tx, runId);
    });
  }

  cancel(runId: string, body: unknown) {
    const { reason } = parse(Cancel, body);
    return this.db.tenant(async (tx) => {
      const run = await this.run(tx, runId);
      if (run.status === 'paid' || run.status === 'cancelled') throw new ConflictException({ code: 'CANNOT_CANCEL', message: run.status === 'paid' ? 'A paid run cannot be cancelled' : 'Already cancelled' });
      if (run.status === 'approved' && !auth().permissions[APPROVE]) throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Only a payroll approver can cancel an approved run' });
      const u = await tx.payrollRun.update({ where: { id: run.id }, data: { status: 'cancelled', cancelledAt: new Date(), cancelReason: reason } });
      await this.db.audit(tx, { entity: 'payroll_run', entityId: run.id, action: 'payroll.run_cancelled', newValue: { month: run.month, reason } });
      return u;
    });
  }

  // ── Files ──

  register(runId: string) {
    return this.db.tenant(async (tx) => {
      const run = await this.run(tx, runId);
      const slips = await tx.payslip.findMany({ where: { runId: run.id }, orderBy: { employeeCode: 'asc' } });
      const amt = (lines: unknown, code: string) => rupees(((lines as PayLine[]).filter((l) => l.code === code || (code === '*ADD' && l.code.startsWith('ADD')) || (code === '*OTHER' && l.code.startsWith('OTHER')) || (code === '*LESS' && l.code.startsWith('LESS')))).reduce((n, l) => n + l.amountPaise, 0));
      return toCsv([
        ['Month', 'Code', 'Name', 'Designation', 'Days', 'Payable days', 'LOP days', 'Basic', 'HRA', 'Special', 'Other allowances', 'One-off earnings', 'Gross', 'PF', 'ESI', 'Professional tax', 'TDS', 'Other deductions', 'Total deductions', 'Net pay', 'Employer PF+EPS', 'Employer ESI', 'Cost to company', 'Held'],
        ...slips.map((s) => [run.month, s.employeeCode, s.name, s.designation ?? '', s.daysInMonth, s.payableDays, s.lopDays, amt(s.earnings, 'BASIC'), amt(s.earnings, 'HRA'), amt(s.earnings, 'SPECIAL'), amt(s.earnings, '*OTHER'), amt(s.earnings, '*ADD'), rupees(s.grossPaise), amt(s.deductions, 'PF'), amt(s.deductions, 'ESI'), amt(s.deductions, 'PT'), amt(s.deductions, 'TDS'), amt(s.deductions, '*LESS'), rupees(s.deductionsPaise), rupees(s.netPaise), rupees(((s.employer as unknown as PayLine[]).filter((l) => l.code !== 'ESI_ER')).reduce((n, l) => n + l.amountPaise, 0)), amt(s.employer, 'ESI_ER'), rupees(s.employerCostPaise), s.hold ? 'Yes' : '']),
      ]);
    });
  }

  /** Bank transfer file (account numbers decrypted): only for approved or paid runs, only payroll approvers, every download is audited. */
  bankFile(runId: string) {
    return this.db.tenant(async (tx) => {
      const run = await this.run(tx, runId);
      if (run.status !== 'approved' && run.status !== 'paid') throw new ConflictException({ code: 'NOT_APPROVED', message: 'Approve the run before making the bank file' });
      const slips = await tx.payslip.findMany({ where: { runId: run.id, hold: false, netPaise: { gt: 0 } }, include: { employee: { select: { bankEncrypted: true } } }, orderBy: { employeeCode: 'asc' } });
      const rows: (string | number)[][] = [['Beneficiary name', 'Account number', 'IFSC', 'Amount', 'Narration', 'Employee code', 'Problem']];
      for (const s of slips) {
        let bank: { account: string; ifsc: string } | null = null;
        try { bank = s.employee.bankEncrypted ? JSON.parse(decrypt(s.employee.bankEncrypted)) : null; } catch { bank = null; }
        const ok = !!bank && /^\d{6,18}$/.test(bank.account) && IFSC_RE.test(bank.ifsc);
        rows.push([bankSafe(s.name), ok ? bank!.account : '', ok ? bank!.ifsc : '', rupees(s.netPaise), bankSafe(`Salary ${monthName(run.month)}`, 30), bankSafe(s.employeeCode, 20), ok ? '' : 'No valid bank details']);
      }
      await tx.payrollRun.update({ where: { id: run.id }, data: { bankFileAt: new Date() } });
      await this.db.audit(tx, { entity: 'payroll_run', entityId: run.id, action: 'payroll.bank_file_downloaded', newValue: { rows: slips.length } });
      return toCsv(rows);
    });
  }

  statutory(runId: string) {
    return this.db.tenant(async (tx) => {
      const run = await this.run(tx, runId);
      const slips = await tx.payslip.findMany({ where: { runId: run.id }, orderBy: { employeeCode: 'asc' } });
      const s = await settingsOf(tx);
      const v = (lines: unknown, code: string) => (lines as PayLine[]).find((l) => l.code === code)?.amountPaise ?? 0;
      return toCsv([
        ['Month', 'Code', 'Name', 'PAN last 4', 'PF wages', 'Employee PF', 'Employer EPS', 'Employer EPF', 'ESI wages', 'Employee ESI', 'Employer ESI', 'Professional tax', 'TDS', 'PF code', 'ESI code', 'TAN'],
        ...slips.map((x) => {
          const basic = v(x.earnings, 'BASIC'), pf = v(x.deductions, 'PF'), esi = v(x.deductions, 'ESI');
          return [run.month, x.employeeCode, x.name, x.panLast4 ?? '', pf && s.pfEmployeeBp ? rupees(Math.min(basic, Math.round((pf * 10000) / s.pfEmployeeBp))) : '0.00', rupees(pf), rupees(v(x.employer, 'EPS')), rupees(v(x.employer, 'EPF_ER')), esi ? rupees(x.grossPaise) : '0.00', rupees(esi), rupees(v(x.employer, 'ESI_ER')), rupees(v(x.deductions, 'PT')), rupees(v(x.deductions, 'TDS')), s.pfCode ?? '', s.esiCode ?? '', s.tan ?? ''];
        }),
      ]);
    });
  }

  payslip(payslipId: string) {
    return this.db.tenant((tx) => slipView(tx, payslipId, null));
  }
}

/** Routes of PayrollController (Express). */
export const PayrollRoutes = controller({ prefix: 'api/v1/payroll', feature: 'svc.hr_payroll', create: (get) => new PayrollController(get(DbService)) }, (r, c) => {
  r.get('settings', { perm: VIEW }, () => c.settings());
  r.put('settings', { perm: MANAGE }, (req) => c.saveSettings(req.body));
  r.get('employees', { perm: MANAGE }, (req) => c.employees(query(req, 'month')));
  r.get('employees/:id/structures', { perm: MANAGE }, (req) => c.structures(param(req, 'id')));
  r.put('employees/:id/structure', { perm: MANAGE }, (req) => c.saveStructure(param(req, 'id'), req.body));
  r.post('preview', { perm: MANAGE, status: 200 }, (req) => c.preview(req.body));
  r.get('adjustments', { perm: MANAGE }, (req) => c.adjustments(query(req, 'month')));
  r.post('adjustments', { perm: MANAGE }, (req) => c.addAdjustment(req.body));
  r.delete('adjustments/:id', { perm: MANAGE }, (req) => c.removeAdjustment(param(req, 'id')));
  r.get('runs', { perm: VIEW }, () => c.runs());
  r.post('runs', { perm: MANAGE }, (req) => c.create(req.body));
  r.post('runs/:id/recalculate', { perm: MANAGE, status: 200 }, (req) => c.recalculate(param(req, 'id')));
  r.get('runs/:id', { perm: VIEW }, (req) => c.detail(param(req, 'id')));
  r.put('runs/:id/payslips/:pid/hold', { perm: MANAGE }, (req) => c.hold(param(req, 'id'), param(req, 'pid'), req.body));
  r.post('runs/:id/approve', { perm: APPROVE, status: 200 }, (req) => c.approve(param(req, 'id')));
  r.post('runs/:id/paid', { perm: APPROVE, status: 200 }, (req) => c.markPaid(param(req, 'id'), req.body));
  r.post('runs/:id/cancel', { perm: MANAGE, status: 200 }, (req) => c.cancel(param(req, 'id'), req.body));
  r.get('runs/:id/register.csv', { perm: VIEW, headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="salary-register.csv"' } }, (req) => c.register(param(req, 'id')));
  r.get('runs/:id/bank-file.csv', { perm: APPROVE, headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="salary-bank-transfer.csv"', 'Cache-Control': 'no-store' } }, (req) => c.bankFile(param(req, 'id')));
  r.get('runs/:id/statutory.csv', { perm: VIEW, headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="pf-esi-pt-tds.csv"' } }, (req) => c.statutory(param(req, 'id')));
  r.get('payslips/:id', { perm: VIEW }, (req) => c.payslip(param(req, 'id')));
});


/** Employees see their own payslips once a run is approved: no payroll permission needed, only an employee record. */
export class MyPayslipsController {
  constructor(private db: DbService) {}

  private async me(tx: Tx) {
    const e = await tx.employee.findFirst({ where: { userId: auth().userId }, select: { id: true } });
    if (!e) throw new NotFoundException({ code: 'NO_EMPLOYEE_RECORD', message: 'You do not have an employee record yet. Ask HR to add you.' });
    return e;
  }

  list() {
    return this.db.tenant(async (tx) => {
      const e = await this.me(tx);
      const rows = await tx.payslip.findMany({ where: { employeeId: e.id, run: { status: { in: ['approved', 'paid'] } } }, select: { id: true, month: true, grossPaise: true, deductionsPaise: true, netPaise: true, hold: true, run: { select: { status: true } } }, orderBy: { month: 'desc' }, take: 36 });
      return rows.map((r) => ({ ...r, monthName: monthName(r.month) }));
    });
  }

  one(payslipId: string) {
    return this.db.tenant(async (tx) => slipView(tx, payslipId, (await this.me(tx)).id));
  }
}

/** Routes of MyPayslipsController (Express). */
export const MyPayslipsRoutes = controller({ prefix: 'api/v1/me/payslips', feature: 'svc.hr_payroll', create: (get) => new MyPayslipsController(get(DbService)) }, (r, c) => {
  r.get('', {}, () => c.list());
  r.get(':id', {}, (req) => c.one(param(req, 'id')));
});
