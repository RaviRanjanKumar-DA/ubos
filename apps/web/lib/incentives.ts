import { INCENTIVE_METRIC_LABELS, isValueMetric, type IncentiveMetric, type IncentiveSlab } from '@ubos/shared';
import { inr, toPaise } from '@/lib/money';

/** Web helpers for incentive pages. Payout arithmetic is in @ubos/shared (incentives.ts). */

export const metricLabel = (m: string) => INCENTIVE_METRIC_LABELS[m as IncentiveMetric] ?? m;
/** A target or achievement in the metric's unit: rupees for value plans, a deal count otherwise. */
export const metricValue = (metric: string, v: number) => (isValueMetric(metric) ? inr(v) : `${v} deal${v === 1 ? '' : 's'}`);

export interface SlabForm { fromPct: string; rate: string; perUnit: string; bonus: string }
export const slabForm = (s?: IncentiveSlab): SlabForm => ({ fromPct: s ? String(s.fromPct) : '0', rate: s ? String(s.rateBp / 100) : '', perUnit: s?.perUnitPaise ? String(s.perUnitPaise / 100) : '', bonus: s?.bonusPaise ? String(s.bonusPaise / 100) : '' });
export const slabBody = (f: SlabForm): IncentiveSlab => ({ fromPct: Number(f.fromPct) || 0, rateBp: Math.round((Number(f.rate) || 0) * 100), perUnitPaise: toPaise(f.perUnit) ?? 0, bonusPaise: toPaise(f.bonus) ?? 0 });

export interface PlanRow { id: string; name: string; workspaceId: string | null; metric: IncentiveMetric; mode: 'whole' | 'step'; slabs: IncentiveSlab[]; capPaise: number | null; isArchived: boolean; members: { userId: string; name: string; target: number }[] }
export interface Statement { id: string; planId: string; userId: string; name: string; planName: string; metric: string; target: number; achieved: number; achievementPct: number | null; amountPaise: number; capped: boolean; items: { leadId: string; name: string; valuePaise: number; at: string }[]; adjustmentId: string | null; payrollNote: string | null }
