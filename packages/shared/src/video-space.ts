// Slice 8.19: how much room an organization has for class videos. The platform owner pays for the disk, so the owner sets it.

export const GB = 1024 * 1024 * 1024;
export const MAX_LIMIT_GB = 100_000;

/** The limit that counts, in GB, or null for none. The organization's own number wins; 0 there means "no limit for them". */
export const limitGb = (own: number | null | undefined, standard: number | null | undefined): number | null => (own === 0 ? null : own ?? standard ?? null);

/** Used share in percent, or null without a limit. */
export const usedPct = (bytes: number, gb: number | null): number | null => (gb === null ? null : Math.min(999, Math.round((bytes / (gb * GB)) * 100)));
/** From here the owner and the customer are told. */
export const NEARLY_FULL_PCT = 90;

export const fits = (used: number, extra: number, gb: number | null) => gb === null || used + extra <= gb * GB;

/** "512 MB", "3.4 GB". */
export function sizeText(bytes: number): string {
  if (bytes >= GB) { const g = bytes / GB; return `${g >= 100 ? Math.round(g) : Math.round(g * 10) / 10} GB`; }
  const mb = bytes / 1024 / 1024;
  return `${bytes > 0 && mb < 1 ? 1 : Math.round(mb)} MB`;
}
