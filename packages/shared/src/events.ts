// Slice 5.11: workshops and events (registration, tickets, check-in, reminders) and class videos for courses.

export const EVENT_KINDS = { workshop: 'Workshop', webinar: 'Webinar', class: 'Class', seminar: 'Seminar', meetup: 'Meetup', other: 'Other' } as const;
export type EventKind = keyof typeof EVENT_KINDS;
export const EVENT_MODES = { online: 'Online', in_person: 'In person' } as const;
export type EventMode = keyof typeof EVENT_MODES;
export const EVENT_STATUSES = { draft: 'Draft', published: 'Open for registration', completed: 'Completed', cancelled: 'Cancelled' } as const;
export type EventStatus = keyof typeof EVENT_STATUSES;

export const VIDEO_SOURCES = { upload: 'Uploaded file', youtube: 'YouTube', vimeo: 'Vimeo', drive: 'Google Drive', zoom: 'Zoom recording', link: 'Other link' } as const;
export type VideoSource = keyof typeof VIDEO_SOURCES;
export const MAX_VIDEO_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB
/** An unpaid registration holds its seat this long (the payment link expires with it). */
export const PAYMENT_HOLD_MIN = 120;

export type RegistrationState = 'draft' | 'open' | 'full' | 'closed' | 'ended' | 'cancelled';

/** Whether a visitor can register now. `taken` counts confirmed seats plus unpaid ones still on hold. */
export function registrationState(e: { status: string; startsAt: Date; endsAt: Date | null; closesAt: Date | null; capacity: number | null }, taken: number, now = new Date()): RegistrationState {
  if (e.status === 'cancelled') return 'cancelled';
  if (e.status === 'draft') return 'draft';
  if (e.status === 'completed' || (e.endsAt ?? e.startsAt) <= now) return 'ended';
  if ((e.closesAt && e.closesAt <= now) || e.startsAt <= now) return 'closed';
  if (e.capacity !== null && taken >= e.capacity) return 'full';
  return 'open';
}

export const REGISTRATION_MESSAGES: Record<Exclude<RegistrationState, 'open'>, string> = {
  draft: 'Registration has not opened yet',
  full: 'All seats are taken',
  closed: 'Registration is closed',
  ended: 'This event is over',
  cancelled: 'This event was cancelled',
};

/**
 * Reminder stage an attendee should be at: 1 a day before, 2 an hour before, 3 once it has started (nothing more to
 * send). A stage is sent once, and a later stage replaces a missed earlier one.
 */
export function eventReminderStage(startsAt: Date, now = new Date()): 0 | 1 | 2 | 3 {
  const left = startsAt.getTime() - now.getTime();
  if (left <= 0) return 3;
  if (left <= 3_600_000) return 2;
  if (left <= 86_400_000) return 1;
  return 0;
}

/**
 * How a class video is played: an embedded player for YouTube, Vimeo and Google Drive, our own player for uploads,
 * and a link that opens in a new tab for Zoom and anything else. Returns null when the address is not usable.
 */
export function videoPlayer(source: string, url: string | null): { kind: 'iframe' | 'link'; src: string } | null {
  if (source === 'upload') return null;
  let u: URL;
  try { u = new URL(url ?? ''); } catch { return null; }
  if (u.protocol !== 'https:') return null;
  const host = u.hostname.replace(/^www\.|^m\./, '');
  if (source === 'youtube') {
    let id = '';
    if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
    else if (host === 'youtube.com' || host === 'youtube-nocookie.com') id = u.searchParams.get('v') ?? u.pathname.match(/^\/(?:embed|shorts|live)\/([^/?]+)/)?.[1] ?? '';
    return /^[A-Za-z0-9_-]{6,20}$/.test(id) ? { kind: 'iframe', src: `https://www.youtube-nocookie.com/embed/${id}?rel=0` } : null;
  }
  if (source === 'vimeo') {
    const id = host.endsWith('vimeo.com') ? u.pathname.match(/(\d{5,12})/)?.[1] : undefined;
    return id ? { kind: 'iframe', src: `https://player.vimeo.com/video/${id}` } : null;
  }
  if (source === 'drive') {
    const id = host === 'drive.google.com' ? (u.pathname.match(/\/file\/d\/([A-Za-z0-9_-]{10,})/)?.[1] ?? u.searchParams.get('id')) : null;
    return id && /^[A-Za-z0-9_-]{10,}$/.test(id) ? { kind: 'iframe', src: `https://drive.google.com/file/d/${id}/preview` } : null;
  }
  if (source === 'zoom' && !host.endsWith('zoom.us')) return null;
  return { kind: 'link', src: u.toString() };
}

export interface WatchState { secondsWatched: number; percent: number; completed: boolean }

/**
 * Adds one progress report from the player: at most 2 minutes of watching per report (reports come every ~30 s),
 * the furthest point reached, and done at 90%.
 */
export function addWatch(prev: WatchState, report: { watchedSeconds: number; position: number; duration: number }): WatchState {
  const add = Math.max(0, Math.min(120, Math.round(report.watchedSeconds)));
  const at = report.duration > 0 ? Math.min(100, Math.round((Math.max(0, report.position) / report.duration) * 100)) : 0;
  const percent = Math.max(prev.percent, at);
  return { secondsWatched: prev.secondsWatched + add, percent, completed: prev.completed || percent >= 90 };
}
