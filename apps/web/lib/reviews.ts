import { api } from './api';

/** Google reviews (8.27): the API path and what comes back. */
export const REVIEWS_API = '/api/v1/reviews';
export const reviewsApi = <T>(path: string, method = 'POST', body?: unknown) => api<T>(REVIEWS_API + path, { method, ...(method === 'GET' || method === 'DELETE' ? {} : { body: body ?? {} }) });

export interface ReviewSetup {
  reviewUrl: string | null; intro: string | null; onTicketResolved: boolean; onProcessCompleted: boolean; onSurvey: boolean; delayHours: number;
  googleStatus: 'none' | 'pick' | 'active' | 'expired'; locationTitle: string | null; averageRating: number | null; totalReviews: number | null; lastSyncAt: string | null; lastError: string | null;
}
export interface ReviewsView {
  setup: ReviewSetup; askText: string; qr: string | null; asked: number; opened: number; waiting: number; unanswered: number;
  googleReady: boolean; canConnect: boolean; aiOn: boolean; hasTickets: boolean; hasSurveys: boolean;
}
export interface GoogleReviewRow { id: string; reviewer: string | null; stars: number; comment: string | null; writtenAt: string; reply: string | null; replyAt: string | null; replyState: string | null; replyProblem: string | null }
export interface ReviewPlace { location: string; title: string; address: string }
export type Say = (m: { kind: 'notice' | 'error'; text: string }) => void;
