import { describe, expect, it } from 'vitest';
import { isPlayerRequest, markSpot, watermarkText } from './video-protection';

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
  expect(['video', 'audio', undefined].every(isPlayerRequest)).toBe(true);
  expect(['document', 'iframe', 'empty', ''].some(isPlayerRequest)).toBe(false);
});
