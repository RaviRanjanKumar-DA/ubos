import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '../../http/exceptions';
import { z } from 'zod';
import { billingLines, budgetUsedPct, GST_RATES_BP, validDay, weekDays, weekStart, workDateProblem, type DataScope } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { DbService } from '../../common/db.service';
import { auth, tenantId } from '../../common/context';
import { parse, parsePatch } from '../../common/errors';
import { coveredUserIds, scopeFilter } from '../../common/scope';
import { notify } from '../../common/notify';
import { activity } from '../../common/lead-ops';
import { draftInvoice } from '../finance/invoices.controller';
import { controller, param, query } from '../../http/router';

const VIEW = 'project.view', MANAGE = 'project.manage', LOG = 'project.time.log', APPROVE = 'project.time.approve';
const id = z.string().uuid();
const day = z.string().refine(validDay, 'Use a date like 2026-12-31');
const rate = z.number().int().min(0).max(10_000_000);
const ProjectIn = z.object({
  name: z.string().trim().min(2).max(120), description: z.string().trim().max(4000).nullable().optional(), leadId: id.nullable().optional(), ownerId: id.optional(),
  status: z.enum(['planning', 'active', 'on_hold', 'done', 'cancelled']).optional(), startOn: day.nullable().optional(), dueOn: day.nullable().optional(),
  budgetHours: z.number().int().min(1).max(100_000).nullable().optional(), billable: z.boolean().optional(), hourlyRatePaise: rate.nullable().optional(), memberIds: z.array(id).max(50).optional(),
}).strict();
const ProjectEdit = ProjectIn.omit({ leadId: true, memberIds: true }).partial().strict();
const MemberIn = z.object({ userId: id, hourlyRatePaise: rate.nullable().optional() }).strict();
const MilestoneIn = z.object({ name: z.string().trim().min(2).max(120), dueOn: day.nullable().optional(), done: z.boolean().optional() }).strict();
const TaskIn = z.object({ title: z.string().trim().min(2).max(200), description: z.string().trim().max(4000).nullable().optional(), assigneeId: id.nullable().optional(), milestoneId: id.nullable().optional(), dueOn: day.nullable().optional(), estimateHours: z.number().min(0).max(10_000).nullable().optional(), status: z.enum(['todo', 'doing', 'review', 'done']).optional() }).strict();
const TimeIn = z.object({ projectId: id, taskId: id.nullable().optional(), workDate: day, minutes: z.number().int().min(5).max(1440), note: z.string().trim().max(1000).nullable().optional(), billable: z.boolean().optional() }).strict();
const TimeEdit = TimeIn.omit({ projectId: true }).partial().strict();
const Ids = z.object({ ids: z.array(id).min(1).max(500) }).strict();
const Reject = Ids.extend({ reason: z.string().trim().min(3).max(500) }).strict();
const ListQ = z.object({ status: z.enum(['open', 'all', 'planning', 'active', 'on_hold', 'done', 'cancelled']).default('open'), q: z.string().trim().max(80).optional() }).strict();
const Invoice = z.object({ gstBp: z.number().int().refine((n) => (GST_RATES_BP as readonly number[]).includes(n), 'Choose a GST rate').default(1800), hsnSac: z.string().trim().regex(/^\d{4,8}$/).nullable().optional() }).strict();
const todayIst = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

/** People whose projects a person reaches with `scope` (their own, their team's, department's or branch's). */
async function peopleIn(tx: Tx, scope: DataScope) {
  const me = auth().userId;
  const people = [me, ...(await coveredUserIds(tx, me))];
  if (scope === 'OWN') return people;
  const u = await tx.user.findUnique({ where: { id: me }, include: { team: { include: { department: true } } } });
  if (!u?.team) return people;
  const teamWhere: Prisma.TeamWhereInput = scope === 'TEAM' ? { id: u.team.id } : scope === 'DEPARTMENT' ? { departmentId: u.team.departmentId } : { department: { branchId: u.team.department.branchId } };
  return [...people, ...(await tx.user.findMany({ where: { team: teamWhere }, select: { id: true } })).map((x) => x.id)];
}

/** Projects a person may reach with `perm`: by business line, then by owner or member within their scope. */
export async function projectScope(tx: Tx, perm: string): Promise<Prisma.ProjectWhereInput> {
  const a = auth();
  const scope = a.permissions[perm as never] as DataScope | undefined;
  if (!scope) return { id: '__none__' };
  const base: Prisma.ProjectWhereInput = a.workspaceId ? { workspaceId: a.workspaceId } : { workspaceId: { in: a.accessibleWorkspaceIds } };
  if (scope === 'WORKSPACE' || scope === 'ORGANIZATION') return base;
  const people = await peopleIn(tx, scope);
  return { ...base, OR: [{ ownerId: { in: people } }, { members: { some: { userId: { in: people } } } }] };
}

