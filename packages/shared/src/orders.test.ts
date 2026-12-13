import { describe, expect, it } from 'vitest';
import { availableQty, dispatchProblems, isLowStock, orderStatusFrom, safeTrackingUrl } from './orders';

describe('orderStatusFrom', () => {
  const l = (qty: number, dispatchedQty: number) => ({ qty, dispatchedQty });
  it('follows what was sent', () => {
    expect(orderStatusFrom('confirmed', [l(2, 0)], [])).toBe('confirmed');
    expect(orderStatusFrom('confirmed', [l(2, 1)], [{ status: 'shipped' }])).toBe('partially_dispatched');
    expect(orderStatusFrom('partially_dispatched', [l(2, 2)], [{ status: 'shipped' }, { status: 'delivered' }])).toBe('dispatched');
    expect(orderStatusFrom('dispatched', [l(2, 2)], [{ status: 'delivered' }, { status: 'returned' }, { status: 'delivered' }])).toBe('delivered');
    expect(orderStatusFrom('delivered', [l(2, 0)], [{ status: 'returned' }])).toBe('confirmed');
  });
  it('keeps draft and cancelled', () => {
    expect(orderStatusFrom('draft', [l(1, 1)], [])).toBe('draft');
    expect(orderStatusFrom('cancelled', [l(1, 0)], [])).toBe('cancelled');
  });
});

describe('stock', () => {
  it('available and low', () => {
    expect(availableQty({ onHand: 10, reserved: 4 })).toBe(6);
    expect(isLowStock({ onHand: 10, reserved: 4 }, 6)).toBe(true);
    expect(isLowStock({ onHand: 10, reserved: 4 }, 5)).toBe(false);
    expect(isLowStock({ onHand: 0, reserved: 0 }, null)).toBe(false);
  });
});

describe('dispatchProblems', () => {
  const lines = [{ id: 'a', qty: 3, dispatchedQty: 1 }, { id: 'b', qty: 1, dispatchedQty: 0 }];
  it('accepts what is left', () => expect(dispatchProblems(lines, [{ itemId: 'a', qty: 2 }, { itemId: 'b', qty: 1 }])).toEqual([]));
  it('refuses too many, unknown, twice, nothing', () => {
    expect(dispatchProblems(lines, [{ itemId: 'a', qty: 3 }])[0]).toMatch(/Only 2/);
    expect(dispatchProblems(lines, [{ itemId: 'x', qty: 1 }])).toContain('An item is not on this order');
    expect(dispatchProblems(lines, [{ itemId: 'b', qty: 1 }, { itemId: 'b', qty: 0 }])).toContain('An item is listed twice');
    expect(dispatchProblems(lines, [])).toContain('Choose at least one item to send');
    expect(dispatchProblems(lines, [{ itemId: 'a', qty: 1.5 }])).toContain('Quantities are whole numbers');
  });
});

describe('safeTrackingUrl', () => {
  it('https only', () => {
    expect(safeTrackingUrl('https://track.example.com/a?b=1')).toBe('https://track.example.com/a?b=1');
    expect(safeTrackingUrl('javascript:alert(1)')).toBeNull();
    expect(safeTrackingUrl('http://x.com')).toBeNull();
    expect(safeTrackingUrl('https://u:p@x.com')).toBeNull();
  });
});
