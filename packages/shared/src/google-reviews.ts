/** Google reviews (8.27): the link to a business's review form, asking customers, and answering reviews. */

/** A customer who was asked is not asked again by UBOS itself for this long. */
export const REVIEW_REST_DAYS = 180;
/** Google's limit for a reply, counted in bytes: Hindi letters take three. */
export const REPLY_BYTES = 4_096;

/** Google's own addresses that lead to a business or its review form. Anything else could send customers anywhere. */
const GOOGLE = /^(g\.page|maps\.app\.goo\.gl|goo\.gl|(search|maps|www)\.google\.(com|co\.in))$/;
/** Reads a review link or a Place ID; null when it is neither. */
export function readReviewUrl(input: string): string | null {
  const v = input.trim();
  if (/^ChIJ[\w-]{10,200}$/.test(v)) return `https://search.google.com/local/writereview?placeid=${v}`;
  if (v.length > 500) return null;
  try { const u = new URL(v); return u.protocol === 'https:' && !u.username && !u.port && GOOGLE.test(u.hostname) ? u.toString() : null; } catch { return null; }
}

const NUMBER = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 } as const;
export const starNumber = (s: unknown) => NUMBER[s as keyof typeof NUMBER] ?? null;

/** The same words for every customer: Google forbids asking only happy ones and offering anything for a review. */
export const reviewAskText = (business: string, intro?: string | null) => intro?.trim() || `Thank you for choosing ${business}. Would you tell others about your experience on Google? It takes a minute.`;
export const replyTooLong = (s: string) => new TextEncoder().encode(s).length > REPLY_BYTES;

/** What may be wrong in a request to customers: a gift for a review, or asking for a certain number of stars. */
export const askBreaksRules = (s: string) => /\b(discount|cashback|coupon|gift|free|reward|(5|five)[- ]?stars?)\b|छूट|मुफ़?्त|इनाम|(5|५|पाँच|पांच) ?(स्टार|star)/i.test(s);

// ── A draft of a reply from the AI ──
export const REVIEW_REPLY_SCHEMA = { type: 'object', additionalProperties: false, required: ['reply'], properties: { reply: { type: 'string' } } } as const;
export function readReviewReply(r: unknown): string {
  const s = (r as { reply?: unknown } | null)?.reply;
  return typeof s === 'string' ? s.trim().slice(0, 1_200) : '';
}
