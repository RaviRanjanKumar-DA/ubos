import { describe, expect, it } from 'vitest';
import { isZoomHost, meetingIdText, nearestEvent, recordingParts, recordingTitle, retryAt, zoomMeetingId } from './class-recordings';

describe('class recordings (8.16)', () => {
  it('reads the meeting number from a link or typed text', () => {
    expect(zoomMeetingId('https://us02web.zoom.us/j/12345678901?pwd=abc')).toBe('12345678901');
    expect(zoomMeetingId('https://zoom.us/w/987654321')).toBe('987654321');
    expect(zoomMeetingId('https://app.zoom.us/wc/join/987654321')).toBe('987654321');
    expect(zoomMeetingId('123 4567 8901')).toBe('12345678901');
    expect(zoomMeetingId('https://zoom.us/my/ravie')).toBeNull();
    expect(zoomMeetingId('https://zoom.us.evil.com/j/123456789')).toBeNull();
    expect(zoomMeetingId('https://meet.google.com/abc-defg-hij')).toBeNull();
    expect(zoomMeetingId(null)).toBeNull();
    expect(meetingIdText('12345678901')).toBe('123 4567 8901');
  });
  it('knows Zoom addresses', () => {
    expect(isZoomHost('ssrweb.zoom.us')).toBe(true);
    expect(isZoomHost('zoom.com')).toBe(true);
    expect(isZoomHost('evilzoom.us')).toBe(false);
  });
  it('takes the best video of each stretch and leaves sound, chat and unfinished files', () => {
    const at = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 24, h, m)).toISOString();
    const f = (o: object) => ({ file_type: 'MP4', status: 'completed', download_url: 'https://zoom.us/rec/download/x', recording_start: at(5), recording_end: at(6), ...o });
    const parts = recordingParts('U==', [
      f({ recording_type: 'gallery_view', download_url: 'https://zoom.us/g' }), f({ recording_type: 'shared_screen_with_speaker_view(CC)', download_url: 'https://zoom.us/best', file_size: 900 }),
      f({ file_type: 'M4A', recording_type: 'audio_only' }), f({ recording_start: at(7), recording_end: at(7, 30), recording_type: 'active_speaker', download_url: 'https://zoom.us/two' }),
      f({ recording_start: at(9), status: 'processing' }), f({ recording_start: at(10), download_url: undefined }),
    ]);
    expect(parts.map((p) => [p.url, p.durationSec, p.bytes])).toEqual([['https://zoom.us/best', 3600, 900], ['https://zoom.us/two', 1800, 0]]);
    expect(parts[0].externalId).not.toBe(parts[1].externalId);
    expect(recordingParts('U', undefined)).toEqual([]);
  });
  it('matches the nearest event within twelve hours', () => {
    const d = (h: number) => ({ id: h, startsAt: new Date(Date.UTC(2026, 11, 24, h)) });
    expect(nearestEvent([d(0), d(9), d(23)], new Date(Date.UTC(2026, 11, 24, 10)))?.id).toBe(9);
    expect(nearestEvent([d(0)], new Date(Date.UTC(2026, 11, 26)))).toBeNull();
  });
  it('writes a title that fits, with the day in India', () => {
    expect(recordingTitle('Lo Shu grid', new Date('2026-12-23T20:00:00Z'))).toBe('Lo Shu grid · 24 Dec 2026');
    expect(recordingTitle('x'.repeat(300), new Date('2026-12-24T05:00:00Z'), 2, 2)).toHaveLength(160);
    expect(recordingTitle(' ', new Date('2026-12-24T05:00:00Z'), 2, 2)).toBe('Live class · 24 Dec 2026 · Part 2');
  });
  it('tries again five times, then stops', () => {
    const now = new Date(0);
    expect(retryAt(1, now)?.getTime()).toBe(300_000);
    expect(retryAt(5, now)?.getTime()).toBe(86_400_000);
    expect(retryAt(6, now)).toBeNull();
  });
});
