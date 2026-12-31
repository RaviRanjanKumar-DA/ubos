/** Bulk messages (8.40): one message to many people on WhatsApp, SMS or email. Times are Indian time (IST). */
import { parseCsv } from './csv';
import { normalizeMobile } from './phone';

export const BULK_CHANNELS = { whatsapp: 'WhatsApp', sms: 'SMS', email: 'Email' } as const;
export type BulkChannel = keyof typeof BULK_CHANNELS;
export const BULK_PURPOSES = {
  reminder: { label: 'Reminder', hint: 'Payment, visit, renewal, follow-up' },
  class: { label: 'Class', hint: 'Class time, link, holiday, test' },
  marketing: { label: 'Marketing', hint: 'Offers, new products, festivals' },
  information: { label: 'Information', hint: 'New address, timings, notices' },
  other: { label: 'Something else', hint: 'Any other message' },
} as const;
export type BulkPurpose = keyof typeof BULK_PURPOSES;
export const BULK_STATUS = { draft: 'Draft', scheduled: 'Planned', repeating: 'Repeats', sending: 'Sending', paused: 'Paused', sent: 'Sent', cancelled: 'Cancelled' } as const;
export type BulkStatus = keyof typeof BULK_STATUS;
export const BULK_REPEATS = { none: 'Only once', daily: 'Every day', weekly: 'Every week', monthly: 'Every month' } as const;
export type BulkRepeat = keyof typeof BULK_REPEATS;
export const BULK_AUDIENCES = {
  leads: 'New customers (leads)', customers: 'Existing customers', batch: 'Students and parents', event: 'People registered for an event', numbers: 'A list I paste or upload',
} as const;
export type BulkAudienceKind = keyof typeof BULK_AUDIENCES;
export const BULK_LIMITS = { people: 20_000, pasted: 5_000, perMinuteMax: 600, tries: 4, replyDays: 3, stuckMinutes: 10, stopAfterFailures: 10 } as const;

/** Why a person was left out, in the order it is checked. */
export const BULK_LEFT = {
  no_address: 'No number or email', same_person: 'Same number or email twice', opted_out: 'Asked not to get messages', recent: 'Got a marketing message in the last days', missing: 'A blank of the message would stay empty', invalid: 'Number or email is not valid',
} as const;
export type BulkLeft = keyof typeof BULK_LEFT;

/** What can fill a blank, besides cf:<field>, col:<column of the pasted list> and text:<fixed words>. */
export const BULK_FIELDS = {
  name: 'Full name', first_name: 'First name', mobile: 'Mobile number', city: 'City', owner: 'Name of their contact person', business: 'Name of our business',
  batch: 'Batch', class_day: 'Next class: day', class_time: 'Next class: time', event: 'Event', event_day: 'Event: day', event_time: 'Event: time', event_link: 'Event: joining link or place',
} as const;
export const BULK_FIELDS_FOR: Record<BulkAudienceKind, (keyof typeof BULK_FIELDS)[]> = {
  leads: ['name', 'first_name', 'mobile', 'city', 'owner', 'business'], customers: ['name', 'first_name', 'mobile', 'city', 'owner', 'business'],
  batch: ['name', 'first_name', 'batch', 'class_day', 'class_time', 'business'], event: ['name', 'first_name', 'mobile', 'event', 'event_day', 'event_time', 'event_link', 'business'],
  numbers: ['name', 'first_name', 'mobile', 'business'],
};
export const FILL = new RegExp(`^(${Object.keys(BULK_FIELDS).join('|')}|cf:[a-z][a-z0-9_]*|col:[a-z0-9_]{1,40}|text:.{1,200})$`);

/** The words for one blank. Undefined = unknown, so the person is left out instead of getting "Hello ,". */
export function fillOne(fill: string, values: Record<string, string | null | undefined>): string {
  if (fill.startsWith('text:')) return fill.slice(5);
  if (fill === 'first_name') return (values.first_name ?? values.name ?? '').trim().split(/\s+/)[0] ?? '';
  return (values[fill] ?? '').trim();
}

