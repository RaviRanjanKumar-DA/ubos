import type { BoardPeriod } from '@ubos/shared';

/** Where a screen of the community talks to: the portal of a customer, or the app of the team. */
export interface Place { org: string; id: string; team: boolean; teamName: string }
/** Addresses below one community. The team's post addresses stand beside it, a member's below it. */
export const inside = (p: Place, path = '') => `/community/${p.id}${path}`;
export const onPost = (p: Place, postId: string, path = '') => (p.team ? `/community/posts/${postId}${path}` : inside(p, `/posts/${postId}${path}`));
export const onComment = (p: Place, id: string) => (p.team ? `/community/comments/${id}` : inside(p, `/comments/${id}`));
export const photoPath = (p: Place, id: string) => (p.team ? `/community/photos/${id}` : inside(p, `/photos/${id}`));

export interface By { name: string | null; team: boolean; mine: boolean; memberId?: string | null; blocked?: boolean }
export type Hidden = 'reports' | 'team' | null;
export interface PostRow { id: string; by: By; text: string; photoId: string | null; challenge: { id: string; title: string } | null; pinned: boolean; hidden: Hidden; likes: number; liked: boolean; comments: number; at: string; mail?: 'sent' | 'sending' | null }
export interface CommentRow { id: string; by: By; text: string; hidden: Hidden; at: string }
export interface ChallengeRow { id: string; title: string; about: string; startsOn: string; endsOn: string; days: number; needDays: number; needsPhoto: boolean; state: 'soon' | 'running' | 'over'; people: number; finished: number; mine?: { done: number; today: boolean; finished: boolean } }
export interface MeRow { name: string; mails: boolean; points: number; streak: number; best: number; todayDone: boolean }
export interface BoardData { period: BoardPeriod; rows: { place: number; name: string; points: number; streak: number; mine: boolean }[]; me: { place: number | null; points: number } | null }
export interface TeamCommunity { id: string; name: string; about: string; forAll: boolean; packageIds: string[]; membersPost: boolean; isOpen: boolean; members: number; reports: number; products: { id: string; name: string }[]; team: string; challenges: ChallengeRow[] }
export const failText = (e: unknown) => (e instanceof Error ? e.message : 'Failed');
