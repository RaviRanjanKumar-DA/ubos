import { describe, expect, it } from 'vitest';
import { cleanLineName, lineRoom, lineRoomText } from './business-lines';

describe('business line limits', () => {
  it('counts room on a limited plan', () => {
    expect(lineRoom(3, 2)).toEqual({ used: 2, max: 3, left: 1, full: false });
    expect(lineRoom(3, 3).full).toBe(true);
    expect(lineRoom(3, 5)).toEqual({ used: 5, max: 3, left: 0, full: true });
  });
  it('treats null as unlimited', () => {
    expect(lineRoom(null, 40)).toEqual({ used: 40, max: null, left: null, full: false });
    expect(lineRoom(undefined, 0).full).toBe(false);
  });
  it('writes the limit text', () => {
    expect(lineRoomText(3, 1)).toBe('1 of 3 business lines used');
    expect(lineRoomText(1, 1)).toBe('1 of 1 business line used');
    expect(lineRoomText(null, 1)).toBe('1 business line (unlimited on this plan)');
  });
  it('cleans names', () => {
    expect(cleanLineName('  Course   and  Software ')).toBe('Course and Software');
  });
});
