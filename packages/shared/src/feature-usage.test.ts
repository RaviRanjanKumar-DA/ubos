import { describe, expect, it } from 'vitest';
import { USES } from './feature-usage';
import { MODULE_FEATURES } from './licence-modules';

describe('what the owner sees under Usage & space', () => {
  it('has a line for every module and service that is sold (new service? add its line in feature-usage.ts)', () => {
    const counted = new Set(USES.flatMap((u) => u.services));
    expect([...MODULE_FEATURES].filter((f) => !counted.has(f))).toEqual([]);
    expect([...counted].filter((f) => !MODULE_FEATURES.has(f))).toEqual([]);
  });
  it('names every line once', () => {
    expect(new Set(USES.map((u) => u.key)).size).toBe(USES.length);
    expect(new Set(USES.map((u) => u.label)).size).toBe(USES.length);
  });
});
