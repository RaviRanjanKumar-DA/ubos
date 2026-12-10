// Sales forecast: deals closing in a period rolled up into won / commit / best case / pipeline / weighted, with quotas.
// Periods are calendar months and quarters in India time (quarters also named by the Indian financial year).

export const FORECAST_CATEGORIES = {
  commit: 'Commit (will close)',
  best_case: 'Best case (could close)',
  pipeline: 'Pipeline (early)',
  omitted: 'Leave out of the forecast',
} as const;
export type ForecastCategory = keyof typeof FORECAST_CATEGORIES;
export type ForecastPeriod = 'month' | 'quarter';

const IST_MS = 330 * 60_000; // India has no daylight saving

/** The month or quarter `offset` periods from the one containing `now`, as instants (from inclusive, to exclusive). */
export function forecastPeriod(period: ForecastPeriod, offset = 0, now = new Date()) {
  const ist = new Date(now.getTime() + IST_MS);
  const y = ist.getUTCFullYear(), m = ist.getUTCMonth(); // 0-based month
  const size = period === 'month' ? 1 : 3;
  const startMonth = (period === 'month' ? m : Math.floor(m / 3) * 3) + offset * size;
  const at = (mm: number) => new Date(Date.UTC(y, mm, 1) - IST_MS);
  const from = at(startMonth), to = at(startMonth + size);
  const s = new Date(from.getTime() + IST_MS);
  const sy = s.getUTCFullYear(), sm = s.getUTCMonth();
  const mon = (x: number) => new Date(Date.UTC(2000, x, 1)).toLocaleString('en-IN', { month: 'short', timeZone: 'UTC' });
  let label: string, key: string;
  if (period === 'month') { label = `${mon(sm)} ${sy}`; key = `M${sy}-${String(sm + 1).padStart(2, '0')}`; }
  else {
    const fyStart = sm >= 3 ? sy : sy - 1; // financial year starts in April
    const fq = ((Math.floor(sm / 3) + 3) % 4) + 1;
    label = `${mon(sm)}–${mon(sm + 2)} ${sy} (Q${fq} FY${String(fyStart % 100).padStart(2, '0')}-${String((fyStart + 1) % 100).padStart(2, '0')})`;
    key = `Q${fyStart}-${fq}`;
  }
  return { from, to, label, key };
}

export interface ForecastDeal { valuePaise: number; probability: number; category: ForecastCategory | null; won: boolean }
export interface ForecastTotals { won: number; commit: number; bestCase: number; pipeline: number; weighted: number; wonCount: number; commitCount: number; bestCaseCount: number; pipelineCount: number }

/**
 * Rolls deals up. Each figure includes the ones before it: commit = won + commit deals; best case = commit + best-case
 * deals; pipeline = best case + pipeline deals. Weighted = won + every open deal's value × its stage probability.
 * An open deal without a category counts as pipeline; "omitted" deals count nowhere.
 */
export function rollUpForecast(deals: ForecastDeal[]): ForecastTotals {
  const t: ForecastTotals = { won: 0, commit: 0, bestCase: 0, pipeline: 0, weighted: 0, wonCount: 0, commitCount: 0, bestCaseCount: 0, pipelineCount: 0 };
  let weightedOpen = 0, commitOnly = 0, bestOnly = 0, pipeOnly = 0, cc = 0, bc = 0, pc = 0;
  for (const d of deals) {
    const v = Math.max(0, Math.round(d.valuePaise || 0));
    if (d.won) { t.won += v; t.wonCount++; continue; }
    const cat = d.category ?? 'pipeline';
    if (cat === 'omitted') continue;
    weightedOpen += Math.round((v * Math.min(100, Math.max(0, d.probability))) / 100);
    if (cat === 'commit') { commitOnly += v; cc++; } else if (cat === 'best_case') { bestOnly += v; bc++; } else { pipeOnly += v; pc++; }
  }
  t.commit = t.won + commitOnly; t.commitCount = t.wonCount + cc;
  t.bestCase = t.commit + bestOnly; t.bestCaseCount = t.commitCount + bc;
  t.pipeline = t.bestCase + pipeOnly; t.pipelineCount = t.bestCaseCount + pc;
  t.weighted = t.won + weightedOpen;
  return t;
}

/** Quota attainment and the gap still to close (null without a quota). */
export function attainment(wonPaise: number, quotaPaise: number | null) {
  if (!quotaPaise || quotaPaise <= 0) return null;
  return { percent: Math.round((wonPaise / quotaPaise) * 100), gapPaise: Math.max(0, quotaPaise - wonPaise) };
}
