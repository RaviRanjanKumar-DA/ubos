import { describe, expect, it } from 'vitest';
import { addingLines, licenceAfterAdding, licenceDaysPaise, offeredModes } from './licence-adding';

const now = new Date('2027-01-01T00:00:00Z'), end = new Date('2027-07-20T00:00:00Z'); // 200 days
const none = { quarterlyDiscountPct: 0, annualDiscountPct: 0 };
const base = { cycle: 'monthly', period: 'annual', licences: 50, add: 1, end, now, monthlyPaise: 365_00, oldMonthlyPaise: null, discounts: none } as const;
const after = (lines: ReturnType<typeof addingLines>, o: Partial<Parameters<typeof licenceAfterAdding>[0]> = {}) => licenceAfterAdding({ now, end, licences: 50, months: 1, lines, ...o });

describe('adding users to a running licence', () => {
  it('until the end date: only the new user, only the days left', () => {
    const l = addingLines({ ...base, mode: 'till_end' });
    expect(l).toEqual([{ quantity: 1, unitPaise: 12_00 * 200, amountPaise: 12_00 * 200, until: end.toISOString() }]);
    expect(after(l)).toEqual({ licences: 51, end });
  });
  it('a whole year of days costs the yearly price, with its discount', () => expect(licenceDaysPaise(499_00, 365, { quarterlyDiscountPct: 5, annualDiscountPct: 20 }, 'annual')).toBe(4_790_40));
  it('extending: the new period is paid for everybody', () => {
    const l = addingLines({ ...base, mode: 'extend' });
    expect(l[1]).toMatchObject({ quantity: 51, unitPaise: 365_00 });
    expect(after(l)).toEqual({ licences: 51, end: new Date('2027-08-20T00:00:00Z') });
  });
  it('a dearer plan: the difference is paid for the users who are there', () => {
    const l = addingLines({ ...base, mode: 'till_end', oldMonthlyPaise: 265_00 });
    expect(l[1]).toMatchObject({ quantity: 50, unitPaise: licenceDaysPaise(100_00, 200, none, 'annual'), upgrade: true });
    expect(addingLines({ ...base, mode: 'till_end', oldMonthlyPaise: 999_00 })).toHaveLength(1);
    expect(after(l, { oldWorth: 0.5 }).end).toEqual(end);
  });
  it('an old order for one user does not extend the other fifty', () => {
    const r = after([{ quantity: 1, unitPaise: 365_00, amountPaise: 365_00 }]);
    expect(r.licences).toBe(51);
    expect(r.end.getTime()).toBeLessThan(end.getTime()); // one user month shared; days are kept, not multiplied
  });
  it('a renewal in between does not make the new user cheap', () => {
    const l = addingLines({ ...base, licences: 1, add: 1, mode: 'till_end' });
    const r = after(l, { licences: 1, end: new Date('2028-07-20T00:00:00Z') });
    expect(Math.round((r.end.getTime() - now.getTime()) / 86_400_000)).toBe((200 + 366 + 200) / 2);
  });
  it('users added in between are not extended or upgraded for free', () => {
    expect(after(addingLines({ ...base, licences: 1, mode: 'extend' }), { licences: 100 }).end.getTime()).toBeLessThan(new Date('2027-07-22T00:00:00Z').getTime());
    const up = addingLines({ ...base, licences: 1, mode: 'till_end', oldMonthlyPaise: 100_00 });
    expect(after(up, { licences: 101, oldWorth: 0.5 }).end.getTime()).toBeLessThan(new Date('2027-04-13T00:00:00Z').getTime());
  });
  it('the owner offers both or one', () => expect([offeredModes('both'), offeredModes('extend'), offeredModes(undefined)]).toEqual([['till_end', 'extend'], ['extend'], ['till_end', 'extend']]));
});
