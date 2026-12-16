import { describe, expect, it } from 'vitest';
import { checkWeights, cleanClick, confidence, heatCells, landingVariant, normalCdf, pickWinner, scrollReach, shuffled, splitAudience } from './abtest';

const seeded = (s = 42) => () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };

describe('A/B split', () => {
  it('shuffles without losing anyone', () => {
    const rows = Array.from({ length: 50 }, (_, i) => i);
    const out = shuffled(rows, seeded());
    expect(out.slice().sort((a, b) => a - b)).toEqual(rows);
    expect(out).not.toEqual(rows);
  });
  it('puts testPct % in the test, evenly over versions, and holds the rest', () => {
    const rows = Array.from({ length: 1000 }, (_, i) => i);
    const { test, hold } = splitAudience(rows, ['A', 'B'], 20, seeded());
    expect(test.length).toBe(200);
    expect(hold.length).toBe(800);
    expect(test.filter((t) => t.key === 'A').length).toBe(100);
    expect(new Set([...test.map((t) => t.row), ...hold]).size).toBe(1000);
  });
  it('gives every version at least one person and 100 % means no hold-out', () => {
    const { test, hold } = splitAudience([1, 2, 3, 4, 5], ['A', 'B', 'C'], 10, seeded());
    expect(new Set(test.map((t) => t.key)).size).toBe(3);
    expect(hold.length).toBe(2);
    expect(splitAudience([1, 2, 3], ['A', 'B'], 100, seeded()).hold).toEqual([]);
    expect(() => splitAudience([1], ['A'], 50, seeded())).toThrow();
  });
});

describe('statistics', () => {
  it('normal cdf', () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 6);
    expect(normalCdf(1.96)).toBeCloseTo(0.975, 3);
    expect(normalCdf(-1.96)).toBeCloseTo(0.025, 3);
  });
  it('confidence of a difference', () => {
    expect(confidence({ n: 1000, x: 200 }, { n: 1000, x: 250 })).toBeGreaterThan(99);
    expect(confidence({ n: 20, x: 4 }, { n: 20, x: 5 })).toBeLessThan(50);
    expect(confidence({ n: 0, x: 0 }, { n: 10, x: 1 })).toBe(0);
    expect(confidence({ n: 10, x: 0 }, { n: 10, x: 0 })).toBe(0);
  });
  it('winner is the highest rate; a tie keeps the earlier version', () => {
    const w = pickWinner([{ key: 'B', n: 100, x: 30 }, { key: 'A', n: 100, x: 20 }]);
    expect(w.winner).toBe('B');
    expect(w.results.map((r) => r.key)).toEqual(['A', 'B']);
    expect(w.results[1].rate).toBe(30);
    expect(pickWinner([{ key: 'A', n: 10, x: 1 }, { key: 'B', n: 10, x: 1 }]).winner).toBe('A');
    expect(pickWinner([]).winner).toBeNull();
  });
});

describe('landing versions', () => {
  it('same visitor always sees the same version and weights are respected', () => {
    const w = [{ key: 'A', weight: 50 }, { key: 'B', weight: 50 }];
    expect(landingVariant(w, 'visitor-1', Math.random)).toBe(landingVariant(w, 'visitor-1', Math.random));
    const n = Array.from({ length: 4000 }, (_, i) => landingVariant([{ key: 'A', weight: 25 }, { key: 'B', weight: 75 }], `v${i}`, Math.random)).filter((k) => k === 'B').length;
    expect(n).toBeGreaterThan(2800);
    expect(n).toBeLessThan(3200);
    expect(landingVariant([{ key: 'A', weight: 0 }, { key: 'B', weight: 100 }], null, Math.random)).toBe('B');
    expect(landingVariant([], null, Math.random)).toBe('A');
  });
  it('checks weights', () => {
    expect(checkWeights([{ key: 'A', weight: 50 }, { key: 'B', weight: 50 }])).toBeNull();
    expect(checkWeights([{ key: 'A', weight: 100 }])).toMatch(/second/);
    expect(checkWeights([{ key: 'A', weight: 60 }, { key: 'B', weight: 50 }])).toMatch(/100/);
    expect(checkWeights([{ key: 'A', weight: 100 }, { key: 'B', weight: 0 }])).toMatch(/two/);
    expect(checkWeights([{ key: 'A', weight: 50.5 }, { key: 'B', weight: 49.5 }])).toMatch(/whole/);
  });
});

describe('heatmaps', () => {
  it('cleans clicks', () => {
    expect(cleanClick({ block: 1, rx: 500.4, ry: 10 }, 3)).toEqual({ block: 1, rx: 500, ry: 10 });
    expect(cleanClick({ block: 3, rx: 1, ry: 1 }, 3)).toBeNull();
    expect(cleanClick({ block: 0, rx: -1, ry: 1 }, 3)).toBeNull();
    expect(cleanClick({ block: 0, rx: '1e9', ry: 1 }, 3)).toBeNull();
    expect(cleanClick({ block: '0', rx: 'x', ry: 1 }, 3)).toBeNull();
  });
  it('bins clicks relative to the hottest cell', () => {
    const cells = heatCells([{ block: 0, rx: 10, ry: 10 }, { block: 0, rx: 20, ry: 20 }, { block: 1, rx: 999, ry: 999 }], 20, 10);
    expect(cells.get(0)).toEqual([{ col: 0, row: 0, count: 2, heat: 1 }]);
    expect(cells.get(1)).toEqual([{ col: 19, row: 9, count: 1, heat: 0.5 }]);
  });
  it('scroll reach', () => {
    expect(scrollReach([2, 3, 5], 3)).toEqual([100, 80, 50]);
    expect(scrollReach([], 2)).toEqual([0, 0]);
  });
});
