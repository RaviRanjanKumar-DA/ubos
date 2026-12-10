/** Field sales: duty days, visits with check-in / check-out, beat plans and the route travelled. All days are India time. */

export const FIELD_PURPOSES = {
  sales: 'Sales visit', demo: 'Demo', collection: 'Payment collection', service: 'Service / support', delivery: 'Delivery', other: 'Other',
} as const;
export const FIELD_OUTCOMES = {
  met: 'Met, discussed', interested: 'Interested', order: 'Order / payment taken', follow_up: 'Follow-up needed',
  not_available: 'Not available', not_interested: 'Not interested', other: 'Other',
} as const;
export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

/** The phone sends its location this often while on duty; the server ignores anything sooner than PING_MIN_GAP_SEC. */
export const PING_INTERVAL_SEC = 180;
export const PING_MIN_GAP_SEC = 60;
/** Fixes vaguer than this are not kept (the phone had no GPS lock). */
export const MAX_ACCURACY_M = 1000;
/** A check-in this close to the customer's saved place counts as "at the place". */
export const AT_PLACE_M = 300;
/** Duty left on longer than this is closed by the system (forgot to check out). */
export const DUTY_MAX_HOURS = 14;
export const MAX_VOICE_BYTES = 10 * 1024 * 1024;

export interface LatLng { lat: number; lng: number }
export interface Fix extends LatLng { at: Date; accuracyM?: number | null }

const rad = (d: number) => (d * Math.PI) / 180;
/** Great-circle distance in metres. */
export function distanceM(a: LatLng, b: LatLng) {
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export const validLatLng = (p: Partial<LatLng> | null | undefined): p is LatLng =>
  !!p && typeof p.lat === 'number' && typeof p.lng === 'number' && Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180 && !(p.lat === 0 && p.lng === 0);

/**
 * The route as it should be drawn and measured: in time order, without vague fixes, without GPS jumps
 * (faster than 150 km/h from the last kept point) and without standing-still jitter (under 25 m).
 */
export function cleanRoute(fixes: Fix[]): Fix[] {
  const sorted = fixes.filter((f) => validLatLng(f) && (f.accuracyM ?? 0) <= MAX_ACCURACY_M).sort((a, b) => a.at.getTime() - b.at.getTime());
  const out: Fix[] = [];
  for (const f of sorted) {
    const last = out[out.length - 1];
    if (!last) { out.push(f); continue; }
    const d = distanceM(last, f), secs = (f.at.getTime() - last.at.getTime()) / 1000;
    if (d < 25) continue;
    if (secs <= 0 || (d / secs) * 3.6 > 150) continue;
    out.push(f);
  }
  return out;
}

/** Kilometres travelled along a cleaned route, one decimal. */
export function routeKm(fixes: Fix[]) {
  const r = cleanRoute(fixes);
  let m = 0;
  for (let i = 1; i < r.length; i++) m += distanceM(r[i - 1], r[i]);
  return Math.round(m / 100) / 10;
}

/** Was the check-in at the customer's saved place? */
export function placeCheck(place: LatLng | null, at: LatLng | null): { state: 'at_place' | 'away' | 'no_place' | 'no_location'; metres: number | null } {
  if (!validLatLng(at)) return { state: 'no_location', metres: null };
  if (!validLatLng(place)) return { state: 'no_place', metres: null };
  const metres = Math.round(distanceM(place, at));
  return { state: metres <= AT_PLACE_M ? 'at_place' : 'away', metres };
}

export const istDate = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);
export const istWeekday = (d: Date) => new Date(d.getTime() + 330 * 60_000).getUTCDay();
/** Start of an India-time day as a real instant. */
export const istDayStart = (day: string) => new Date(`${day}T00:00:00+05:30`);

/** Should a duty still open now be closed by the system? */
export const dutyOverdue = (startedAt: Date, now = new Date()) => now.getTime() - startedAt.getTime() > DUTY_MAX_HOURS * 3600_000;

/** Minutes between two instants (a visit, a duty), 0 when still open. */
export const minutesBetween = (from: Date, to: Date | null) => (to ? Math.max(0, Math.round((to.getTime() - from.getTime()) / 60_000)) : 0);

export interface ReportInput {
  duties: { startedAt: Date; endedAt: Date | null }[];
  fixes: Fix[];
  visits: { checkInAt: Date; checkOutAt: Date | null; outcome: string | null; placeState: string | null; beatStopId: string | null }[];
  plannedStops: number;
}
/** One person's field day (or range): duty time, distance, visits, beat coverage and outcomes. */
export function fieldSummary(r: ReportInput, now = new Date()) {
  const dutyMinutes = r.duties.reduce((s, d) => s + minutesBetween(d.startedAt, d.endedAt ?? now), 0);
  const done = r.visits.filter((v) => v.checkOutAt);
  const visitMinutes = done.reduce((s, v) => s + minutesBetween(v.checkInAt, v.checkOutAt), 0);
  const outcomes: Record<string, number> = {};
  for (const v of r.visits) if (v.outcome) outcomes[v.outcome] = (outcomes[v.outcome] ?? 0) + 1;
  const coveredStops = new Set(r.visits.map((v) => v.beatStopId).filter(Boolean)).size;
  return {
    dutyMinutes, km: routeKm(r.fixes), visits: r.visits.length, completed: done.length,
    avgVisitMinutes: done.length ? Math.round(visitMinutes / done.length) : 0,
    awayCheckIns: r.visits.filter((v) => v.placeState === 'away').length,
    plannedStops: r.plannedStops, coveredStops, coverage: r.plannedStops ? Math.round((Math.min(coveredStops, r.plannedStops) / r.plannedStops) * 100) : null,
    outcomes,
  };
}
