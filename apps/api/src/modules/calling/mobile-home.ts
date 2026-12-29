import type { Prisma, Tx } from '@ubos/database';
import { isClassDay, MEMBERSHIP_LIVE, type PermissionKey } from '@ubos/shared';
import { auth } from '../../common/context';
import type { DbService } from '../../common/db.service';
import { Logger } from '../../common/logger';
import { scopeFilter, ticketScope } from '../../common/scope';
import { timetable, today as classDay } from '../batches/batch-core';
import { InvoicesController } from '../finance/invoices.controller';
import { reach } from '../hr/hr.controller';
import { projectScope } from '../projects/projects.controller';
import { SupportCallsController } from '../support/support-calls.controller';
import { surveyScope } from '../surveys/surveys.controller';
import { istDayStart } from './mobile-crm';

/**
 * Home of the phone app, by department: what waits in sales, accounts, online sales, dispatch, help desk, customer feedback,
 * classes, projects and HR. Every card needs its own permission and counts only what that permission reaches, so accounts never sees sales and the
 * other way round. The app draws what it gets and knows no departments itself.
 */
type Tone = 'good' | 'warn' | 'bad' | null;
interface Tile { label: string; value: string; tone: Tone }
/** `workspaceId`: for pages that open only inside their own business line. */
interface Line { title: string; sub: string | null; right: string | null; tone: Tone; href: string; workspaceId?: string }
export interface HomeCard { id: string; title: string; href: string; icon: string; tiles: Tile[]; rowsTitle: string | null; rows: Line[] }

const log = new Logger('MobileHome');
const ROWS = 3;
const can = (p: PermissionKey) => !!auth().permissions[p];
const wholeLine = (p: PermissionKey) => ['WORKSPACE', 'ORGANIZATION'].includes(auth().permissions[p] ?? '');
const lines = () => { const a = auth(); return a.workspaceId ? [a.workspaceId] : a.accessibleWorkspaceIds; };
const tile = (label: string, n: number | string, tone: Tone = null): Tile => ({ label, value: String(n), tone });
/** Red only when something is wrong; a zero stays quiet. */
const bad = (label: string, n: number) => tile(label, n, n > 0 ? 'bad' : null);
const day = (d: Date) => d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
const ymd = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);
const monthStart = () => new Date(`${ymd(new Date()).slice(0, 7)}-01T00:00:00+05:30`);

/** ₹950, ₹12,400, ₹3.2 L, ₹1.4 Cr: short enough for a tile. */
export function shortRupees(paise: number) {
  const r = Math.round(paise / 100);
  const cut = (n: number) => String(Math.floor(n * 10) / 10);
  if (r >= 1_00_00_000) return `₹${cut(r / 1_00_00_000)} Cr`;
  if (r >= 1_00_000) return `₹${cut(r / 1_00_000)} L`;
  return `₹${r.toLocaleString('en-IN')}`;
}