// ── Time ──
const IST = 330 * 60_000, DAY = 86_400_000;
/** Marketing goes out 10 am to 9 pm, "daytime only" messages 9 am to 9 pm. Null = any time. */
export const bulkHours = (purpose: string, dayOnly: boolean): [number, number] | null => (purpose === 'marketing' ? [10, 21] : dayOnly ? [9, 21] : null);
export const inHours = (at: Date, hours: [number, number] | null) => { if (!hours) return true; const h = new Date(at.getTime() + IST).getUTCHours(); return h >= hours[0] && h < hours[1]; };
/** `at` itself when allowed, else the next opening. */
export function nextAllowed(at: Date, hours: [number, number] | null) {
  if (inHours(at, hours)) return at;
  const l = at.getTime() + IST, day = Math.floor(l / DAY) * DAY;
  const open = day + hours![0] * 3_600_000;
  return new Date((l < open ? open : open + DAY) - IST);
}
/** The first time after `after` of a message first planned for `first`. The 31st becomes the last day of a short month. */
export function nextRepeat(first: Date, repeat: string, after: Date): Date | null {
  if (repeat === 'none') return null;
  if (repeat === 'daily' || repeat === 'weekly') {
    const step = repeat === 'daily' ? DAY : 7 * DAY;
    const n = Math.max(0, Math.floor((after.getTime() - first.getTime()) / step) + 1);
    return new Date(first.getTime() + n * step);
  }
  const l = new Date(first.getTime() + IST);
  for (let i = 0; i < 1200; i++) {
    const y = l.getUTCFullYear(), m = l.getUTCMonth() + i;
    const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    const t = Date.UTC(y, m, Math.min(l.getUTCDate(), last), l.getUTCHours(), l.getUTCMinutes()) - IST;
    if (t > after.getTime()) return new Date(t);
  }
  return null;
}

// ── A pasted or uploaded list ──
export interface PastedPerson { address: string; name: string | null; data: Record<string, string> }
export const columnKey = (h: string) => h.toLowerCase().trim().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
const EMAIL = /^[^\s@<>"'(),;:\\]+@[^\s@<>"'(),;:\\]+\.[^\s@<>"'(),;:\\]{2,}$/;
export const isEmail = (s: string) => s.length <= 160 && EMAIL.test(s);
const PHONE_HEAD = ['mobile', 'phone', 'number', 'whatsapp', 'contact', 'mobile_number', 'mobile_no', 'phone_number', 'phone_no', 'contact_number', 'contact_no', 'whatsapp_number', 'whatsapp_no'];
const MAIL_HEAD = ['email', 'e_mail', 'email_id', 'email_address', 'mail'];
const NAME_HEAD = ['name', 'full_name', 'customer_name', 'student_name', 'client_name', 'naam'];

/** Reads numbers or emails: one in each line, a list with commas, or a CSV with a heading line. */
export function readPeople(text: string, channel: BulkChannel) {
  const clean = (v: string) => (channel === 'email' ? (isEmail(v.trim().toLowerCase()) ? v.trim().toLowerCase() : null) : mobile(v));
  let rows = parseCsv(text);
  let columns: string[] = [];
  const heads = (rows[0] ?? []).map(columnKey);
  let at = heads.findIndex((h) => (channel === 'email' ? MAIL_HEAD : PHONE_HEAD).includes(h));
  let nameAt = heads.findIndex((h) => NAME_HEAD.includes(h));
  if (at >= 0) { columns = heads; rows = rows.slice(1); }
  else {
    nameAt = -1;
    // One line with many numbers is a list of people, not one row.
    if (rows.every((r) => r.every((c) => !c || clean(c)))) rows = rows.flatMap((r) => r.filter(Boolean).map((c) => [c]));
  }
  const people: PastedPerson[] = [], seen = new Set<string>();
  let invalid = 0, twice = 0;
  for (const r of rows) {
    const i = at >= 0 ? at : r.findIndex((c) => clean(c));
    const address = i >= 0 ? clean(r[i] ?? '') : null;
    if (!address) { invalid++; continue; }
    if (seen.has(address)) { twice++; continue; }
    seen.add(address);
    const name = (nameAt >= 0 ? r[nameAt] : at < 0 ? r.find((c, k) => k !== i && /\p{L}/u.test(c)) : '')?.trim().slice(0, 120) || null;
    const data: Record<string, string> = {};
    columns.forEach((c, k) => { if (c && k !== at && r[k]) data[`col:${c}`] = r[k].slice(0, 300); });
    people.push({ address, name, data });
  }
  return { people, invalid, twice, columns: columns.filter((c, k) => c && k !== at) };
}
function mobile(v: string) { const m = /[a-z@]/i.test(v) ? null : normalizeMobile(v); return m && /^\+[1-9]\d{7,14}$/.test(m) && !(m.startsWith('+91') && !/^\+91[6-9]\d{9}$/.test(m)) ? m : null; }

