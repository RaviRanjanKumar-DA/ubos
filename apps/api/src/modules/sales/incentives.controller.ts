import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '../../http/exceptions';
import { z } from 'zod';
import {
  INCENTIVE_METRICS, INCENTIVE_METRIC_LABELS, incentiveFor, isValueMetric, istToday, monthRange, payrollMonthProblem, planProblems, toCsv,
  type IncentiveMetric, type IncentivePlanCalc, type IncentiveSlab,
} from '@ubos/shared';
import type { Tx } from '@ubos/database';
import { DbService } from '../../common/db.service';
import { auth, tenantId } from '../../common/context';
import { parse } from '../../common/errors';
import { notify } from '../../common/notify';
import { scopedPeople } from '../../common/scope';
import { dealValueOf } from '../../common/process-engine';
import { controller, param, query } from '../../http/router';

const VIEW = 'incentive.view', MANAGE = 'incentive.manage', APPROVE = 'incentive.approve';
const id = z.string().uuid();
const Month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Choose a month');
const Slab = z.object({ fromPct: z.number().min(0).max(1000), rateBp: z.number().int().min(0).max(5000).default(0), perUnitPaise: z.number().int().min(0).max(1_000_000_000).default(0), bonusPaise: z.number().int().min(0).max(1_000_000_000).default(0) }).strict();
const Plan = z.object({
  name: z.string().trim().min(2).max(80).regex(/^[\p{L}\p{N} .,&()/'+%-]+$/u, 'Use letters, digits and simple punctuation'),
  workspaceId: id.nullable().optional(), metric: z.enum(INCENTIVE_METRICS), mode: z.enum(['whole', 'step']).default('whole'),
  slabs: z.array(Slab).min(1).max(12), capPaise: z.number().int().min(1).max(1_000_000_000).nullable().optional(),
}).strict();
const Members = z.object({ members: z.array(z.object({ userId: id, target: z.number().min(0).max(1e13) }).strict()).max(1000) }).strict();
const NewRun = z.object({ month: Month }).strict();
const Cancel = z.object({ reason: z.string().trim().min(3).max(300) }).strict();

const bad = (code: string, message: string) => new BadRequestException({ code, message });
const monthName = (m: string) => new Date(`${m}-15T00:00:00Z`).toLocaleString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const calcOf = (p: { metric: string; mode: string; slabs: unknown; capPaise: number | null }): IncentivePlanCalc => ({ metric: p.metric as IncentiveMetric, mode: p.mode as 'whole' | 'step', slabs: p.slabs as IncentiveSlab[], capPaise: p.capPaise });

/** People whose incentive the caller may see: OWN is only yourself (pay is personal, covers do not count). null = everyone. */
async function viewable(tx: Tx): Promise<string[] | null> {
  const a = auth();
  const scope = a.permissions[VIEW as never] as string | undefined;
  if (!scope) return [];
  if (scope === 'ORGANIZATION') return null;
  if (scope === 'OWN') return [a.userId];
  if (scope === 'WORKSPACE') {
    const ws = a.workspaceId ? [a.workspaceId] : a.accessibleWorkspaceIds;
    return (await tx.user.findMany({ where: { roles: { some: { workspaceId: { in: ws } } } }, select: { id: true } })).map((u) => u.id).concat(a.userId);
  }
  return ((await scopedPeople(tx, scope)) ?? []).filter(Boolean);
}

export interface Achieved { value: number; items: { leadId: string; name: string; valuePaise: number; at: string }[] }

/** What each person achieved in a month for a plan's metric (lead owner at the time of the run; IST month). */
export async function achievements(tx: Tx, plan: { metric: string; workspaceId: string | null }, userIds: string[], month: string): Promise<Map<string, Achieved>> {
  const { from, to } = monthRange(month);
  const out = new Map<string, Achieved>(userIds.map((u) => [u, { value: 0, items: [] }]));
  if (!userIds.length) return out;
  const ws = plan.workspaceId ? { workspaceId: plan.workspaceId } : {};
  if (plan.metric === 'collections') {
    const pays = await tx.payment.findMany({ where: { ...ws, isVoided: false, receivedAt: { gte: from, lt: to }, leadId: { not: null } }, select: { amountPaise: true, receivedAt: true, leadId: true }, take: 20000 });
    const leads = await tx.lead.findMany({ where: { id: { in: [...new Set(pays.map((p) => p.leadId!))] }, ownerId: { in: userIds } }, select: { id: true, ownerId: true, customer: { select: { name: true } } } });
    const byId = new Map(leads.map((l) => [l.id, l]));
    for (const p of pays) {
      const l = byId.get(p.leadId!);
      if (!l?.ownerId) continue;
      const a = out.get(l.ownerId)!;
      a.value += p.amountPaise;
      if (a.items.length < 500) a.items.push({ leadId: l.id, name: l.customer?.name ?? 'Lead', valuePaise: p.amountPaise, at: p.receivedAt.toISOString() });
    }
    return out;
  }
  const wonStages = (await tx.leadStage.findMany({ where: { isWon: true }, select: { id: true } })).map((s) => s.id);
  const won = await tx.lead.findMany({
    where: { ...ws, ownerId: { in: userIds }, stageId: { in: wonStages }, stageChangedAt: { gte: from, lt: to } },
    select: { id: true, tenantId: true, workspaceId: true, customerId: true, ownerId: true, customFields: true, stageChangedAt: true, customer: { select: { name: true } } }, take: 20000,
  });
  for (const l of won) {
    const a = out.get(l.ownerId!)!;
    let v = 1;
    if (plan.metric === 'won_value') {
      const quote = await tx.quote.findFirst({ where: { leadId: l.id, status: 'accepted' }, orderBy: { decidedAt: 'desc' }, select: { id: true } });
      v = await dealValueOf(tx, l, quote?.id);
    }
    a.value += v;
    if (a.items.length < 500) a.items.push({ leadId: l.id, name: l.customer?.name ?? 'Lead', valuePaise: plan.metric === 'won_value' ? v : 0, at: l.stageChangedAt.toISOString() });
  }
  return out;
}

/**
 * Sales incentives (6.14): plans with slabs on won value, collections or deals won, monthly targets per person,
 * a live "my progress" view, monthly runs with maker-checker approval, and approved incentives added to payroll as
 * one-off pay for that month (when the person has an employee record and that payroll month is still open).
 */
export class IncentivesController {
  constructor(private db: DbService) {}

  private async plan(tx: Tx, planId: string) {
    const p = id.safeParse(planId).success ? await tx.incentivePlan.findUnique({ where: { id: planId }, include: { members: true } }) : null;
    if (!p) throw new NotFoundException({ code: 'PLAN_NOT_FOUND', message: 'Plan not found' });
    return p;
  }
  private async run(tx: Tx, runId: string) {
    const r = id.safeParse(runId).success ? await tx.incentiveRun.findUnique({ where: { id: runId } }) : null;
    if (!r) throw new NotFoundException({ code: 'RUN_NOT_FOUND', message: 'Incentive run not found' });
    return r;
  }
  private async lock(tx: Tx, month: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`INCENTIVE:${tenantId()}:${month}`}))`;
  }
  private async secondApprover(tx: Tx) {
    return (await tx.payrollSetting.findUnique({ where: { tenantId: tenantId() }, select: { requireSecondApprover: true } }))?.requireSecondApprover ?? true;
  }

  // ── Plans ──

  plans(archived?: string) {
    return this.db.tenant(async (tx) => {
      const rows = await tx.incentivePlan.findMany({ where: { isArchived: archived === '1' }, include: { members: true }, orderBy: { createdAt: 'asc' }, take: 200 });
      const users = await tx.user.findMany({ where: { id: { in: [...new Set(rows.flatMap((r) => r.members.map((m) => m.userId)))] } }, select: { id: true, name: true } });
      return rows.map((r) => ({ ...r, members: r.members.map((m) => ({ ...m, name: users.find((u) => u.id === m.userId)?.name ?? 'Someone' })) }));
    });
  }

  /** Active people and business lines for the plan editor. */
  options() {
    return this.db.tenant(async (tx) => ({
      people: await tx.user.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: 'asc' }, take: 2000 }),
      workspaces: await tx.workspace.findMany({ where: { isArchived: false }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      metrics: INCENTIVE_METRICS.map((k) => ({ key: k, label: INCENTIVE_METRIC_LABELS[k] })),
    }));
  }

  private async checkPlan(tx: Tx, input: z.infer<typeof Plan>) {
    const problems = planProblems({ metric: input.metric, mode: input.mode, slabs: input.slabs as IncentiveSlab[], capPaise: input.capPaise ?? null });
    if (problems.length) throw bad('BAD_PLAN', problems.join('. '));
    if (input.workspaceId && !(await tx.workspace.findUnique({ where: { id: input.workspaceId }, select: { id: true } }))) throw bad('BAD_WORKSPACE', 'Business line not found');
  }

  createPlan(body: unknown) {
    const input = parse(Plan, body);
    return this.db.tenant(async (tx) => {
      await this.checkPlan(tx, input);
      const p = await tx.incentivePlan.create({ data: { tenantId: tenantId(), name: input.name, workspaceId: input.workspaceId ?? null, metric: input.metric, mode: input.mode, slabs: input.slabs, capPaise: input.capPaise ?? null, createdById: auth().userId } });
      await this.db.audit(tx, { entity: 'incentive_plan', entityId: p.id, action: 'incentive.plan_created', newValue: { name: p.name, metric: p.metric, mode: p.mode, slabs: input.slabs, capPaise: p.capPaise } });
      return p;
    });
  }

  updatePlan(planId: string, body: unknown) {
    const input = parse(Plan, body);
    return this.db.tenant(async (tx) => {
      const before = await this.plan(tx, planId);
      await this.checkPlan(tx, input);
      const p = await tx.incentivePlan.update({ where: { id: before.id }, data: { name: input.name, workspaceId: input.workspaceId ?? null, metric: input.metric, mode: input.mode, slabs: input.slabs, capPaise: input.capPaise ?? null } });
      await this.db.audit(tx, { entity: 'incentive_plan', entityId: p.id, action: 'incentive.plan_changed', oldValue: { metric: before.metric, mode: before.mode, slabs: before.slabs, capPaise: before.capPaise }, newValue: { metric: p.metric, mode: p.mode, slabs: input.slabs, capPaise: p.capPaise } });
      return p;
    });
  }

  archive(planId: string) {
    return this.db.tenant(async (tx) => {
      const p = await this.plan(tx, planId);
      const u = await tx.incentivePlan.update({ where: { id: p.id }, data: { isArchived: !p.isArchived } });
      await this.db.audit(tx, { entity: 'incentive_plan', entityId: p.id, action: u.isArchived ? 'incentive.plan_archived' : 'incentive.plan_restored' });
      return u;
    });
  }

  /** Replace who is on the plan and their monthly targets. Nobody sets their own target. */
  setMembers(planId: string, body: unknown) {
    const { members } = parse(Members, body);
    if (new Set(members.map((m) => m.userId)).size !== members.length) throw bad('DUPLICATE', 'Someone is listed twice');
    return this.db.tenant(async (tx) => {
      const p = await this.plan(tx, planId);
      const ids = members.map((m) => m.userId);
      const ok = await tx.user.count({ where: { id: { in: ids }, isActive: true } });
      if (ok !== ids.length) throw bad('INVALID_PERSON', 'Someone chosen is not an active user');
      const meBefore = p.members.find((m) => m.userId === auth().userId);
      const meAfter = members.find((m) => m.userId === auth().userId);
      if (!!meBefore !== !!meAfter || meBefore?.target !== meAfter?.target) throw new ForbiddenException({ code: 'OWN_TARGET', message: 'Someone else has to set your own incentive or target' });
      if (!isValueMetric(p.metric) && members.some((m) => !Number.isInteger(m.target))) throw bad('BAD_TARGET', 'Targets for deal counts are whole numbers');
      await tx.incentiveMember.deleteMany({ where: { planId: p.id, userId: { notIn: ids } } });
      for (const m of members) await tx.incentiveMember.upsert({ where: { planId_userId: { planId: p.id, userId: m.userId } }, create: { tenantId: tenantId(), planId: p.id, userId: m.userId, target: m.target }, update: { target: m.target } });
      await this.db.audit(tx, { entity: 'incentive_plan', entityId: p.id, action: 'incentive.members_set', newValue: { members: members.length } });
      return { members: members.length };
    });
  }

  // ── My progress ──

  /** The signed-in person's plans with live progress for this month, and their approved statements. */
  me() {
    return this.db.tenant(async (tx) => {
      const me = auth().userId, month = istToday().slice(0, 7);
      const mem = await tx.incentiveMember.findMany({ where: { userId: me, plan: { isArchived: false } }, include: { plan: true } });
      const plans = [];
      for (const m of mem) {
        const a = (await achievements(tx, m.plan, [me], month)).get(me)!;
        const r = incentiveFor(calcOf(m.plan), a.value, m.target);
        const next = (m.plan.slabs as unknown as IncentiveSlab[])[r.slabIndex + 1];
        plans.push({ planId: m.planId, name: m.plan.name, metric: m.plan.metric, target: m.target, achieved: a.value, ...r, nextSlabPct: next?.fromPct ?? null, deals: a.items.length });
      }
      const statements = await tx.incentiveStatement.findMany({ where: { userId: me, run: { status: { in: ['approved', 'paid'] } } }, select: { id: true, planName: true, metric: true, target: true, achieved: true, achievementPct: true, amountPaise: true, run: { select: { month: true, status: true } } }, orderBy: { createdAt: 'desc' }, take: 36 });
      return { month, plans, statements: statements.map((s) => ({ ...s, monthName: monthName(s.run.month) })) };
    });
  }

  // ── Runs ──

  runs() {
    return this.db.tenant(async (tx) => {
      const runs = await tx.incentiveRun.findMany({ orderBy: [{ month: 'desc' }, { createdAt: 'desc' }], take: 60 });
      const sums = await tx.incentiveStatement.groupBy({ by: ['runId'], where: { runId: { in: runs.map((r) => r.id) } }, _sum: { amountPaise: true }, _count: true });
      return runs.map((r) => ({ ...r, monthName: monthName(r.month), totalPaise: sums.find((s) => s.runId === r.id)?._sum.amountPaise ?? 0, statements: sums.find((s) => s.runId === r.id)?._count ?? 0 }));
    });
  }

  private async calculate(tx: Tx, run: { id: string; month: string }) {
    const plans = await tx.incentivePlan.findMany({ where: { isArchived: false }, include: { members: true } });
    const keep: string[] = [];
    for (const p of plans) {
      const ach = await achievements(tx, p, p.members.map((m) => m.userId), run.month);
      for (const m of p.members) {
        const a = ach.get(m.userId)!;
        const r = incentiveFor(calcOf(p), a.value, m.target);
        const data = { planName: p.name, metric: p.metric, target: m.target, achieved: a.value, achievementPct: r.achievementPct, slabIndex: r.slabIndex, amountPaise: r.amountPaise, capped: r.capped, items: a.items };
        const s = await tx.incentiveStatement.upsert({ where: { runId_planId_userId: { runId: run.id, planId: p.id, userId: m.userId } }, create: { tenantId: tenantId(), runId: run.id, planId: p.id, userId: m.userId, ...data }, update: data });
        keep.push(s.id);
      }
    }
    await tx.incentiveStatement.deleteMany({ where: { runId: run.id, id: { notIn: keep } } });
    return { statements: keep.length };
  }

  createRun(body: unknown) {
    const { month } = parse(NewRun, body);
    const problem = payrollMonthProblem(month, istToday());
    if (problem) throw bad('BAD_MONTH', problem.replace('Payroll', 'Incentives'));
    return this.db.tenant(async (tx) => {
      await this.lock(tx, month);
      if (await tx.incentiveRun.findFirst({ where: { month, status: { not: 'cancelled' } }, select: { id: true } })) throw new ConflictException({ code: 'RUN_EXISTS', message: `There is already an incentive run for ${monthName(month)}` });
      const run = await tx.incentiveRun.create({ data: { tenantId: tenantId(), month, createdById: auth().userId, preparedById: auth().userId } });
      const r = await this.calculate(tx, run);
      await this.db.audit(tx, { entity: 'incentive_run', entityId: run.id, action: 'incentive.run_created', newValue: { month } });
      return { ...run, ...r };
    });
  }

  recalculate(runId: string) {
    return this.db.tenant(async (tx) => {
      await this.lock(tx, (await this.run(tx, runId)).month);
      const run = await this.run(tx, runId);
      if (run.status !== 'draft') throw new ConflictException({ code: 'NOT_DRAFT', message: 'Only a draft run can be recalculated' });
      const r = await this.calculate(tx, run);
      await tx.incentiveRun.update({ where: { id: run.id }, data: { preparedById: auth().userId } });
      await this.db.audit(tx, { entity: 'incentive_run', entityId: run.id, action: 'incentive.run_recalculated' });
      return r;
    });
  }

  /** A run with the statements the caller may see (managers: their people; incentive managers: everyone). */
  detail(runId: string) {
    return this.db.tenant(async (tx) => {
      const run = await this.run(tx, runId);
      const canManage = !!auth().permissions[MANAGE as never];
      if (!canManage && run.status === 'draft') throw new NotFoundException({ code: 'RUN_NOT_FOUND', message: 'Incentive run not found' });
      const people = canManage ? null : await viewable(tx);
      const rows = await tx.incentiveStatement.findMany({ where: { runId: run.id, ...(people ? { userId: { in: people } } : {}) }, orderBy: [{ planName: 'asc' }, { amountPaise: 'desc' }] });
      const users = await tx.user.findMany({ where: { id: { in: [...new Set([...rows.map((r) => r.userId), run.preparedById, run.approvedById].filter(Boolean) as string[])] } }, select: { id: true, name: true } });
      const who = (u: string | null) => users.find((x) => x.id === u)?.name ?? null;
      const second = await this.secondApprover(tx);
      return {
        ...run, monthName: monthName(run.month), preparedBy: who(run.preparedById), approvedBy: who(run.approvedById), requireSecondApprover: second,
        canApprove: !!auth().permissions[APPROVE as never] && run.status === 'draft' && (!second || run.preparedById !== auth().userId),
        totalPaise: rows.reduce((n, r) => n + r.amountPaise, 0),
        statements: rows.map((r) => ({ ...r, name: who(r.userId) ?? 'Someone' })),
      };
    });
  }

  /**
   * Maker-checker approval. Each incentive above zero becomes one-off pay in that month's payroll when the person has an
   * employee record and that payroll month is not approved yet; otherwise the statement says why it was not added.
   */
  approve(runId: string) {
    return this.db.tenant(async (tx) => {
      await this.lock(tx, (await this.run(tx, runId)).month);
      const run = await this.run(tx, runId);
      if (run.status !== 'draft') throw new ConflictException({ code: 'NOT_DRAFT', message: 'This run is not waiting for approval' });
      if ((await this.secondApprover(tx)) && run.preparedById === auth().userId) throw new ForbiddenException({ code: 'SECOND_APPROVER', message: 'Someone other than the person who prepared this run must approve it' });
      const rows = await tx.incentiveStatement.findMany({ where: { runId: run.id } });
      const mine = rows.find((r) => r.userId === auth().userId && r.amountPaise > 0);
      if (mine) throw new ForbiddenException({ code: 'OWN_INCENTIVE', message: 'Your own incentive is in this run, so someone else has to approve it' });
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`PAYROLL:${tenantId()}:${run.month}`}))`;
      const payrollClosed = !!(await tx.payrollRun.findFirst({ where: { month: run.month, status: { in: ['approved', 'paid'] } }, select: { id: true } }));
      const emps = await tx.employee.findMany({ where: { userId: { in: rows.map((r) => r.userId) } }, select: { id: true, userId: true } });
      let linked = 0;
      for (const s of rows.filter((r) => r.amountPaise > 0)) {
        const e = emps.find((x) => x.userId === s.userId);
        let note: string | null = null, adjustmentId: string | null = null;
        if (!e) note = 'No employee record, pay it outside payroll';
        else if (payrollClosed) note = `Payroll for ${monthName(run.month)} is already approved, add it to a later month`;
        else {
          const adj = await tx.payrollAdjustment.create({ data: { tenantId: tenantId(), employeeId: e.id, month: run.month, kind: 'earning', name: `Incentive: ${s.planName}`.slice(0, 60), amountPaise: s.amountPaise, note: `incentive:${s.id}`, createdById: auth().userId } });
          adjustmentId = adj.id; linked++;
        }
        await tx.incentiveStatement.update({ where: { id: s.id }, data: { adjustmentId, payrollNote: note } });
      }
      const u = await tx.incentiveRun.update({ where: { id: run.id }, data: { status: 'approved', approvedById: auth().userId, approvedAt: new Date() } });
      for (const s of rows.filter((r) => r.amountPaise > 0)) await notify(tx, [s.userId], { type: 'incentive', title: `Your ${s.planName} incentive for ${monthName(run.month)} is approved`, link: '/app/my-incentives' });
      await this.db.audit(tx, { entity: 'incentive_run', entityId: run.id, action: 'incentive.run_approved', newValue: { month: run.month, statements: rows.length, addedToPayroll: linked, totalPaise: rows.reduce((n, r) => n + r.amountPaise, 0) } });
      return { ...u, addedToPayroll: linked };
    });
  }

  paid(runId: string) {
    return this.db.tenant(async (tx) => {
      const r = await tx.incentiveRun.updateMany({ where: { id: id.safeParse(runId).success ? runId : '00000000-0000-0000-0000-000000000000', status: 'approved' }, data: { status: 'paid', paidAt: new Date() } });
      if (!r.count) throw new ConflictException({ code: 'NOT_APPROVED', message: 'Only an approved run can be marked paid' });
      await this.db.audit(tx, { entity: 'incentive_run', entityId: runId, action: 'incentive.run_paid' });
      return this.run(tx, runId);
    });
  }

  /** Cancel a draft, or an approved run while its payroll month is still open (its payroll one-off pay is removed). */
  cancel(runId: string, body: unknown) {
    const { reason } = parse(Cancel, body);
    return this.db.tenant(async (tx) => {
      const run = await this.run(tx, runId);
      if (run.status === 'paid' || run.status === 'cancelled') throw new ConflictException({ code: 'CANNOT_CANCEL', message: run.status === 'paid' ? 'A paid run cannot be cancelled' : 'Already cancelled' });
      if (run.status === 'approved') {
        if (!auth().permissions[APPROVE as never]) throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Only an incentive approver can cancel an approved run' });
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`PAYROLL:${tenantId()}:${run.month}`}))`;
        if (await tx.payrollRun.findFirst({ where: { month: run.month, status: { in: ['approved', 'paid'] } }, select: { id: true } })) throw new ConflictException({ code: 'PAYROLL_CLOSED', message: 'Payroll for that month is already approved, so these incentives cannot be taken back here' });
        const adj = (await tx.incentiveStatement.findMany({ where: { runId: run.id, adjustmentId: { not: null } }, select: { adjustmentId: true } })).map((s) => s.adjustmentId!);
        await tx.payrollAdjustment.deleteMany({ where: { id: { in: adj } } });
        await tx.incentiveStatement.updateMany({ where: { runId: run.id }, data: { adjustmentId: null } });
      }
      const u = await tx.incentiveRun.update({ where: { id: run.id }, data: { status: 'cancelled', cancelledAt: new Date(), cancelReason: reason } });
      await this.db.audit(tx, { entity: 'incentive_run', entityId: run.id, action: 'incentive.run_cancelled', newValue: { reason } });
      return u;
    });
  }

  csv(runId: string) {
    return this.db.tenant(async (tx) => {
      const run = await this.run(tx, runId);
      const rows = await tx.incentiveStatement.findMany({ where: { runId: run.id }, orderBy: [{ planName: 'asc' }, { amountPaise: 'desc' }] });
      const users = await tx.user.findMany({ where: { id: { in: rows.map((r) => r.userId) } }, select: { id: true, name: true } });
      const unit = (m: string, v: number) => (isValueMetric(m) ? (v / 100).toFixed(2) : String(v));
      return toCsv([
        ['Month', 'Plan', 'Person', 'Paid on', 'Target', 'Achieved', 'Achievement %', 'Incentive', 'Capped', 'Payroll'],
        ...rows.map((r) => [run.month, r.planName, users.find((u) => u.id === r.userId)?.name ?? '', INCENTIVE_METRIC_LABELS[r.metric as IncentiveMetric] ?? r.metric, unit(r.metric, r.target), unit(r.metric, r.achieved), r.achievementPct ?? '', (r.amountPaise / 100).toFixed(2), r.capped ? 'Yes' : '', r.adjustmentId ? 'Added' : r.payrollNote ?? '']),
      ]);
    });
  }

  statement(statementId: string) {
    return this.db.tenant(async (tx) => {
      const s = id.safeParse(statementId).success ? await tx.incentiveStatement.findUnique({ where: { id: statementId }, include: { run: { select: { month: true, status: true } } } }) : null;
      const canManage = !!auth().permissions[MANAGE as never];
      const people = canManage ? null : await viewable(tx);
      if (!s || (people && !people.includes(s.userId)) || (!canManage && s.run.status === 'draft')) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Statement not found' });
      const u = await tx.user.findUnique({ where: { id: s.userId }, select: { name: true } });
      return { ...s, name: u?.name ?? 'Someone', monthName: monthName(s.run.month) };
    });
  }
}

/** Routes of IncentivesController (Express). */
export const IncentivesRoutes = controller({ prefix: 'api/v1/incentives', feature: 'svc.incentives', create: (get) => new IncentivesController(get(DbService)) }, (r, c) => {
  r.get('plans', { perm: MANAGE }, (req) => c.plans(query(req, 'archived')));
  r.get('options', { perm: MANAGE }, () => c.options());
  r.post('plans', { perm: MANAGE }, (req) => c.createPlan(req.body));
  r.put('plans/:id', { perm: MANAGE }, (req) => c.updatePlan(param(req, 'id'), req.body));
  r.post('plans/:id/archive', { perm: MANAGE, status: 200 }, (req) => c.archive(param(req, 'id')));
  r.put('plans/:id/members', { perm: MANAGE }, (req) => c.setMembers(param(req, 'id'), req.body));
  r.get('me', { perm: VIEW }, () => c.me());
  r.get('runs', { perm: MANAGE }, () => c.runs());
  r.post('runs', { perm: MANAGE }, (req) => c.createRun(req.body));
  r.post('runs/:id/recalculate', { perm: MANAGE, status: 200 }, (req) => c.recalculate(param(req, 'id')));
  r.get('runs/:id', { perm: VIEW }, (req) => c.detail(param(req, 'id')));
  r.post('runs/:id/approve', { perm: APPROVE, status: 200 }, (req) => c.approve(param(req, 'id')));
  r.post('runs/:id/paid', { perm: APPROVE, status: 200 }, (req) => c.paid(param(req, 'id')));
  r.post('runs/:id/cancel', { perm: MANAGE, status: 200 }, (req) => c.cancel(param(req, 'id'), req.body));
  r.get('runs/:id/statement.csv', { perm: MANAGE, headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="incentives.csv"' } }, (req) => c.csv(param(req, 'id')));
  r.get('statements/:id', { perm: VIEW }, (req) => c.statement(param(req, 'id')));
});

