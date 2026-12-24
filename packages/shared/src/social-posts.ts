/** Posts for Instagram, Facebook and LinkedIn (8.26): what each network takes, checked while writing and again before sending. */

export type Network = 'facebook' | 'instagram' | 'linkedin';
export type PostState = 'waiting' | 'sending' | 'posted' | 'failed' | 'unsure' | 'todo';
export const NETWORKS: Record<Network, { label: string; text: number; photos: number }> = {
  facebook: { label: 'Facebook', text: 63_206, photos: 10 },
  instagram: { label: 'Instagram', text: 2_200, photos: 10 },
  linkedin: { label: 'LinkedIn', text: 3_000, photos: 20 },
};
export const SOCIAL = { photos: 10, photoBytes: 4 * 1024 * 1024, text: 5_000, lateHours: 12 } as const;

export interface PostPhoto { width: number; height: number }
export type PostProblem = 'empty' | 'photo_needed' | 'too_long' | 'too_many_tags' | 'too_many_photos' | 'photo_shape' | 'photo_small';

/** Instagram takes pictures between 4:5 (tall) and 1.91:1 (wide), at least 320 pixels wide. */
export function instagramPhoto(p: PostPhoto): PostProblem | null {
  if (p.width < 320) return 'photo_small';
  const shape = p.width / p.height;
  return shape < 0.795 || shape > 1.92 ? 'photo_shape' : null;
}

/** The first reason why this network would refuse the post, or null. */
export function postProblem(network: Network, post: { text: string; photos: PostPhoto[]; link?: string | null }): PostProblem | null {
  const n = NETWORKS[network], text = postText(network, post);
  if (!text.trim() && !post.photos.length) return 'empty';
  if (network === 'instagram' && !post.photos.length) return 'photo_needed';
  if ([...text].length > n.text) return 'too_long';
  if (post.photos.length > n.photos) return 'too_many_photos';
  if (network !== 'instagram') return null;
  if ((text.match(/#[\p{L}\p{N}\p{M}_]+/gu) ?? []).length > 30) return 'too_many_tags';
  return post.photos.map(instagramPhoto).find((x) => x) ?? null;
}

/** The words as they are sent. A link belongs to the text, except on Facebook without photos, where it becomes a preview. */
export function postText(network: Network, post: { text: string; photos: PostPhoto[]; link?: string | null }) {
  const link = post.link?.trim();
  if (!link || (network === 'facebook' && !post.photos.length) || post.text.includes(link)) return post.text.trim();
  return `${post.text.trim()}\n\n${link}`.trim();
}

/** LinkedIn reads some signs as commands. They are written with a backslash, except the # of a hashtag. */
export const linkedInText = (s: string) => s.replace(/[\\|{}@[\]()<>*_~]/g, '\\$&').replace(/#(?![\p{L}\p{N}])/gu, '\\#');

/** Width and height of a JPEG, read from its header; null when it is not one. */
export function jpegSize(b: Uint8Array): PostPhoto | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const mark = b[i + 1];
    if (mark === 0xff) { i++; continue; }
    if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) {
      const height = (b[i + 5] << 8) | b[i + 6], width = (b[i + 7] << 8) | b[i + 8];
      return width && height ? { width, height } : null;
    }
    i += 2 + ((b[i + 2] << 8) | b[i + 3]);
  }
  return null;
}

/** Whole weeks, Monday first, that cover a month (`2026-12`): the days as `2026-11-30`. */
export function calendarDays(month: string): string[] {
  const [y, m] = month.split('-').map(Number), first = Date.UTC(y, m - 1, 1), start = first - ((new Date(first).getUTCDay() + 6) % 7) * 86_400_000;
  const last = Date.UTC(y, m, 0), days: string[] = [];
  for (let d = start; d <= last || days.length % 7; d += 86_400_000) days.push(new Date(d).toISOString().slice(0, 10));
  return days;
}
export const shiftMonth = (month: string, by: number) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7); };

// ── Ideas from the AI ──
const words = { type: 'string' } as const;
export const POST_IDEAS_SCHEMA = { type: 'object', additionalProperties: false, required: ['ideas'], properties: { ideas: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['text', 'photo'], properties: { text: words, photo: words } } } } } as const;
export interface PostIdea { text: string; photo: string }
export function readPostIdeas(r: unknown): PostIdea[] {
  const list = (r as { ideas?: unknown } | null)?.ideas;
  return (Array.isArray(list) ? list : []).filter((i): i is PostIdea => typeof i?.text === 'string' && !!i.text.trim()).slice(0, 5).map((i) => ({ text: i.text.trim().slice(0, SOCIAL.text), photo: typeof i.photo === 'string' ? i.photo.trim().slice(0, 300) : '' }));
}
