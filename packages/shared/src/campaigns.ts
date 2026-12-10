// Email campaigns (block builder → safe HTML email) and landing pages. Shared by the API, the web app and tests.

export type EmailBlock =
  | { type: 'heading'; text: string }
  | { type: 'text'; text: string }
  | { type: 'button'; label: string; url: string }
  | { type: 'image'; url: string; alt?: string; link?: string }
  | { type: 'divider' }
  | { type: 'spacer'; size?: number };
export const EMAIL_BLOCK_TYPES = { heading: 'Heading', text: 'Text', button: 'Button', image: 'Image', divider: 'Divider', spacer: 'Space' } as const;
export const MERGE_TAGS: Record<string, string> = { first_name: 'First name', name: 'Full name', city: 'City', org: 'Organization name' };

const esc = (s: string) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
export const safeUrl = (u: string) => { const v = String(u ?? '').trim(); return /^https?:\/\/[^\s"'<>]+$/i.test(v) && v.length <= 2000 ? v : null; };

/** Checks blocks from the builder; returns the clean list or the first problem. */
export function validateEmailBlocks(input: unknown): { blocks: EmailBlock[]; error?: string } {
  if (!Array.isArray(input) || !input.length) return { blocks: [], error: 'Add at least one block' };
  if (input.length > 60) return { blocks: [], error: 'At most 60 blocks' };
  const out: EmailBlock[] = [];
  for (const [i, raw] of input.entries()) {
    const b = (raw ?? {}) as Record<string, unknown>;
    const str = (k: string, max: number) => String(b[k] ?? '').slice(0, max);
    const n = i + 1;
    switch (b.type) {
      case 'heading': if (!str('text', 200).trim()) return { blocks: [], error: `Block ${n}: the heading is empty` }; out.push({ type: 'heading', text: str('text', 200) }); break;
      case 'text': if (!str('text', 5000).trim()) return { blocks: [], error: `Block ${n}: the text is empty` }; out.push({ type: 'text', text: str('text', 5000) }); break;
      case 'button': {
        const url = safeUrl(str('url', 2000));
        if (!str('label', 80).trim() || !url) return { blocks: [], error: `Block ${n}: a button needs a label and a link starting with https://` };
        out.push({ type: 'button', label: str('label', 80), url }); break;
      }
      case 'image': {
        const url = safeUrl(str('url', 2000));
        if (!url) return { blocks: [], error: `Block ${n}: an image needs a picture link starting with https://` };
        const link = b.link ? safeUrl(str('link', 2000)) : null;
        out.push({ type: 'image', url, alt: str('alt', 200), ...(link ? { link } : {}) }); break;
      }
      case 'divider': out.push({ type: 'divider' }); break;
      case 'spacer': out.push({ type: 'spacer', size: Math.min(80, Math.max(8, Number(b.size) || 24)) }); break;
      default: return { blocks: [], error: `Block ${n}: unknown type` };
    }
  }
  return { blocks: out };
}

/** {{first_name}} {{name}} {{city}} {{org}} — unknown tags are removed; values are escaped later. */
export function fillTags(text: string, v: { name?: string | null; city?: string | null; org?: string | null }) {
  const first = (v.name ?? '').trim().split(/\s+/)[0] ?? '';
  const map: Record<string, string> = { first_name: first || 'there', name: v.name ?? '', city: v.city ?? '', org: v.org ?? '' };
  return String(text ?? '').replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (_, k: string) => map[k.toLowerCase()] ?? '');
}

/** Text with **bold** and [label](https://link) — escaped first, so nothing else becomes HTML. */
function inline(text: string, link: (u: string) => string, color: string) {
  return esc(text)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]{1,200})\]\((https?:\/\/[^\s)]{1,1900})\)/g, (_, label: string, url: string) => `<a href="${esc(link(url.replace(/&amp;/g, '&')))}" style="color:${color}">${label}</a>`)
    .replace(/\n/g, '<br>');
}

export interface RenderOptions {
  brandColor?: string; org: string; preheader?: string;
  person?: { name?: string | null; city?: string | null };
  wrapLink?: (url: string) => string; // click tracking
  openPixelUrl?: string; unsubscribeUrl?: string; footer?: string;
}

