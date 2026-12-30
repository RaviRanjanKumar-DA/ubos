/**
 * WhatsApp message templates (8.41): what a business may write, the shape Meta wants for approval, and the shape
 * Meta wants when a template is sent. Meta's rules, read in December 2026.
 */
export type WaHeaderFormat = 'TEXT' | 'IMAGE' | 'VIDEO' | 'DOCUMENT' | 'LOCATION';
export interface WaHeader { format: WaHeaderFormat; text?: string; example?: string; fill?: string }
export type WaButtonType = 'QUICK_REPLY' | 'URL' | 'PHONE_NUMBER' | 'COPY_CODE';
export interface WaButton { type: WaButtonType; text: string; url?: string; phone?: string; example?: string; fill?: string }
/** Everything of a template besides the text. `cannot` names parts UBOS cannot send (such a template is not offered). */
export interface WaExtras { header?: WaHeader; footer?: string; buttons?: WaButton[]; examples?: string[]; cannot?: string[] }
export interface WaTemplate { name: string; language: string; category: string; body: string; variables: string[]; extras: WaExtras; paramNames?: string[] }

export const WA_LIMITS = { name: 512, body: 1024, header: 60, footer: 60, button: 25, buttons: 10, url: 2000, code: 20 } as const;
export const WA_CATEGORIES = { marketing: 'Marketing', utility: 'Service update (utility)', authentication: 'Sign-in code' } as const;
export const WA_STATUS = {
  draft: 'Not sent to Meta', pending: 'Meta is checking it', approved: 'Approved', rejected: 'Refused by Meta', paused: 'Paused by Meta', disabled: 'Stopped by Meta',
} as const;
export type WaTemplateStatus = keyof typeof WA_STATUS;
/** Files a template header can carry. */
export const WA_HEADER_FILES: Record<'IMAGE' | 'VIDEO' | 'DOCUMENT', { types: string[]; maxMb: number }> = {
  IMAGE: { types: ['image/jpeg', 'image/png'], maxMb: 5 }, VIDEO: { types: ['video/mp4'], maxMb: 16 }, DOCUMENT: { types: ['application/pdf'], maxMb: 16 },
};
export const isMediaHeader = (h?: WaHeader): h is WaHeader & { format: 'IMAGE' | 'VIDEO' | 'DOCUMENT' } => !!h && (h.format === 'IMAGE' || h.format === 'VIDEO' || h.format === 'DOCUMENT');

const BLANK = /\{\{(\d+)\}\}/g;
/** The highest {{n}} in a text. */
export const waBlanks = (text: string) => Math.max(0, ...[...text.matchAll(BLANK)].map((m) => Number(m[1])));