async function team(tx: Tx): Promise<HomeCard> {
  const scope = await scopeFilter(tx, 'crm.lead.view');
  const today = istDayStart(0);
  const [won, stages] = [monthStart(), await tx.leadStage.findMany({ where: { isWon: true }, select: { id: true } })];
  const seen = wholeLine('crm.lead.view') ? { workspaceId: { in: lines() } } : { leadId: { in: (await tx.lead.findMany({ where: scope, select: { id: true } })).map((l) => l.id) } };
  const [fresh, wonN, late, calls] = await Promise.all([
    tx.lead.count({ where: { AND: [scope, { createdAt: { gte: today } }] } }),
    tx.lead.count({ where: { AND: [scope, { stageId: { in: stages.map((s) => s.id) }, stageChangedAt: { gte: won } }] } }),
    tx.followUp.count({ where: { doneAt: null, dueAt: { lt: new Date() }, lead: scope } }),
    tx.call.groupBy({ by: ['userId'], where: { ...seen, leadId: seen.leadId ?? { not: null }, startedAt: { gte: today } }, _count: { _all: true }, _sum: { talkSec: true } }),
  ]);
  const top = calls.filter((c) => c.userId).sort((x, y) => y._count._all - x._count._all).slice(0, ROWS);
  const names = new Map((await tx.user.findMany({ where: { id: { in: top.map((c) => c.userId!) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  return {
    id: 'sales', title: 'Sales team', href: '/app/dashboard', icon: 'trend',
    tiles: [tile('New leads today', fresh), tile('Calls today', calls.reduce((n, c) => n + c._count._all, 0)), tile('Won this month', wonN, wonN ? 'good' : null), bad('Late follow-ups', late)],
    rowsTitle: 'Most calls today',
    rows: top.map((c) => ({ title: names.get(c.userId!) ?? 'Someone', sub: `${Math.round((c._sum.talkSec ?? 0) / 60)} min talk time`, right: `${c._count._all} ${c._count._all === 1 ? 'call' : 'calls'}`, tone: null, href: '/app/calls' })),
  };
}

async function finance(db: DbService): Promise<HomeCard> {
  const { rows, summary } = await new InvoicesController(db).list({ view: 'overdue' });
  const got = await db.tenant(async (tx) => {
    const where: Prisma.PaymentWhereInput = wholeLine('finance.invoice.view') ? { workspaceId: { in: lines() } } : { leadId: { in: (await tx.lead.findMany({ where: await scopeFilter(tx, 'finance.invoice.view'), select: { id: true } })).map((l) => l.id) } };
    return tx.payment.aggregate({ where: { ...where, isVoided: false, receivedAt: { gte: monthStart() } }, _sum: { amountPaise: true } });
  });
  const left = (r: (typeof rows)[number]) => r.totalPaise - r.paidPaise;
  return {
    id: 'finance', title: 'Accounts', href: '/app/invoices', icon: 'finance',
    tiles: [tile('To collect', shortRupees(summary.billedPaise - summary.collectedPaise)), tile('Overdue', shortRupees(summary.overduePaise), summary.overduePaise > 0 ? 'bad' : null), tile('Received this month', shortRupees(got._sum.amountPaise ?? 0), 'good'), bad('Late invoices', summary.overdueCount)],
    rowsTitle: 'Collect first',
    rows: [...rows].sort((x, y) => left(y) - left(x)).slice(0, ROWS).map((r) => ({ title: r.customerName, sub: [r.number, r.dueAt ? `due ${day(r.dueAt)}` : null].filter(Boolean).join(' · '), right: shortRupees(left(r)), tone: 'bad', href: `/app/invoices/${r.id}` })),
  };
}

async function orders(tx: Tx): Promise<HomeCard> {
  const lead = await scopeFilter(tx, 'crm.order.view');
  const waiting: Prisma.SalesOrderWhereInput = { lead, status: { in: ['confirmed', 'partially_dispatched'] } };
  const today = istDayStart(0);
  const [toSend, late, onWay, done, rows] = await Promise.all([
    tx.salesOrder.count({ where: waiting }),
    tx.salesOrder.count({ where: { ...waiting, expectedAt: { lt: today } } }),
    tx.salesOrder.count({ where: { lead, status: 'dispatched' } }),
    tx.salesOrder.count({ where: { lead, status: 'delivered', deliveredAt: { gte: monthStart() } } }),
    tx.salesOrder.findMany({ where: waiting, orderBy: [{ expectedAt: { sort: 'asc', nulls: 'last' } }, { confirmedAt: 'asc' }], take: ROWS, select: { id: true, number: true, expectedAt: true, status: true, lead: { select: { customer: { select: { name: true } } } } } }),
  ]);
  return {
    id: 'orders', title: 'Orders', href: '/app/orders', icon: 'receipt',
    tiles: [tile('To dispatch', toSend, toSend ? 'warn' : null), bad('Late', late), tile('On the way', onWay), tile('Delivered this month', done, done ? 'good' : null)],
    rowsTitle: 'Send next',
    rows: rows.map((o) => ({ title: o.lead.customer.name, sub: `${o.number}${o.status === 'confirmed' ? '' : ' · partly sent'}`, right: o.expectedAt ? day(o.expectedAt) : null, tone: o.expectedAt && o.expectedAt < today ? 'bad' : null, href: `/app/orders/${o.id}` })),
  };
}

async function tickets(tx: Tx): Promise<HomeCard> {
  const scope = await ticketScope(tx, 'support.ticket.view');
  const now = new Date();
  const open: Prisma.TicketWhereInput = { AND: [scope, { status: 'open' }] };
  const late: Prisma.TicketWhereInput = { AND: [open, { OR: [{ resolutionDueAt: { lt: now } }, { firstRespondedAt: null, firstResponseDueAt: { lt: now } }] }] };
  const [openN, lateN, free, solved, rows] = await Promise.all([
    tx.ticket.count({ where: open }), tx.ticket.count({ where: late }), tx.ticket.count({ where: { AND: [open, { assigneeId: null }] } }),
    tx.ticket.count({ where: { AND: [scope, { resolvedAt: { gte: monthStart() } }] } }),
    tx.ticket.findMany({ where: open, orderBy: { resolutionDueAt: 'asc' }, take: ROWS, include: { customer: { select: { name: true } } } }),
  ]);
  return {
    id: 'support', title: 'Help desk', href: '/app/tickets', icon: 'chat',
    tiles: [tile('Open', openN), bad('Late', lateN), tile('Not assigned', free, free ? 'warn' : null), tile('Solved this month', solved, solved ? 'good' : null)],
    rowsTitle: 'Answer next',
    rows: rows.map((t) => ({ title: t.subject, sub: `#${t.number} · ${t.customer.name}`, right: t.resolutionDueAt < now ? 'Late' : day(t.resolutionDueAt), tone: t.resolutionDueAt < now ? 'bad' : null, href: `/app/tickets/${t.id}` })),
  };
}

/** Which of these leads the person's invoice right reaches: members and checkout orders follow it. */
async function reachedLeads(tx: Tx, ids: string[]) {
  return new Set((await tx.lead.findMany({ where: { AND: [{ id: { in: [...new Set(ids)] } }, await scopeFilter(tx, 'finance.invoice.view')] }, select: { id: true } })).map((l) => l.id));
}

/** Memberships and checkout pages. Nothing until the first member or order. */
async function online(tx: Tx): Promise<HomeCard | null> {
  const where = { workspaceId: { in: lines() } };
  const [allMembers, allOrders] = await Promise.all([
    tx.membership.findMany({ where: { ...where, status: { in: MEMBERSHIP_LIVE } }, orderBy: { failedAt: 'asc' }, select: { id: true, leadId: true, customerId: true, status: true, pricePaise: true, failedAt: true, workspaceId: true, plan: { select: { name: true } } } }),
    tx.checkoutOrder.findMany({ where: { ...where, status: { not: 'replaced' }, createdAt: { gte: monthStart() } }, select: { leadId: true, status: true, paidPaise: true, payExpiresAt: true } }),
  ]);
  const reached = await reachedLeads(tx, [...allMembers, ...allOrders].map((x) => x.leadId));
  const members = allMembers.filter((m) => reached.has(m.leadId)), orders = allOrders.filter((o) => reached.has(o.leadId));
  if (!members.length && !orders.length) return null;
  const now = new Date();
  const failing = members.filter((m) => m.status === 'pending' || m.status === 'halted');
  const left = orders.filter((o) => o.status === 'pending' && !(o.payExpiresAt && o.payExpiresAt > now)).length;
  const first = failing.slice(0, ROWS);
  const names = new Map((await tx.customer.findMany({ where: { id: { in: first.map((m) => m.customerId) } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]));
  return {
    id: 'online', title: 'Online sales', href: members.length ? '/app/memberships' : '/app/checkout', icon: 'star',
    tiles: [tile('Members', members.length), bad('Payments failing', failing.length), tile('Sold online this month', shortRupees(orders.reduce((n, o) => n + (o.status === 'paid' ? o.paidPaise : 0), 0)), 'good'), tile('Left without paying', left, left ? 'warn' : null)],
    rowsTitle: 'Membership payments to fix',
    rows: first.map((m) => ({ title: names.get(m.customerId) ?? 'Customer', sub: [m.plan.name, m.failedAt ? `failed ${day(m.failedAt)}` : null].filter(Boolean).join(' · '), right: shortRupees(m.pricePaise), tone: 'bad', href: '/app/memberships', workspaceId: m.workspaceId })),
  };
}

/** Support calls without a ticket, and low ratings nobody has followed up. Nothing until there is a call or an answer. */
async function feedback(db: DbService): Promise<HomeCard | null> {
  const calls = auth().features.has('module.followups') ? await new SupportCallsController(db).list({ view: 'waiting' }) : null;
  return db.tenant(async (tx) => {
    const answered: Prisma.SurveyResponseWhereInput = { AND: [await surveyScope(tx), { status: 'answered' }] };
    const low: Prisma.SurveyResponseWhereInput = { AND: [answered, { isLow: true, handledAt: null }] };
    const [stars, lowN, rows] = await Promise.all([
      tx.surveyResponse.aggregate({ where: { AND: [answered, { answeredAt: { gte: new Date(Date.now() - 30 * 86_400_000) } }] }, _avg: { rating: true } }),
      tx.surveyResponse.count({ where: low }),
      tx.surveyResponse.findMany({ where: low, orderBy: { answeredAt: 'asc' }, take: ROWS, select: { rating: true, comment: true, contactName: true, surveyId: true, workspaceId: true, customer: { select: { name: true } } } }),
    ]);
    if (!calls?.counts.all && stars._avg.rating === null && !lowN) return null;
    const waiting: Line[] = (calls?.rows ?? []).slice(0, ROWS - rows.length).map((c) => ({ title: c.customerName, sub: c.answered ? 'Call without a ticket' : 'Missed call', right: day(c.startedAt), tone: c.answered ? null : 'bad', href: '/app/support-calls' }));
    return {
      id: 'feedback', title: 'Calls & ratings', href: lowN || !calls?.counts.all ? '/app/surveys' : '/app/support-calls', icon: 'star',
      tiles: [
        ...(calls ? [tile('Calls without a ticket', calls.counts.waiting, calls.counts.waiting ? 'warn' : null), bad('Missed support calls', calls.counts.missed)] : []),
        bad('Low ratings to follow up', lowN), tile('Average rating', stars._avg.rating === null ? '–' : `${stars._avg.rating.toFixed(1)} of 5`),
      ],
      rowsTitle: 'Get back to them',
      rows: [...rows.map((r): Line => ({ title: r.customer?.name ?? r.contactName ?? 'Someone', sub: r.comment || 'Low rating', right: `${r.rating} of 5`, tone: 'bad', href: `/app/surveys/${r.surveyId}`, workspaceId: r.workspaceId })), ...waiting],
    };
  });
}

const clock = (t: string) => { const h = Number(t.slice(0, 2)); return `${h % 12 || 12}:${t.slice(3)} ${h < 12 ? 'am' : 'pm'}`; };

/** Today's classes. A teacher sees only their own batches, as on the website. Nothing until there is a batch. */
async function classes(tx: Tx): Promise<HomeCard | null> {
  const now = classDay(), date = new Date(`${now}T00:00:00Z`);
  const batches = await tx.batch.findMany({
    where: { workspaceId: { in: lines() }, isArchived: false, ...(can('events.manage') ? {} : { teacherId: auth().userId }) }, take: 500,
    include: { package: { select: { name: true } }, _count: { select: { students: { where: { leftOn: null } } } }, classes: { where: { date }, select: { held: true, marks: { select: { mark: true } } } } },
  });
  if (!batches.length) return null;
  const today = batches.filter((b) => isClassDay(timetable(b), now) || b.classes.length).sort((x, y) => x.classes.length - y.classes.length || (x.startTime ?? '99').localeCompare(y.startTime ?? '99'));
  const toTake = today.filter((b) => !b.classes.length).length;
  const marks = today.flatMap((b) => b.classes.filter((c) => c.held).flatMap((c) => c.marks.map((m) => m.mark)));
  return {
    id: 'events', title: 'Classes', href: '/app/batches', icon: 'calendar',
    tiles: [tile('Classes today', today.length), tile('Attendance to take', toTake, toTake ? 'warn' : null), tile('Present today', marks.length ? `${marks.filter((m) => m === 'present' || m === 'late').length}/${marks.length}` : '–'), tile('Students', batches.reduce((n, b) => n + b._count.students, 0))],
    rowsTitle: "Today's classes",
    rows: today.slice(0, ROWS).map((b) => ({ title: b.name, sub: [b.package.name, b.room].filter(Boolean).join(' · '), right: b.classes.length ? (b.classes[0].held ? 'Taken' : 'No class') : b.startTime ? clock(b.startTime) : 'Today', tone: b.classes.length ? 'good' : null, href: `/app/batches/${b.id}`, workspaceId: b.workspaceId })),
  };
}

async function projects(tx: Tx): Promise<HomeCard> {
  const scope = await projectScope(tx, 'project.view');
  const live: Prisma.ProjectWhereInput = { AND: [scope, { status: { in: ['planning', 'active'] } }] };
  const today = ymd(new Date());
  const mine: Prisma.ProjectTaskWhereInput = { assigneeId: auth().userId, status: { not: 'done' }, project: live };
  const [running, lateProjects, tasksN, lateN, rows] = await Promise.all([
    tx.project.count({ where: live }), tx.project.count({ where: { AND: [live, { dueOn: { lt: today } }] } }),
    tx.projectTask.count({ where: mine }), tx.projectTask.count({ where: { ...mine, dueOn: { lt: today } } }),
    tx.projectTask.findMany({ where: mine, orderBy: [{ dueOn: { sort: 'asc', nulls: 'last' } }, { position: 'asc' }], take: ROWS, include: { project: { select: { id: true, name: true } } } }),
  ]);
  return {
    id: 'projects', title: 'Projects', href: '/app/projects', icon: 'checklist',
    tiles: [tile('Running', running), bad('Late projects', lateProjects), tile('My tasks', tasksN), bad('My late tasks', lateN)],
    rowsTitle: 'My next tasks',
    rows: rows.map((t) => ({ title: t.title, sub: t.project.name, right: t.dueOn ? day(new Date(`${t.dueOn}T12:00:00+05:30`)) : null, tone: t.dueOn && t.dueOn < today ? 'bad' : null, href: `/app/projects/${t.project.id}` })),
  };
}

async function people(tx: Tx): Promise<HomeCard> {
  const who: Prisma.EmployeeWhereInput = { AND: [await reach(tx, 'hr.attendance.view'), { status: { not: 'exited' } }] };
  const now = new Date();
  const start = istDayStart(0), end = istDayStart(-1);
  // Nobody approves their own leave.
  const decide: Prisma.LeaveRequestWhereInput = { status: 'pending', employee: { AND: [await reach(tx, 'hr.leave.approve'), { OR: [{ userId: null }, { userId: { not: auth().userId } }] }] } };
  const [total, present, away, waiting, rows] = await Promise.all([
    tx.employee.count({ where: who }),
    tx.attendance.count({ where: { day: ymd(now), checkInAt: { not: null }, employee: who } }),
    tx.leaveRequest.count({ where: { status: 'approved', fromDate: { lt: end }, toDate: { gte: start }, employee: who } }),
    tx.leaveRequest.count({ where: decide }),
    tx.leaveRequest.findMany({ where: decide, orderBy: { fromDate: 'asc' }, take: ROWS, include: { employee: { select: { name: true } }, type: { select: { name: true } } } }),
  ]);
  return {
    id: 'people', title: 'People', href: '/app/hr/attendance', icon: 'hr',
    tiles: [tile('Checked in', `${present}/${total}`), tile('On leave today', away), ...(can('hr.leave.approve') ? [tile('Leave to approve', waiting, waiting ? 'warn' : null)] : [])],
    rowsTitle: 'Leave to approve',
    rows: rows.map((l) => ({ title: l.employee.name, sub: l.type?.name ?? 'Leave', right: `${l.days} ${l.days === 1 ? 'day' : 'days'} from ${day(l.fromDate)}`, tone: null, href: '/app/hr/leave' })),
  };
}

/** My own attendance today, for people with an employee record: the check-in button on Home. */
async function attendance(tx: Tx) {
  const e = await tx.employee.findFirst({ where: { userId: auth().userId, status: { not: 'exited' } }, select: { id: true } });
  if (!e) return null;
  const a = await tx.attendance.findFirst({ where: { employeeId: e.id, day: ymd(new Date()) }, select: { checkInAt: true, checkOutAt: true } });
  return { checkInAt: a?.checkInAt ?? null, checkOutAt: a?.checkOutAt ?? null };
}

export async function homeCards(db: DbService) {
  const a = auth();
  // Somebody who sells their own leads has the sales Home; the other departments they may open are in the menu.
  const seller = can('crm.lead.update') && a.permissions['crm.lead.view'] === 'OWN';
  const wanted: [boolean, () => Promise<HomeCard | null>][] = [
    [can('dashboard.view') && can('crm.lead.view') && a.permissions['crm.lead.view'] !== 'OWN', () => db.tenant(team)],
    [can('finance.invoice.view') && !seller, () => finance(db)],
    [can('finance.invoice.view') && !seller && a.features.has('svc.invoices'), () => db.tenant(online)],
    [can('crm.order.view') && !seller, () => db.tenant(orders)],
    [can('support.ticket.view') && !seller, () => db.tenant(tickets)],
    [can('support.ticket.view') && !seller, () => feedback(db)],
    [can('events.checkin'), () => db.tenant(classes)],
    [can('project.view') && !seller, () => db.tenant(projects)],
    [can('hr.attendance.view'), () => db.tenant(people)],
  ];
  const cards: HomeCard[] = [];
  for (const [on, make] of wanted) {
    if (!on) continue;
    // One card that cannot be counted must not take the others with it.
    try { const card = await make(); if (card) cards.push(card); } catch (e) { log.error(e instanceof Error ? e.message : e); }
  }
  return { cards, attendance: a.features.has('svc.hr_attendance') ? await db.tenant(attendance) : null };
}
