/** Support calls (Help desk): which calls are about a customer's query rather than a sale, and their counts. */
export interface SupportCallFacts {
  ticketId: string | null;
  /** What a person said: true = support call, false = not one, null = nobody said. */
  support: boolean | null;
  direction: string; // inbound | outbound
  userId: string | null;
}
export interface SupportCaller { bought: boolean; tickets: { open: boolean; assigneeId: string | null }[] }

/**
 * A call on a ticket always counts, then what a person said. Otherwise: someone calling in who already bought or
 * raised a ticket before, or a call out by the person working on that customer's open ticket.
 */
export function isSupportCall(call: SupportCallFacts, who: SupportCaller | undefined): boolean {
  if (call.ticketId) return true;
  if (call.support !== null) return call.support;
  if (!who) return false;
  if (call.direction === 'inbound') return who.bought || who.tickets.length > 0;
  return !!call.userId && who.tickets.some((t) => t.open && t.assigneeId === call.userId);
}

export const SUPPORT_CALL_VIEWS = ['waiting', 'missed', 'tickets', 'all'] as const;
export type SupportCallView = (typeof SUPPORT_CALL_VIEWS)[number];
type Counted = { ticketId: string | null; direction: string; answered: boolean; talkSec: number };
const isMissed = (c: Counted) => c.direction === 'inbound' && !c.answered;

/** waiting: no ticket yet; missed: calls in that nobody picked up; tickets: already on a ticket. */
export function inSupportView(c: Counted, view: SupportCallView): boolean {
  if (view === 'waiting') return !c.ticketId;
  if (view === 'missed') return isMissed(c);
  return view === 'all' || !!c.ticketId;
}

export function supportCallCounts(calls: Counted[]) {
  const talked = calls.filter((c) => c.answered);
  const n = (v: SupportCallView) => calls.filter((c) => inSupportView(c, v)).length;
  return { waiting: n('waiting'), missed: n('missed'), tickets: n('tickets'), all: calls.length, avgTalkSec: talked.length ? Math.round(talked.reduce((s, c) => s + c.talkSec, 0) / talked.length) : 0 };
}
