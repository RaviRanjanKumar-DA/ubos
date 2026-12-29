import { describe, expect, it } from 'vitest';
import { arrivedStatus, billDueOn, billWarning, computePurchase, computeReturn, msmePayBy, reorderQty, shareMoney } from './purchases';

const line = { qty: 3, unitPaise: 33_333, discountPaise: 0, gstBp: 1800 }; // 999.99 + 180.00

describe('purchase bills', () => {
  it('knows the last day for a small supplier', () => {
    expect(msmePayBy('2026-12-01', 'micro', null)).toBe('2026-12-16');
    expect(msmePayBy('2026-12-01', 'small', 30)).toBe('2026-12-31');
    expect(msmePayBy('2026-12-01', 'small', 90)).toBe('2027-01-15');
    expect(msmePayBy('2026-12-01', 'no', 30)).toBeNull();
  });
  it('sets the due day from the agreed days', () => {
    expect(billDueOn('2026-12-01', { msme: 'no', payDays: 7 })).toBe('2026-12-08');
    expect(billDueOn('2026-12-01', { msme: 'no', payDays: 0 })).toBe('2026-12-01');
    expect(billDueOn('2026-12-01', { msme: 'no', payDays: null })).toBeNull();
    expect(billDueOn('2026-12-01', { msme: 'micro', payDays: null })).toBe('2026-12-16');
  });
  it('warns before the law does', () => {
    const b = { payBy: null as string | null, billedOn: '2026-06-01', gstClaimable: true, reverseCharge: false, gstPaise: 100 };
    expect(billWarning(b, '2026-08-01')).toBeNull();
    expect(billWarning(b, '2026-11-15')).toEqual({ kind: 'itc', day: '2026-11-28', late: false });
    expect(billWarning({ ...b, gstClaimable: false }, '2026-12-15')).toBeNull();
    expect(billWarning({ ...b, payBy: '2026-06-16' }, '2026-06-17')).toEqual({ kind: 'msme', day: '2026-06-16', late: true });
  });
  it('adds up like the supplier did', () => {
    expect(computePurchase([line], { intraState: true })).toMatchObject({ taxablePaise: 99_999, cgstPaise: 9_000, sgstPaise: 9_000, roundOffPaise: 1, totalPaise: 118_000 });
    expect(computePurchase([line], { intraState: false, typedTotalPaise: 117_999 })).toMatchObject({ igstPaise: 18_000, roundOffPaise: 0, totalPaise: 117_999 });
    expect(computePurchase([line], { intraState: true, typedTotalPaise: 130_000 })).toBeNull();
    expect(computePurchase([line], { intraState: true, reverseCharge: true })).toMatchObject({ cgstPaise: 9_000, totalPaise: 100_000 });
  });
  it('gives every paisa back when all pieces go back', () => {
    const c = computePurchase([line], { intraState: true })!;
    const item = { id: 'a', qty: 3, returnedQty: 0, ...c.lines[0] };
    const one = computeReturn([item], [{ itemId: 'a', qty: 1 }], { reverseCharge: false, leftPaise: c.totalPaise })!;
    const rest = computeReturn([{ ...item, returnedQty: 1 }], [{ itemId: 'a', qty: 2 }], { reverseCharge: false, leftPaise: c.totalPaise - one.totalPaise })!;
    expect(one.totalPaise + rest.totalPaise).toBe(c.totalPaise);
    expect(one.taxablePaise + rest.taxablePaise).toBe(c.taxablePaise);
    expect(computeReturn([{ ...item, returnedQty: 2 }], [{ itemId: 'a', qty: 2 }], { reverseCharge: false, leftPaise: 1 })).toBeNull();
    expect(computeReturn([item], [{ itemId: 'x', qty: 1 }], { reverseCharge: false, leftPaise: 1 })).toBeNull();
  });
  it('shares money: the named bill first, then the oldest, the rest is an advance', () => {
    const bills = [{ id: 'new', billedOn: '2026-12-10', owedPaise: 500 }, { id: 'old', billedOn: '2026-12-01', owedPaise: 300 }];
    const r = shareMoney(bills, [{ billId: 'new', kind: 'paid', paise: 200 }, { billId: null, kind: 'paid', paise: 400 }])!;
    expect([r.paid.get('new'), r.paid.get('old'), r.advancePaise]).toEqual([300, 300, 0]);
    const over = shareMoney(bills, [{ billId: 'old', kind: 'paid', paise: 1000 }])!;
    expect([over.paid.get('old'), over.paid.get('new'), over.advancePaise]).toEqual([300, 500, 200]);
    expect(shareMoney([], [{ billId: null, kind: 'paid', paise: 100 }, { billId: null, kind: 'refund', paise: 100 }])!.advancePaise).toBe(0);
    expect(shareMoney([], [{ billId: null, kind: 'paid', paise: 100 }, { billId: null, kind: 'refund', paise: 101 }])).toBeNull();
  });
  it('follows an order', () => {
    expect(arrivedStatus([{ qty: 2, receivedQty: 0 }], 'draft')).toBe('draft');
    expect(arrivedStatus([{ qty: 2, receivedQty: 1 }], 'sent')).toBe('part');
    expect(arrivedStatus([{ qty: 2, receivedQty: 2 }], 'sent')).toBe('received');
    expect(arrivedStatus([{ qty: 2, receivedQty: 0 }], 'part')).toBe('sent');
    expect(reorderQty(3, 10)).toBe(17);
    expect(reorderQty(0, 0)).toBe(1);
  });
});
