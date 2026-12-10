import { describe, expect, it } from 'vitest';
import { applyBundles, approvalLimit, cleanTiers, discountLimit, nextTier, ownDiscountPct, priceByRules, tierPrice } from './pricing';

describe('pricing rules', () => {
  it('checks and sorts tiers', () => {
    expect(cleanTiers([{ minQty: 10, pricePaise: 800 }, { minQty: 5, pricePaise: 900 }], 1000)).toEqual([{ minQty: 5, pricePaise: 900 }, { minQty: 10, pricePaise: 800 }]);
    expect(cleanTiers(null, 1000)).toEqual([]);
    expect(() => cleanTiers([{ minQty: 1, pricePaise: 900 }], 1000)).toThrow(/2 or more/);
    expect(() => cleanTiers([{ minQty: 5, pricePaise: 1000 }], 1000)).toThrow(/lower/);
    expect(() => cleanTiers([{ minQty: 5, pricePaise: 800 }, { minQty: 10, pricePaise: 900 }], 1000)).toThrow(/lower/);
    expect(() => cleanTiers([{ minQty: 5, pricePaise: 800 }, { minQty: 5, pricePaise: 700 }], 1000)).toThrow(/Two tiers/);
  });
  it('picks the tier for a quantity and the next one up', () => {
    const tiers = [{ minQty: 5, pricePaise: 900 }, { minQty: 10, pricePaise: 800 }];
    expect(tierPrice(1000, tiers, 4).pricePaise).toBe(1000);
    expect(tierPrice(1000, tiers, 5).pricePaise).toBe(900);
    expect(tierPrice(1000, tiers, 50).pricePaise).toBe(800);
    expect(nextTier(tiers, 3)).toEqual({ minQty: 5, pricePaise: 900 });
    expect(nextTier(tiers, 10)).toBeNull();
  });
  it('applies a bundle only when every product is there, best bundle first, one bundle per line', () => {
    const b1 = { id: 'b1', name: 'Starter', discountPct: 10, items: [{ packageId: 'a', qty: 1 }, { packageId: 'b', qty: 1 }] };
    const b2 = { id: 'b2', name: 'Pro', discountPct: 20, items: [{ packageId: 'a', qty: 1 }, { packageId: 'c', qty: 2 }] };
    const lines = [{ packageId: 'a', qty: 1 }, { packageId: 'b', qty: 1 }, { packageId: 'c', qty: 2 }];
    const r = applyBundles(lines, [b1, b2]);
    expect(r.applied.map((x) => x.bundle.id)).toEqual(['b2']);
    expect(r.used.get(0)?.id).toBe('b2');
    expect(r.used.has(1)).toBe(false);
    const near = applyBundles([{ packageId: 'a', qty: 1 }, { packageId: 'c', qty: 1 }], [b2]);
    expect(near.applied).toEqual([]);
    expect(near.nearly[0].missing).toEqual([{ packageId: 'c', qty: 1 }]);
  });
  it('prices lines by tier then bundle; custom lines untouched', () => {
    const lines = [
      { packageId: 'a', qty: 10, listPricePaise: 1000, tiers: [{ minQty: 10, pricePaise: 800 }] },
      { packageId: 'b', qty: 1, listPricePaise: 5000 },
      { packageId: null, qty: 1, listPricePaise: 300 },
    ];
    const p = priceByRules(lines, [{ id: 'x', name: 'Combo', discountPct: 10, items: [{ packageId: 'a', qty: 1 }, { packageId: 'b', qty: 1 }] }]);
    expect(p.map((x) => x.rulePricePaise)).toEqual([720, 4500, 300]);
    expect(p[0].note).toBe('10+ price, Combo (−10%)');
    expect(p[2].note).toBeNull();
  });
  it('works out limits and the salesperson\'s own discount', () => {
    expect(discountLimit([], 10)).toBe(10);
    expect(discountLimit([null, 5], 10)).toBe(10);
    expect(discountLimit([5, 25], 10)).toBe(25);
    expect(approvalLimit([])).toBe(0);
    expect(approvalLimit([15, null])).toBe(100);
    expect(approvalLimit([15, 30])).toBe(30);
    expect(ownDiscountPct([{ packageId: 'a', qty: 2, rulePricePaise: 1000, pricePaise: 900 }, { packageId: null, qty: 1, rulePricePaise: 0, pricePaise: 0 }])).toBeCloseTo(10);
    expect(ownDiscountPct([{ packageId: 'a', qty: 1, rulePricePaise: 1000, pricePaise: 1200 }])).toBe(0);
  });
});