/**
 * Projects and timesheets (6.12): projects from won leads with members, milestones and tasks; people log hours on
 * projects they belong to, submit their week, a manager approves (never their own hours), and approved billable
 * hours go onto one draft GST invoice for the project's lead.
 */
export class ProjectsController {
  constructor(private db: DbService) {}

  private async find(tx: Tx, projectId: string, perm: string) {
    const p = id.safeParse(projectId).success ? await tx.project.findFirst({ where: { AND: [{ id: projectId }, await projectScope(tx, perm)] }, include: { members: true } }) : null;
    if (!p) throw new NotFoundException({ code: 'PROJECT_NOT_FOUND', message: 'Project not found' });
    return p;
  }

  /** Owners and members must be active people who can open the project's business line. */
  private async people(tx: Tx, workspaceId: string, ids: string[]) {
    const uniq = [...new Set(ids)];
    if (!uniq.length) return [];
    const ok = await tx.user.findMany({ where: { id: { in: uniq }, isActive: true, roles: { some: { OR: [{ workspaceId }, { workspaceId: null }] } } }, select: { id: true, name: true } });
    if (ok.length !== uniq.length) throw new BadRequestException({ code: 'INVALID_PERSON', message: 'Someone chosen is not active or cannot open this business line' });
    return ok;
  }

