/** Web helpers for bulk calling (8.37). Rules live in @ubos/shared/bulk-calling. */
import { ASSIGN_MODES, BULK_CALL_LIMITS, CALL_AUDIENCES, CALL_PURPOSES, STICKY_BY, type AssignMode, type CallAudience, type CallNumber, type CallPurpose, type StickyBy } from '@ubos/shared';
import { DIALER_LIMITS } from '@/lib/dialer';
import { fromIstInput } from '@/lib/ist';

export { ASSIGN_MODES, BULK_CALL_LIMITS, CALL_AUDIENCES, CALL_PURPOSES, STICKY_BY };
export type { AssignMode, CallAudience, CallPurpose };
export type Opt = { value: string; label: string };
export const pairs = <K extends string>(o: Record<K, string>) => Object.entries(o) as [K, string][];

export interface CallOptions {
  canManage: boolean; canImport: boolean; users: Opt[]; stages: (Opt & { won: boolean })[]; statuses: Opt[]; sources: Opt[]; dispositions: Opt[]; lists?: Opt[];
  cloud: { ready: boolean; name: string | null; missing: string | null }; myMobile: boolean; billed: number;
  /** AI callers that are ready; null when AI calling is not part of the licence. */
  aiCallers: Opt[] | null;
}
export interface Campaign {
  id: string; name: string; status: string; mode: Dialing['mode']; pacing: number; maxAbandonPct: number; ringSec: number; callFrom: number; callTo: number; maxAttempts: number; retryAfterMin: number; agentIds: string[]; agents: string[];
  audience: CallAudience; purpose: CallPurpose; assignMode: AssignMode; stickyBy: StickyBy; stickyWaitMin: number | null; tempAgentIds: string[]; tempUntil: string | null; wrapSec: number; iAmTemp: boolean; aiCallerId: string | null; aiMessage: string | null; aiCaller: string | null; myTurnOver: boolean;
  pending: number; active: number; done: number; closed: number; isAgent: boolean; hasMyOpenCall: boolean; canManage: boolean;
}

// ── Who is called ──
export interface CallFilterForm { stageIds: string[]; statuses: string[]; sources: string[]; owners: string[]; dispositions: string[]; contacted: string; listId: string; quietDays: string; dueOnly: boolean }
export const NO_FILTER: CallFilterForm = { stageIds: [], statuses: [], sources: [], owners: [], dispositions: [], contacted: 'any', listId: '', quietDays: '', dueOnly: false };
/** "paste" is a list of numbers; the others are chosen from UBOS. */
export type Source = CallAudience | 'paste';
export interface AudienceForm { source: Source; filter: CallFilterForm; text: string; billed: boolean }
export const NEW_AUDIENCE: AudienceForm = { source: 'new', filter: NO_FILTER, text: '', billed: false };
export const filterBody = (f: CallFilterForm) => ({ ...f, listId: f.listId || null, quietDays: f.quietDays ? Number(f.quietDays) : null });

// ── Who calls, and how ──
export interface Dialing { mode: 'preview' | 'cloud' | 'predictive' | 'ai'; pacing: number; maxAbandonPct: number; ringSec: number; callFrom: number; callTo: number; wrapSec: number }
export const DIALING_DEFAULTS: Dialing = { mode: 'preview', pacing: DIALER_LIMITS.pacing.default, maxAbandonPct: DIALER_LIMITS.maxAbandonPct.default, ringSec: DIALER_LIMITS.ringSec.default, callFrom: 10, callTo: 19, wrapSec: BULK_CALL_LIMITS.wrapSec.default };
export interface CallersForm { agentIds: string[]; tempAgentIds: string[]; tempUntil: string; assignMode: AssignMode; stickyBy: StickyBy; stickyWaitMin: string }
export const NEW_CALLERS: CallersForm = { agentIds: [], tempAgentIds: [], tempUntil: '', assignMode: 'sticky', stickyBy: 'owner', stickyWaitMin: '' };
/** The day a temporary caller stops is their last day: until midnight, India time. */
export const callersBody = (c: CallersForm) => ({ agentIds: c.agentIds, tempAgentIds: c.tempAgentIds, tempUntil: c.tempAgentIds.length && c.tempUntil ? new Date(fromIstInput(`${c.tempUntil}T00:00`).getTime() + 86_400_000).toISOString() : null, assignMode: c.assignMode, stickyBy: c.stickyBy, stickyWaitMin: c.assignMode === 'sticky' && c.stickyWaitMin ? Number(c.stickyWaitMin) : null });
const istDay = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
export const today = () => istDay(new Date());
export const callersOf = (c: Campaign): CallersForm => ({ agentIds: c.agentIds, tempAgentIds: c.tempAgentIds, tempUntil: c.tempUntil ? istDay(new Date(new Date(c.tempUntil).getTime() - 1)) : '', assignMode: c.assignMode, stickyBy: c.stickyBy, stickyWaitMin: c.stickyWaitMin ? String(c.stickyWaitMin) : '' });
export const dialingOf = (c: Campaign): Dialing => ({ mode: c.mode, pacing: c.pacing, maxAbandonPct: c.maxAbandonPct, ringSec: c.ringSec, callFrom: c.callFrom, callTo: c.callTo, wrapSec: c.wrapSec });

export interface AiForm { aiCallerId: string; aiMessage: string }
export const MODE_BADGE: Record<Dialing['mode'], string> = { preview: 'Manual', cloud: 'Automatic cloud', predictive: 'Predictive', ai: 'AI caller' };
export const AUDIENCE_BADGE: Record<CallAudience, string> = { new: 'New customers', existing: 'Existing customers', both: 'New and existing' };
export const ASSIGN_BADGE: Record<AssignMode, string> = { access: 'Own leads', sticky: 'Sticky callers', shared: 'Any free caller' };

export interface NumbersResult { added: number; created: number; already: number; invalid: number; notYours: number; refused: number }
/** Sends a long list in parts, one after another, and adds up what happened. */
export async function sendNumbers(rows: CallNumber[], send: (rows: CallNumber[]) => Promise<NumbersResult>, onPart: (done: number) => void): Promise<NumbersResult> {
  const sum: NumbersResult = { added: 0, created: 0, already: 0, invalid: 0, notYours: 0, refused: 0 };
  for (let i = 0; i < rows.length; i += BULK_CALL_LIMITS.numbers) {
    const r = await send(rows.slice(i, i + BULK_CALL_LIMITS.numbers));
    for (const k of Object.keys(sum) as (keyof NumbersResult)[]) sum[k] += r[k];
    onPart(Math.min(rows.length, i + BULK_CALL_LIMITS.numbers));
  }
  return sum;
}
/** What happened to a pasted list, in words. */
export function numbersText(r: NumbersResult) {
  const parts = [`${r.added} customer(s) added`];
  if (r.created) parts.push(`${r.created} of them new in UBOS`);
  if (r.already) parts.push(`${r.already} were already on the list`);
  if (r.refused) parts.push(`${r.refused} left out because they said no to calls`);
  if (r.notYours) parts.push(`${r.notYours} left out because they belong to people outside your team`);
  if (r.invalid) parts.push(`${r.invalid} could not be read`);
  return `${parts.join(', ')}.`;
}
