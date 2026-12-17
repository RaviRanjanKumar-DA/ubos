/** How many business lines (workspaces) an organization uses against its plan's limit. `max` null = unlimited. */
export function lineRoom(max: number | null | undefined, used: number) {
  const limit = max ?? null;
  const left = limit === null ? null : Math.max(0, limit - used);
  return { used, max: limit, left, full: limit !== null && used >= limit };
}

/** Short text for the limit, e.g. "2 of 3 business lines used" or "2 business lines (unlimited on this plan)". */
export function lineRoomText(max: number | null | undefined, used: number) {
  const r = lineRoom(max, used);
  const noun = (n: number) => `${n} business line${n === 1 ? '' : 's'}`;
  return r.max === null ? `${noun(used)} (unlimited on this plan)` : `${used} of ${noun(r.max)} used`;
}

/** Business line names: 2–60 characters, spaces squeezed. */
export const LINE_NAME_MIN = 2;
export const LINE_NAME_MAX = 60;
export const cleanLineName = (s: string) => String(s ?? '').replace(/\s+/g, ' ').trim();
