/**
 * Slice 7.8: journey analytics. Pure calculations over each lead's stage history and touchpoints: the paths leads
 * take through a pipeline, the time between steps, how long they sit in each stage, where they drop out, how long
 * a win takes, weekly cohorts and the touchpoint paths (channels, calls, email clicks) that end in a win.
 * Times are epoch milliseconds; results are in hours or days, rounded to one decimal.
 */

export interface JourneyStage { id: string; name: string; position: number; isWon: boolean; isLost: boolean }
export interface JourneyLead {
  id: string;
  createdAt: number;
  /** Stage moves in time order (the stage entered and when). The first stage is entered at createdAt. */
  moves: { to: string; at: number }[];
  firstStageId: string;
  currentStageId: string;
  /** Last time anything happened on the lead (for "stuck"). */
  lastActivityAt: number;
  lostReason?: string | null;
  touches?: { kind: string; at: number }[];
}
export interface JourneyOptions { now: number; stuckDays: number; maxPaths?: number; maxSteps?: number; tz?: string }

const H = 3_600_000, D = 86_400_000;
const r1 = (n: number) => Math.round(n * 10) / 10;

/** Nearest-rank percentile (0–100) of numbers; null when empty. */
export function percentile(values: readonly number[], p: number): number | null {
  if (!values.length) return null;
  const s = values.slice().sort((a, b) => a - b);
  const rank = Math.min(s.length, Math.max(1, Math.ceil((p / 100) * s.length)));
  return s[rank - 1];
}
const stat = (ms: number[], unit: number) => ({ count: ms.length, median: ms.length ? r1(percentile(ms, 50)! / unit) : null, p75: ms.length ? r1(percentile(ms, 75)! / unit) : null, p90: ms.length ? r1(percentile(ms, 90)! / unit) : null, avg: ms.length ? r1(ms.reduce((a, b) => a + b, 0) / ms.length / unit) : null });

/** The stage path of one lead: first stage, then each move, with back-and-forth repeats of the same stage collapsed. */
export function stagePath(l: JourneyLead): { stageId: string; at: number }[] {
  const out = [{ stageId: l.firstStageId, at: l.createdAt }];
  for (const m of l.moves.slice().sort((a, b) => a.at - b.at)) if (m.to !== out[out.length - 1].stageId) out.push({ stageId: m.to, at: m.at });
  return out;
}

/** Monday (YYYY-MM-DD) of the week a time falls in, in the given time zone. */
export function weekOf(at: number, tz = 'Asia/Kolkata'): string {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' }).formatToParts(new Date(at));
  const get = (t: string) => p.find((x) => x.type === t)!.value;
  const dow = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(get('weekday'));
  const d = new Date(Date.UTC(Number(get('year')), Number(get('month')) - 1, Number(get('day')) - dow));
  return d.toISOString().slice(0, 10);
}

export const WIN_BUCKETS: [string, number][] = [['Same day', 1], ['1–3 days', 3], ['4–7 days', 7], ['1–2 weeks', 14], ['2–4 weeks', 30], ['1–3 months', 90], ['Over 3 months', Infinity]];

