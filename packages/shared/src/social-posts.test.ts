import { describe, expect, it } from 'vitest';
import { instagramPhoto, jpegSize, linkedInText, calendarDays, postProblem, postText, readPostIdeas, shiftMonth } from './social-posts';

const square = { width: 1080, height: 1080 };
describe('what a network takes', () => {
  it('Instagram needs a photo of the right shape', () => {
    expect(postProblem('instagram', { text: 'Hi', photos: [] })).toBe('photo_needed');
    expect(postProblem('instagram', { text: 'Hi', photos: [square] })).toBeNull();
    expect(instagramPhoto({ width: 1080, height: 1350 })).toBeNull();
    expect(instagramPhoto({ width: 1080, height: 1920 })).toBe('photo_shape');
    expect(instagramPhoto({ width: 200, height: 200 })).toBe('photo_small');
  });
  it('counts letters and hashtags', () => {
    expect(postProblem('instagram', { text: 'a'.repeat(2201), photos: [square] })).toBe('too_long');
    expect(postProblem('linkedin', { text: 'a'.repeat(3000), photos: [] })).toBeNull();
    expect(postProblem('linkedin', { text: 'a'.repeat(3001), photos: [] })).toBe('too_long');
    expect(postProblem('instagram', { text: Array.from({ length: 31 }, (_, i) => `#वास्तु${i}`).join(' '), photos: [square] })).toBe('too_many_tags');
    expect(postProblem('facebook', { text: ' ', photos: [] })).toBe('empty');
  });
  it('puts the link where it works', () => {
    const p = { text: 'New course', photos: [], link: 'https://ubos.in' };
    expect(postText('facebook', p)).toBe('New course');
    expect(postText('facebook', { ...p, photos: [square] })).toBe('New course\n\nhttps://ubos.in');
    expect(postText('linkedin', p)).toBe('New course\n\nhttps://ubos.in');
    expect(postText('linkedin', { ...p, text: 'See https://ubos.in' })).toBe('See https://ubos.in');
  });
  it('escapes signs for LinkedIn but keeps hashtags', () => { expect(linkedInText('50% (off) #sale #वास्तु # 1_a')).toBe('50% \\(off\\) #sale #वास्तु \\# 1\\_a'); });
});
describe('helpers', () => {
  it('reads the size of a JPEG', () => {
    expect(jpegSize(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xc0, 0, 17, 8, 0x04, 0x38, 0x07, 0x80, 3, 1, 1]))).toEqual({ width: 1920, height: 1080 });
    expect(jpegSize(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull();
  });
  it('covers a month with whole weeks', () => {
    const d = calendarDays('2026-12');
    expect([d[0], d.at(-1), d.length % 7]).toEqual(['2026-11-30', '2027-01-03', 0]);
    expect(calendarDays('2027-02')).toHaveLength(28);
    expect([shiftMonth('2026-12', 1), shiftMonth('2026-01', -1)]).toEqual(['2027-01', '2025-12']);
  });
  it('reads ideas and drops nonsense', () => { expect(readPostIdeas({ ideas: [{ text: ' A ', photo: 'x' }, { text: '' }, null] })).toEqual([{ text: 'A', photo: 'x' }]); });
});