/** Builds the email (table layout, inline styles, as email programs need) and its plain-text version. */
export function renderEmail(blocks: EmailBlock[], o: RenderOptions) {
  const color = /^#[0-9a-f]{6}$/i.test(o.brandColor ?? '') ? o.brandColor! : '#5b3fd6';
  const link = o.wrapLink ?? ((u: string) => u);
  const tag = (s: string) => fillTags(s, { ...o.person, org: o.org });
  const rows: string[] = [];
  const text: string[] = [];
  for (const b of blocks) {
    if (b.type === 'heading') { rows.push(`<h1 style="margin:0 0 12px;font-size:24px;line-height:1.3;color:#1b1740">${esc(tag(b.text))}</h1>`); text.push(tag(b.text).toUpperCase(), ''); }
    else if (b.type === 'text') { rows.push(`<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#33304a">${inline(tag(b.text), link, color)}</p>`); text.push(tag(b.text).replace(/\*\*/g, '').replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)'), ''); }
    else if (b.type === 'button') { rows.push(`<p style="margin:6px 0 18px"><a href="${esc(link(b.url))}" style="display:inline-block;background:${color};color:#ffffff;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:8px;font-size:15px">${esc(tag(b.label))}</a></p>`); text.push(`${tag(b.label)}: ${b.url}`, ''); }
    else if (b.type === 'image') { const img = `<img src="${esc(b.url)}" alt="${esc(b.alt ?? '')}" style="max-width:100%;height:auto;border:0;display:block;border-radius:8px">`; rows.push(`<p style="margin:0 0 14px">${b.link ? `<a href="${esc(link(b.link))}">${img}</a>` : img}</p>`); if (b.alt) text.push(`[${b.alt}]`, ''); }
    else if (b.type === 'divider') { rows.push('<hr style="border:0;border-top:1px solid #e4e2ec;margin:18px 0">'); text.push('—', ''); }
    else rows.push(`<div style="height:${b.size ?? 24}px;line-height:${b.size ?? 24}px">&nbsp;</div>`);
  }
  const foot = [o.footer ? esc(o.footer) : esc(o.org), o.unsubscribeUrl ? `<a href="${esc(o.unsubscribeUrl)}" style="color:#77738f">Unsubscribe</a>` : ''].filter(Boolean).join(' · ');
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>`
    + `<body style="margin:0;padding:0;background:#f4f3f8;font-family:Arial,Helvetica,sans-serif">`
    + (o.preheader ? `<div style="display:none;max-height:0;overflow:hidden">${esc(tag(o.preheader))}</div>` : '')
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f3f8"><tr><td align="center" style="padding:24px 12px">`
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:12px;border-top:4px solid ${color}"><tr><td style="padding:28px 28px 12px">${rows.join('')}</td></tr></table>`
    + `<p style="font-size:12px;color:#77738f;margin:14px 0 0">${foot}</p>`
    + (o.openPixelUrl ? `<img src="${esc(o.openPixelUrl)}" width="1" height="1" alt="" style="display:block;border:0">` : '')
    + `</td></tr></table></body></html>`;
  const plain = [...text, '—', o.footer ?? o.org, ...(o.unsubscribeUrl ? [`Unsubscribe: ${o.unsubscribeUrl}`] : [])].join('\n');
  return { html, text: plain };
}

/** Adds utm_source/medium/campaign to a link unless it already has them. */
export function withUtm(url: string, campaign: string) {
  try {
    const u = new URL(url);
    if (!u.searchParams.has('utm_source')) u.searchParams.set('utm_source', 'ubos');
    if (!u.searchParams.has('utm_medium')) u.searchParams.set('utm_medium', 'email');
    if (!u.searchParams.has('utm_campaign')) u.searchParams.set('utm_campaign', campaign);
    return u.toString();
  } catch { return url; }
}

/** Predictive send time: the hour (India time) a person most often opened emails; else the organization's; else 10 am. */
export function bestHour(personOpenHours: number[], orgOpenHours: number[] = []) {
  const mode = (hs: number[]) => {
    if (!hs.length) return null;
    const c = new Map<number, number>();
    for (const h of hs) if (h >= 0 && h <= 23) c.set(h, (c.get(h) ?? 0) + 1);
    return [...c].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? null;
  };
  const h = mode(personOpenHours) ?? mode(orgOpenHours) ?? 10;
  return Math.min(21, Math.max(8, h)); // never at night
}

/** The next time at `hour` (India time) at or after `from`. */
export function nextAtHour(from: Date, hour: number) {
  const IST = 330 * 60_000;
  const local = new Date(from.getTime() + IST);
  let at = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), hour) - IST;
  if (at < from.getTime()) at += 86_400_000;
  return new Date(at);
}

