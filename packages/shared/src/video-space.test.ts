import { describe, expect, it } from 'vitest';
import { fits, GB, limitGb, sizeText, usedPct } from './video-space';

describe('room for class videos', () => {
  it('uses the own limit, then the standard one; 0 means no limit', () => {
    expect(limitGb(20, 5)).toBe(20);
    expect(limitGb(null, 5)).toBe(5);
    expect(limitGb(0, 5)).toBeNull();
    expect(limitGb(null, null)).toBeNull();
  });
  it('lets the last byte in and nothing after it', () => {
    expect(fits(4 * GB, GB, 5)).toBe(true);
    expect(fits(4 * GB, GB + 1, 5)).toBe(false);
    expect(fits(400 * GB, GB, null)).toBe(true);
  });
  it('shows shares and sizes', () => {
    expect(usedPct(4.5 * GB, 5)).toBe(90);
    expect(usedPct(GB, null)).toBeNull();
    expect([0, 10, 512 * 1024 * 1024, 3.44 * GB, 250.4 * GB].map(sizeText)).toEqual(['0 MB', '1 MB', '512 MB', '3.4 GB', '250 GB']);
  });
});
