// Full website (8.9): pages made of blocks, the business's look and contact details, and its own domain.
// One list of blocks (SITE_BLOCKS) drives the check on the server, the editor and the drawing, so they cannot differ.
import { slugify } from './campaigns';

export const SITE_LIMITS = { pages: 20, blocks: 40, images: 200, imageBytes: 2 * 1024 * 1024, domains: 5, nameMax: 80 } as const;

// ── Blocks ──
export type SiteFieldKind = 'line' | 'long' | 'link' | 'picture' | 'video' | 'form';
export interface SiteField { key: string; label: string; kind: SiteFieldKind; max: number; required?: boolean }
export interface SiteBlockDef { label: string; fields: SiteField[]; list?: { label: string; max: number; fields: SiteField[] } }
const line = (key: string, label: string, max: number, required = false): SiteField => ({ key, label, kind: 'line', max, required });
const long = (key: string, label: string, max: number, required = false): SiteField => ({ key, label, kind: 'long', max, required });
const picture = (key: string, label: string, required = false): SiteField => ({ key, label, kind: 'picture', max: 2000, required });
const link = (key: string, label: string, required = false): SiteField => ({ key, label, kind: 'link', max: 2000, required });
const TITLE = line('title', 'Heading', 160);

export const SITE_BLOCKS = {
  hero: { label: 'Big headline', fields: [line('headline', 'Headline', 160, true), long('sub', 'Line under it', 400), picture('image', 'Background picture'), line('button', 'Button', 60), link('link', 'Button opens')] },
  text: { label: 'Text', fields: [TITLE, long('text', 'Text', 5000, true), picture('image', 'Picture')] },
  cards: { label: 'Services', fields: [TITLE], list: { label: 'Service', max: 24, fields: [line('title', 'Name', 120, true), long('text', 'Details', 600), line('price', 'Price', 40), picture('image', 'Picture'), link('link', 'Opens')] } },
  bullets: { label: 'Points', fields: [TITLE], list: { label: 'Point', max: 12, fields: [line('text', 'Point', 200, true)] } },
  gallery: { label: 'Photos', fields: [TITLE], list: { label: 'Photo', max: 24, fields: [picture('image', 'Picture', true), line('alt', 'What is in the photo', 200)] } },
  quotes: { label: 'What customers say', fields: [TITLE], list: { label: 'Customer', max: 12, fields: [long('quote', 'Their words', 600, true), line('author', 'Name, city', 100, true)] } },
  faq: { label: 'Questions and answers', fields: [TITLE], list: { label: 'Question', max: 20, fields: [line('q', 'Question', 200, true), long('a', 'Answer', 1500, true)] } },
  video: { label: 'Video', fields: [TITLE, { key: 'url', label: 'YouTube or Vimeo link', kind: 'video', max: 300, required: true }] },
  form: { label: 'Enquiry form', fields: [TITLE, { key: 'formSlug', label: 'Web form', kind: 'form', max: 60, required: true }] },
  contact: { label: 'Contact details', fields: [TITLE, long('text', 'Text', 600)] },
  button: { label: 'Button', fields: [line('label', 'Button', 60, true), link('link', 'Opens', true)] },
} as const satisfies Record<string, SiteBlockDef>;
export type SiteBlockType = keyof typeof SITE_BLOCKS;
export type SiteItem = Record<string, string>;
export interface SiteBlock { type: SiteBlockType; items?: SiteItem[]; [field: string]: string | SiteItem[] | undefined }
export const siteBlockDef = (type: string): SiteBlockDef | null => (Object.hasOwn(SITE_BLOCKS, type) ? SITE_BLOCKS[type as SiteBlockType] : null);

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const FILE = new RegExp(`^file:(${UUID})$`);
const https = (v: string) => { try { const u = new URL(v); return u.protocol === 'https:' && !u.username && !u.password ? u.toString() : null; } catch { return null; } };
/** A web address, a page of the same site (/about), tel: or mailto:. Anything else (javascript:, data:) is refused. */
export function siteLink(v: string): string | null {
  const s = v.trim();
  if (/^\/(?:[a-z0-9-]{1,60})?$/.test(s)) return s;
  const tel = /^tel:(\+?[\d\s()-]{5,20})$/i.exec(s);
  if (tel) return `tel:${tel[1].replace(/[^\d+]/g, '')}`;
  if (/^mailto:[^\s?&<>"']+@[^\s?&<>"']+$/i.test(s)) return s;
  return https(s);
}
/** An uploaded picture is kept as file:<id>, so it keeps working if UBOS moves to another address. */
export const sitePicture = (v: string): string | null => (FILE.test(v) ? v : https(v));
export const pictureSrc = (v: string | undefined, api: string): string => { const m = FILE.exec(v ?? ''); return m ? `${api}/public/site-images/${m[1]}` : v ?? ''; };
export const pictureId = (v: string): string | null => FILE.exec(v)?.[1] ?? null;
/** The player address of a YouTube or Vimeo link (without tracking cookies until it is played), or null. */
export function videoEmbed(v: string): string | null {
  let u: URL;
  try { u = new URL(v); } catch { return null; }
  const host = u.hostname.replace(/^(www|m)\./, '');
  const id = host === 'youtu.be' ? u.pathname.slice(1) : host === 'youtube.com' ? u.searchParams.get('v') ?? /^\/(?:embed|shorts|live)\/([\w-]+)/.exec(u.pathname)?.[1] ?? '' : '';
  if (/^[\w-]{6,20}$/.test(id)) return `https://www.youtube-nocookie.com/embed/${id}`;
  const vimeo = host === 'vimeo.com' ? /^\/(\d{5,12})/.exec(u.pathname)?.[1] : null;
  return vimeo ? `https://player.vimeo.com/video/${vimeo}?dnt=1` : null;
}

const WRONG: Record<SiteFieldKind, string> = { line: '', long: '', link: 'must start with https://, tel:, mailto: or be a page like /about', picture: 'must be an uploaded picture or start with https://', video: 'must be a YouTube or Vimeo link', form: 'must be one of your web forms' };
function readFields(raw: unknown, fields: readonly SiteField[]): { out: SiteItem } | { error: string } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out: SiteItem = {};
  for (const f of fields) {
    const text = typeof r[f.key] === 'string' ? (r[f.key] as string).slice(0, f.max).trim() : '';
    if (!text) { if (f.required) return { error: `“${f.label}” is empty` }; continue; }
    const v = f.kind === 'link' ? siteLink(text) : f.kind === 'picture' ? sitePicture(text) : f.kind === 'video' ? (videoEmbed(text) ? text : null) : f.kind === 'form' ? (/^[a-z0-9-]{2,60}$/.test(text) ? text : null) : text;
    if (v === null) return { error: `“${f.label}” ${WRONG[f.kind]}` };
    out[f.key] = v;
  }
  return { out };
}
/** Keeps only known blocks and fields, in the right form. The first problem is told in words. */
export function validateSiteBlocks(input: unknown): { blocks: SiteBlock[]; error?: string } {
  if (!Array.isArray(input)) return { blocks: [], error: 'Send a list of blocks' };
  if (input.length > SITE_LIMITS.blocks) return { blocks: [], error: `At most ${SITE_LIMITS.blocks} blocks on a page` };
  const blocks: SiteBlock[] = [];
  for (const [i, raw] of input.entries()) {
    const type = String((raw as { type?: unknown } | null)?.type ?? '');
    const def = siteBlockDef(type);
    if (!def) return { blocks: [], error: `Block ${i + 1}: unknown type` };
    const bad = (text: string) => ({ blocks: [], error: `Block ${i + 1} (${def.label}): ${text}` });
    const own = readFields(raw, def.fields);
    if ('error' in own) return bad(own.error);
    const b: SiteBlock = { type: type as SiteBlockType, ...own.out };
    if (def.list) {
      const list = (raw as { items?: unknown }).items;
      if (!Array.isArray(list) || !list.length) return bad('add at least one');
      if (list.length > def.list.max) return bad(`at most ${def.list.max}`);
      b.items = [];
      for (const [j, x] of list.entries()) { const it = readFields(x, def.list.fields); if ('error' in it) return bad(`${def.list.label} ${j + 1}: ${it.error}`); b.items.push(it.out); }
    }
    blocks.push(b);
  }
  if (blocks.filter((b) => b.type === 'form').length > 1) return { blocks: [], error: 'A page can have one enquiry form' };
  return { blocks };
}
/** Ids of the uploaded pictures a page or the logo uses. */
export const picturesIn = (v: unknown): string[] => [...new Set([...JSON.stringify(v ?? null).matchAll(new RegExp(`"file:(${UUID})"`, 'g'))].map((m) => m[1]))];

// ── The site ──
export const SITE_SOCIALS = { instagram: 'Instagram', facebook: 'Facebook', youtube: 'YouTube', linkedin: 'LinkedIn', x: 'X' } as const;
export type SiteSocial = keyof typeof SITE_SOCIALS;
export interface SiteInfo { tagline: string; logo: string; phone: string; whatsapp: string; email: string; address: string; hours: string; mapUrl: string; footer: string; socials: Partial<Record<SiteSocial, string>> }
export const EMPTY_SITE_INFO: SiteInfo = { tagline: '', logo: '', phone: '', whatsapp: '', email: '', address: '', hours: '', mapUrl: '', footer: '', socials: {} };
export interface SitePage { slug: string; title: string; inMenu: boolean; seoTitle: string; seoDescription: string; blocks: SiteBlock[] }
export interface SiteView { org: string; slug: string; name: string; color: string; language: 'en' | 'hi'; info: SiteInfo; pages: SitePage[] }

/** wa.me link; a ten-digit Indian number gets 91 in front. */
export function whatsappLink(n: string): string | null {
  const d = n.replace(/\D/g, '').replace(/^0+/, '');
  return d.length < 8 || d.length > 15 ? null : `https://wa.me/${d.length === 10 ? `91${d}` : d}`;
}
/** Black or white letters, whichever reads better on a colour. */
export function inkOn(hex: string): '#ffffff' | '#111111' {
  const [r, g, b] = [1, 3, 5].map((i) => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.3 ? '#111111' : '#ffffff';
}
/** What a search engine shows for a page: its own words, or the first text on it. */
export function siteMeta(site: Pick<SiteView, 'name' | 'info'>, page: SitePage): { title: string; description: string } {
  const first = page.blocks.map((b) => (b.type === 'hero' ? b.sub : b.type === 'text' ? b.text : '')).find((x): x is string => typeof x === 'string' && !!x);
  const d = (page.seoDescription || first || site.info.tagline || site.name).replace(/\s+/g, ' ');
  return { title: page.seoTitle || (page.slug ? `${page.title} | ${site.name}` : site.info.tagline ? `${site.name} | ${site.info.tagline}` : site.name), description: d.length > 160 ? `${d.slice(0, 157).trimEnd()}…` : d };
}

// ── First version of a site ──
/** The words of a new site: from AI, or empty (then plain starting text is used). */
export interface SiteWords { headline: string; sub: string; about: string; services: { title: string; text: string }[]; points: string[]; faq: { q: string; a: string }[] }
const text = { type: 'string' } as const;
const listOf = (properties: Record<string, typeof text>) => ({ type: 'array', items: { type: 'object', additionalProperties: false, required: Object.keys(properties), properties } }) as const;
export const SITE_WORDS_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['headline', 'sub', 'about', 'services', 'points', 'faq'],
  properties: { headline: text, sub: text, about: text, services: listOf({ title: text, text }), points: { type: 'array', items: text }, faq: listOf({ q: text, a: text }) },
} as const;
const tidy = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[<>]/g, ' ').trim().slice(0, max) : '');
export function readSiteWords(r: unknown): SiteWords {
  const o = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
  const pairs = (v: unknown, a: string, b: string, am: number, bm: number, max: number) => (Array.isArray(v) ? v : []).map((x) => [tidy(x?.[a], am), tidy(x?.[b], bm)]).filter(([x, y]) => x && y).slice(0, max);
  return {
    headline: tidy(o.headline, 160), sub: tidy(o.sub, 400), about: tidy(o.about, 3000), points: (Array.isArray(o.points) ? o.points : []).map((x) => tidy(x, 200)).filter(Boolean).slice(0, 6),
    services: pairs(o.services, 'title', 'text', 120, 600, 9).map(([title, t]) => ({ title, text: t })), faq: pairs(o.faq, 'q', 'a', 200, 1500, 8).map(([q, a]) => ({ q, a })),
  };
}
const START = {
  en: {
    home: 'Home', about: 'About us', services: 'Services', contact: 'Contact', call: 'Contact us', ask: 'Send an enquiry', why: 'Why choose us', faq: 'Questions and answers', see: 'See all services',
    sub: 'Write in one line what you do and for whom.', aboutText: 'Tell visitors who you are, when you started and what you are proud of.', points: ['First reason to choose you', 'Second reason', 'Third reason'], service: 'Your service', serviceText: 'What the customer gets, in one or two lines.',
  },
  hi: {
    home: 'होम', about: 'हमारे बारे में', services: 'सेवाएँ', contact: 'संपर्क', call: 'संपर्क करें', ask: 'पूछताछ भेजें', why: 'हमें क्यों चुनें', faq: 'सवाल और जवाब', see: 'सभी सेवाएँ देखें',
    sub: 'एक लाइन में लिखें कि आप क्या करते हैं और किसके लिए।', aboutText: 'बताएँ कि आप कौन हैं, कब से काम कर रहे हैं और आपकी ख़ास बात क्या है।', points: ['आपको चुनने का पहला कारण', 'दूसरा कारण', 'तीसरा कारण'], service: 'आपकी सेवा', serviceText: 'ग्राहक को क्या मिलेगा, एक-दो लाइन में।',
  },
} as const;
/** Four pages to begin with: home, about, services and contact. */
export function starterPages(name: string, language: 'en' | 'hi', formSlug: string | null, words?: SiteWords): SitePage[] {
  const w = START[language];
  const services = words?.services.length ? words.services : [1, 2, 3].map((n) => ({ title: `${w.service} ${n}`, text: w.serviceText }));
  const about = words?.about || w.aboutText;
  const page = (slug: string, title: string, blocks: SiteBlock[]): SitePage => ({ slug, title, inMenu: true, seoTitle: '', seoDescription: '', blocks });
  return [
    page('', w.home, [
      { type: 'hero', headline: words?.headline || name, sub: words?.sub || w.sub, button: w.call, link: '/contact' },
      { type: 'cards', title: w.services, items: services.slice(0, 3).map((s) => ({ ...s })) },
      { type: 'button', label: w.see, link: '/services' },
      { type: 'bullets', title: w.why, items: (words?.points.length ? words.points : w.points).map((x) => ({ text: x })) },
      ...(words?.faq.length ? [{ type: 'faq', title: w.faq, items: words.faq.map((x) => ({ ...x })) } as SiteBlock] : []),
      { type: 'contact', title: w.contact },
    ]),
    page('about', w.about, [{ type: 'text', title: w.about, text: about }, { type: 'button', label: w.call, link: '/contact' }]),
    page('services', w.services, [{ type: 'cards', title: w.services, items: services.map((s) => ({ ...s })) }, { type: 'button', label: w.call, link: '/contact' }]),
    page('contact', w.contact, [{ type: 'contact', title: w.contact }, ...(formSlug ? [{ type: 'form', title: w.ask, formSlug } as SiteBlock] : [])]),
  ];
}
/** A free page address made from its title. */
export function pageSlug(title: string, taken: string[]): string {
  const base = slugify(title);
  for (let i = 1; ; i++) { const s = i === 1 ? base : `${base.slice(0, 55)}-${i}`; if (!taken.includes(s)) return s; }
}

