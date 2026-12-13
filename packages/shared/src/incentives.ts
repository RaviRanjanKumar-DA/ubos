/**
 * Sales incentives (6.14): pure payout arithmetic. Amounts in paise, counts as whole numbers.
 * A plan has slabs by achievement (% of the person's monthly target). In "whole" mode the highest slab reached pays on
 * everything achieved; in "step" mode each band of achievement pays at its own rate (an accelerator).
 */

export const INCENTIVE_METRICS = ['won_value', 'collections', 'won_count'] as const;
export type IncentiveMetric = (typeof INCENTIVE_METRICS)[number];
export const INCENTIVE_METRIC_LABELS: Record<IncentiveMetric, string> = { won_value: 'Won deal value', collections: 'Payments collected', won_count: 'Deals won (count)' };
export const isValueMetric = (m: string) => m === 'won_value' || m === 'collections';

export type IncentiveMode = 'whole' | 'step';
export interface IncentiveSlab {
  fromPct: number; // achievement % of target where this slab starts (first slab must start at 0)
  rateBp: number; // value metrics: share of achieved value, 250 = 2.5%
  perUnitPaise: number; // count metrics: amount per deal
  bonusPaise: number; // one-time bonus on reaching the slab
}
export interface IncentivePlanCalc { metric: IncentiveMetric; mode: IncentiveMode; slabs: IncentiveSlab[]; capPaise: number | null }
export interface IncentiveResult { achievementPct: number | null; slabIndex: number; amountPaise: number; capped: boolean; bands: { fromPct: number; base: number; amountPaise: number }[] }

/** Problems that stop a plan from being saved. */
export function planProblems(p: IncentivePlanCalc): string[] {
  const out: string[] = [];
  if (!INCENTIVE_METRICS.includes(p.metric)) out.push('Choose what the incentive is paid on');
  if (!p.slabs.length) out.push('Add at least one slab');
  if (p.slabs.length > 12) out.push('At most 12 slabs');
  if (p.slabs.length && p.slabs[0].fromPct !== 0) out.push('The first slab must start at 0%');
  for (let i = 1; i < p.slabs.length; i++) if (!(p.slabs[i].fromPct > p.slabs[i - 1].fromPct)) out.push('Slabs must go up in achievement %');
  for (const s of p.slabs) {
    if (!Number.isFinite(s.fromPct) || s.fromPct < 0 || s.fromPct > 1000) out.push('Achievement % must be between 0 and 1000');
    if (!Number.isInteger(s.rateBp) || s.rateBp < 0 || s.rateBp > 5000) out.push('Rate must be between 0% and 50%');
    if (![s.perUnitPaise, s.bonusPaise].every((n) => Number.isInteger(n) && n >= 0 && n <= 1_000_000_000)) out.push('Amounts must be between ₹0 and ₹1 crore');
  }
  if (p.capPaise !== null && (!Number.isInteger(p.capPaise) || p.capPaise <= 0)) out.push('Cap must be more than zero');
  return [...new Set(out)];
}

/** What one person earns for a month: `achieved` and `target` in the metric's unit (paise or count). */
export function incentiveFor(p: IncentivePlanCalc, achieved: number, target: number): IncentiveResult {
  const a = Math.max(0, achieved);
  const pct = target > 0 ? (a / target) * 100 : null;
  const reach = pct ?? 0;
  let idx = 0;
  p.slabs.forEach((s, i) => { if (reach >= s.fromPct) idx = i; });
  const value = isValueMetric(p.metric);
  const pay = (s: IncentiveSlab, base: number) => (value ? Math.round((base * s.rateBp) / 10000) : Math.round(base * s.perUnitPaise));
  const bands: IncentiveResult['bands'] = [];
  if (p.mode === 'step' && target > 0) {
    for (let i = 0; i <= idx; i++) {
      const lo = (target * p.slabs[i].fromPct) / 100;
      const hi = i < idx ? (target * p.slabs[i + 1].fromPct) / 100 : a;
      const base = Math.max(0, Math.min(a, hi) - lo);
      bands.push({ fromPct: p.slabs[i].fromPct, base, amountPaise: pay(p.slabs[i], base) + p.slabs[i].bonusPaise });
    }
  } else {
    const s = p.slabs[idx];
    bands.push({ fromPct: s?.fromPct ?? 0, base: a, amountPaise: s ? pay(s, a) + s.bonusPaise : 0 });
  }
  let amount = bands.reduce((n, b) => n + b.amountPaise, 0);
  const capped = p.capPaise !== null && amount > p.capPaise;
  if (capped) amount = p.capPaise!;
  return { achievementPct: pct === null ? null : Math.round(pct * 10) / 10, slabIndex: idx, amountPaise: amount, capped, bands };
}

/** IST month range as instants: [from, to). */
export function monthRange(month: string): { from: Date; to: Date } {
  const [y, m] = month.split('-').map(Number);
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  return { from: new Date(`${month}-01T00:00:00+05:30`), to: new Date(`${next}-01T00:00:00+05:30`) };
}
