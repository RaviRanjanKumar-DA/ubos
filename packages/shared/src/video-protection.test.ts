import { describe, expect, it } from 'vitest';
import { isPlayerRequest, markSpot, watermarkText, loadPace, nextPiece, type LoadBudget } from './video-protection';

describe('watermarkText', () => {
  it('names the student without the full number or email', () => {
    expect(watermarkText({ name: ' Riya Shah ', code: 'C-0012', mobile: '+919812345678', email: 'riya@example.com' })).toBe('Riya Shah · ••5678 · C-0012');
    expect(watermarkText({ name: 'Riya', code: 'C-0012', mobile: null, email: 'riya@example.com' })).toBe('Riya · ri••@example.com · C-0012');
    expect(watermarkText({ name: 'Riya', code: 'C-0012' })).toBe('Riya · C-0012');
  });
  it('keeps a very long name short', () => expect(watermarkText({ name: 'x'.repeat(200), code: 'C-1' })).toHaveLength(46));
});

describe('markSpot', () => {
  const spots = Array.from({ length: 60 }, (_, i) => markSpot(i));
  it('stays inside the picture and above the buttons', () => expect(spots.every((s) => s.x >= 0 && s.x <= 100 && s.y >= 6 && s.y <= 80)).toBe(true));
  it('visits the left, the middle and the right, and always moves', () => {
    for (const [a, b] of [[0, 33], [34, 66], [67, 100]]) expect(spots.filter((s) => s.x >= a && s.x <= b).length).toBeGreaterThan(10);
    expect(spots.slice(1).every((s, i) => Math.abs(s.x - spots[i].x) + Math.abs(s.y - spots[i].y) > 10)).toBe(true);
  });
});

it('only a player may ask for the video', () => {
  expect(['video', 'audio', undefined].every((d) => isPlayerRequest(d))).toBe(true);
  expect(['document', 'iframe', 'empty', ''].some((d) => isPlayerRequest(d))).toBe(false);
});

describe('loading speed', () => {
  const HOUR = 3600, MB = 1024 * 1024, bytes = 450 * MB, pace = loadPace(bytes, HOUR);
  /** Seconds until `want` bytes are loaded by somebody who asks again at once. */
  const loadAll = (want: number, p = pace) => {
    let b: LoadBudget | undefined, now = 0, got = 0;
    while (got < want) { const n = nextPiece(b, want - got, now, p); b = n.budget; now += n.waitMs; got += n.bytes; }
    return now / 1000;
  };
  it('starts at once', () => expect(nextPiece(undefined, 4 * MB, 0, pace)).toMatchObject({ bytes: 4 * MB, waitMs: 0 }));
  it('keeps up with double speed', () => expect(loadAll((bytes / HOUR) * 2 * 1200)).toBeLessThan(1200));
  it('makes copying a one-hour class take about a third of an hour', () => expect(loadAll(bytes)).toBeGreaterThan(HOUR / 4));
  it('makes small pieces wait only a moment', () => { const n = nextPiece({ left: 0, at: 0 }, 4 * MB, 0, pace); expect(n.bytes).toBe(256 * 1024); expect(n.waitMs).toBeLessThan(1100); });
  it('gives a heavy video its own speed', () => expect(loadPace(2000 * MB, 1200).perSecond).toBeCloseTo(5 * MB));
  it('copes without a known length', () => expect(loadAll(20 * MB, loadPace(20 * MB, null))).toBeLessThan(2));
});

describe('isPlayerRequest', () => {
  it('lets a browser that always says what it wants no longer stay silent', () => {
    expect(isPlayerRequest(undefined)).toBe(true);
    expect(isPlayerRequest(undefined, true)).toBe(false);
    expect(isPlayerRequest('video', true)).toBe(true);
  });
});
