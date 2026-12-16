import { describe, expect, it } from 'vitest';
import { journeyReport, percentile, segmentLeads, stagePath, weekOf, type JourneyLead, type JourneyStage } from './journeys';

const H = 3_600_000, D = 86_400_000;
const T0 = Date.UTC(2026, 11, 7, 4, 30); // Mon 7 Dec 2026, 10:00 IST
const stages: JourneyStage[] = [
  { id: 'new', name: 'New', position: 0, isWon: false, isLost: false },
  { id: 'con', name: 'Contacted', position: 1, isWon: false, isLost: false },
  { id: 'pro', name: 'Proposal', position: 2, isWon: false, isLost: false },
  { id: 'won', name: 'Won', position: 3, isWon: true, isLost: false },
  { id: 'lost', name: 'Lost', position: 4, isWon: false, isLost: true },
];
const lead = (id: string, moves: [string, number][], extra: Partial<JourneyLead> = {}): JourneyLead => ({
  id, createdAt: T0, firstStageId: 'new', moves: moves.map(([to, h]) => ({ to, at: T0 + h * H })), currentStageId: moves.length ? moves[moves.length - 1][0] : 'new', lastActivityAt: T0, ...extra,
});
const leads = [
  lead('a', [['con', 2], ['pro', 26], ['won', 74]], { touches: [{ kind: 'google', at: T0 }, { kind: 'call', at: T0 + 1 * H }, { kind: 'email_click', at: T0 + 30 * H }] }),
  lead('b', [['con', 4], ['pro', 28], ['won', 100]], { touches: [{ kind: 'google', at: T0 }, { kind: 'call', at: T0 + 3 * H }, { kind: 'call', at: T0 + 5 * H }] }),
  lead('c', [['con', 1], ['lost', 10]], { lostReason: 'Too costly', touches: [{ kind: 'facebook', at: T0 }, { kind: 'call', at: T0 + 1 * H }] }),
  lead('d', [['con', 6]], { lastActivityAt: T0 + 6 * H }),
  lead('e', []),
  lead('f', [['con', 2], ['new', 3], ['con', 4], ['con', 5], ['pro', 50]], { lastActivityAt: T0 + 50 * H }),
];
const now = T0 + 20 * D;

describe('helpers', () => {
  it('percentile (nearest rank)', () => {
    expect(percentile([5, 1, 3, 2, 4], 50)).toBe(3);
    expect(percentile([1, 2, 3, 4], 90)).toBe(4);
    expect(percentile([], 50)).toBeNull();
  });
  it('stage path collapses repeats', () => {
    expect(stagePath(leads[5]).map((p) => p.stageId)).toEqual(['new', 'con', 'new', 'con', 'pro']);
    expect(stagePath(leads[4]).map((p) => p.stageId)).toEqual(['new']);
  });
  it('week starts on Monday in India time', () => {
    expect(weekOf(T0)).toBe('2026-12-07');
    expect(weekOf(Date.UTC(2026, 11, 13, 19, 0))).toBe('2026-12-14'); // Mon 14 Dec 00:30 IST
    expect(weekOf(Date.UTC(2026, 11, 13, 17, 0))).toBe('2026-12-07'); // Sun 13 Dec 22:30 IST
  });
});

describe('journey report', () => {
  const r = journeyReport(leads, stages, { now, stuckDays: 7 });
  it('paths with counts, outcomes and time', () => {
    expect(r.total).toBe(6);
    expect(r.won).toBe(2);
    const top = r.paths[0];
    expect(top.steps).toEqual(['new', 'con', 'pro', 'won']);
    expect(top.count).toBe(2);
    expect(top.winRate).toBe(100);
    expect(top.medianDays).toBe(3.1); // 74 h
    expect(r.paths.find((p) => p.steps.join() === 'new,con,lost')?.lost).toBe(1);
  });
  it('time between steps and in each stage', () => {
    const t = r.transitions.find((x) => x.from === 'con' && x.to === 'pro')!;
    expect(t.count).toBe(3);
    expect(t.median).toBe(24);
    const nc = r.transitions.find((x) => x.from === 'new' && x.to === 'con')!;
    expect(nc.count).toBe(6 - 1 - 0 + 1); // a,b,c,d,f twice
    expect(r.dwell.find((x) => x.stageId === 'new')!.entered).toBe(7);
  });
  it('drop-off per stage with stuck leads and lost reasons', () => {
    const con = r.dropoff.find((x) => x.stageId === 'con')!;
    expect(con.lost).toBe(1);
    expect(con.open).toBe(1); // d
    expect(con.stuck).toBe(1); // d idle 20 days
    expect(con.reasons).toEqual([{ reason: 'Too costly', count: 1 }]);
    const pro = r.dropoff.find((x) => x.stageId === 'pro')!;
    expect(pro).toMatchObject({ reached: 3, movedOn: 2, open: 1, stuck: 1 });
    expect(r.dropoff.some((x) => x.stageId === 'won')).toBe(false);
  });
  it('time to win buckets, cohorts and first response', () => {
    expect(r.timeToWin.count).toBe(2);
    expect(r.timeToWin.buckets.find((b) => b.label === '1–3 days')?.count).toBe(0);
    expect(r.timeToWin.buckets.find((b) => b.label === '4–7 days')?.count).toBe(2);
    expect(r.cohorts).toEqual([expect.objectContaining({ week: '2026-12-07', leads: 6, won7: 2, won: 2, lost: 1, winPct: 33.3 })]);
    expect(r.firstResponse.median).toBe(1);
  });
  it('touch paths end at the win and are ranked by wins', () => {
    expect(r.touchPaths[0]).toMatchObject({ steps: ['google', 'call', 'email_click'], won: 1 });
    expect(r.touchPaths.find((t) => t.steps.join() === 'google,call')).toMatchObject({ count: 1, won: 1 });
  });
  it('sankey keeps the first steps', () => {
    expect(r.sankey.nodes.find((n) => n.step === 0 && n.stageId === 'new')?.count).toBe(6);
    expect(r.sankey.links.find((l) => l.step === 0 && l.from === 'new' && l.to === 'con')?.count).toBe(5);
  });
  it('segments for a lead list', () => {
    expect(segmentLeads(leads, stages, 'con', 'lost', { now, stuckDays: 7 })).toEqual(['c']);
    expect(segmentLeads(leads, stages, 'pro', 'stuck', { now, stuckDays: 7 })).toEqual(['f']);
    expect(segmentLeads(leads, stages, 'new', 'open', { now, stuckDays: 7 })).toEqual(['e']);
  });
});
