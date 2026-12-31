/** WhatsApp CRM (8.42, 8.43): chat links, automatic replies, files in the chat and the report. */
import { businessMinutesBetween, cleanWeekHours, type WeekHours } from './business-hours';

/** Whether the business is open at this minute. Without set hours it always is. */
export function isOpenNow(hours: unknown, at = new Date(), holidays: Set<string> = new Set()) {
  let h: WeekHours;
  try { h = cleanWeekHours(hours); } catch { return true; }
  return businessMinutesBetween(at, new Date(at.getTime() + 60_000), h, holidays) > 0;
}

// ── Chat links ──
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const newLinkCode = (random: (max: number) => number = (n) => Math.floor(Math.random() * n)) => Array.from({ length: 5 }, () => LETTERS[random(LETTERS.length)]).join('');
/** The words typed for the customer, with the code that tells us which link they used. */
export const linkText = (text: string, code: string) => `${text.trim()} [${code}]`;
export const chatLink = (phone: string, text: string, code: string) => `https://wa.me/${phone.replace(/\D/g, '')}?text=${encodeURIComponent(linkText(text, code))}`;
export const linkCode = (message: string | null | undefined) => /\[([A-HJ-NP-Z2-9]{5})\]\s*$/.exec(message ?? '')?.[1] ?? null;

// ── Files ──
export type WaFileKind = 'image' | 'video' | 'audio' | 'document' | 'sticker';
/** What WhatsApp takes from a business, by kind. Our own limit for all is 16 MB. */
export const WA_FILES: Record<Exclude<WaFileKind, 'sticker'>, { types: string[]; maxMb: number }> = {
  image: { types: ['image/jpeg', 'image/png'], maxMb: 5 }, video: { types: ['video/mp4', 'video/3gpp'], maxMb: 16 }, audio: { types: ['audio/aac', 'audio/amr', 'audio/mpeg', 'audio/mp4', 'audio/ogg'], maxMb: 16 },
  document: { types: ['application/pdf', 'text/plain', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'], maxMb: 16 },
};
const BY_END: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', mp4: 'video/mp4', '3gp': 'video/3gpp', aac: 'audio/aac', amr: 'audio/amr', mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg', opus: 'audio/ogg', pdf: 'application/pdf', txt: 'text/plain', doc: 'application/msword', docx: WA_FILES.document.types[3], xls: 'application/vnd.ms-excel', xlsx: WA_FILES.document.types[5], ppt: 'application/vnd.ms-powerpoint', pptx: WA_FILES.document.types[7] };
/** The kind and type of a file to send, by its name. Null when WhatsApp would not take it. */
export function waFile(name: string): { kind: Exclude<WaFileKind, 'sticker'>; type: string; maxMb: number } | null {
  const type = BY_END[name.split('.').pop()?.toLowerCase() ?? ''];
  const kind = (Object.keys(WA_FILES) as (keyof typeof WA_FILES)[]).find((k) => type && WA_FILES[k].types.includes(type));
  return kind ? { kind, type, maxMb: WA_FILES[kind].maxMb } : null;
}
const has = (b: Uint8Array, at: number, ...v: number[]) => v.every((x, i) => b[at + i] === x);
/** Whether the first bytes fit the type, so a renamed program cannot be sent as a photo. */
export function fitsType(b: Uint8Array, type: string) {
  switch (type) {
    case 'image/jpeg': return has(b, 0, 0xff, 0xd8, 0xff);
    case 'image/png': return has(b, 0, 0x89, 0x50, 0x4e, 0x47);
    case 'application/pdf': return has(b, 0, 0x25, 0x50, 0x44, 0x46);
    case 'video/mp4': case 'video/3gpp': case 'audio/mp4': return has(b, 4, 0x66, 0x74, 0x79, 0x70);
    case 'audio/ogg': return has(b, 0, 0x4f, 0x67, 0x67, 0x53);
    case 'audio/amr': return has(b, 0, 0x23, 0x21, 0x41, 0x4d, 0x52);
    case 'audio/aac': return b[0] === 0xff && (b[1] & 0xf0) === 0xf0;
    case 'audio/mpeg': return has(b, 0, 0x49, 0x44, 0x33) || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0);
    case 'text/plain': return !b.subarray(0, 512).includes(0);
    case 'application/msword': case 'application/vnd.ms-excel': case 'application/vnd.ms-powerpoint': return has(b, 0, 0xd0, 0xcf, 0x11, 0xe0);
    default: return type.startsWith('application/vnd.openxmlformats') && has(b, 0, 0x50, 0x4b, 0x03, 0x04);
  }
}

// ── The number ──
export const WA_QUALITY = { GREEN: 'Good', YELLOW: 'Medium', RED: 'Low', UNKNOWN: 'Not known yet' } as const;
const TIERS: Record<string, number | null> = { TIER_50: 50, TIER_250: 250, TIER_1K: 1000, TIER_2K: 2000, TIER_10K: 10_000, TIER_100K: 100_000, TIER_UNLIMITED: null };
/** People a number may write to first in 24 hours: a number, null = no limit, undefined = Meta did not say. */
export const waTier = (t: unknown) => TIERS[String(t ?? '').toUpperCase()];

// ── Answer times ──
export function middle(values: number[]) { if (!values.length) return null; const s = [...values].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2); }
export function waitText(sec: number) { return sec < 60 ? 'under a minute' : sec < 3600 ? `${Math.round(sec / 60)} min` : sec < 86_400 ? `${Math.floor(sec / 3600)} h ${Math.round((sec % 3600) / 60)} min` : `${Math.round(sec / 86_400)} days`; }