  private async nextCode(tx: Tx) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`PRJ:${tenantId()}`}))`;
    const prefix = `PRJ-${new Date().getFullYear()}-`;
    return `${prefix}${String((await tx.project.count({ where: { code: { startsWith: prefix } } })) + 1).padStart(4, '0')}`;
  }

  // ── Projects ──

  /** People who can be put on a project of the current business line. */
  peopleList() {
    const ws = auth().workspaceId;
    if (!ws) throw new BadRequestException({ code: 'WORKSPACE_REQUIRED', message: 'Choose a business line first' });
    return this.db.tenant((tx) => tx.user.findMany({ where: { isActive: true, roles: { some: { OR: [{ workspaceId: ws }, { workspaceId: null }] } } }, select: { id: true, name: true }, orderBy: { name: 'asc' }, take: 1000 }));
  }

  list(query: unknown) {
    const q = parse(ListQ, query);
    return this.db.tenant(async (tx) => {
      const where: Prisma.ProjectWhereInput = { AND: [await projectScope(tx, VIEW)] };
      if (q.status === 'open') where.status = { in: ['planning', 'active', 'on_hold'] };
      else if (q.status !== 'all') where.status = q.status;
      if (q.q) where.OR = [{ name: { contains: q.q, mode: 'insensitive' } }, { code: { contains: q.q.toUpperCase() } }];
      const rows = await tx.project.findMany({ where, orderBy: { createdAt: 'desc' }, take: 300 });
      const ids = rows.map((r) => r.id);
      const [mins, tasks, owners] = await Promise.all([
        tx.timeEntry.groupBy({ by: ['projectId'], where: { projectId: { in: ids }, status: { in: ['submitted', 'approved'] } }, _sum: { minutes: true } }),
        tx.projectTask.groupBy({ by: ['projectId', 'status'], where: { projectId: { in: ids } }, _count: true }),
        tx.user.findMany({ where: { id: { in: rows.map((r) => r.ownerId) } }, select: { id: true, name: true } }),
      ]);
      return rows.map((p) => {
        const m = mins.find((x) => x.projectId === p.id)?._sum.minutes ?? 0;
        const t = tasks.filter((x) => x.projectId === p.id);
        return { id: p.id, code: p.code, name: p.name, status: p.status, dueOn: p.dueOn, owner: owners.find((o) => o.id === p.ownerId)?.name ?? null, minutes: m, budgetHours: p.budgetHours, budgetPct: budgetUsedPct(m, p.budgetHours), tasksOpen: t.filter((x) => x.status !== 'done').reduce((n, x) => n + x._count, 0), tasksDone: t.filter((x) => x.status === 'done').reduce((n, x) => n + x._count, 0) };
      });
    });
  }

  create(body: unknown) {
    const input = parse(ProjectIn, body);
    return this.db.tenant(async (tx) => {
      let workspaceId = auth().workspaceId, customerId: string | null = null;
      let lead: Awaited<ReturnType<typeof tx.lead.findFirst>> = null;
      if (input.leadId) {
        lead = await tx.lead.findFirst({ where: { AND: [{ id: input.leadId }, await scopeFilter(tx, 'crm.lead.view' as never)] } });
        if (!lead) throw new NotFoundException({ code: 'LEAD_NOT_FOUND', message: 'Lead not found' });
        workspaceId = lead.workspaceId; customerId = lead.customerId;
      }
      if (!workspaceId) throw new BadRequestException({ code: 'WORKSPACE_REQUIRED', message: 'Choose a business line first' });
      if (!auth().accessibleWorkspaceIds.includes(workspaceId)) throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Not your business line' });
      const ownerId = input.ownerId ?? auth().userId;
      await this.people(tx, workspaceId, [ownerId, ...(input.memberIds ?? [])]);
      if (input.startOn && input.dueOn && input.dueOn < input.startOn) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'The due date is before the start' });
      const p = await tx.project.create({
        data: { tenantId: tenantId(), workspaceId, code: await this.nextCode(tx), name: input.name, description: input.description ?? null, leadId: lead?.id ?? null, customerId, status: input.status ?? 'active', ownerId, startOn: input.startOn ?? null, dueOn: input.dueOn ?? null, budgetHours: input.budgetHours ?? null, billable: input.billable ?? true, hourlyRatePaise: input.hourlyRatePaise ?? null, createdById: auth().userId,
          members: { create: [...new Set([ownerId, ...(input.memberIds ?? [])])].map((userId) => ({ tenantId: tenantId(), userId })) } },
      });
      if (lead) await tx.leadActivity.create({ data: activity(lead, auth().userId, { type: 'remark', remark: `Project ${p.code} started: ${p.name}` }) });
      await notify(tx, [ownerId, ...(input.memberIds ?? [])], { type: 'project', title: `You are on project ${p.code}: ${p.name}`, link: `/app/projects/${p.id}` });
      await this.db.audit(tx, { workspaceId, entity: 'project', entityId: p.id, action: 'project.created', newValue: { code: p.code, name: p.name, leadId: p.leadId } });
      return p;
    });
  }

  one(projectId: string) {
    return this.db.tenant(async (tx) => {
      const p = await this.find(tx, projectId, VIEW);
      const a = auth().permissions;
      const canManage = !!a[MANAGE] && !!(await tx.project.findFirst({ where: { AND: [{ id: p.id }, await projectScope(tx, MANAGE)] }, select: { id: true } }));
      const canApprove = !!a[APPROVE] && !!(await tx.project.findFirst({ where: { AND: [{ id: p.id }, await projectScope(tx, APPROVE)] }, select: { id: true } }));
      const [milestones, tasks, time, users, lead] = await Promise.all([
        tx.projectMilestone.findMany({ where: { projectId: p.id }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] }),
        tx.projectTask.findMany({ where: { projectId: p.id }, orderBy: [{ status: 'asc' }, { position: 'asc' }, { createdAt: 'asc' }] }),
        tx.timeEntry.groupBy({ by: ['userId', 'status'], where: { projectId: p.id }, _sum: { minutes: true } }),
        tx.user.findMany({ where: { id: { in: [p.ownerId, ...p.members.map((m) => m.userId)] } }, select: { id: true, name: true } }),
        p.leadId ? tx.lead.findUnique({ where: { id: p.leadId }, select: { id: true, customer: { select: { name: true } } } }) : null,
      ]);
      const name = (uid: string | null) => users.find((u) => u.id === uid)?.name ?? null;
      const logged = time.filter((t) => t.status === 'submitted' || t.status === 'approved').reduce((n, t) => n + (t._sum.minutes ?? 0), 0);
      return {
        ...p, owner: name(p.ownerId), lead: lead ? { id: lead.id, name: lead.customer.name } : null,
        hourlyRatePaise: canManage || canApprove ? p.hourlyRatePaise : undefined,
        members: p.members.map((m) => ({ userId: m.userId, name: name(m.userId), hourlyRatePaise: canManage || canApprove ? m.hourlyRatePaise : undefined })),
        milestones, tasks: tasks.map((t) => ({ ...t, assignee: name(t.assigneeId) })),
        time: { minutes: logged, budgetPct: budgetUsedPct(logged, p.budgetHours), byPerson: p.members.map((m) => ({ name: name(m.userId), minutes: time.filter((t) => t.userId === m.userId && t.status !== 'rejected').reduce((n, t) => n + (t._sum.minutes ?? 0), 0) })) },
        can: { manage: canManage, approve: canApprove, log: !!a[LOG] && p.members.some((m) => m.userId === auth().userId), invoice: canApprove && !!a['finance.invoice.manage'] && !!p.leadId },
      };
    });
  }

  update(projectId: string, body: unknown) {
    const input = parsePatch(ProjectEdit, body);
    return this.db.tenant(async (tx) => {
      const p = await this.find(tx, projectId, MANAGE);
      if (input.ownerId) await this.people(tx, p.workspaceId, [input.ownerId]);
      const startOn = input.startOn === undefined ? p.startOn : input.startOn, dueOn = input.dueOn === undefined ? p.dueOn : input.dueOn;
      if (startOn && dueOn && dueOn < startOn) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'The due date is before the start' });
      const u = await tx.project.update({ where: { id: p.id }, data: input });
      if (input.ownerId && !p.members.some((m) => m.userId === input.ownerId)) await tx.projectMember.create({ data: { tenantId: tenantId(), projectId: p.id, userId: input.ownerId } });
      await this.db.audit(tx, { workspaceId: p.workspaceId, entity: 'project', entityId: p.id, action: 'project.updated', oldValue: { status: p.status, ownerId: p.ownerId }, newValue: input });
      return u;
    });
  }

  addMember(projectId: string, body: unknown) {
    const input = parse(MemberIn, body);
    return this.db.tenant(async (tx) => {
      const p = await this.find(tx, projectId, MANAGE);
      await this.people(tx, p.workspaceId, [input.userId]);
      const m = await tx.projectMember.upsert({ where: { projectId_userId: { projectId: p.id, userId: input.userId } }, create: { tenantId: tenantId(), projectId: p.id, userId: input.userId, hourlyRatePaise: input.hourlyRatePaise ?? null }, update: { hourlyRatePaise: input.hourlyRatePaise ?? null } });
      await notify(tx, [input.userId], { type: 'project', title: `You are on project ${p.code}: ${p.name}`, link: `/app/projects/${p.id}` });
      await this.db.audit(tx, { workspaceId: p.workspaceId, entity: 'project', entityId: p.id, action: 'project.member_added', newValue: { userId: input.userId } });
      return m;
    });
  }

  removeMember(projectId: string, userId: string) {
    return this.db.tenant(async (tx) => {
      const p = await this.find(tx, projectId, MANAGE);
      if (userId === p.ownerId) throw new BadRequestException({ code: 'IS_OWNER', message: 'Choose another owner first' });
      const r = await tx.projectMember.deleteMany({ where: { projectId: p.id, userId } });
      if (!r.count) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not on this project' });
      await tx.projectTask.updateMany({ where: { projectId: p.id, assigneeId: userId, status: { not: 'done' } }, data: { assigneeId: null } });
      await this.db.audit(tx, { workspaceId: p.workspaceId, entity: 'project', entityId: p.id, action: 'project.member_removed', oldValue: { userId } });
      return { ok: true };
    });
  }

  addMilestone(projectId: string, body: unknown) {
    const input = parse(MilestoneIn, body);
    return this.db.tenant(async (tx) => {
      const p = await this.find(tx, projectId, MANAGE);
      return tx.projectMilestone.create({ data: { tenantId: tenantId(), projectId: p.id, name: input.name, dueOn: input.dueOn ?? null, doneAt: input.done ? new Date() : null, position: await tx.projectMilestone.count({ where: { projectId: p.id } }) } });
    });
  }

  editMilestone(milestoneId: string, body: unknown) {
    const input = parsePatch(MilestoneIn.partial(), body);
    return this.db.tenant(async (tx) => {
      const m = id.safeParse(milestoneId).success ? await tx.projectMilestone.findUnique({ where: { id: milestoneId } }) : null;
      if (!m) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Milestone not found' });
      const p = await this.find(tx, m.projectId, MANAGE);
      const { done, ...rest } = input;
      const u = await tx.projectMilestone.update({ where: { id: m.id }, data: { ...rest, ...(done === undefined ? {} : { doneAt: done ? m.doneAt ?? new Date() : null }) } });
      if (done && !m.doneAt) await this.db.audit(tx, { workspaceId: p.workspaceId, entity: 'project', entityId: p.id, action: 'project.milestone_done', newValue: { milestone: m.name } });
      return u;
    });
  }

  addTask(projectId: string, body: unknown) {
    const input = parse(TaskIn, body);
    return this.db.tenant(async (tx) => {
      const p = await this.find(tx, projectId, MANAGE);
      await this.checkTaskRefs(tx, p, input);
      const t = await tx.projectTask.create({ data: { tenantId: tenantId(), projectId: p.id, title: input.title, description: input.description ?? null, assigneeId: input.assigneeId ?? null, milestoneId: input.milestoneId ?? null, dueOn: input.dueOn ?? null, estimateHours: input.estimateHours ?? null, status: input.status ?? 'todo', completedAt: input.status === 'done' ? new Date() : null, createdById: auth().userId, position: await tx.projectTask.count({ where: { projectId: p.id } }) } });
      if (t.assigneeId) await notify(tx, [t.assigneeId], { type: 'project', title: `New task on ${p.code}: ${t.title}`, link: `/app/projects/${p.id}` });
      return t;
    });
  }

  private async checkTaskRefs(tx: Tx, p: { id: string; members: { userId: string }[] }, input: { assigneeId?: string | null; milestoneId?: string | null }) {
    if (input.assigneeId && !p.members.some((m) => m.userId === input.assigneeId)) throw new BadRequestException({ code: 'NOT_A_MEMBER', message: 'Add this person to the project first' });
    if (input.milestoneId && !(await tx.projectMilestone.findFirst({ where: { id: input.milestoneId, projectId: p.id } }))) throw new BadRequestException({ code: 'NOT_FOUND', message: 'Milestone not found on this project' });
  }

  /** Managers change anything; the person a task is assigned to may move its status. */
  editTask(taskId: string, body: unknown) {
    const input = parsePatch(TaskIn.partial(), body);
    return this.db.tenant(async (tx) => {
      const t = id.safeParse(taskId).success ? await tx.projectTask.findUnique({ where: { id: taskId } }) : null;
      if (!t) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Task not found' });
      const p = await this.find(tx, t.projectId, VIEW);
      const manager = !!auth().permissions[MANAGE] && !!(await tx.project.findFirst({ where: { AND: [{ id: p.id }, await projectScope(tx, MANAGE)] }, select: { id: true } }));
      if (!manager) {
        if (t.assigneeId !== auth().userId) throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Only the project manager or the person on this task can change it' });
        if (Object.keys(input).some((k) => k !== 'status')) throw new ForbiddenException({ code: 'FORBIDDEN', message: 'You can only move your task between to do, doing, review and done' });
      }
      await this.checkTaskRefs(tx, p, input);
      const u = await tx.projectTask.update({ where: { id: t.id }, data: { ...input, ...(input.status ? { completedAt: input.status === 'done' ? t.completedAt ?? new Date() : null } : {}) } });
      if (input.assigneeId && input.assigneeId !== t.assigneeId) await notify(tx, [input.assigneeId], { type: 'project', title: `Task on ${p.code}: ${u.title}`, link: `/app/projects/${p.id}` });
      return u;
    });
  }

  deleteTask(taskId: string) {
    return this.db.tenant(async (tx) => {
      const t = id.safeParse(taskId).success ? await tx.projectTask.findUnique({ where: { id: taskId } }) : null;
      if (!t) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Task not found' });
      await this.find(tx, t.projectId, MANAGE);
      if (await tx.timeEntry.findFirst({ where: { taskId: t.id } })) throw new BadRequestException({ code: 'HAS_TIME', message: 'Hours are logged on this task. Mark it done instead.' });
      await tx.projectTask.delete({ where: { id: t.id } });
      return { ok: true };
    });
  }

  // ── Time ──

  /** My week: entries, and the projects I may log on. */
  week(start?: string) {
    const monday = weekStart(start && validDay(start) ? start : todayIst());
    const days = weekDays(monday);
    return this.db.tenant(async (tx) => {
      const [entries, projects] = await Promise.all([
        tx.timeEntry.findMany({ where: { userId: auth().userId, workDate: { gte: days[0], lte: days[6] } }, orderBy: [{ workDate: 'asc' }, { createdAt: 'asc' }] }),
        tx.project.findMany({ where: { members: { some: { userId: auth().userId } }, status: { in: ['planning', 'active'] }, workspaceId: { in: auth().accessibleWorkspaceIds } }, select: { id: true, code: true, name: true, billable: true, tasks: { where: { status: { not: 'done' } }, select: { id: true, title: true } } }, orderBy: { name: 'asc' } }),
      ]);
      const names = new Map((await tx.project.findMany({ where: { id: { in: entries.map((e) => e.projectId) } }, select: { id: true, code: true, name: true } })).map((p) => [p.id, p]));
      return { start: monday, days, today: todayIst(), projects, entries: entries.map((e) => ({ ...e, project: names.get(e.projectId) ?? null })) };
    });
  }

  private async checkTime(tx: Tx, userId: string, projectId: string, taskId: string | null | undefined, workDate: string, minutes: number, except?: string) {
    const problem = workDateProblem(workDate, todayIst());
    if (problem) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: problem });
    const p = await tx.project.findFirst({ where: { id: projectId, members: { some: { userId } }, workspaceId: { in: auth().accessibleWorkspaceIds } } });
    if (!p) throw new BadRequestException({ code: 'NOT_A_MEMBER', message: 'You can only log time on projects you are on' });
    if (!['planning', 'active'].includes(p.status)) throw new BadRequestException({ code: 'PROJECT_CLOSED', message: 'This project is not open for time' });
    if (taskId && !(await tx.projectTask.findFirst({ where: { id: taskId, projectId } }))) throw new BadRequestException({ code: 'NOT_FOUND', message: 'Task not found on this project' });
    const sum = await tx.timeEntry.aggregate({ where: { userId, workDate, status: { not: 'rejected' }, ...(except ? { id: { not: except } } : {}) }, _sum: { minutes: true } });
    if ((sum._sum.minutes ?? 0) + minutes > 1440) throw new BadRequestException({ code: 'TOO_MANY_HOURS', message: 'More than 24 hours in one day' });
    return p;
  }

  logTime(body: unknown) {
    const input = parse(TimeIn, body);
    return this.db.tenant(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`TIME:${auth().userId}:${input.workDate}`}))`;
      const p = await this.checkTime(tx, auth().userId, input.projectId, input.taskId, input.workDate, input.minutes);
      return tx.timeEntry.create({ data: { tenantId: tenantId(), workspaceId: p.workspaceId, projectId: p.id, taskId: input.taskId ?? null, userId: auth().userId, workDate: input.workDate, minutes: input.minutes, note: input.note ?? null, billable: p.billable && (input.billable ?? true) } });
    });
  }

  private async mine(tx: Tx, entryId: string) {
    const e = id.safeParse(entryId).success ? await tx.timeEntry.findFirst({ where: { id: entryId, userId: auth().userId } }) : null;
    if (!e) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Entry not found' });
    if (!['draft', 'rejected'].includes(e.status)) throw new BadRequestException({ code: 'LOCKED', message: 'Submitted or approved hours cannot be changed' });
    return e;
  }

  editTime(entryId: string, body: unknown) {
    const input = parsePatch(TimeEdit, body);
    return this.db.tenant(async (tx) => {
      const e = await this.mine(tx, entryId);
      const workDate = input.workDate ?? e.workDate, minutes = input.minutes ?? e.minutes;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`TIME:${auth().userId}:${workDate}`}))`;
      const p = await this.checkTime(tx, e.userId, e.projectId, input.taskId === undefined ? e.taskId : input.taskId, workDate, minutes, e.id);
      return tx.timeEntry.update({ where: { id: e.id }, data: { ...input, billable: p.billable && (input.billable ?? e.billable), status: 'draft', rejectReason: null } });
    });
  }

  deleteTime(entryId: string) {
    return this.db.tenant(async (tx) => { const e = await this.mine(tx, entryId); await tx.timeEntry.delete({ where: { id: e.id } }); return { ok: true }; });
  }

  submit(body: unknown) {
    const { weekStart: start } = parse(z.object({ weekStart: day }).strict(), body);
    const days = weekDays(weekStart(start));
    return this.db.tenant(async (tx) => {
      const rows = await tx.timeEntry.findMany({ where: { userId: auth().userId, workDate: { gte: days[0], lte: days[6] }, status: { in: ['draft', 'rejected'] } }, select: { id: true, projectId: true } });
      if (!rows.length) throw new BadRequestException({ code: 'NOTHING_TO_SUBMIT', message: 'No hours to submit for this week' });
      await tx.timeEntry.updateMany({ where: { id: { in: rows.map((r) => r.id) }, status: { in: ['draft', 'rejected'] } }, data: { status: 'submitted', rejectReason: null } });
      const owners = (await tx.project.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.projectId))] } }, select: { ownerId: true } })).map((p) => p.ownerId);
      await notify(tx, owners, { type: 'timesheet', title: `${auth().name} submitted hours for the week of ${days[0]}`, link: '/app/timesheet?tab=approve' });
      return { submitted: rows.length };
    });
  }

  approvals() {
    return this.db.tenant(async (tx) => {
      const rows = await tx.timeEntry.findMany({ where: { status: 'submitted', userId: { not: auth().userId }, projectId: { in: (await tx.project.findMany({ where: await projectScope(tx, APPROVE), select: { id: true } })).map((p) => p.id) } }, orderBy: [{ userId: 'asc' }, { workDate: 'asc' }], take: 1000 });
      const [users, projects, tasks] = await Promise.all([
        tx.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.userId))] } }, select: { id: true, name: true } }),
        tx.project.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.projectId))] } }, select: { id: true, code: true, name: true } }),
        tx.projectTask.findMany({ where: { id: { in: rows.map((r) => r.taskId).filter(Boolean) as string[] } }, select: { id: true, title: true } }),
      ]);
      return rows.map((r) => ({ ...r, user: users.find((u) => u.id === r.userId)?.name ?? null, project: projects.find((p) => p.id === r.projectId) ?? null, task: tasks.find((t) => t.id === r.taskId)?.title ?? null }));
    });
  }

  /** Submitted hours of others on projects in the approver's scope; never one's own. Rates are fixed at approval. */
  private async decidable(tx: Tx, ids: string[]) {
    const scope = await projectScope(tx, APPROVE);
    const rows = await tx.timeEntry.findMany({ where: { id: { in: ids }, status: 'submitted', userId: { not: auth().userId }, projectId: { in: (await tx.project.findMany({ where: scope, select: { id: true } })).map((p) => p.id) } } });
    if (rows.length !== new Set(ids).size) throw new BadRequestException({ code: 'NOT_DECIDABLE', message: 'Some hours are not waiting for your approval (your own hours go to someone else)' });
    return rows;
  }

  approve(body: unknown) {
    const { ids } = parse(Ids, body);
    return this.db.tenant(async (tx) => {
      const rows = await this.decidable(tx, ids);
      const projects = await tx.project.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.projectId))] } }, include: { members: true } });
      for (const r of rows) {
        const p = projects.find((x) => x.id === r.projectId)!;
        const ratePaise = r.billable ? p.members.find((m) => m.userId === r.userId)?.hourlyRatePaise ?? p.hourlyRatePaise ?? null : null;
        await tx.timeEntry.updateMany({ where: { id: r.id, status: 'submitted' }, data: { status: 'approved', ratePaise, approvedById: auth().userId, approvedAt: new Date() } });
      }
      await notify(tx, rows.map((r) => r.userId), { type: 'timesheet', title: 'Your hours were approved', link: '/app/timesheet' });
      await this.db.audit(tx, { entity: 'time_entry', entityId: rows[0].id, action: 'time.approved', newValue: { count: rows.length, minutes: rows.reduce((n, r) => n + r.minutes, 0) } });
      return { approved: rows.length };
    });
  }

  reject(body: unknown) {
    const { ids, reason } = parse(Reject, body);
    return this.db.tenant(async (tx) => {
      const rows = await this.decidable(tx, ids);
      await tx.timeEntry.updateMany({ where: { id: { in: rows.map((r) => r.id) }, status: 'submitted' }, data: { status: 'rejected', rejectReason: reason } });
      await notify(tx, rows.map((r) => r.userId), { type: 'timesheet', title: 'Some of your hours were sent back', body: reason, link: '/app/timesheet' });
      await this.db.audit(tx, { entity: 'time_entry', entityId: rows[0].id, action: 'time.rejected', newValue: { count: rows.length, reason } });
      return { rejected: rows.length };
    });
  }

  // ── Billing ──

  private async billable(tx: Tx, projectId: string) {
    // Hours on a cancelled invoice can be billed again.
    const linked = [...new Set((await tx.timeEntry.findMany({ where: { projectId, invoiceId: { not: null } }, select: { invoiceId: true }, distinct: ['invoiceId'] })).map((r) => r.invoiceId!))];
    const cancelled = linked.length ? (await tx.invoice.findMany({ where: { id: { in: linked }, status: 'cancelled' }, select: { id: true } })).map((i) => i.id) : [];
    if (cancelled.length) await tx.timeEntry.updateMany({ where: { projectId, invoiceId: { in: cancelled } }, data: { invoiceId: null } });
    const rows = await tx.timeEntry.findMany({ where: { projectId, status: 'approved', billable: true, invoiceId: null }, orderBy: { workDate: 'asc' } });
    const users = await tx.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.userId))] } }, select: { id: true, name: true } });
    return billingLines(rows.map((r) => ({ id: r.id, userId: r.userId, userName: users.find((u) => u.id === r.userId)?.name ?? 'Someone', minutes: r.minutes, ratePaise: r.ratePaise ?? 0 })));
  }

  billing(projectId: string) {
    return this.db.tenant(async (tx) => {
      const p = await this.find(tx, projectId, APPROVE);
      const b = await this.billable(tx, p.id);
      const invoiced = await tx.timeEntry.groupBy({ by: ['invoiceId'], where: { projectId: p.id, invoiceId: { not: null } }, _sum: { minutes: true } });
      return { ...b, lines: b.lines.map(({ ids, ...l }) => ({ ...l, entries: ids.length })), invoices: invoiced.map((i) => ({ invoiceId: i.invoiceId, minutes: i._sum.minutes ?? 0 })) };
    });
  }

  invoice(projectId: string, body: unknown) {
    const input = parse(Invoice, body ?? {});
    if (!auth().permissions['finance.invoice.manage']) throw new ForbiddenException({ code: 'FORBIDDEN', message: 'You cannot create invoices' });
    return this.db.tenant(async (tx) => {
      const p = await this.find(tx, projectId, APPROVE);
      if (!p.leadId) throw new BadRequestException({ code: 'NO_LEAD', message: 'Only a project made from a lead can be billed (the invoice goes to that customer)' });
      const lead = await tx.lead.findFirst({ where: { AND: [{ id: p.leadId }, await scopeFilter(tx, 'finance.invoice.manage' as never)] } });
      if (!lead) throw new NotFoundException({ code: 'LEAD_NOT_FOUND', message: 'You cannot invoice this project’s customer' });
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`PRJINV:${p.id}`}))`;
      const { lines } = await this.billable(tx, p.id);
      if (!lines.length) throw new BadRequestException({ code: 'NOTHING_TO_BILL', message: 'No approved billable hours with a rate are waiting' });
      const inv = await draftInvoice(this.db, tx, lead, { items: lines.map((l) => ({ description: l.description.slice(0, 300), hsnSac: input.hsnSac ?? '998313', qty: 1, unitPaise: l.amountPaise, discountPaise: 0, gstBp: input.gstBp })), notes: `Project ${p.code}: ${p.name}`, terms: null } as never, null);
      const ids = lines.flatMap((l) => l.ids);
      const marked = await tx.timeEntry.updateMany({ where: { id: { in: ids }, invoiceId: null, status: 'approved' }, data: { invoiceId: inv.id } });
      if (marked.count !== ids.length) throw new ConflictException({ code: 'CHANGED', message: 'Hours changed while billing. Try again.' });
      await this.db.audit(tx, { workspaceId: p.workspaceId, entity: 'project', entityId: p.id, action: 'project.invoiced', newValue: { invoiceId: inv.id, entries: ids.length, totalPaise: inv.totalPaise } });
      return inv;
    });
  }
}

