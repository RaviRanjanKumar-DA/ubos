import { describe, expect, it } from 'vitest';
import { feeLines, groupProducts, parcelPaise, productIdIn, productPath, readAreas, servesPin, storeState, storeSum, type StoreLine } from './store';

const line = (packageId: string, unitPaise: number, qty: number, gstBp: number): StoreLine => ({ packageId, name: packageId, unitPaise, qty, offPaise: 0, gstBp });
const rule = { shipPaise: 5000, freeFromPaise: 100_000, codFeePaise: 3000 };
const base = { coupon: null, way: 'ship' as const, pay: 'online' as const, rule, registered: true, intraState: true };

describe('online store', () => {
  it('reads PIN codes and their beginnings', () => {
    expect(readAreas('411001, 4110\n40')).toEqual(['411001', '4110', '40']);
    expect(readAreas('Pune')).toBeNull();
    expect(servesPin(['4110'], '411045')).toBe(true);
    expect(servesPin(['4110'], '400001')).toBe(false);
    expect(servesPin([], '400001')).toBe(true);
  });
  it('taxes delivery at the rates of the goods', () => {
    const f = feeLines([line('a', 10_000, 1, 500), line('b', 30_000, 1, 1800)], 5000, 'Delivery');
    expect(f.map((l) => [l.gstBp, l.unitPaise])).toEqual([[1800, 3750], [500, 1250]]);
    expect(feeLines([line('a', 100, 1, 500)], 0, 'x')).toEqual([]);
  });
  it('adds up what the buyer pays', () => {
    const s = storeSum([line('a', 11_800, 2, 1800), line('b', 10_500, 1, 500)], base);
    expect([s.goodsPaise, s.shipPaise, s.codPaise, s.totalPaise]).toEqual([34_100, 5000, 0, 39_100]);
    expect(s.bill.items).toHaveLength(4);
    const cod = storeSum([line('a', 11_800, 2, 1800)], { ...base, pay: 'cod' });
    expect(cod.totalPaise).toBe(23_600 + 5000 + 3000);
  });
  it('gives free delivery on what is left after the coupon', () => {
    const goods = [line('a', 100_000, 1, 1800)];
    expect(storeSum(goods, base).shipPaise).toBe(0);
    const s = storeSum(goods, { ...base, coupon: { kind: 'percent', value: 10, maxOffPaise: null, packageIds: [] } });
    expect([s.offPaise, s.shipPaise, s.totalPaise]).toEqual([10_000, 5000, 95_000]);
    expect(storeSum(goods, { ...base, way: 'pickup' }).shipPaise).toBe(0);
  });
  it('comes to the same total inside the state and outside it', () => {
    for (let n = 1; n < 400; n += 7) {
      const goods = [line('a', 333 * n, 3, 1800), line('b', 101 * n, 1, 500)];
      expect(storeSum(goods, { ...base, intraState: false }).totalPaise).toBe(storeSum(goods, base).totalPaise);
    }
  });
  it('lets the parcels of one order come to its total', () => {
    const s = storeSum([line('a', 9999, 3, 1800)], { ...base, pay: 'cod' }), o = { lines: s.lines, totalPaise: s.totalPaise };
    const first = parcelPaise(o, [1], [0]), second = parcelPaise(o, [2], [1]);
    expect(first).toBe(9999);
    expect(first + second).toBe(s.totalPaise);
    expect(parcelPaise(o, [3], [0])).toBe(s.totalPaise);
  });
  it('shows sizes as one product', () => {
    const p = (id: string, group: string | null, left: number | null) => ({ id, name: `n${id}`, group, left });
    const g = groupProducts([p('1', 'Shirt', 0), p('2', null, 3), p('3', 'shirt', 2)]);
    expect(g.map((x) => [x.name, x.main.id, x.all.length])).toEqual([['Shirt', '3', 2], ['n2', '2', 1]]);
  });
  it('makes addresses that can be read back', () => {
    const id = '0b6c6f0e-1111-4222-8333-444455556666';
    expect(productPath({ id, name: 'Brass  Compass 5"' })).toBe(`/p/brass-compass-5-${id}`);
    expect(productIdIn(`पीतल-${id}`)).toBe(id);
    expect(productIdIn('nothing')).toBeNull();
  });
  it('tells where an order stands', () => {
    const now = new Date('2027-01-01T10:00:00Z');
    expect(storeState({ status: 'pending', payExpiresAt: '2027-01-01T10:05:00Z' }, null, now)).toBe('unpaid');
    expect(storeState({ status: 'pending', payExpiresAt: '2027-01-01T09:05:00Z' }, null, now)).toBe('left');
    expect(storeState({ status: 'placed', payExpiresAt: null }, 'confirmed', now)).toBe('new');
    expect(storeState({ status: 'placed', payExpiresAt: null }, 'delivered', now)).toBe('delivered');
  });
});
