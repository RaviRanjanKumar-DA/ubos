import { describe, expect, it } from 'vitest';
import { licenceAllows, licenceProblems, licenceState } from './selfhost';

const ok = { v: 1, id: '11111111-1111-4111-8111-111111111111', customer: 'Acme Pvt Ltd', maxOrgs: 2, maxUsers: 50, issuedAt: '2026-12-01T00:00:00Z', expiresAt: '2027-12-01T00:00:00Z' };

describe('self-hosted licence', () => {
  it('checks the payload shape', () => {
    expect(licenceProblems(ok)).toEqual([]);
    expect(licenceProblems({ ...ok, maxUsers: 0 })).toContain('bad user limit');
    expect(licenceProblems({ ...ok, expiresAt: ok.issuedAt })).toContain('bad dates');
    expect(licenceProblems({ ...ok, v: 2 })).toContain('unknown licence version');
    expect(licenceProblems(null)).toEqual(['not a licence']);
  });
  it('knows active, grace and expired', () => {
    expect(licenceState(ok, new Date('2027-06-01'))).toBe('active');
    expect(licenceState(ok, new Date('2027-12-10'))).toBe('grace');
    expect(licenceState(ok, new Date('2027-12-20'))).toBe('expired');
    expect(licenceState(null)).toBe('missing');
  });
  it('enforces the user and organization limits', () => {
    expect(licenceAllows('user', 'active', ok, 49)).toBe(true);
    expect(licenceAllows('user', 'active', ok, 50)).toBe(false);
    expect(licenceAllows('org', 'grace', ok, 1)).toBe(true);
    expect(licenceAllows('org', 'expired', ok, 0)).toBe(false);
    expect(licenceAllows('user', 'invalid', ok, 0)).toBe(false);
  });
});