/** Routes of ProjectsController (Express). */
export const ProjectsRoutes = controller({ prefix: 'api/v1', feature: 'module.projects', create: (get) => new ProjectsController(get(DbService)) }, (r, c) => {
  r.get('project-people', { perm: MANAGE }, () => c.peopleList());
  r.get('projects', { perm: VIEW }, (req) => c.list(query(req)));
  r.post('projects', { perm: MANAGE }, (req) => c.create(req.body));
  r.get('projects/:id', { perm: VIEW }, (req) => c.one(param(req, 'id')));
  r.put('projects/:id', { perm: MANAGE }, (req) => c.update(param(req, 'id'), req.body));
  r.post('projects/:id/members', { perm: MANAGE }, (req) => c.addMember(param(req, 'id'), req.body));
  r.delete('projects/:id/members/:userId', { perm: MANAGE }, (req) => c.removeMember(param(req, 'id'), param(req, 'userId')));
  r.post('projects/:id/milestones', { perm: MANAGE }, (req) => c.addMilestone(param(req, 'id'), req.body));
  r.put('milestones/:id', { perm: MANAGE }, (req) => c.editMilestone(param(req, 'id'), req.body));
  r.post('projects/:id/tasks', { perm: MANAGE }, (req) => c.addTask(param(req, 'id'), req.body));
  r.put('project-tasks/:id', { perm: VIEW }, (req) => c.editTask(param(req, 'id'), req.body));
  r.delete('project-tasks/:id', { perm: MANAGE }, (req) => c.deleteTask(param(req, 'id')));
  r.get('time/week', { perm: LOG }, (req) => c.week(query(req, 'start')));
  r.post('time', { perm: LOG }, (req) => c.logTime(req.body));
  r.put('time/:id', { perm: LOG }, (req) => c.editTime(param(req, 'id'), req.body));
  r.delete('time/:id', { perm: LOG }, (req) => c.deleteTime(param(req, 'id')));
  r.post('time/submit', { perm: LOG, status: 200 }, (req) => c.submit(req.body));
  r.get('time/approvals', { perm: APPROVE }, () => c.approvals());
  r.post('time/approve', { perm: APPROVE, status: 200 }, (req) => c.approve(req.body));
  r.post('time/reject', { perm: APPROVE, status: 200 }, (req) => c.reject(req.body));
  r.get('projects/:id/billing', { perm: APPROVE }, (req) => c.billing(param(req, 'id')));
  r.post('projects/:id/invoice', { perm: APPROVE }, (req) => c.invoice(param(req, 'id'), req.body));
});
