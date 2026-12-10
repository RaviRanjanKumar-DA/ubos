import { describe, expect, it } from 'vitest';
import { addWatch, eventReminderStage, registrationState, videoPlayer } from './events';

const now = new Date('2026-12-01T10:00:00Z');
const h = (n: number) => new Date(now.getTime() + n * 3_600_000);

describe('registrationState', () => {
  const ev = { status: 'published', startsAt: h(48), endsAt: h(50), closesAt: null, capacity: 10 };
  it('is open with seats left, full at capacity', () => {
    expect(registrationState(ev, 9, now)).toBe('open');
    expect(registrationState(ev, 10, now)).toBe('full');
    expect(registrationState({ ...ev, capacity: null }, 999, now)).toBe('open');
  });
  it('closes at the closing time or the start, ends after the end', () => {
    expect(registrationState({ ...ev, closesAt: h(-1) }, 0, now)).toBe('closed');
    expect(registrationState({ ...ev, startsAt: h(-1), endsAt: h(1) }, 0, now)).toBe('closed');
    expect(registrationState({ ...ev, startsAt: h(-3), endsAt: h(-1) }, 0, now)).toBe('ended');
    expect(registrationState({ ...ev, status: 'draft' }, 0, now)).toBe('draft');
    expect(registrationState({ ...ev, status: 'cancelled' }, 0, now)).toBe('cancelled');
  });
});

describe('eventReminderStage', () => {
  it('a day before, an hour before, then nothing', () => {
    expect(eventReminderStage(h(30), now)).toBe(0);
    expect(eventReminderStage(h(23), now)).toBe(1);
    expect(eventReminderStage(h(0.5), now)).toBe(2);
    expect(eventReminderStage(h(-0.1), now)).toBe(3);
  });
});

describe('videoPlayer', () => {
  it('embeds YouTube, Vimeo and Drive; links Zoom; refuses bad addresses', () => {
    expect(videoPlayer('youtube', 'https://youtu.be/dQw4w9WgXcQ')?.src).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0');
    expect(videoPlayer('youtube', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3')?.kind).toBe('iframe');
    expect(videoPlayer('youtube', 'https://evil.com/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(videoPlayer('vimeo', 'https://vimeo.com/123456789')?.src).toBe('https://player.vimeo.com/video/123456789');
    expect(videoPlayer('drive', 'https://drive.google.com/file/d/1AbCdEfGhIjKlMn/view')?.src).toBe('https://drive.google.com/file/d/1AbCdEfGhIjKlMn/preview');
    expect(videoPlayer('zoom', 'https://us02web.zoom.us/rec/share/abc')).toEqual({ kind: 'link', src: 'https://us02web.zoom.us/rec/share/abc' });
    expect(videoPlayer('zoom', 'https://zoom.evil.com/rec')).toBeNull();
    expect(videoPlayer('link', 'http://plain.example.com/v')).toBeNull();
    expect(videoPlayer('link', 'javascript:alert(1)')).toBeNull();
  });
});

describe('addWatch', () => {
  it('caps each report, keeps the furthest point, done at 90%', () => {
    let w = { secondsWatched: 0, percent: 0, completed: false };
    w = addWatch(w, { watchedSeconds: 30, position: 30, duration: 600 });
    expect(w).toEqual({ secondsWatched: 30, percent: 5, completed: false });
    w = addWatch(w, { watchedSeconds: 5000, position: 10, duration: 600 });
    expect(w.secondsWatched).toBe(150);
    expect(w.percent).toBe(5);
    w = addWatch(w, { watchedSeconds: 30, position: 545, duration: 600 });
    expect(w.completed).toBe(true);
  });
});
