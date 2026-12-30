import { starNumber } from '@ubos/shared';
import { decrypt, encrypt } from '../../auth/crypto';
import { isDevMode } from '../../common/env';
import { connectCallback, MAIL } from '../connected/providers';

const standin = () => (isDevMode() ? process.env.CONNECT_STANDIN_URL?.replace(/\/$/, '') : undefined);
const host = (name: string, path: string) => (standin() ? `${standin()}/gbp` : `https://${name}.googleapis.com/${path}`);
const ACCOUNTS = () => host('mybusinessaccountmanagement', 'v1'), PLACES = () => host('mybusinessbusinessinformation', 'v1'), REVIEWS = () => host('mybusiness', 'v4');

export const PROFILE_SCOPE = 'openid email https://www.googleapis.com/auth/business.manage';

export class ProfileError extends Error { constructor(public kind: 'signin' | 'no_access' | 'other', message: string) { super(message.slice(0, 300)); } }
interface Tokens { access: string; refresh?: string; expiresAt: number }
export interface Place { location: string; title: string; address: string; reviewUrl: string | null }
export interface FoundReview { reviewId: string; reviewer: string | null; stars: number; comment: string | null; writtenAt: Date; changedAt: Date; reply: string | null; replyAt: Date | null; replyState: string | null; replyProblem: string | null }

async function token(form: Record<string, string>, before?: Tokens): Promise<Tokens> {
  const p = MAIL.google;
  const res = await fetch(p.token(), { method: 'POST', signal: AbortSignal.timeout(15_000), body: new URLSearchParams({ client_id: p.clientId() ?? '', client_secret: p.clientSecret() ?? '', ...form }) });
  if (res.status === 400 || res.status === 401) throw new ProfileError('signin', 'Google wants you to connect again');
  if (!res.ok) throw new ProfileError('other', `Google answered HTTP ${res.status}`);
  const j = (await res.json()) as { access_token: string; refresh_token?: string; expires_in?: number };
  return { access: j.access_token, refresh: j.refresh_token ?? before?.refresh, expiresAt: Date.now() + (j.expires_in ?? 3600) * 1000 };
}
export const firstTokens = async (code: string, verifier: string) => encrypt(JSON.stringify(await token({ grant_type: 'authorization_code', code, redirect_uri: connectCallback('google'), code_verifier: verifier })));

/** One working sign-in; `renewed` is set when the stored tokens must be replaced. */
export async function openProfile(stored: string) {
  let t = JSON.parse(decrypt(stored)) as Tokens, renewed: string | null = null;
  if (t.expiresAt < Date.now() + 60_000) {
    if (!t.refresh) throw new ProfileError('signin', 'Google wants you to connect again');
    t = await token({ grant_type: 'refresh_token', refresh_token: t.refresh }, t);
    renewed = encrypt(JSON.stringify(t));
  }
  const call = async <T>(url: string, init: RequestInit = {}): Promise<T> => {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000), headers: { Authorization: `Bearer ${t.access}`, 'Content-Type': 'application/json' } });
    const b = (await res.json().catch(() => ({}))) as T & { error?: { message?: string } };
    if (res.ok) return b;
    if (res.status === 401) throw new ProfileError('signin', 'Google wants you to connect again');
    // Google gives each app access to reviews only after asking for it; until then the answer is 403, or 429 with a limit of 0.
    if (res.status === 403 || res.status === 429) throw new ProfileError('no_access', `Google did not allow this: ${b.error?.message ?? `HTTP ${res.status}`}`);
    throw new ProfileError('other', b.error?.message ?? `Google answered HTTP ${res.status}`);
  };
  return {
    renewed,
    /** Every business of this Google sign-in. */
    async places(): Promise<Place[]> {
      const { accounts } = await call<{ accounts?: { name: string }[] }>(`${ACCOUNTS()}/accounts`), out: Place[] = [];
      for (const a of (accounts ?? []).slice(0, 10)) {
        const { locations } = await call<{ locations?: { name: string; title?: string; storefrontAddress?: { addressLines?: string[]; locality?: string }; metadata?: { newReviewUri?: string } }[] }>(`${PLACES()}/${a.name}/locations?readMask=name,title,storefrontAddress,metadata&pageSize=100`);
        for (const l of locations ?? []) out.push({ location: `${a.name}/${l.name}`, title: l.title ?? l.name, address: [...(l.storefrontAddress?.addressLines ?? []), l.storefrontAddress?.locality].filter(Boolean).join(', '), reviewUrl: l.metadata?.newReviewUri ?? null });
      }
      return out;
    },
    async reviews(location: string, page?: string) {
      const r = await call<{ reviews?: { reviewId: string; reviewer?: { displayName?: string; isAnonymous?: boolean }; starRating?: string; comment?: string; createTime: string; updateTime?: string; reviewReply?: { comment?: string; updateTime?: string; reviewReplyState?: string; policyViolation?: unknown } }[]; averageRating?: number; totalReviewCount?: number; nextPageToken?: string }>(`${REVIEWS()}/${location}/reviews?${new URLSearchParams({ pageSize: '50', orderBy: 'updateTime desc', ...(page ? { pageToken: page } : {}) })}`);
      const list = (r.reviews ?? []).flatMap((x): FoundReview[] => {
        const stars = starNumber(x.starRating), a = x.reviewReply;
        return stars ? [{ reviewId: x.reviewId, reviewer: x.reviewer?.isAnonymous ? null : x.reviewer?.displayName?.slice(0, 200) ?? null, stars, comment: x.comment?.slice(0, 5_000) ?? null, writtenAt: new Date(x.createTime), changedAt: new Date(x.updateTime ?? x.createTime), reply: a?.comment?.slice(0, 5_000) ?? null, replyAt: a?.updateTime ? new Date(a.updateTime) : null, replyState: a?.reviewReplyState ?? null, replyProblem: a?.policyViolation ? (typeof a.policyViolation === 'string' ? a.policyViolation : JSON.stringify(a.policyViolation)).slice(0, 300) : null }] : [];
      });
      return { list, average: r.averageRating ?? null, total: r.totalReviewCount ?? null, next: r.nextPageToken };
    },
    reply: (location: string, reviewId: string, comment: string) => call(`${REVIEWS()}/${location}/reviews/${encodeURIComponent(reviewId)}/reply`, { method: 'PUT', body: JSON.stringify({ comment }) }),
    unreply: (location: string, reviewId: string) => call(`${REVIEWS()}/${location}/reviews/${encodeURIComponent(reviewId)}/reply`, { method: 'DELETE' }),
  };
}