// ── Own domain ──
/** The part of a host people buy: example.co.in from shop.example.co.in. Knows the two-part endings used in India and a few others. */
const TWO_PART = /\.(?:(?:co|net|org|gen|firm|ind|ac|edu|res|gov|nic)\.in|(?:co|org|me|ltd|plc)\.uk|(?:com|net|org)\.(?:au|sg|my|np|bd|pk|lk)|co\.(?:nz|za|jp|ke))$/;
export function apexOf(host: string): string { return host.split('.').slice(TWO_PART.test(host) ? -3 : -2).join('.'); }
/** Host name from what a person typed (https://www.Shop.in/ → shop.in), or null. Hindi names become their xn-- form. */
export function cleanHost(input: string): string | null {
  const s = input.trim().replace(/^[a-z]+:\/\//i, '').split(/[/?#\s]/)[0];
  if (!s || s.includes('@') || s.includes(':')) return null;
  let h: string;
  try { h = new URL(`https://${s}`).hostname.toLowerCase().replace(/\.$/, '').replace(/^www\./, ''); } catch { return null; }
  if (h.length > 200 || !/^(?:(?!-)[a-z0-9-]{1,63}(?<!-)\.)+(?!-)(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/.test(h)) return null;
  return /\.(?:localhost|local|internal|test|invalid|arpa|onion)$/.test(h) ? null : h;
}
/** Is this one of UBOS's own addresses (or a computer / private network address)? Everything else is a customer's domain. */
export function isOwnHost(host: string, siteUrl: string): boolean {
  const h = host.toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
  if (!h || !h.includes('.') || h.endsWith('.localhost') || h.startsWith('[') || /^[\d.]+$/.test(h)) return true;
  let own: string;
  try { own = new URL(siteUrl).hostname.toLowerCase(); } catch { return true; }
  if (!own.includes('.') || /^[\d.]+$/.test(own)) return true; // no public address set: customer domains are off
  const root = own.replace(/^www\./, '');
  return h === root || h.endsWith(`.${root}`) || h.endsWith(`.${apexOf(root)}`) || h === apexOf(root);
}
export const DOMAIN_STATUS = { dns: 'Waiting for DNS', waiting: 'Being switched on', live: 'Live', off: 'Removed' } as const;
export type DomainStatus = keyof typeof DOMAIN_STATUS;
export interface DnsRecord { type: 'A' | 'CNAME' | 'TXT'; name: string; value: string }
export const DOMAIN_TXT = '_ubos';
export const domainTxt = (token: string) => `ubos-verify=${token}`;
/** What to type in the DNS page of the company the domain was bought from. */
export function dnsRecords(host: string, ip: string, token: string): DnsRecord[] {
  const apex = apexOf(host), sub = host === apex ? '' : host.slice(0, -apex.length - 1);
  return [
    { type: 'A', name: sub || '@', value: ip }, ...(sub ? [] : [{ type: 'CNAME' as const, name: 'www', value: host }]),
    { type: 'TXT', name: sub ? `${DOMAIN_TXT}.${sub}` : DOMAIN_TXT, value: domainTxt(token) },
  ];
}
