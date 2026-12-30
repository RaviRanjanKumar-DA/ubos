import { describe, expect, it } from 'vitest';
import { assignSticky, callerEnded, callSetupProblem, mayCall, readCallNumbers } from './bulk-calling';

const setup = { mode: 'cloud', assignMode: 'sticky', agentIds: ['a', 'b'], tempAgentIds: [] as string[], tempUntil: null as Date | null, stickyWaitMin: null as number | null };
describe('bulk calling', () => {
  it('keeps people who refused calls off every list, and those who refused marketing off sales lists only', () => {
    expect(mayCall({ call: { granted: false } }, 'service')).toBe(false);
    expect(mayCall({ marketing: { granted: false } }, 'service')).toBe(true);
    expect(mayCall({ marketing: { granted: false } }, 'sales')).toBe(false);
    expect(mayCall({}, 'sales')).toBe(true);
  });
  it('checks the callers of a campaign', () => {
    expect(callSetupProblem(setup)).toBeNull();
    expect(callSetupProblem({ ...setup, mode: 'predictive' })).toMatch(/Predictive/);
    expect(callSetupProblem({ ...setup, tempAgentIds: ['c'] })).toMatch(/must also be/);
    expect(callSetupProblem({ ...setup, tempAgentIds: ['a', 'b'], stickyWaitMin: 30 })).toMatch(/at least one/);
    expect(callSetupProblem({ ...setup, tempAgentIds: ['b'] })).toMatch(/minutes/);
    expect(callSetupProblem({ ...setup, tempAgentIds: ['b'], stickyWaitMin: 30 })).toBeNull();
    expect(callSetupProblem({ ...setup, assignMode: 'shared', tempAgentIds: ['b'], tempUntil: new Date(0) })).toMatch(/past/);
    expect(callSetupProblem({ ...setup, assignMode: 'access', mode: 'predictive', tempAgentIds: ['b'] })).toMatch(/Any free/);
  });
  it('ends a temporary caller at the last moment, never a regular one', () => {
    const c = { tempAgentIds: ['b'], tempUntil: new Date(1000) };
    expect(callerEnded(c, 'b', new Date(1000))).toBe(true);
    expect(callerEnded(c, 'b', new Date(999))).toBe(false);
    expect(callerEnded(c, 'a', new Date(5000))).toBe(false);
  });
  it('gives known customers to their caller and spreads the others evenly', () => {
    const list = [{ ownerId: 'a' }, { ownerId: 'a', lastCallerId: 'b' }, { ownerId: 'x' }, {}, {}, {}];
    const byOwner = assignSticky(list, ['a', 'b'], 'owner');
    expect(byOwner.slice(0, 2)).toEqual(['a', 'a']);
    expect(byOwner.filter((x) => x === 'a')).toHaveLength(3);
    expect(assignSticky(list, ['a', 'b'], 'last_caller')[1]).toBe('b');
    expect(assignSticky([{ ownerId: 'a', stickyId: 'b' }], ['a', 'b'], 'last_caller')).toEqual(['b']);
    expect(assignSticky([{}], ['a', 'b'], 'owner', new Map([['a', 5]]))).toEqual(['b']);
    expect(assignSticky([{ ownerId: 'a' }], [], 'owner')).toEqual([null]);
  });
  it('reads pasted numbers', () => {
    const r = readCallNumbers('Name, Mobile, City\nAsha, 98765 43210, Pune\n9876543211\n"Ravi"\t+91 9876543212\n09876543210,Again\nnobody,123');
    expect(r.rows).toEqual([{ name: 'Asha', mobile: '+919876543210', city: 'Pune' }, { name: 'Customer 3211', mobile: '+919876543211', city: null }, { name: 'Ravi', mobile: '+919876543212', city: null }]);
    expect(r).toMatchObject({ bad: ['nobody,123'], repeated: 1 });
  });
});
