import { USES, type Use, type UseLine } from '@ubos/shared';

/** Who uses what (GET /platform/v1/usage, slice 8.19). */
export const USAGE_PATH = '/platform/v1/usage';

export interface UsageRow {
  tenantId: string; name: string; isInternal: boolean; status: string; videoBytes: number; archivedBytes: number; ownGb: number | null; limitGb: number | null; usedPct: number | null; failedRecordings: number; filesBytes: number; filesOwnGb: number | null; filesLimitGb: number | null; filesPct: number | null; uses: Record<Use, number>;
}
export interface UsageData { standardGb: number | null; filesStandardGb: number | null; freeBytes: number | null; rows: UsageRow[] }

/** For each feature: how many organizations use it and how much of it there is. */
export const totals = (rows: UsageRow[], lines: readonly (UseLine & { key: Use })[] = USES) => lines.map(({ key, label }) => ({ key, label, orgs: rows.filter((r) => r.uses[key]).length, all: rows.reduce((n, r) => n + r.uses[key], 0) }));

const fullest = (r: UsageRow) => Math.max(r.usedPct ?? -1, r.filesPct ?? -1);
/** Fullest first, then the biggest. */
export const byRoom = (rows: UsageRow[]) => rows.toSorted((a, b) => fullest(b) - fullest(a) || b.videoBytes + b.filesBytes - a.videoBytes - a.filesBytes || a.name.localeCompare(b.name));

/** The typed limit: empty = standard (null), a whole number of GB otherwise, undefined when it is neither. */
export const readGb = (text: string): number | null | undefined => (text.trim() === '' ? null : /^\d{1,6}$/.test(text.trim()) ? Number(text) : undefined);
