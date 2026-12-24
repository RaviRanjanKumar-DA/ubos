// Slice 8.17: making class videos hard to copy. The student's name moves over the video, and one account can be held to one screen.

export interface VideoProtection { watermark: boolean; oneScreen: boolean; ownOnly: boolean }
/** What a business line has until somebody changes it. */
export const VIDEO_PROTECTION: VideoProtection = { watermark: true, oneScreen: false, ownOnly: false };

/** The text over the video: enough to find who recorded the screen, without the full number or email on a shared screen. */
export function watermarkText(c: { name: string; code: string; mobile?: string | null; email?: string | null }): string {
  const digits = (c.mobile ?? '').replace(/\D/g, '');
  const contact = digits.length >= 8 ? `••${digits.slice(-4)}` : c.email ? c.email.replace(/^(.{2}).*(@.*)$/, '$1••$2') : null;
  return [c.name.trim().slice(0, 40), contact, c.code].filter(Boolean).join(' · ');
}

/** Where the text is at its n-th move, in percent of the free room. It wanders, so no single crop or blur hides it. */
export function markSpot(n: number): { x: number; y: number } {
  const part = (step: number, from: number) => (((n * step + from) % 1) + 1) % 1;
  return { x: Math.round(part(0.6180339887, 0.08) * 100), y: Math.round(6 + part(0.7548776662, 0.1) * 74) }; // above the player's own buttons
}
/** Seconds between two moves. */
export const MARK_SECONDS = 7;

/** What the browser says it wants the address for. A player says "video"; a download or a new tab says something else. */
export const isPlayerRequest = (dest: string | undefined, mustSay = false) => (dest === undefined ? !mustSay : dest === 'video' || dest === 'audio');

const PIECE = 4 * 1024 * 1024, SMALL_PIECE = 256 * 1024;
/** What one viewer may still load at once, and when that was worked out. */
export interface LoadBudget { left: number; at: number }

/** A viewer gets a start of 45 seconds and then three times the speed of watching: enough for double speed and jumping, far too slow for copying a course. */
export function loadPace(bytes: number, seconds: number | null) {
  const watching = seconds && seconds > 0 ? bytes / seconds : 700_000;
  return { perSecond: Math.max(watching * 3, 250_000), burst: Math.max(watching * 45, 8 * 1024 * 1024) };
}

/** The next piece for a viewer: how much of `want` they get and how long it waits. Pieces get smaller before they get slower, so playing does not stop. */
export function nextPiece(b: LoadBudget | undefined, want: number, now: number, pace: { perSecond: number; burst: number }) {
  const left = b ? Math.min(pace.burst, b.left + ((now - b.at) / 1000) * pace.perSecond) : pace.burst;
  const bytes = Math.min(want, PIECE, Math.max(SMALL_PIECE, Math.floor(left)));
  return { bytes, waitMs: bytes > left ? Math.ceil(((bytes - left) / pace.perSecond) * 1000) : 0, budget: { left: left - bytes, at: now } };
}
