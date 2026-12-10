// Team chat and video meetings (slice 5.15): small rules shared by the API and the web app.

export const CHAT_MAX_BODY = 4000;
export const CHAT_MAX_FILE_BYTES = 10 * 1024 * 1024;
const FILE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'application/pdf', 'text/plain', 'text/csv',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'application/msword', 'application/vnd.ms-excel', 'audio/webm', 'audio/ogg', 'audio/mpeg', 'audio/mp4', 'video/mp4'];

/** Files people may share in chat: pictures, PDFs, office files, short audio and video. */
export function chatFileAllowed(mime: string, bytes: number): string | null {
  const m = mime.split(';')[0].trim().toLowerCase();
  if (!FILE_TYPES.includes(m)) return 'This kind of file cannot be shared in chat (pictures, PDF, Word, Excel, PowerPoint, text, audio and MP4 only)';
  if (bytes <= 0) return 'The file is empty';
  if (bytes > CHAT_MAX_FILE_BYTES) return 'Files up to 10 MB can be shared in chat';
  return null;
}

/** A safe file name for the download header. */
export function cleanFileName(name: string): string {
  const s = name.normalize('NFKD').replace(/[^\w.\- ()]+/g, '_').replace(/_+/g, '_').trim().slice(0, 120);
  return s || 'file';
}

/** The same key for a direct-message pair whoever starts it. */
export const dmKey = (a: string, b: string) => [a, b].sort().join(':');

/** Which service a meeting link belongs to; only https links are accepted. */
export function meetingProvider(url: string): 'jitsi' | 'google_meet' | 'zoom' | 'teams' | 'other' | null {
  let u: URL;
  try { u = new URL(url.trim()); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password) return null;
  const h = u.hostname.toLowerCase();
  if (h === 'meet.google.com') return 'google_meet';
  if (h === 'zoom.us' || h.endsWith('.zoom.us')) return 'zoom';
  if (h === 'teams.microsoft.com' || h === 'teams.live.com') return 'teams';
  if (h === 'meet.jit.si' || h.endsWith('.jitsi.net') || h.startsWith('jitsi.') || h.startsWith('meet.')) return 'jitsi';
  return 'other';
}

/** A Jitsi room nobody can guess: organization code plus random letters (the caller supplies the randomness). */
export function jitsiRoomUrl(base: string, orgSlug: string, random: string): string {
  const org = orgSlug.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 20) || 'ubos';
  const r = random.replace(/[^A-Za-z0-9]/g, '').slice(0, 16);
  return `${base.replace(/\/+$/, '')}/${org}-${r}`;
}

/** People mentioned as @Name in a message, matched to the given people by their full name (longest names first). */
export function findMentions(body: string, people: { id: string; name: string }[]): string[] {
  const found = new Set<string>();
  let lower = body.toLowerCase();
  for (const p of [...people].sort((a, b) => b.name.length - a.name.length)) {
    const at = `@${p.name.toLowerCase()}`;
    let i = lower.indexOf(at);
    while (i >= 0) {
      const next = lower[i + at.length];
      if (next === undefined || !/[\p{L}\p{N}]/u.test(next)) {
        found.add(p.id);
        lower = lower.slice(0, i) + ' '.repeat(at.length) + lower.slice(i + at.length); // a longer name is not also a shorter one
      }
      i = lower.indexOf(at, i + 1);
    }
  }
  return [...found];
}