/** What Meta would refuse, in plain words, before it is sent there. Empty = fine. */
export function waTemplateProblems(t: WaTemplate): string[] {
  const out: string[] = [];
  const body = t.body.trim();
  if (!/^[a-z0-9_]{1,512}$/.test(t.name)) out.push('The name can only have small letters, digits and _');
  if (!body) out.push('Write the message');
  if (body.length > WA_LIMITS.body) out.push(`The message can have at most ${WA_LIMITS.body} characters`);
  const n = waBlanks(body);
  const used = new Set([...body.matchAll(BLANK)].map((m) => Number(m[1])));
  if (used.size !== n || used.has(0)) out.push('Number the blanks one after the other: {{1}}, {{2}}, {{3}}');
  if (/\{\{(?!\d+\}\})/.test(body)) out.push('Write blanks as {{1}}, {{2}} and so on');
  if (n !== t.variables.length) out.push(`The message has ${n} blank(s). Say what fills each one`);
  if (n && (/^\{\{\d+\}\}/.test(body) || /\{\{\d+\}\}$/.test(body))) out.push('WhatsApp does not accept a message that starts or ends with a blank. Add a few words before or after it');
  if (/\{\{\d+\}\}\s*\{\{\d+\}\}/.test(body)) out.push('Put some words between two blanks');
  if (n && body.replace(BLANK, '').trim().split(/\s+/).length < n * 2 + 1) out.push('There are too many blanks for so few words. Write a little more text');
  if (/\n{3,}/.test(body)) out.push('Leave at most one empty line between paragraphs');
  const h = t.extras.header;
  if (h?.format === 'TEXT') {
    const text = (h.text ?? '').trim();
    if (!text) out.push('Write the heading, or choose no heading');
    if (text.length > WA_LIMITS.header) out.push(`The heading can have at most ${WA_LIMITS.header} characters`);
    if (waBlanks(text) > 1 || (text.match(BLANK) ?? []).length > 1) out.push('The heading can have one blank only');
    if (waBlanks(text) === 1 && !h.fill) out.push('Say what fills the blank in the heading');
    if (/[*_~`\n]/.test(text)) out.push('The heading cannot have formatting marks or new lines');
  }
  if (h?.format === 'LOCATION') out.push('A map heading is not supported here yet');
  const f = t.extras.footer?.trim() ?? '';
  if (f.length > WA_LIMITS.footer) out.push(`The small text at the end can have at most ${WA_LIMITS.footer} characters`);
  if (/\{\{/.test(f)) out.push('The small text at the end cannot have blanks');
  const b = t.extras.buttons ?? [];
  if (b.length > WA_LIMITS.buttons) out.push(`At most ${WA_LIMITS.buttons} buttons`);
  const count = (k: WaButtonType) => b.filter((x) => x.type === k).length;
  if (count('URL') > 2) out.push('At most 2 website buttons');
  if (count('PHONE_NUMBER') > 1) out.push('At most 1 call button');
  if (count('COPY_CODE') > 1) out.push('At most 1 coupon code button');
  const kinds = b.map((x) => x.type === 'QUICK_REPLY');
  if (kinds.filter((k, i) => i > 0 && k !== kinds[i - 1]).length > 1) out.push('Keep the reply buttons together, not between other buttons');
  const names = b.map((x) => x.text.trim().toLowerCase());
  if (new Set(names).size !== names.length) out.push('Two buttons have the same words');
  for (const x of b) {
    if (!x.text.trim()) out.push('Every button needs words');
    if (x.text.length > WA_LIMITS.button) out.push(`"${x.text}" is too long: a button can have at most ${WA_LIMITS.button} characters`);
    if (/\{\{|[\n]/.test(x.text)) out.push('Button words cannot have blanks');
    if (x.type === 'URL') {
      if (!/^https:\/\/[^\s]+$/i.test(x.url ?? '') || (x.url ?? '').length > WA_LIMITS.url) out.push(`"${x.text}" needs a web address that starts with https://`);
      else if (/\{\{/.test(x.url!) && !/^[^{}]+\{\{1\}\}$/.test(x.url!)) out.push(`The blank {{1}} can only be at the end of the web address of "${x.text}"`);
      else if (/\{\{1\}\}$/.test(x.url!) && !x.fill) out.push(`Say what fills the blank in the web address of "${x.text}"`);
    }
    if (x.type === 'PHONE_NUMBER' && !/^\+\d{8,15}$/.test(x.phone ?? '')) out.push(`"${x.text}" needs a phone number with country code, like +919812345678`);
    if (x.type === 'COPY_CODE' && !(x.fill || /^[A-Za-z0-9]{1,20}$/.test(x.example ?? ''))) out.push('The coupon code can have up to 20 letters and digits');
  }
  return [...new Set(out)];
}

/** The components for Meta's approval request. `handle` is the uploaded sample of a photo, video or document. */
export function waComponents(t: WaTemplate, handle?: string | null) {
  const c: Record<string, unknown>[] = [];
  const h = t.extras.header;
  if (h?.format === 'TEXT') c.push({ type: 'HEADER', format: 'TEXT', text: h.text!.trim(), ...(waBlanks(h.text!) ? { example: { header_text: [h.example || 'Example'] } } : {}) });
  else if (isMediaHeader(h)) c.push({ type: 'HEADER', format: h.format, example: { header_handle: [handle ?? ''] } });
  const n = waBlanks(t.body);
  c.push({ type: 'BODY', text: t.body.trim(), ...(n ? { example: { body_text: [Array.from({ length: n }, (_, i) => t.extras.examples?.[i]?.trim() || 'Example')] } } : {}) });
  if (t.extras.footer?.trim()) c.push({ type: 'FOOTER', text: t.extras.footer.trim() });
  if (t.extras.buttons?.length) c.push({ type: 'BUTTONS', buttons: t.extras.buttons.map((b) =>
    b.type === 'URL' ? { type: 'URL', text: b.text, url: b.url, ...(/\{\{1\}\}$/.test(b.url ?? '') ? { example: [b.url!.replace('{{1}}', encodeURIComponent(b.example || 'example'))] } : {}) }
      : b.type === 'PHONE_NUMBER' ? { type: 'PHONE_NUMBER', text: b.text, phone_number: b.phone }
        : b.type === 'COPY_CODE' ? { type: 'COPY_CODE', example: b.example || 'CODE10' }
          : { type: 'QUICK_REPLY', text: b.text }) });
  return c;
}

/** Meta's word for the state of a template → ours. Unknown words change nothing. */
export function waStatus(meta: unknown): WaTemplateStatus | null {
  switch (String(meta ?? '').toUpperCase()) {
    case 'APPROVED': case 'FLAGGED': case 'REINSTATED': case 'UNPAUSED': return 'approved';
    case 'PENDING': case 'IN_APPEAL': case 'PENDING_REVIEW': return 'pending';
    case 'REJECTED': return 'rejected';
    case 'PAUSED': case 'LIMIT_EXCEEDED': return 'paused';
    case 'DISABLED': case 'ARCHIVED': case 'DELETED': case 'PENDING_DELETION': case 'LOCKED': return 'disabled';
    default: return null;
  }
}
const REASONS: Record<string, string> = {
  ABUSIVE_CONTENT: 'Meta found the words abusive or misleading', INVALID_FORMAT: 'A blank, link or button is not in the right form', NONE: '', PROMOTIONAL: 'It is an offer: send it as Marketing, not as a service update',
  TAG_CONTENT_MISMATCH: 'The category does not fit the words. Try Marketing', SCAM: 'Meta thinks it could be a scam', INCORRECT_CATEGORY: 'The category does not fit the words. Try Marketing',
};
export const waReason = (r: unknown) => { const k = String(r ?? '').toUpperCase(); return k in REASONS ? REASONS[k] : String(r ?? '').slice(0, 300); };

interface MetaComponent { type?: string; format?: string; text?: string; example?: Record<string, unknown>; buttons?: { type?: string; text?: string; url?: string; phone_number?: string; example?: unknown }[] }
export interface MetaTemplate { id?: string; name?: string; language?: string; category?: string; status?: string; components?: MetaComponent[]; rejected_reason?: string; quality_score?: { score?: string }; parameter_format?: string }

/** A template read from Meta → ours. Named blanks ({{first_name}}) become numbered, and their names are kept for sending. */
export function readMetaTemplate(m: MetaTemplate) {
  const parts = m.components ?? [];
  const find = (k: string) => parts.find((c) => c.type?.toUpperCase() === k);
  const paramNames: string[] = [];
  const number = (text: string) => text.replace(/\{\{\s*([a-z][a-z0-9_]*)\s*\}\}/gi, (_, name: string) => { let i = paramNames.indexOf(name); if (i < 0) i = paramNames.push(name) - 1; return `{{${i + 1}}}`; });
  const extras: WaExtras = {};
  const cannot: string[] = [];
  const body = number(find('BODY')?.text ?? '');
  const bodyNames = [...paramNames];
  const ex = find('BODY')?.example;
  const named = ex?.body_text_named_params as { example?: string }[] | undefined;
  const list = named ? named.map((x) => String(x.example ?? '')) : ((ex?.body_text as string[][] | undefined)?.[0] ?? []).map(String);
  if (list.length) extras.examples = list;
  const h = find('HEADER');
  if (h) {
    const format = (h.format ?? 'TEXT').toUpperCase();
    if (format === 'TEXT') {
      // The heading has a blank of its own, always number 1.
      extras.header = { format: 'TEXT', text: (h.text ?? '').replace(/\{\{[^}]+\}\}/g, '{{1}}') };
      if (/\{\{[a-z]/i.test(h.text ?? '')) cannot.push('a named blank in the heading');
    } else if (format in WA_HEADER_FILES) extras.header = { format: format as WaHeaderFormat };
    else cannot.push(format === 'LOCATION' ? 'a map heading' : `a ${format.toLowerCase()} heading`);
  }
  if (find('FOOTER')?.text) extras.footer = find('FOOTER')!.text;
  const buttons: WaButton[] = [];
  for (const b of find('BUTTONS')?.buttons ?? []) {
    const type = String(b.type ?? '').toUpperCase();
    const example = Array.isArray(b.example) ? String(b.example[0] ?? '') : typeof b.example === 'string' ? b.example : undefined;
    if (type === 'QUICK_REPLY') buttons.push({ type, text: b.text ?? '' });
    else if (type === 'URL') buttons.push({ type, text: b.text ?? '', url: (b.url ?? '').replace(/\{\{[^}]+\}\}/g, '{{1}}') });
    else if (type === 'PHONE_NUMBER') buttons.push({ type, text: b.text ?? '', phone: b.phone_number });
    else if (type === 'COPY_CODE') buttons.push({ type, text: b.text ?? 'Copy code', example });
    else cannot.push(type === 'OTP' ? 'a sign-in code button' : `a ${type.toLowerCase().replace(/_/g, ' ')} button`);
  }
  if (buttons.length) extras.buttons = buttons;
  for (const c of parts) { const k = c.type?.toUpperCase() ?? ''; if (!['BODY', 'HEADER', 'FOOTER', 'BUTTONS'].includes(k)) cannot.push(k.toLowerCase().replace(/_/g, ' ')); }
  if (cannot.length) extras.cannot = cannot;
  return {
    metaId: m.id ?? null, name: m.name ?? '', language: m.language ?? 'en', category: (m.category ?? 'marketing').toLowerCase(), status: waStatus(m.status) ?? 'pending' as WaTemplateStatus,
    body, blanks: waBlanks(body), extras, paramNames: bodyNames, reason: waReason(m.rejected_reason) || null, quality: m.quality_score?.score ?? null,
  };
}

/** Everything that needs a value when the template is sent: the text's blanks first, then heading and buttons. */
export function waNeeds(t: Pick<WaTemplate, 'variables' | 'extras'>): string[] {
  const h = t.extras.header;
  return [...t.variables, ...(h?.format === 'TEXT' && waBlanks(h.text ?? '') && h.fill ? [h.fill] : []), ...(t.extras.buttons ?? []).filter((b) => b.fill && (b.type === 'COPY_CODE' || /\{\{1\}\}$/.test(b.url ?? ''))).map((b) => b.fill!)];
}

/** Why a template cannot be sent now, or null. */
export function waCannotSend(t: { status: string; body: string; variables: string[]; extras: WaExtras; headerKey?: string | null }): string | null {
  if (t.status !== 'approved') return `WhatsApp does not allow this template now: ${(WA_STATUS[t.status as WaTemplateStatus] ?? t.status).toLowerCase()}`;
  if (t.extras.cannot?.length) return `UBOS cannot send this template: it has ${t.extras.cannot.join(' and ')}`;
  if (waBlanks(t.body) !== t.variables.length) return 'Say what fills each blank of this template first';
  const h = t.extras.header;
  if (h?.format === 'TEXT' && waBlanks(h.text ?? '') && !h.fill) return 'Say what fills the blank in the heading first';
  if (isMediaHeader(h) && !t.headerKey) return 'Add the photo, video or document of this template first';
  if ((t.extras.buttons ?? []).some((b) => (b.type === 'URL' && /\{\{1\}\}$/.test(b.url ?? '') && !b.fill) || (b.type === 'COPY_CODE' && !b.fill && !b.example))) return 'Say what fills the blank in the button first';
  return null;
}

/** Meta refuses a value with new lines, tabs or many spaces, and an empty value. */
export const waValue = (v: string | null | undefined) => (v ?? '').replace(/[\n\r\t]+/g, ' ').replace(/ {4,}/g, '   ').trim().slice(0, 700) || '-';

/** The components for sending. `value` turns "name" or "text:Diwali" into the words for this person. */
export function waSendComponents(t: Pick<WaTemplate, 'variables' | 'extras' | 'paramNames'>, value: (fill: string) => string, media?: { id: string; name?: string | null } | null) {
  const c: Record<string, unknown>[] = [];
  const h = t.extras.header;
  if (h?.format === 'TEXT' && waBlanks(h.text ?? '') && h.fill) c.push({ type: 'header', parameters: [{ type: 'text', text: waValue(value(h.fill)).slice(0, 60) }] });
  if (isMediaHeader(h) && media) { const k = h.format.toLowerCase(); c.push({ type: 'header', parameters: [{ type: k, [k]: { id: media.id, ...(k === 'document' && media.name ? { filename: media.name } : {}) } }] }); }
  if (t.variables.length) c.push({ type: 'body', parameters: t.variables.map((v, i) => ({ type: 'text', ...(t.paramNames?.[i] ? { parameter_name: t.paramNames[i] } : {}), text: waValue(value(v)) })) });
  (t.extras.buttons ?? []).forEach((b, i) => {
    if (b.type === 'URL' && /\{\{1\}\}$/.test(b.url ?? '') && b.fill) c.push({ type: 'button', sub_type: 'url', index: String(i), parameters: [{ type: 'text', text: encodeURIComponent(waValue(value(b.fill))) }] });
    if (b.type === 'COPY_CODE') c.push({ type: 'button', sub_type: 'copy_code', index: String(i), parameters: [{ type: 'coupon_code', coupon_code: (b.fill ? value(b.fill) : b.example ?? '').replace(/[^A-Za-z0-9]/g, '').slice(0, 20) }] });
  });
  return c;
}

/** The message as the customer reads it, for the chat and for previews. */
export function waText(t: Pick<WaTemplate, 'body' | 'variables' | 'extras'>, value: (fill: string) => string) {
  const h = t.extras.header;
  const head = h?.format === 'TEXT' ? `*${(h.text ?? '').replace(BLANK, () => (h.fill ? value(h.fill) : ''))}*\n` : '';
  return `${head}${t.body.replace(BLANK, (_, n) => value(t.variables[Number(n) - 1] ?? ''))}${t.extras.footer ? `\n\n${t.extras.footer}` : ''}`;
}
