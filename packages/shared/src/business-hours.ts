// Business hours (6.6): SLA clocks that only run during working hours (IST), skipping weekly off days and holidays.
// Hours per weekday (0 = Sunday) are [start, end) windows in minutes from midnight IST.

export type WeekHours = Record<string, [number, number][]>;
const IST_MS = 330 * 60_000; // India has no daylight saving
const DAY_MS = 86_400_000;
const MIN_MS = 60_000;

export const DEFAULT_WEEK_HOURS: WeekHours = {
  '0': [], '1': [[600, 1140]], '2': [[600, 1140]], '3': [[600, 1140]], '4': [[600, 1140]], '5': [[600, 1140]], '6': [[600, 1140]],
};

/** Checks and tidies hours: whole minutes 0..1440, start before end, no overlaps, at most 3 windows a day, some time open. */
export function cleanWeekHours(raw: unknown): WeekHours {
  const out: WeekHours = {};
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  for (let d = 0; d < 7; d++) {
    const list = Array.isArray(src[String(d)]) ? (src[String(d)] as unknown[]) : [];
    const wins = list.map((w) => (Array.isArray(w) ? [Number(w[0]), Number(w[1])] : [NaN, NaN]) as [number, number]);
    if (wins.length > 3) throw new Error('At most 3 working periods a day');
    for (const [s, e] of wins) if (!Number.isInteger(s) || !Number.isInteger(e) || s < 0 || e > 1440 || s >= e) throw new Error('Each working period needs a start before its end');
    wins.sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < wins.length; i++) if (wins[i][0] < wins[i - 1][1]) throw new Error('Working periods of a day cannot overlap');
    out[String(d)] = wins;
  }
  if (!Object.values(out).some((w) => w.length)) throw new Error('Choose at least one working day');
  return out;
}

const istDayStart = (t: number) => Math.floor((t + IST_MS) / DAY_MS) * DAY_MS - IST_MS; // UTC ms of IST midnight
const istDayKey = (dayStart: number) => new Date(dayStart + IST_MS).toISOString().slice(0, 10);
const istWeekday = (dayStart: number) => new Date(dayStart + IST_MS).getUTCDay();

/** Working windows of the IST day starting at `dayStart`, as UTC ms. Holidays and off days have none. */
function windows(dayStart: number, hours: WeekHours, holidays: Set<string>) {
  if (holidays.has(istDayKey(dayStart))) return [];
  return (hours[String(istWeekday(dayStart))] ?? []).map(([s, e]) => [dayStart + s * MIN_MS, dayStart + e * MIN_MS] as const);
}

/** The moment `minutes` working minutes after `start`. Stops after two years of closed days (bad set-up). */
export function addBusinessMinutes(start: Date, minutes: number, hours: WeekHours, holidays: Set<string> = new Set()) {
  if (!(minutes > 0)) return new Date(start); // nothing to add: the moment stays as it is
  let left = minutes * MIN_MS;
  let cursor = start.getTime();
  let day = istDayStart(cursor);
  for (let i = 0; i < 731; i++, day += DAY_MS) {
    for (const [s, e] of windows(day, hours, holidays)) {
      if (cursor < s) cursor = s;
      if (cursor >= e) continue;
      if (left <= e - cursor) return new Date(cursor + left);
      left -= e - cursor;
      cursor = e;
    }
  }
  return new Date(cursor + left);
}

/** Working minutes between two moments (0 when `to` is not after `from`). */
export function businessMinutesBetween(from: Date, to: Date, hours: WeekHours, holidays: Set<string> = new Set()) {
  const a = from.getTime(), b = to.getTime();
  if (b <= a) return 0;
  let total = 0;
  for (let day = istDayStart(a); day < b; day += DAY_MS) {
    for (const [s, e] of windows(day, hours, holidays)) total += Math.max(0, Math.min(e, b) - Math.max(s, a));
  }
  return Math.round(total / MIN_MS);
}

/** "Mon–Sat 10:00–19:00" style summary for screens. */
export function hoursSummary(hours: WeekHours) {
  const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const text = (d: number) => (hours[String(d)] ?? []).map(([s, e]) => `${hm(s)}–${hm(e)}`).join(', ');
  const parts: string[] = [];
  let i = 1;
  const order = [1, 2, 3, 4, 5, 6, 0];
  while (i <= 7) {
    const d = order[i - 1], t = text(d);
    let j = i;
    while (j < 7 && text(order[j]) === t) j++;
    if (t) parts.push(`${names[d]}${j > i ? `–${names[order[j - 1]]}` : ''} ${t}`);
    i = j + 1;
  }
  return parts.join('; ') || 'Closed';
}
