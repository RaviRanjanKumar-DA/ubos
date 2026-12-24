import { describe, expect, it } from 'vitest';
import { SERVICE_KEYS, customerMayCancel, partnerMoves, partnerSeesDetails, partnerShownBefore, serviceAmounts } from './setup-partners';

describe('setup partners', () => {
  it('a firm pays commission, a professional never does', () => {
    const base = { feePaise: 200000, chargePaise: 49900, commissionPct: 10 };
    expect(serviceAmounts({ ...base, kind: 'firm' }, 18)).toMatchObject({ commissionPaise: 20000, gstPaise: 8982, payUbosPaise: 58882 });
    for (const kind of ['ca', 'cs', 'cma', 'unknown']) expect(serviceAmounts({ ...base, kind }, 18).commissionPaise).toBe(0);
  });
  it('names a firm but not a professional before the order', () => {
    expect(partnerShownBefore('firm', 'Fast Filings')).toBe('Fast Filings');
    expect(partnerShownBefore('ca', 'A Shah & Co')).toBeNull();
  });
  it('moves only forward', () => {
    expect(partnerMoves('new')).toEqual(['working', 'declined']);
    for (const s of ['awaiting_payment', 'done', 'declined', 'cancelled', 'x']) expect(partnerMoves(s)).toEqual([]);
    expect(customerMayCancel('new')).toBe(true);
    expect(customerMayCancel('working')).toBe(false);
  });
  it('opens papers only while the partner works, and for 30 days after', () => {
    const now = new Date('2026-12-24T00:00:00Z');
    expect(partnerSeesDetails('new', null, now)).toBe(false);
    expect(partnerSeesDetails('working', null, now)).toBe(true);
    expect(partnerSeesDetails('done', new Date('2026-12-01T00:00:00Z'), now)).toBe(true);
    expect(partnerSeesDetails('done', new Date('2026-11-01T00:00:00Z'), now)).toBe(false);
    expect(partnerSeesDetails('cancelled', null, now)).toBe(false);
  });
  it('does not sell Udyam, which is free', () => { expect(Object.keys(SERVICE_KEYS)).not.toContain('udyam'); });
});
