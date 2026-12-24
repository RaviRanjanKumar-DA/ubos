// Slice 8.16: a live class recorded on Zoom goes into its course by itself.

export const RECORDING_STATUSES = {
  unmatched: 'No course chosen', waiting: 'Waiting to be copied', copying: 'Being copied', review: 'Waiting for your check', ready: 'In the course', failed: 'Could not be copied', skipped: 'Left out',
} as const;
export type RecordingStatus = keyof typeof RECORDING_STATUSES;

/** Shorter recordings are a test or a wrong start: they are left out, and can still be added by hand. */
export const MIN_RECORDING_SEC = 120;
/** A recording belongs to the event that starts nearest to it, at most this far away. */
export const EVENT_WINDOW_MS = 12 * 3_600_000;
/** Minutes to wait before each new try to copy a recording. */
export const RECORDING_RETRY_MIN = [5, 30, 120, 360, 1440];

export const isZoomHost = (host: string) => /^([a-z0-9-]+\.)*zoom\.(us|com)$/i.test(host);

/** The meeting number in a Zoom join link or typed as "123 4567 8901". A personal link (/my/name) has none. */
export function zoomMeetingId(text: string | null | undefined): string | null {
  const s = (text ?? '').trim();
  const typed = s.replace(/[\s-]/g, '');
  if (/^\d{9,12}$/.test(typed)) return typed;
  let u: URL;
  try { u = new URL(s); } catch { return null; }
  if (!isZoomHost(u.hostname)) return null;
  return u.pathname.match(/^\/(?:wc\/)?(?:j|w|s|join)\/(\d{9,12})(?:\/|$)/)?.[1] ?? null;
}

/** "123 4567 8901", the way Zoom writes it. */
export const meetingIdText = (id: string) => id.replace(/^(\d{3})(\d{3,4})(\d+)$/, '$1 $2 $3');

export interface ZoomFile { id?: string; file_type?: string; recording_type?: string; status?: string; download_url?: string; file_size?: number; recording_start?: string; recording_end?: string }
export interface RecordingPart { externalId: string; url: string; bytes: number; startedAt: Date; durationSec: number }

/** Best layout first: the shared screen with the teacher, then the screen alone, then only the teacher. */
const LAYOUTS = ['shared_screen_with_speaker_view', 'shared_screen_with_gallery_view', 'shared_screen', 'active_speaker', 'speaker_view', 'gallery_view'];
const rank = (type = '') => { const i = LAYOUTS.indexOf(type.replace(/\(cc\)$/i, '').toLowerCase()); return i < 0 ? LAYOUTS.length : i; };

/**
 * Zoom keeps several files of one class (layouts, sound, chat). One video is taken for each stretch that was recorded:
 * a class that was paused gives a second stretch, so it becomes part 2.
 */
export function recordingParts(uuid: string, files: ZoomFile[] | undefined): RecordingPart[] {
  const best = new Map<string, ZoomFile>();
  for (const f of files ?? []) {
    const at = new Date(f.recording_start ?? '').getTime();
    if (f.file_type !== 'MP4' || (f.status && f.status !== 'completed') || !f.download_url || !at) continue;
    const have = best.get(String(at));
    if (!have || rank(f.recording_type) < rank(have.recording_type)) best.set(String(at), f);
  }
  return [...best.entries()].sort((a, b) => Number(a[0]) - Number(b[0])).map(([at, f]) => ({
    // The stretch, not the file: the same class told twice (webhook, then a search) stays one recording.
    externalId: `${uuid}:${at}`, url: f.download_url!, bytes: Math.max(0, Math.round(f.file_size ?? 0)), startedAt: new Date(Number(at)),
    durationSec: Math.max(0, Math.round((new Date(f.recording_end ?? '').getTime() - Number(at)) / 1000) || 0),
  }));
}

/** The event nearest in time to a recording of its meeting, or null. */
export function nearestEvent<T extends { startsAt: Date }>(events: T[], recordedAt: Date): T | null {
  const gap = (e: T) => Math.abs(e.startsAt.getTime() - recordedAt.getTime());
  return events.filter((e) => gap(e) <= EVENT_WINDOW_MS).sort((a, b) => gap(a) - gap(b))[0] ?? null;
}

/** "Lo Shu grid · 24 Dec 2026", with the part when a class has more than one. */
export function recordingTitle(name: string, at: Date, part = 1, parts = 1) {
  const day = at.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
  const end = ` · ${day}${parts > 1 ? ` · Part ${part}` : ''}`;
  return `${(name.trim() || 'Live class').slice(0, 160 - end.length)}${end}`;
}

/** When to try again after `attempts` failed tries; null when it is enough. */
export const retryAt = (attempts: number, now = new Date()) => (attempts > RECORDING_RETRY_MIN.length ? null : new Date(now.getTime() + RECORDING_RETRY_MIN[attempts - 1] * 60_000));
