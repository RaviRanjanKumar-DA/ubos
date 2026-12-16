/**
 * Slice 7.6: predictive dialer. The dialer rings several customers for each caller who is ready and connects whoever
 * answers to a free caller. Pure rules here (pacing, abandon rate, calling hours) so they are unit tested.
 */
import { istHour } from './campaigns';

export const DIALER_LIMITS = {
  pacing: { min: 1, max: 3, default: 1.5 },
  /** Answered calls with no free caller, as a share of answered calls, today. Above it the dialer drops to one line per caller. */
  maxAbandonPct: { min: 1, max: 5, default: 3 },
  ringSec: { min: 15, max: 45, default: 25 },
  /** Never more lines than this per ready caller, whatever the answer rate. */
  linesPerAgent: 3,
  /** Answer-rate samples needed before the dialer trusts it. */
  minSamples: 20,
  /** A caller whose screen has not checked in for this long is paused (closed tab, lost network). */
  agentTimeoutMs: 45_000,
} as const;

export const DIALER_AGENT_STATUS = { ready: 'Waiting for a call', on_call: 'On a call', wrap: 'Saving the outcome', paused: 'Paused' } as const;
export type DialerAgentStatus = keyof typeof DIALER_AGENT_STATUS;
export const ATTEMPT_STATUS = { dialing: 'Ringing', connected: 'Connected', no_answer: 'No answer', busy: 'Busy', failed: 'Failed', abandoned: 'Answered, no caller free' } as const;
export type AttemptStatus = keyof typeof ATTEMPT_STATUS;

export interface PaceInput {
  ready: number;        // callers waiting for a call
  dialing: number;      // lines ringing now
  pacing: number;       // the campaign's lines per caller (1–3)
  answered: number;     // today: calls the customer picked up
  attempts: number;     // today: calls that ended (any result)
  abandoned: number;    // today: picked up with no caller free
  maxAbandonPct: number;
}

/** Abandoned calls as a % of answered calls (0 when nothing was answered yet). */
export const abandonPct = (answered: number, abandoned: number) => (answered ? Math.round((abandoned / answered) * 1000) / 10 : 0);

/**
 * How many new calls to place now. With enough history the lines per caller follow the answer rate (1 ÷ answer rate),
 * never above the campaign's pacing or 3. When the abandon rate reaches the limit it falls back to one line per caller
 * (no customer is left waiting more than the limit allows).
 */
export function linesToDial(p: PaceInput) {
  const safe = abandonPct(p.answered, p.abandoned) < p.maxAbandonPct;
  const cap = Math.min(Math.max(1, p.pacing), DIALER_LIMITS.linesPerAgent);
  const rate = p.attempts >= DIALER_LIMITS.minSamples ? p.answered / p.attempts : null;
  const perAgent = !safe ? 1 : rate === null ? cap : Math.min(cap, Math.max(1, rate > 0 ? 1 / rate : cap));
  if (p.ready <= 0) return { lines: 0, perAgent: Math.round(perAgent * 100) / 100, safe };
  const target = Math.max(p.ready, Math.floor(p.ready * perAgent + 1e-9));
  return { lines: Math.max(0, target - p.dialing), perAgent: Math.round(perAgent * 100) / 100, safe };
}

/** The caller who has waited longest gets the call. */
export function pickAgent<T extends { status: string; since: Date | string }>(agents: T[]): T | null {
  return agents.filter((a) => a.status === 'ready').sort((a, b) => new Date(a.since).getTime() - new Date(b.since).getTime())[0] ?? null;
}

/** Calling hours (IST, from inclusive, to exclusive), always inside 9 AM–9 PM. */
export function dialerHoursOk(from: number, to: number) { return from >= 9 && to <= 21 && from < to; }
export const dialerOpen = (from: number, to: number, now = new Date()) => { const h = istHour(now); return h >= from && h < to; };

/** What happens to a lead after an attempt that did not reach a caller. */
export function afterAttempt(status: AttemptStatus, attempts: number, maxAttempts: number, retryAfterMin: number, now = new Date()) {
  const used = status === 'abandoned' ? attempts : attempts + 1; // a customer we left waiting does not lose an attempt
  if (used >= maxAttempts) return { attempts: used, status: 'done' as const, nextAt: now };
  const gap = status === 'abandoned' ? Math.min(retryAfterMin, 30) : retryAfterMin;
  return { attempts: used, status: 'pending' as const, nextAt: new Date(now.getTime() + gap * 60_000) };
}
