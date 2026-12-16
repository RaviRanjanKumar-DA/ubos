/**
 * Slice 7.1: A/B tests (emails and landing pages) and click heatmaps / scroll reach on landing pages.
 * Pure calculations only, so the API and the web app agree and everything here is unit tested.
 */

export const AB_KEYS = ['A', 'B', 'C', 'D'] as const;
export type AbKey = (typeof AB_KEYS)[number];
export const AB_METRICS = { open: 'Opens', click: 'Clicks' } as const;
export type AbMetric = keyof typeof AB_METRICS;
/** Limits on an email test: share of the audience in the test, and how long to wait before the winner goes to the rest. */
export const AB_LIMITS = { minPct: 10, maxPct: 100, minWaitHours: 1, maxWaitHours: 72, minPerVariant: 1 } as const;

/** Unbiased random index below n from a source of uniform [0,1) numbers (Math.random in tests, crypto in the API). */
const pick = (n: number, rand: () => number) => Math.min(n - 1, Math.floor(rand() * n));

/** Fisher–Yates shuffle of a copy. */
export function shuffled<T>(rows: readonly T[], rand: () => number): T[] {
  const out = rows.slice();
  for (let i = out.length - 1; i > 0; i--) { const j = pick(i + 1, rand); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}

/**
 * Splits an audience for an email A/B test: `testPct` % of people (at least one per variant) are spread evenly
 * over the variants in random order; the rest are held back and later get the winner. testPct 100 = a plain split.
 */
export function splitAudience<T>(rows: readonly T[], keys: readonly string[], testPct: number, rand: () => number): { test: { row: T; key: string }[]; hold: T[] } {
  if (keys.length < 2) throw new Error('A test needs at least two versions');
  const pct = Math.min(100, Math.max(1, Math.round(testPct)));
  const mixed = shuffled(rows, rand);
  const size = pct >= 100 ? mixed.length : Math.min(mixed.length, Math.max(keys.length, Math.round((mixed.length * pct) / 100)));
  // Start the round-robin at a random version so small tests do not always favour A.
  const offset = pick(keys.length, rand);
  return { test: mixed.slice(0, size).map((row, i) => ({ row, key: keys[(i + offset) % keys.length] })), hold: mixed.slice(size) };
}

/** Standard normal cumulative distribution (Abramowitz–Stegun 7.1.26, error < 1.5e-7). */
export function normalCdf(z: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(z * z) / 2);
  return z >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

/**
 * How sure we can be that `a` really beats (or loses to) `b`: two-proportion z-test, two-sided, as a confidence
 * 0–100 (= (1 − p) × 100). Returns 0 when either side has no data.
 */
export function confidence(a: { n: number; x: number }, b: { n: number; x: number }): number {
  if (a.n <= 0 || b.n <= 0) return 0;
  const p = (a.x + b.x) / (a.n + b.n);
  const se = Math.sqrt(p * (1 - p) * (1 / a.n + 1 / b.n));
  if (se === 0) return 0;
  const z = Math.abs(a.x / a.n - b.x / b.n) / se;
  return Math.round((2 * normalCdf(z) - 1) * 1000) / 10;
}

export interface VariantResult { key: string; n: number; x: number; rate: number }
/**
 * The winning version: highest rate (hits / sent); a tie goes to the earlier key (A before B), so the original wins
 * when nothing is learned. `confidence` compares the winner with the runner-up.
 */
export function pickWinner(rows: readonly { key: string; n: number; x: number }[]): { winner: string | null; results: VariantResult[]; confidence: number } {
  const results = rows.map((r) => ({ ...r, rate: r.n ? Math.round((r.x / r.n) * 1000) / 10 : 0 })).sort((p, q) => p.key.localeCompare(q.key));
  if (!results.length) return { winner: null, results, confidence: 0 };
  const ranked = results.slice().sort((p, q) => (q.n ? q.x / q.n : 0) - (p.n ? p.x / p.n : 0) || p.key.localeCompare(q.key));
  return { winner: ranked[0].key, results, confidence: ranked.length > 1 ? confidence(ranked[0], ranked[1]) : 0 };
}

/**
 * Landing page version for a visitor: stable for the same visitor id (so a reload shows the same page), spread by
 * the weights (percent). Unknown visitors get a random pick.
 */
export function landingVariant(keys: readonly { key: string; weight: number }[], visitorId: string | null, rand: () => number): string {
  const live = keys.filter((k) => k.weight > 0);
  if (!live.length) return 'A';
  const total = live.reduce((s, k) => s + k.weight, 0);
  let roll: number;
  if (visitorId) {
    let h = 2166136261; // FNV-1a
    for (let i = 0; i < visitorId.length; i++) { h ^= visitorId.charCodeAt(i); h = Math.imul(h, 16777619); }
    roll = ((h >>> 0) % 10_000) / 10_000;
  } else roll = rand();
  let at = roll * total;
  for (const k of live) { if (at < k.weight) return k.key; at -= k.weight; }
  return live[live.length - 1].key;
}

/** Weights must be whole percents adding to 100 with at least two versions above zero. */
export function checkWeights(w: readonly { key: string; weight: number }[]): string | null {
  if (w.length < 2) return 'Add a second version to run a test';
  if (w.some((x) => !Number.isInteger(x.weight) || x.weight < 0 || x.weight > 100)) return 'Each share must be a whole number from 0 to 100';
  if (w.reduce((s, x) => s + x.weight, 0) !== 100) return 'The shares must add up to 100%';
  if (w.filter((x) => x.weight > 0).length < 2) return 'At least two versions need a share above 0%';
  return null;
}

// ── Heatmaps ──

export interface HeatClick { block: number; rx: number; ry: number }
/** Click positions are kept per block, as thousandths of the block's width and height (works on any screen size). */
export function cleanClick(c: { block?: unknown; rx?: unknown; ry?: unknown }, blocks: number): HeatClick | null {
  const block = Number(c.block), rx = Number(c.rx), ry = Number(c.ry);
  if (!Number.isInteger(block) || block < 0 || block >= blocks) return null;
  if (!Number.isFinite(rx) || !Number.isFinite(ry) || rx < 0 || rx > 1000 || ry < 0 || ry > 1000) return null;
  return { block, rx: Math.round(rx), ry: Math.round(ry) };
}

/**
 * Bins clicks of one block into a cols × rows grid; each cell gets 0–1 relative to the hottest cell of the whole page
 * (so blocks can be compared). Empty cells are left out.
 */
export function heatCells(clicks: readonly HeatClick[], cols = 20, rows = 10): Map<number, { col: number; row: number; count: number; heat: number }[]> {
  const grid = new Map<string, number>();
  for (const c of clicks) {
    const col = Math.min(cols - 1, Math.floor((c.rx / 1000) * cols)), row = Math.min(rows - 1, Math.floor((c.ry / 1000) * rows));
    const k = `${c.block}:${col}:${row}`;
    grid.set(k, (grid.get(k) ?? 0) + 1);
  }
  const max = Math.max(0, ...grid.values());
  const out = new Map<number, { col: number; row: number; count: number; heat: number }[]>();
  for (const [k, count] of grid) {
    const [b, col, row] = k.split(':').map(Number);
    out.set(b, [...(out.get(b) ?? []), { col, row, count, heat: max ? Math.round((count / max) * 100) / 100 : 0 }]);
  }
  return out;
}

/**
 * Scroll reach: `depths[i]` = visitors whose deepest block seen was i. Returns, per block, the share of visitors
 * (0–100) who reached at least that block.
 */
export function scrollReach(depths: readonly number[], blocks: number): number[] {
  const total = depths.reduce((s, x) => s + x, 0);
  const out: number[] = [];
  let reached = total;
  for (let i = 0; i < blocks; i++) {
    out.push(total ? Math.round((reached / total) * 1000) / 10 : 0);
    reached -= depths[i] ?? 0;
  }
  return out;
}