export function journeyReport(leads: readonly JourneyLead[], stages: readonly JourneyStage[], o: JourneyOptions) {
  const S = new Map(stages.map((s) => [s.id, s]));
  const maxPaths = o.maxPaths ?? 15, maxSteps = o.maxSteps ?? 6;
  const end = (id: string) => (S.get(id)?.isWon ? 'won' : S.get(id)?.isLost ? 'lost' : 'open');
  const paths = new Map<string, { steps: string[]; count: number; won: number; lost: number; durations: number[] }>();
  const trans = new Map<string, { from: string; to: string; ms: number[] }>();
  const dwell = new Map<string, { ms: number[]; entered: number }>();
  const drop = new Map<string, { reached: number; movedOn: number; lost: number; open: number; stuck: number; reasons: Map<string, number> }>();
  const winMs: number[] = [];
  const cohorts = new Map<string, { leads: number; won7: number; won30: number; won90: number; won: number; lost: number }>();
  const sankeyNodes = new Map<string, number>(), sankeyLinks = new Map<string, number>();
  const touchPaths = new Map<string, { steps: string[]; count: number; won: number }>();
  const firstResponse: number[] = [];

  for (const l of leads) {
    const path = stagePath(l);
    const last = path[path.length - 1];
    const outcome = end(last.stageId);
    // Paths
    const key = path.map((p) => p.stageId).join('>');
    const pr = paths.get(key) ?? { steps: path.map((p) => p.stageId), count: 0, won: 0, lost: 0, durations: [] };
    pr.count++;
    if (outcome === 'won') pr.won++;
    if (outcome === 'lost') pr.lost++;
    if (outcome !== 'open') pr.durations.push(last.at - l.createdAt);
    paths.set(key, pr);
    // Transitions and time in each stage
    for (let i = 0; i < path.length; i++) {
      const cur = path[i], next = path[i + 1];
      const dw = dwell.get(cur.stageId) ?? { ms: [], entered: 0 };
      dw.entered++;
      if (next) dw.ms.push(next.at - cur.at);
      dwell.set(cur.stageId, dw);
      if (next) {
        const k = `${cur.stageId}>${next.stageId}`;
        const t = trans.get(k) ?? { from: cur.stageId, to: next.stageId, ms: [] };
        t.ms.push(next.at - cur.at);
        trans.set(k, t);
      }
      // Drop-off per open stage: reached, went on to a later open/won stage, lost from here, or still here.
      const st = S.get(cur.stageId);
      if (st && !st.isWon && !st.isLost) {
        const d = drop.get(cur.stageId) ?? { reached: 0, movedOn: 0, lost: 0, open: 0, stuck: 0, reasons: new Map() };
        d.reached++;
        if (!next) {
          d.open++;
          if (o.now - Math.max(l.lastActivityAt, cur.at) > o.stuckDays * D) d.stuck++;
        } else if (S.get(next.stageId)?.isLost) {
          d.lost++;
          const r = l.lostReason || 'No reason given';
          if (i + 1 === path.length - 1) d.reasons.set(r, (d.reasons.get(r) ?? 0) + 1);
        } else d.movedOn++;
        drop.set(cur.stageId, d);
      }
      // Sankey: first maxSteps steps
      if (i < maxSteps) {
        sankeyNodes.set(`${i}|${cur.stageId}`, (sankeyNodes.get(`${i}|${cur.stageId}`) ?? 0) + 1);
        if (next && i + 1 < maxSteps) sankeyLinks.set(`${i}|${cur.stageId}|${next.stageId}`, (sankeyLinks.get(`${i}|${cur.stageId}|${next.stageId}`) ?? 0) + 1);
      }
    }
    // Time to win and cohorts
    const wonAt = path.find((p) => S.get(p.stageId)?.isWon)?.at;
    if (wonAt !== undefined) winMs.push(wonAt - l.createdAt);
    const wk = weekOf(l.createdAt, o.tz);
    const c = cohorts.get(wk) ?? { leads: 0, won7: 0, won30: 0, won90: 0, won: 0, lost: 0 };
    c.leads++;
    if (wonAt !== undefined) {
      const t = wonAt - l.createdAt;
      c.won++;
      if (t <= 7 * D) c.won7++;
      if (t <= 30 * D) c.won30++;
      if (t <= 90 * D) c.won90++;
    } else if (outcome === 'lost') c.lost++;
    cohorts.set(wk, c);
    // Touchpoints: in time order, consecutive repeats collapsed, then the outcome.
    if (l.touches) {
      const ts = l.touches.slice().sort((a, b) => a.at - b.at);
      const firstHuman = ts.find((t) => t.kind === 'call' || t.kind === 'reply');
      if (firstHuman && firstHuman.at >= l.createdAt) firstResponse.push(firstHuman.at - l.createdAt);
      const steps: string[] = [];
      for (const t of ts) if (t.kind !== steps[steps.length - 1] && (wonAt === undefined || t.at <= wonAt)) steps.push(t.kind);
      const short = steps.slice(0, 5);
      if (short.length) {
        const k2 = short.join('>');
        const tp = touchPaths.get(k2) ?? { steps: short, count: 0, won: 0 };
        tp.count++;
        if (wonAt !== undefined) tp.won++;
        touchPaths.set(k2, tp);
      }
    }
  }

  const total = leads.length;
  const pct = (a: number, b: number) => (b ? r1((a / b) * 100) : 0);
  const ordered = stages.slice().sort((a, b) => a.position - b.position);
  const winDays = winMs.map((m) => m / D);
  return {
    total,
    won: leads.filter((l) => end(stagePath(l).slice(-1)[0].stageId) === 'won').length,
    paths: [...paths.values()].sort((a, b) => b.count - a.count).slice(0, maxPaths).map((p) => ({
      steps: p.steps, count: p.count, share: pct(p.count, total), won: p.won, lost: p.lost, open: p.count - p.won - p.lost, winRate: pct(p.won, p.count),
      medianDays: p.durations.length ? r1(percentile(p.durations, 50)! / D) : null,
    })),
    otherPaths: Math.max(0, paths.size - maxPaths),
    transitions: [...trans.values()].map((t) => ({ from: t.from, to: t.to, ...stat(t.ms, H) })).sort((a, b) => b.count - a.count),
    dwell: ordered.filter((s) => dwell.has(s.id) && !s.isWon && !s.isLost).map((s) => ({ stageId: s.id, entered: dwell.get(s.id)!.entered, ...stat(dwell.get(s.id)!.ms, H) })),
    dropoff: ordered.filter((s) => drop.has(s.id)).map((s) => {
      const d = drop.get(s.id)!;
      return { stageId: s.id, reached: d.reached, movedOn: d.movedOn, lost: d.lost, open: d.open, stuck: d.stuck, dropRate: pct(d.lost + d.stuck, d.reached), reasons: [...d.reasons].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([reason, count]) => ({ reason, count })) };
    }),
    timeToWin: { ...stat(winMs, D), buckets: WIN_BUCKETS.map(([label, max], i) => ({ label, count: winDays.filter((d) => d < max && (i === 0 || d >= WIN_BUCKETS[i - 1][1])).length })) },
    firstResponse: stat(firstResponse, H),
    cohorts: [...cohorts].sort((a, b) => a[0].localeCompare(b[0])).map(([week, c]) => ({ week, ...c, won7Pct: pct(c.won7, c.leads), won30Pct: pct(c.won30, c.leads), won90Pct: pct(c.won90, c.leads), winPct: pct(c.won, c.leads), ageDays: Math.floor((o.now - Date.parse(`${week}T00:00:00Z`)) / D) })),
    sankey: {
      nodes: [...sankeyNodes].map(([k, count]) => { const [step, stageId] = k.split('|'); return { step: Number(step), stageId, count }; }).sort((a, b) => a.step - b.step || (S.get(a.stageId)?.position ?? 0) - (S.get(b.stageId)?.position ?? 0)),
      links: [...sankeyLinks].map(([k, count]) => { const [step, from, to] = k.split('|'); return { step: Number(step), from, to, count }; }).sort((a, b) => a.step - b.step || b.count - a.count),
    },
    touchPaths: [...touchPaths.values()].sort((a, b) => b.won - a.won || b.count - a.count).slice(0, 12).map((t) => ({ ...t, winRate: pct(t.won, t.count) })),
  };
}
export type JourneyReport = ReturnType<typeof journeyReport>;

/** Leads of one drop-off segment: stuck in a stage, lost from it, or still open there. */
export function segmentLeads(leads: readonly JourneyLead[], stages: readonly JourneyStage[], stageId: string, kind: 'stuck' | 'lost' | 'open', o: JourneyOptions): string[] {
  const S = new Map(stages.map((s) => [s.id, s]));
  const out: string[] = [];
  for (const l of leads) {
    const path = stagePath(l);
    for (let i = 0; i < path.length; i++) {
      if (path[i].stageId !== stageId) continue;
      const next = path[i + 1];
      if (kind === 'lost' && next && S.get(next.stageId)?.isLost) { out.push(l.id); break; }
      if (!next && kind === 'open') { out.push(l.id); break; }
      if (!next && kind === 'stuck' && o.now - Math.max(l.lastActivityAt, path[i].at) > o.stuckDays * D) { out.push(l.id); break; }
    }
  }
  return out;
}
