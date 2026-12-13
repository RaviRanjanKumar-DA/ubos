// Projects and time tracking (6.12): pure rules shared by the API, the web app and the tests.

export const PROJECT_STATUSES = ['planning', 'active', 'on_hold', 'done', 'cancelled'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];
export const PROJECT_TASK_STATUSES = ['todo', 'doing', 'review', 'done'] as const;
export type ProjectTaskStatus = (typeof PROJECT_TASK_STATUSES)[number];
export const TIME_STATUSES = ['draft', 'submitted', 'approved', 'rejected'] as const;
export type TimeStatus = (typeof TIME_STATUSES)[number];
export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = { planning: 'Planning', active: 'Active', on_hold: 'On hold', done: 'Done', cancelled: 'Cancelled' };
export const PROJECT_TASK_LABELS: Record<ProjectTaskStatus, string> = { todo: 'To do', doing: 'Doing', review: 'Review', done: 'Done' };

const DAY = 86_400_000;
const isoDay = /^\d{4}-\d{2}-\d{2}$/;

/** A calendar date (YYYY-MM-DD) that really exists. */
export function validDay(s: string) {
  if (!isoDay.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Monday of the week of a date (YYYY-MM-DD in, YYYY-MM-DD out). */
export function weekStart(day: string) {
  const d = new Date(`${day}T00:00:00Z`);
  const back = (d.getUTCDay() + 6) % 7;
  return new Date(d.getTime() - back * DAY).toISOString().slice(0, 10);
}

/** The seven days of the week that starts on `monday`. */
export function weekDays(monday: string) {
  const d = new Date(`${monday}T00:00:00Z`).getTime();
  return Array.from({ length: 7 }, (_, i) => new Date(d + i * DAY).toISOString().slice(0, 10));
}

/**
 * Whether a person may log time on `day` given `today` (both YYYY-MM-DD): not in the future, and within `backDays`
 * (so old weeks cannot be rewritten after billing). Returns a problem or null.
 */
export function workDateProblem(day: string, today: string, backDays = 45): string | null {
  if (!validDay(day)) return 'Choose a valid date';
  if (day > today) return 'Time cannot be logged for a future date';
  const age = (new Date(`${today}T00:00:00Z`).getTime() - new Date(`${day}T00:00:00Z`).getTime()) / DAY;
  if (age > backDays) return `Time older than ${backDays} days cannot be logged`;
  return null;
}

/** 90 → "1h 30m". */
export function hoursLabel(minutes: number) {
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return h && m ? `${h}h ${m}m` : h ? `${h}h` : `${m}m`;
}

/** Budget used, in percent (null when the project has no budget). */
export function budgetUsedPct(minutes: number, budgetHours: number | null | undefined) {
  return budgetHours && budgetHours > 0 ? Math.round((minutes / (budgetHours * 60)) * 100) : null;
}

export interface BillableEntry { id: string; userId: string; userName: string; minutes: number; ratePaise: number }

/**
 * Invoice lines from approved billable time: one line per person and rate, hours to two decimals, amount rounded to
 * the paisa. Entries without a rate are left out (and returned, so the page can say so).
 */
export function billingLines(entries: BillableEntry[]) {
  const groups = new Map<string, { userName: string; ratePaise: number; minutes: number; ids: string[] }>();
  const unpriced: string[] = [];
  for (const e of entries) {
    if (!e.ratePaise || e.ratePaise <= 0) { unpriced.push(e.id); continue; }
    const k = `${e.userId}:${e.ratePaise}`;
    const g = groups.get(k) ?? { userName: e.userName, ratePaise: e.ratePaise, minutes: 0, ids: [] };
    g.minutes += e.minutes; g.ids.push(e.id);
    groups.set(k, g);
  }
  const lines = [...groups.values()].map((g) => ({ description: `${g.userName}: ${hoursLabel(g.minutes)} @ ₹${(g.ratePaise / 100).toLocaleString('en-IN')}/h`, minutes: g.minutes, ratePaise: g.ratePaise, amountPaise: Math.round((g.minutes * g.ratePaise) / 60), ids: g.ids }));
  return { lines, unpriced };
}
