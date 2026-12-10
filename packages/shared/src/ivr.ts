// IVR and call routing: business hours, menus, and who a call rings. The telephony provider (CallerDesk, Exotel,
// Knowlarity) plays the menu and asks UBOS where to send each call.

export interface IvrHours { day: number; open: string; close: string } // day 0 = Sunday … 6 = Saturday, times HH:MM (India time)
export interface IvrOption { digit: string; label: string; action: 'queue' | 'person' | 'voicemail'; workspaceId?: string | null; userId?: string | null }
export const QUEUE_STRATEGIES = { owner_first: 'Lead’s owner first, then the team in turn', round_robin: 'The team in turn', ring_all: 'Everyone at once' } as const;
export type QueueStrategy = keyof typeof QUEUE_STRATEGIES;

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Checks an IVR's hours, holidays and menu; returns the first problem or null. */
export function ivrProblem(c: { hours: IvrHours[]; holidays: string[]; menu: IvrOption[] }) {
  for (const h of c.hours) {
    if (!(h.day >= 0 && h.day <= 6) || !HHMM.test(h.open) || !HHMM.test(h.close)) return 'Hours need a day and times like 09:30';
    if (h.open >= h.close) return 'Closing time must be after opening time';
  }
  if (c.holidays.some((d) => !DAY.test(d))) return 'Holidays must be dates';
  const digits = new Set<string>();
  for (const o of c.menu) {
    if (!/^[0-9]$/.test(o.digit)) return 'Menu keys are single digits 0–9';
    if (digits.has(o.digit)) return `Key ${o.digit} is used twice`;
    digits.add(o.digit);
    if (!o.label?.trim()) return `Key ${o.digit} needs a name`;
    if (o.action === 'person' && !o.userId) return `Key ${o.digit} needs a person`;
  }
  return null;
}

/** India-time weekday and HH:MM of an instant. */
export function ivrClock(now: Date) {
  const t = new Date(now.getTime() + 330 * 60_000);
  return { day: t.getUTCDay(), time: `${String(t.getUTCHours()).padStart(2, '0')}:${String(t.getUTCMinutes()).padStart(2, '0')}`, date: t.toISOString().slice(0, 10) };
}

/** Open now? No hours set means always open; a holiday closes the whole day. */
export function isOpen(hours: IvrHours[], holidays: string[], now = new Date()) {
  const c = ivrClock(now);
  if (holidays.includes(c.date)) return false;
  if (!hours.length) return true;
  return hours.some((h) => h.day === c.day && c.time >= h.open && c.time < h.close);
}

/**
 * Who to ring, in order. owner_first puts the caller's lead owner first when free; round_robin starts after the last
 * person rung (cursor) so calls spread evenly; ring_all rings everyone free at once. People away are skipped.
 */
export function pickAgents(strategy: QueueStrategy, team: string[], free: (id: string) => boolean, ownerId: string | null, cursor: number) {
  const pool = team.filter(free);
  if (!pool.length) return { order: [] as string[], cursor };
  const start = ((cursor % pool.length) + pool.length) % pool.length;
  const rotated = [...pool.slice(start), ...pool.slice(0, start)];
  if (strategy === 'owner_first' && ownerId && free(ownerId)) return { order: [ownerId, ...rotated.filter((id) => id !== ownerId)], cursor };
  return { order: rotated, cursor: strategy === 'ring_all' ? cursor : start + 1 };
}
