// Slice 8.17: making class videos hard to copy. The student's name moves over the video, and one account can be held to one screen.

export interface VideoProtection { watermark: boolean; oneScreen: boolean }
/** What a business line has until somebody changes it. */
export const VIDEO_PROTECTION: VideoProtection = { watermark: true, oneScreen: false };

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
export const isPlayerRequest = (dest: string | undefined) => dest === undefined || dest === 'video' || dest === 'audio';
