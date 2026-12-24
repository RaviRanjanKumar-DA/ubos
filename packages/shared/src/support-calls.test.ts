import { describe, expect, it } from 'vitest';
import { inSupportView, isSupportCall, supportCallCounts } from './support-calls';

const call = (x = {}) => ({ ticketId: null, support: null, direction: 'inbound', userId: 'rm', ...x });
const none = { bought: false, tickets: [] };

describe('support calls', () => {
  it('counts calls in from customers who bought or have had a ticket', () => {
    expect(isSupportCall(call(), { bought: true, tickets: [] })).toBe(true);
    expect(isSupportCall(call(), { bought: false, tickets: [{ open: false, assigneeId: null }] })).toBe(true);
    expect(isSupportCall(call(), none)).toBe(false);
    expect(isSupportCall(call(), undefined)).toBe(false);
  });
  it('counts calls out only by the person on the open ticket', () => {
    const who = (open: boolean, assigneeId: string | null) => ({ bought: true, tickets: [{ open, assigneeId }] });
    expect(isSupportCall(call({ direction: 'outbound' }), who(true, 'rm'))).toBe(true);
    expect(isSupportCall(call({ direction: 'outbound' }), who(true, 'other'))).toBe(false);
    expect(isSupportCall(call({ direction: 'outbound' }), who(false, 'rm'))).toBe(false);
    expect(isSupportCall(call({ direction: 'outbound', userId: null }), who(true, null))).toBe(false);
  });
  it('lets a person decide, but a ticket always wins', () => {
    expect(isSupportCall(call({ support: true }), none)).toBe(true);
    expect(isSupportCall(call({ support: false }), { bought: true, tickets: [] })).toBe(false);
    expect(isSupportCall(call({ support: false, ticketId: 't' }), none)).toBe(true);
  });
  it('counts each view', () => {
    const c = (x = {}) => ({ ticketId: null, direction: 'inbound', answered: true, talkSec: 60, ...x });
    const rows = [c(), c({ answered: false, talkSec: 0 }), c({ ticketId: 't', talkSec: 120 }), c({ direction: 'outbound', answered: false, talkSec: 0, ticketId: 't' })];
    expect(supportCallCounts(rows)).toEqual({ waiting: 2, missed: 1, tickets: 2, all: 4, avgTalkSec: 90 });
    expect(supportCallCounts([]).avgTalkSec).toBe(0);
    expect(inSupportView(rows[2], 'waiting')).toBe(false);
  });
});
