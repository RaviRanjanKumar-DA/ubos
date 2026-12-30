/**
 * Bulk calling (8.37): who is on a calling list, which caller each customer belongs to, and how calls are placed.
 * Pure rules, shared by the API, the web app and the tests.
 */
import { normalizeMobile } from './phone';

export const CALL_AUDIENCES = {
  new: 'New customers (not bought yet)',
  existing: 'Existing customers (bought before)',
  both: 'New and existing customers',
} as const;
export type CallAudience = keyof typeof CALL_AUDIENCES;

/** Why the calls are made. Someone who refused marketing may still get a service call; someone who refused calls gets none. */
export const CALL_PURPOSES = { sales: 'Sales or offer', service: 'Service: class update, reminder, information' } as const;
export type CallPurpose = keyof typeof CALL_PURPOSES;

export const ASSIGN_MODES = {
  access: 'Own leads only',
  sticky: 'Same caller every time (sticky)',
  shared: 'Any free caller (not sticky)',
} as const;
export type AssignMode = keyof typeof ASSIGN_MODES;
export const STICKY_BY = { owner: 'The lead owner first', last_caller: 'The person who spoke with them last' } as const;
export type StickyBy = keyof typeof STICKY_BY;

export const CALL_MODES = { preview: 'Manual', cloud: 'Cloud, one after another', predictive: 'Cloud, predictive', ai: 'AI caller' } as const;
export type CallMode = keyof typeof CALL_MODES;

export const BULK_CALL_LIMITS = {
  customers: 10_000,
  /** Typed or pasted numbers in one request; the page sends longer lists in parts. */
  numbers: 100,
  wrapSec: { min: 3, max: 120, default: 10 },
  stickyWaitMin: { min: 5, max: 1440, default: 60 },
  /** Automatic calls stop after this many unanswered calls in a row: the caller may have left the desk. */
  unansweredInRow: 5,
} as const;

/** Whether a customer who gave (or refused) these consents may be called. */
export function mayCall(consent: { call?: { granted: boolean }; marketing?: { granted: boolean } }, purpose: string) {
  if (consent.call?.granted === false) return false;
  return purpose === 'service' || consent.marketing?.granted !== false;
}

export interface CallSetup { mode: string; assignMode: string; agentIds: string[]; tempAgentIds: string[]; tempUntil: Date | null; stickyWaitMin: number | null }
/** The first thing wrong with a campaign's callers, or null. */
export function callSetupProblem(c: CallSetup, now = new Date()): string | null {
  if (c.tempAgentIds.some((id) => !c.agentIds.includes(id))) return 'A temporary caller must also be a caller of this campaign';
  if (c.tempAgentIds.length && c.tempUntil && c.tempUntil <= now) return 'The last day of the temporary callers is in the past';
  if (c.assignMode === 'sticky') {
    if (c.mode === 'predictive') return 'Predictive dialing gives each answered call to whoever is free, so it cannot keep the same caller. Choose manual or cloud calling for sticky callers.';
    if (c.agentIds.every((id) => c.tempAgentIds.includes(id))) return 'Sticky calling needs at least one caller who is not temporary';
    if (c.tempAgentIds.length && c.stickyWaitMin === null) return 'Temporary callers help when a sticky caller is away: say after how many minutes others may call';
  }
  if (c.mode === 'predictive' && c.assignMode === 'access' && c.tempAgentIds.length) return 'With predictive dialing, temporary callers need “Any free caller”';
  return null;
}

/** Whether this person may still take calls: a temporary caller only until their last day. */
export const isTempCaller = (c: { tempAgentIds: string[] }, userId: string) => c.tempAgentIds.includes(userId);
export const callerEnded = (c: { tempAgentIds: string[]; tempUntil: Date | null }, userId: string, now = new Date()) => isTempCaller(c, userId) && !!c.tempUntil && c.tempUntil <= now;

export interface StickyFacts { ownerId?: string | null; stickyId?: string | null; lastCallerId?: string | null; primaryId?: string | null }
/**
 * Gives every customer one caller. People the customer already knows come first; everyone else goes to the caller with
 * the fewest customers, so the lists stay even. `load` holds what the callers already have and is counted up here.
 */
export function assignSticky(customers: StickyFacts[], callers: string[], by: StickyBy, load: Map<string, number> = new Map()): (string | null)[] {
  if (!callers.length) return customers.map(() => null);
  const on = new Set(callers);
  const count = (id: string) => load.set(id, (load.get(id) ?? 0) + 1);
  const known = customers.map((c) => {
    const order = by === 'owner' ? [c.ownerId, c.stickyId, c.lastCallerId, c.primaryId] : [c.stickyId, c.lastCallerId, c.ownerId, c.primaryId];
    const hit = order.find((id): id is string => !!id && on.has(id)) ?? null;
    if (hit) count(hit);
    return hit;
  });
  return known.map((id) => {
    if (id) return id;
    const least = callers.reduce((a, b) => ((load.get(b) ?? 0) < (load.get(a) ?? 0) ? b : a));
    count(least);
    return least;
  });
}

export interface CallNumber { name: string; mobile: string; city: string | null }
/** Pasted text (one customer per line: name, number, city in any order, separated by comma or tab) as a clean list. */
export function readCallNumbers(text: string): { rows: CallNumber[]; bad: string[]; repeated: number } {
  const rows: CallNumber[] = [], bad: string[] = [], seen = new Set<string>();
  let repeated = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const parts = line.split(/[,;\t]/).map((p) => p.trim().replace(/^"(.*)"$/, '$1').trim()).filter(Boolean);
    const at = parts.findIndex((p) => normalizeMobile(p));
    if (at < 0) {
      if (!/\d/.test(line) && !rows.length && !bad.length) continue; // the heading line of a sheet
      bad.push(line.slice(0, 80));
      continue;
    }
    const mobile = normalizeMobile(parts[at])!;
    if (seen.has(mobile)) { repeated++; continue; }
    seen.add(mobile);
    const rest = parts.filter((_, i) => i !== at);
    rows.push({ name: (rest[0] ?? `Customer ${mobile.slice(-4)}`).slice(0, 120), mobile, city: rest[1]?.slice(0, 80) ?? null });
  }
  return { rows, bad, repeated };
}