/** The hour (0–23, India time) of an instant. */
export const istHour = (d: Date) => new Date(d.getTime() + 330 * 60_000).getUTCHours();

// ── Landing pages ──

export type LandingBlock =
  | { type: 'hero'; headline: string; sub?: string; image?: string; button?: string }
  | { type: 'text'; text: string }
  | { type: 'bullets'; items: string[] }
  | { type: 'image'; url: string; alt?: string }
  | { type: 'testimonial'; quote: string; author: string }
  | { type: 'form'; formSlug: string }
  | { type: 'button'; label: string; url: string };
export const LANDING_BLOCK_TYPES = { hero: 'Hero (headline)', text: 'Text', bullets: 'Bullet points', image: 'Image', testimonial: 'Testimonial', form: 'Enquiry form', button: 'Button link' } as const;

export function validateLandingBlocks(input: unknown): { blocks: LandingBlock[]; error?: string } {
  if (!Array.isArray(input) || !input.length) return { blocks: [], error: 'Add at least one block' };
  if (input.length > 40) return { blocks: [], error: 'At most 40 blocks' };
  const out: LandingBlock[] = [];
  for (const [i, raw] of input.entries()) {
    const b = (raw ?? {}) as Record<string, unknown>;
    const str = (k: string, max: number) => String(b[k] ?? '').slice(0, max).trim();
    const n = i + 1;
    if (b.type === 'hero') { if (!str('headline', 160)) return { blocks: [], error: `Block ${n}: the headline is empty` }; const image = b.image ? safeUrl(str('image', 2000)) : null; out.push({ type: 'hero', headline: str('headline', 160), sub: str('sub', 400), ...(image ? { image } : {}), button: str('button', 60) }); }
    else if (b.type === 'text') { if (!str('text', 5000)) return { blocks: [], error: `Block ${n}: the text is empty` }; out.push({ type: 'text', text: str('text', 5000) }); }
    else if (b.type === 'bullets') { const items = (Array.isArray(b.items) ? b.items : []).map((x) => String(x ?? '').trim().slice(0, 200)).filter(Boolean).slice(0, 12); if (!items.length) return { blocks: [], error: `Block ${n}: add at least one point` }; out.push({ type: 'bullets', items }); }
    else if (b.type === 'image') { const url = safeUrl(str('url', 2000)); if (!url) return { blocks: [], error: `Block ${n}: an image needs a link starting with https://` }; out.push({ type: 'image', url, alt: str('alt', 200) }); }
    else if (b.type === 'testimonial') { if (!str('quote', 600) || !str('author', 100)) return { blocks: [], error: `Block ${n}: a testimonial needs the words and who said them` }; out.push({ type: 'testimonial', quote: str('quote', 600), author: str('author', 100) }); }
    else if (b.type === 'form') { if (!/^[a-z0-9-]{2,60}$/.test(str('formSlug', 60))) return { blocks: [], error: `Block ${n}: choose a form` }; out.push({ type: 'form', formSlug: str('formSlug', 60) }); }
    else if (b.type === 'button') { const url = safeUrl(str('url', 2000)); if (!str('label', 60) || !url) return { blocks: [], error: `Block ${n}: a button needs a label and a link starting with https://` }; out.push({ type: 'button', label: str('label', 60), url }); }
    else return { blocks: [], error: `Block ${n}: unknown type` };
  }
  if (out.filter((b) => b.type === 'form').length > 1) return { blocks: [], error: 'A page can have one enquiry form' };
  return { blocks: out };
}

export const slugify = (s: string) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'page';

/** Attribution captured on a landing page visit: UTM tags, ad click ids, referrer. */
export const ATTRIBUTION_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'gclid', 'fbclid', 'referrer', 'landing_page'] as const;
