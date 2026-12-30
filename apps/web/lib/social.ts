import type { Network, PostPhoto, PostState } from '@ubos/shared';
import type { Tone } from '@/components/ui';
import { api, API_URL } from './api';

/** Post calendar for Instagram, Facebook and LinkedIn (8.26): the API path and what comes back. */
export const SOCIAL_API = '/api/v1/social';
export const social = <T>(path: string, method = 'POST', body?: unknown) => api<T>(SOCIAL_API + path, { method, ...(method === 'GET' || method === 'DELETE' ? {} : { body: body ?? {} }) });
export const photoSrc = (id: string) => `${API_URL}/public/social-photo/${id}.jpg`;

export interface SocialAccount { id: string; network: Network; name: string; status: 'active' | 'expired'; expiresAt: string | null; lastError: string | null }
export interface PostTarget { id: string; network: Network; accountId: string | null; state: PostState; url: string | null; error: string | null; postedAt: string | null }
export interface SocialPost { id: string; text: string; link: string | null; photoIds: string[]; publishAt: string | null; targets: PostTarget[] }
export interface SocialData {
  accounts: SocialAccount[]; posts: SocialPost[]; drafts: SocialPost[]; attention: SocialPost[];
  ready: { meta: boolean; linkedin: boolean }; canConnect: boolean; aiOn: boolean;
}
export interface Photo extends PostPhoto { id: string }

export const STATE_TEXT: Record<PostState, string> = { waiting: 'Planned', sending: 'Posting now', posted: 'Posted', failed: 'Not posted', unsure: 'Please check', todo: 'Post it by hand' };
export const STATE_TONE: Record<PostState, Tone> = { waiting: 'brand', sending: 'brand', posted: 'ok', failed: 'bad', unsure: 'warn', todo: 'warn' };
/** Once a network has the post, or may have it, it cannot be changed any more. */
export const isOut = (p: SocialPost) => p.targets.some((x) => ['sending', 'posted', 'unsure'].includes(x.state));
