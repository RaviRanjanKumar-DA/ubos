import type { BulkAudienceKind, BulkChannel, BulkCounts, BulkPurpose, BulkRepeat, BulkStatus, WaExtras } from '@ubos/shared';
import { api } from './api';
import { fromIstInput } from './ist';

/** Bulk messages (8.40): the API path, what goes in and what comes back. */
export const BULK_API = '/api/v1/bulk-messages';
export const bulkApi = <T = { ok: boolean }>(path: string, method = 'POST', body?: unknown) => api<T>(BULK_API + path, { method, ...(method === 'GET' || method === 'DELETE' ? {} : { body: body ?? {} }) });

export interface Audience { kind: BulkAudienceKind; listId?: string; leadIds?: string[]; openOnly?: boolean; packageId?: string; boughtDays?: number; when?: 'within' | 'before'; batchIds?: string[]; who?: string; eventId?: string; agreed?: boolean }
export interface BulkInput {
  name: string; purpose: BulkPurpose; channel: BulkChannel; templateId: string | null; fill: string[]; subject: string | null; body: string | null; audience: Audience; skipDays: number; perMinute: number; dayOnly: boolean;
}
export interface BulkTemplate { id: string; channel: BulkChannel; name: string; language: string; category: string; body: string; subject: string | null; variables: string[]; extras: WaExtras; blocked: string | null }
export interface BulkOptions {
  channels: Record<BulkChannel, { connected: boolean } | null>; templates: BulkTemplate[]; lists: { id: string; name: string }[]; packages: { id: string; name: string }[]; batches: { id: string; name: string; students: number }[];
  events: { id: string; title: string; startsAt: string }[]; fields: { key: string; label: string }[]; tier: number | null; maxPeople: number;
}
export interface BulkRow {
  id: string; name: string; purpose: BulkPurpose; channel: BulkChannel; status: BulkStatus; sendAt: string | null; repeat: BulkRepeat; repeatUntil: string | null; parentId: string | null; startedAt: string | null; finishedAt: string | null; createdAt: string;
  note: string | null; by: string | null; template: string | null; audience: BulkAudienceKind; counts: BulkCounts;
}
export interface BulkDetail extends BulkRow {
  canEdit: boolean; canExport: boolean; listed: number; columns: string[]; templateId: string | null; fill: string[]; subject: string | null; body: string | null; who: Audience; skipDays: number; perMinute: number; dayOnly: boolean;
  left: Record<string, number> | null; reasons: { text: string; count: number }[];
}
export interface BulkPreview {
  count: number; found: number; left: Record<string, number>; sample: { name: string | null; address: string | null; values: Record<string, string> }[]; cost: { category: string; rupees: number; abroad: number } | null; blocked: string | null; tier: number | null;
}
export interface BulkPerson { id: string; name: string | null; address: string | null; leadId: string | null; status: string; sentAt: string | null; repliedAt: string | null; error: string | null }
export interface PastedResult { people: number; invalid: number; twice: number; columns: string[] }

export const EMPTY_BULK: BulkInput = { name: '', purpose: 'reminder', channel: 'whatsapp', templateId: null, fill: [], subject: null, body: null, audience: { kind: 'leads', openOnly: true }, skipDays: 0, perMinute: 300, dayOnly: false };
/** A saved draft → the form. */
export const toForm = (d: BulkDetail): BulkInput => ({ name: d.name, purpose: d.purpose, channel: d.channel, templateId: d.templateId, fill: d.fill, subject: d.subject, body: d.body, audience: d.who, skipDays: d.skipDays, perMinute: d.perMinute, dayOnly: d.dayOnly });
/** The audience of a kind before anything is chosen. */
export const newAudience = (kind: BulkAudienceKind): Audience => (kind === 'leads' ? { kind, openOnly: true } : kind === 'batch' ? { kind, batchIds: [], who: 'students' } : kind === 'event' ? { kind, who: 'confirmed' } : kind === 'numbers' ? { kind, agreed: false } : { kind });
/** What is still missing in the first step. */
export function whoMissing(f: BulkInput, hasList: boolean): string | null {
  const a = f.audience;
  if (f.name.trim().length < 2) return 'Give the message a name';
  if (a.kind === 'batch' && !a.batchIds?.length) return 'Choose at least one batch';
  if (a.kind === 'event' && !a.eventId) return 'Choose an event';
  if (a.kind === 'numbers' && !hasList) return 'Add the list of people first';
  if (a.kind === 'numbers' && !a.agreed) return 'Confirm that these people agreed to get messages from you';
  return null;
}
export function textMissing(f: BulkInput, t: BulkTemplate | undefined): string | null {
  if (f.channel === 'email' && !f.templateId) return f.subject?.trim() && f.body?.trim() ? null : 'Write the subject and the message first';
  if (!t) return 'Choose a template';
  if (t.blocked) return t.blocked;
  return f.fill.length === t.variables.length && f.fill.some((x) => !x || x === 'text:') ? 'Say what fills each blank' : null;
}
export const startBody = (when: 'now' | 'later', at: string, repeat: string, until: string) => ({ sendAt: when === 'later' && at ? fromIstInput(at).toISOString() : null, repeat: when === 'later' ? repeat : 'none', repeatUntil: when === 'later' && repeat !== 'none' && until ? fromIstInput(`${until}T23:59`).toISOString() : null });
export const STATUS_TONE: Record<string, 'brand' | 'ok' | 'warn' | 'bad' | 'grey'> = { draft: 'grey', scheduled: 'brand', repeating: 'brand', sending: 'warn', paused: 'bad', sent: 'ok', cancelled: 'grey', queued: 'grey', delivered: 'ok', read: 'ok', failed: 'bad', skipped: 'grey', listed: 'grey' };
export const PERSON_STATUS: Record<string, string> = { queued: 'Waiting', sending: 'Sending', sent: 'Sent', delivered: 'Delivered', read: 'Read', failed: 'Failed', skipped: 'Left out', listed: 'On the list' };