// ── What WhatsApp's answer means ──
export type SendProblem = { kind: 'later'; minutes: number; text: string } | { kind: 'stop' | 'person' | 'opted_out'; text: string };
const TOO_FAST = [130429, 131056, 80007, 4, 131057];
const STOP: Record<number, string> = {
  0: 'WhatsApp did not accept the access token. Connect WhatsApp again in Integrations', 190: 'The WhatsApp access token is no longer valid. Connect WhatsApp again in Integrations', 131005: 'The access token may not send messages. Check its permissions', 10: 'The access token may not send messages. Check its permissions',
  131031: 'Meta has locked this WhatsApp account', 368: 'Meta has blocked this WhatsApp account for some time for breaking its rules', 131042: 'There is a payment problem with the WhatsApp account. Add or correct the card in Meta Business settings',
  131048: 'Meta stopped sending for now, because too many people blocked or reported the messages', 132000: 'The number of blanks does not fit the template', 132001: 'Meta does not have this template in this language', 132005: 'The filled text is too long', 132007: 'The template breaks a WhatsApp rule',
  132012: 'A blank is filled in the wrong form', 132015: 'Meta paused this template because of low quality', 132016: 'Meta stopped this template for good because of low quality', 133010: 'The WhatsApp number is not registered for sending', 131045: 'The WhatsApp number is not registered for sending',
};
const PERSON: Record<number, string> = {
  131026: 'This number is not on WhatsApp, or cannot get business messages', 131049: 'WhatsApp held it back: this person already got many marketing messages', 130472: 'WhatsApp held it back: this number is part of a Meta test', 131047: 'More than 24 hours since the customer wrote', 131021: 'This is our own number', 131062: 'This person hides their number, and a sign-in code cannot go to them',
};
/** Meta's error number → try later, stop everything, or skip only this person. */
export function waProblem(code: number | null | undefined, tries: number, message = 'WhatsApp refused the message'): SendProblem {
  if (code === 131050) return { kind: 'opted_out', text: 'This person stopped marketing messages from us in WhatsApp' };
  if (code != null && PERSON[code]) return { kind: 'person', text: PERSON[code] };
  if (code != null && STOP[code]) return { kind: 'stop', text: STOP[code] };
  if (code != null && TOO_FAST.includes(code)) return { kind: 'later', minutes: [1, 5, 30][Math.min(tries, 2)], text: 'WhatsApp asked us to send more slowly' };
  if (code === 131000 && tries < 1) return { kind: 'later', minutes: 5, text: 'WhatsApp had a problem' };
  return { kind: 'person', text: message };
}

// ── Cost ──
/** Meta's price for one message to an Indian number in rupees, before 18% GST (since 1 October 2026). */
export const WA_PRICE = { marketing: 0.8631, utility: 0.115, authentication: 0.115, service: 0.115 } as const;
/** Service messages a number may send free each month since 1 October 2026. */
export const WA_FREE_SERVICE = 1000;
/** Rupees with GST for `count` WhatsApp messages of a category. */
export const waCost = (category: string, count: number) => Math.round((WA_PRICE[category as keyof typeof WA_PRICE] ?? WA_PRICE.marketing) * count * 1.18 * 100) / 100;
/** Minutes until everyone has the message. */
export const bulkMinutes = (people: number, perMinute: number) => Math.max(1, Math.ceil(people / Math.max(1, perMinute)));

export interface BulkCounts { total: number; waiting: number; sent: number; delivered: number; read: number; replied: number; failed: number; skipped: number }
export const pct = (part: number, of: number) => (of ? Math.round((part * 100) / of) : 0);
