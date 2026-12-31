/** Who uses what (GET /platform/v1/usage, slice 8.19). */
export const USAGE_PATH = '/platform/v1/usage';

/** What is counted, in the order of the page. */
export const USES = [
  ['bulkCall', 'Calls from calling campaigns'], ['aiCall', 'Calls by AI callers'], ['students', 'Students with access'], ['course', 'Published courses'], ['video', 'Class videos'], ['test', 'Tests'], ['batch', 'Batches'], ['certificate', 'Certificates given'],
  ['membership', 'Running memberships'], ['checkout', 'Paid checkout orders'], ['directBill', 'Bills without a lead'], ['posSale', 'Sales at the shop counter'], ['storeOrder', 'Orders in the online store'], ['bankLine', 'Bank statement lines in the books'], ['ownApp', 'Own apps installed by customers'], ['purchase', 'Purchase bills'], ['gstReturn', 'GST returns filed'], ['einvoice', 'E-invoices'], ['eway', 'E-way bills'], ['lot', 'Batches and serial numbers'], ['parcel', 'Courier parcels'], ['bulkMessage', 'People reached with bulk messages'], ['waTemplate', 'WhatsApp templates approved by Meta'], ['waOrder', 'Orders from WhatsApp'], ['social', 'Social media posts'], ['review', 'Google review requests'], ['candidate', 'Job candidates'], ['sharedFile', 'Shared files'], ['trainee', 'Staff in training'], ['communityPost', 'Community posts'], ['loyalty', 'Loyalty points on'], ['survey', 'Survey answers'], ['affiliate', 'Affiliates'], ['website', 'Live websites'],
] as const;
export type Use = (typeof USES)[number][0];

export interface UsageRow {
  tenantId: string; name: string; isInternal: boolean; status: string; videoBytes: number; archivedBytes: number; ownGb: number | null; limitGb: number | null; usedPct: number | null; failedRecordings: number; filesBytes: number; filesOwnGb: number | null; filesLimitGb: number | null; filesPct: number | null; uses: Record<Use, number>;
}
export interface UsageData { standardGb: number | null; filesStandardGb: number | null; freeBytes: number | null; rows: UsageRow[] }

/** For each feature: how many organizations use it and how much of it there is. */
export const totals = (rows: UsageRow[]) => USES.map(([key, label]) => ({ key, label, orgs: rows.filter((r) => r.uses[key]).length, all: rows.reduce((n, r) => n + r.uses[key], 0) }));

const fullest = (r: UsageRow) => Math.max(r.usedPct ?? -1, r.filesPct ?? -1);
/** Fullest first, then the biggest. */
export const byRoom = (rows: UsageRow[]) => rows.toSorted((a, b) => fullest(b) - fullest(a) || b.videoBytes + b.filesBytes - a.videoBytes - a.filesBytes || a.name.localeCompare(b.name));

/** The typed limit: empty = standard (null), a whole number of GB otherwise, undefined when it is neither. */
export const readGb = (text: string): number | null | undefined => (text.trim() === '' ? null : /^\d{1,6}$/.test(text.trim()) ? Number(text) : undefined);
