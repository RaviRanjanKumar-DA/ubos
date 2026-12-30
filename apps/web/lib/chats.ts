import { waCannotSend, type WaExtras } from '@ubos/shared';

/** The Inbox (8.42): chats, their messages and what comes back from the API. */
export interface Template { id: string; name: string; language: string; category: string; body: string; variables: string[]; status?: string; extras?: WaExtras; headerKey?: string | null }
export interface CameFrom { kind: 'ad' | 'link'; headline?: string | null; url?: string | null }
export interface ChatRow {
  id: string; channel: string; phone: string | null; name: string; leadId: string | null; workspaceId?: string | null; assigneeId: string | null; assigneeName: string | null; status: string; unread: number; lastMessageAt: string; windowOpen: boolean; optedOut: boolean;
  labelIds: string[]; waitingSince: string | null; cameFrom: CameFrom | null; replyMode?: 'response' | 'human_agent' | 'closed' | null; last: { body: string | null; direction: string; status: string; type?: string } | null;
}
export interface ChatFileInfo { state: 'waiting' | 'stored' | 'too_big' | 'gone' | string; type: string | null; name: string | null; bytes: number | null }
export interface Msg {
  id: string; options?: string[]; direction: string; type: string; body: string | null; templateName: string | null; status: string; error: string | null; at: string; by: string | null;
  quoted: { text: string | null; type: string; ours: boolean } | null; reaction: string | null; ourReaction: string | null; file: ChatFileInfo | null;
}
export interface Note { id: string; body: string; at: string; by: string | null; mine: boolean }
export interface Thread extends ChatRow { messages: Msg[]; notes: Note[]; more: boolean }
export interface QuickReply { id: string; title: string; body: string }
export interface Label { id: string; name: string; color: string }

export const CHANNEL: Record<string, string> = { whatsapp: 'WhatsApp', messenger: 'Messenger', instagram: 'Instagram', webchat: 'Web' };
export const FILTERS = { any: 'All', open: 'Still open', waiting: 'Waiting for an answer', unread: 'Not read', closed: 'Closed' } as const;
export type Filter = keyof typeof FILTERS;
export const KIND: Record<string, string> = { image: 'Photo', video: 'Video', audio: 'Voice message', document: 'File', sticker: 'Sticker', location: 'Place', contact: 'Contact', order: 'Order', other: 'A message WhatsApp does not show us' };
export const EMOJI = ['👍', '❤️', '🙏', '😊', '🎉', '✅'];
/** Files that may open in the page. Everything else is only saved, because a stranger sent it. */
export const SHOWN: Record<string, 'image' | 'audio' | 'video'> = { 'image/jpeg': 'image', 'image/png': 'image', 'image/webp': 'image', 'audio/ogg': 'audio', 'audio/mpeg': 'audio', 'audio/mp4': 'audio', 'audio/aac': 'audio', 'video/mp4': 'video' };

export const sendable = (list: Template[]) => list.filter((x) => !x.extras || waCannotSend({ status: x.status ?? 'approved', body: x.body, variables: x.variables, extras: x.extras, headerKey: x.headerKey }) === null);
/** Messages and private notes in the order in which they were written. */
export const timeline = (t: Pick<Thread, 'messages' | 'notes'>) => [...t.messages.map((m) => ({ at: m.at, m, n: null })), ...t.notes.map((n) => ({ at: n.at, m: null, n }))].sort((a, b) => a.at.localeCompare(b.at));
/** Older messages in front, without doubles. */
export const withOlder = (now: Thread, old: Thread | null): Thread => { if (!old) return now; const ids = new Set(now.messages.map((m) => m.id)), notes = new Set(now.notes.map((n) => n.id)); return { ...now, more: old.more, messages: [...old.messages.filter((m) => !ids.has(m.id)), ...now.messages], notes: [...old.notes.filter((n) => !notes.has(n.id)), ...now.notes] }; };
export const firstName = (name: string) => (name.startsWith('+') || / contact$|visitor$/.test(name) ? '' : name.split(' ')[0]);
export const ago = (d: string) => { const m = Math.floor((Date.now() - new Date(d).getTime()) / 60_000); return m < 1 ? 'now' : m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`; };
export const size = (bytes: number | null) => (!bytes ? '' : bytes < 1_048_576 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1_048_576).toFixed(1)} MB`);
