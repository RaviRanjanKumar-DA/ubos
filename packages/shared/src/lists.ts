// Lead lists (static) and segments (smart lists): shared rules so the API, the web app and tests agree.

export const LIST_KINDS = { static: 'Static list (you add and remove leads)', smart: 'Segment (saved filters, updates itself)' } as const;
export type ListKind = keyof typeof LIST_KINDS;

/** Filters a segment may keep — the same ones the leads page uses (plus cf_<key> custom fields). */
export const SEGMENT_KEYS = [
  'pipelineId', 'stageIds', 'statuses', 'sources', 'owners', 'dispositions', 'lostReasons', 'labelIds',
  'createdFrom', 'createdTo', 'assignedFrom', 'assignedTo', 'activityFrom', 'activityTo', 'followUpFrom', 'followUpTo',
  'followUp', 'contacted', 'stuck', 'scoreMin', 'scoreMax', 'q',
] as const;

/** Most leads one action on a list (add from filters, copy, campaign, broadcast) handles at once. */
export const LIST_BATCH_MAX = 5000;

/**
 * Cleans the filters saved on a segment: keeps known keys and cf_<key>, turns arrays into comma lists, drops blanks.
 * Sorting, paging and a list inside a list are not kept (a segment cannot point at another list).
 */
export function cleanSegmentQuery(input: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, raw] of Object.entries(input ?? {})) {
    const known = (SEGMENT_KEYS as readonly string[]).includes(k) || /^cf_[a-z][a-z0-9_]{0,59}$/.test(k);
    if (!known) continue;
    const v = Array.isArray(raw) ? raw.map((x) => String(x).trim()).filter(Boolean).join(',') : raw === null || raw === undefined ? '' : String(raw).trim();
    if (v) out[k] = v.slice(0, 4000);
  }
  return out;
}

/** True when a segment has at least one filter (an empty segment would match every lead). */
export const segmentHasFilters = (q: Record<string, unknown>) => Object.keys(cleanSegmentQuery(q)).length > 0;
