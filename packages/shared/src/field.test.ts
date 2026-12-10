import { describe, expect, it } from 'vitest';
import { cleanRoute, distanceM, dutyOverdue, fieldSummary, istDate, istWeekday, placeCheck, routeKm, validLatLng } from './field';

const at = (min: number) => new Date(Date.UTC(2026, 11, 7, 4, 0) + min * 60_000); // 09:30 IST + min
// Connaught Place → India Gate is about 2.3 km in a straight line.
const CP = { lat: 28.6315, lng: 77.2167 }, IG = { lat: 28.6129, lng: 77.2295 };

describe('field sales', () => {
  it('measures distance and validates points', () => {
    expect(Math.round(distanceM(CP, IG) / 100) / 10).toBeCloseTo(2.4, 0);
    expect(validLatLng({ lat: 0, lng: 0 })).toBe(false);
    expect(validLatLng({ lat: 91, lng: 10 })).toBe(false);
    expect(validLatLng(CP)).toBe(true);
  });

  it('drops jitter, vague fixes and GPS jumps from the route', () => {
    const fixes = [
      { ...CP, at: at(0) },
      { lat: CP.lat + 0.0001, lng: CP.lng, at: at(3) }, // 11 m: jitter
      { ...IG, at: at(9), accuracyM: 5000 },             // vague
      { lat: 19.076, lng: 72.8777, at: at(12) },          // Mumbai in 12 minutes: a jump
      { ...IG, at: at(15) },
    ];
    const r = cleanRoute(fixes);
    expect(r).toHaveLength(2);
    expect(routeKm(fixes)).toBeGreaterThan(2);
    expect(routeKm(fixes)).toBeLessThan(3);
    expect(routeKm([])).toBe(0);
  });

  it('checks the check-in against the saved place', () => {
    expect(placeCheck(CP, { lat: CP.lat + 0.001, lng: CP.lng }).state).toBe('at_place');
    expect(placeCheck(CP, IG)).toMatchObject({ state: 'away' });
    expect(placeCheck(null, CP).state).toBe('no_place');
    expect(placeCheck(CP, null).state).toBe('no_location');
  });

  it('uses India days and closes forgotten duty', () => {
    const late = new Date('2026-12-07T19:00:00Z'); // 00:30 IST on the 8th
    expect(istDate(late)).toBe('2026-12-08');
    expect(istWeekday(late)).toBe(2); // Tuesday
    expect(dutyOverdue(at(0), at(13 * 60))).toBe(false);
    expect(dutyOverdue(at(0), at(15 * 60))).toBe(true);
  });

  it('summarises a field day', () => {
    const s = fieldSummary({
      duties: [{ startedAt: at(0), endedAt: at(480) }],
      fixes: [{ ...CP, at: at(0) }, { ...IG, at: at(30) }],
      visits: [
        { checkInAt: at(40), checkOutAt: at(70), outcome: 'order', placeState: 'at_place', beatStopId: 's1' },
        { checkInAt: at(100), checkOutAt: at(110), outcome: 'follow_up', placeState: 'away', beatStopId: 's1' },
        { checkInAt: at(200), checkOutAt: null, outcome: null, placeState: null, beatStopId: null },
      ],
      plannedStops: 4,
    }, at(500));
    expect(s).toMatchObject({ dutyMinutes: 480, visits: 3, completed: 2, avgVisitMinutes: 20, awayCheckIns: 1, coveredStops: 1, coverage: 25, outcomes: { order: 1, follow_up: 1 } });
    expect(s.km).toBeGreaterThan(2);
  });
});
