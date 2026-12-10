import type { Tx } from '@ubos/database';
import { addBusinessMinutes, businessMinutesBetween, cleanWeekHours, DEFAULT_WEEK_HOURS, type WeekHours } from '@ubos/shared';

const MIN = 60_000;

/** How a business line's SLA clock counts time (6.6): every minute, or only working hours without holidays. */
export interface SlaClock {
  business: boolean;
  add(start: Date, minutes: number): Date;
  between(from: Date, to: Date): number;
}

export const CALENDAR_CLOCK: SlaClock = {
  business: false,
  add: (start, minutes) => new Date(start.getTime() + minutes * MIN),
  between: (from, to) => Math.max(0, (to.getTime() - from.getTime()) / MIN), // exact, as before 6.6
};

export async function slaClock(tx: Tx, workspaceId: string): Promise<SlaClock> {
  const s = await tx.supportSetting.findUnique({ where: { workspaceId } });
  if (!s?.businessHoursOnly) return CALENDAR_CLOCK;
  let hours: WeekHours;
  try { hours = cleanWeekHours(s.hours); } catch { hours = DEFAULT_WEEK_HOURS; }
  const holidays = new Set(s.skipHolidays ? (await tx.holiday.findMany({ where: { isArchived: false }, select: { day: true } })).map((h) => h.day) : []);
  return { business: true, add: (start, minutes) => addBusinessMinutes(start, minutes, hours, holidays), between: (from, to) => businessMinutesBetween(from, to, hours, holidays) };
}

const DEFAULT_TARGETS: Record<string, { firstResponseMin: number; resolutionMin: number }> = {
  urgent: { firstResponseMin: 30, resolutionMin: 240 }, high: { firstResponseMin: 60, resolutionMin: 480 }, normal: { firstResponseMin: 240, resolutionMin: 1440 }, low: { firstResponseMin: 480, resolutionMin: 4320 },
};

/** A ticket raised from outside the desk (customer portal, help centre): next number, targets on the business line's clock. */
export async function raiseTicket(tx: Tx, t: { tenantId: string; workspaceId: string; customerId: string; leadId: string | null; subject: string; description: string | null; source: string; createdById: string; priority?: string }) {
  const priority = t.priority ?? 'normal';
  const target = (await tx.ticketSla.findUnique({ where: { workspaceId_priority: { workspaceId: t.workspaceId, priority } } })) ?? DEFAULT_TARGETS[priority];
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('ticket-number:' || current_setting('app.tenant_id')))`;
  const number = ((await tx.ticket.aggregate({ _max: { number: true } }))._max.number ?? 0) + 1;
  const now = new Date();
  const clock = await slaClock(tx, t.workspaceId);
  return tx.ticket.create({
    data: {
      tenantId: t.tenantId, workspaceId: t.workspaceId, number, customerId: t.customerId, leadId: t.leadId, subject: t.subject, description: t.description, priority, source: t.source, createdById: t.createdById,
      firstResponseDueAt: clock.add(now, target.firstResponseMin), resolutionDueAt: clock.add(now, target.resolutionMin),
    },
  });
}
