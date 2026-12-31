import { BULK_FIELDS, waBlanks, type WaExtras, type WaTemplateStatus } from '@ubos/shared';
import { api } from './api';

/** WhatsApp CRM (8.41 to 8.43): the API path and what comes back. */
export const WA_API = '/api/v1/whatsapp';
export const waApi = <T = { ok: boolean }>(path: string, method = 'POST', body?: unknown) => api<T>(WA_API + path, { method, ...(method === 'GET' || method === 'DELETE' ? {} : { body: body ?? {} }) });
export type Say = (m: { kind: 'notice' | 'error'; text: string }) => void;

export interface WaTemplateRow {
  id: string; name: string; language: string; category: string; body: string; variables: string[]; extras: WaExtras; status: WaTemplateStatus; statusReason: string | null; quality: string | null; atMeta: boolean; blanks: number;
  file: { name: string | null; type: string | null } | null; cannotSend: string | null;
}
export interface TemplatesView { connected: boolean; templates: WaTemplateRow[]; fields: { key: string; label: string }[] }
export type WeekHours = Record<string, [number, number][]>;
export interface RepliesView {
  welcomeOn: boolean; welcomeText: string; awayOn: boolean; awayText: string; hours: WeekHours; shareChats: boolean; shareWith: string[]; remindMinutes: number; closeAfterDays: number; people: { id: string; name: string }[]; canManage: boolean;
}
export interface LinksView { phone: string | null; links: { id: string; name: string; text: string; code: string; chats: number; createdAt: string; url: string | null }[] }
export interface NumberProfile { about?: string; address?: string; description?: string; email?: string; websites?: string[] }
export interface NumberView { canManage: boolean; connected: boolean; checkedAt: string | null; health: { phone: string | null; name: string | null; quality: string | null; status: string | null; nameStatus: string | null; tier: string | null; profile: NumberProfile | null } | null; limit?: number | null; unlimited: boolean }
export interface ReportView {
  days: number; waiting: number; open: number; newChats: number; optOuts: number; daily: { day: string; direction: 'in' | 'out'; n: number }[]; sent: number; delivered: number; read: number; failed: number; received: number; answer: number | null;
  people: { id: string; name: string; replies: number; answer: number | null }[]; prices: { category: string; billable: number; free: number; rupees: number }[]; freeService: number; ads: { id: string; name: string; chats: number; leads: number }[]; links: { id: string; name: string; chats: number }[];
}

/** What can fill a template's blank, for any audience. */
export const FILL_CHOICES = Object.entries(BULK_FIELDS) as [string, string][];
/** Blanks and their lists follow the text while it is typed. */
export const fitBlanks = (list: string[], text: string) => Array.from({ length: Math.min(20, waBlanks(text)) }, (_, i) => list[i] ?? '');
/** Fixed words come out as they are, anything else as its label in brackets. */
export const sample = (label: (k: string) => string) => (fill: string) => (fill.startsWith('text:') ? fill.slice(5) : fill ? `[${label(FILL_CHOICES.find(([k]) => k === fill)?.[1] ?? fill)}]` : '…');
export const clock = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
export const minutes = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
/** Every day from the first to the last, also the quiet ones. */
export function byDay(daily: ReportView['daily'], days: number, today: string) {
  const end = Date.parse(`${today}T00:00:00Z`);
  return Array.from({ length: days }, (_, i) => { const day = new Date(end - (days - 1 - i) * 86_400_000).toISOString().slice(0, 10), n = (k: string) => daily.find((d) => d.day === day && d.direction === k)?.n ?? 0; return { day, in: n('in'), out: n('out') }; });
}
