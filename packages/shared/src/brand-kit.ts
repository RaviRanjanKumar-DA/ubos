// Brand kit (8.8): name ideas, logos drawn from a small set of safe parts, visiting card and letterhead.
// A logo is a list of choices (picture, shape, letters, colours, layout), never drawing code from a user or from AI.
import { LOGO_ICONS, type LogoIcon } from './logo-icons';

// ── Parts ──
/** Every font has English and Hindi letters. `key` is also the file name in apps/web/public/fonts/brand. */
export const LOGO_FONTS = {
  poppins: { label: 'Modern', weight: 700 }, 'baloo-2': { label: 'Friendly', weight: 700 }, mukta: { label: 'Simple', weight: 600 },
  'tiro-devanagari-hindi': { label: 'Classic', weight: 400 }, 'yatra-one': { label: 'Handmade', weight: 400 }, 'rozha-one': { label: 'Bold and rich', weight: 400 },
} as const;
export type LogoFont = keyof typeof LOGO_FONTS;
export const LOGO_LAYOUTS = { side: 'Picture beside the name', stacked: 'Picture above the name', text: 'Name only' } as const;
export type LogoLayout = keyof typeof LOGO_LAYOUTS;
export const LOGO_SHAPES = { none: 'No shape', circle: 'Circle', rounded: 'Square', shield: 'Shield', hexagon: 'Hexagon' } as const;
export type LogoShape = keyof typeof LOGO_SHAPES;
/** Main and second colour. The main one is dark enough to read on white paper. */
export const LOGO_PALETTES = {
  green: ['#0f5c4a', '#e08a1e'], blue: ['#1d4ed8', '#f59e0b'], navy: ['#14274e', '#c8102e'], maroon: ['#7a1f2b', '#c79a3b'], red: ['#c62828', '#263238'], orange: ['#c2410c', '#14532d'],
  purple: ['#5b21b6', '#db2777'], pink: ['#be185d', '#6d28d9'], teal: ['#0f766e', '#1e3a5f'], brown: ['#6b3e1d', '#a16207'], black: ['#1f2937', '#b45309'], sky: ['#0369a1', '#15803d'],
} as const;
export type LogoPalette = keyof typeof LOGO_PALETTES;

/** `letters` shows the first letters of the name in place of a picture. */
export interface LogoSpec { name: string; tagline: string; icon: LogoIcon | 'letters'; shape: LogoShape; font: LogoFont; layout: LogoLayout; color: string; accent: string }
export type LogoInk = 'color' | 'black' | 'white';
export const LOGO_ICON_KEYS = Object.keys(LOGO_ICONS) as LogoIcon[];
export const BRAND = { nameMax: 40, taglineMax: 60, logoBytes: 2 * 1024 * 1024 } as const;

// ── Drawing ──
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** First letters of the first two words; a Hindi letter keeps its matra. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).slice(0, 2);
  const seg = new Intl.Segmenter('hi', { granularity: 'grapheme' });
  return words.map((w) => [...seg.segment(w.replace(/^[^\p{L}\p{N}]+/u, ''))][0]?.segment ?? '').join('').toUpperCase();
}
const SHAPE: Record<Exclude<LogoShape, 'none'>, string> = {
  circle: '<circle cx="50" cy="50" r="50"/>', rounded: '<rect width="100" height="100" rx="22"/>',
  shield: '<path d="M50 0 94 14v34c0 27-18 43-44 52C24 91 6 75 6 48V14Z"/>', hexagon: '<path d="M50 0 93.3 25v50L50 100 6.7 75V25Z"/>',
};
export type MeasureText = (text: string, size: number) => number;

/** The mark in a 100×100 box. */
function mark(s: LogoSpec, main: string, on: string, measure: MeasureText, family: string): string {
  const bare = s.shape === 'none';
  const ink = bare ? main : on;
  const inner = s.icon === 'letters'
    ? (() => { const t = initials(s.name); const size = Math.min(bare ? 84 : 52, ((bare ? 100 : 62) / Math.max(1, measure(t, 100))) * 100); return `<text x="50" y="${(50 + size * 0.35).toFixed(1)}" font-size="${size.toFixed(1)}" text-anchor="middle" fill="${ink}" font-family="${family}">${esc(t)}</text>`; })()
    : `<g transform="translate(${bare ? '2 2) scale(4)' : '22 22) scale(2.333)'}" fill="none" stroke="${ink}" stroke-width="${bare ? 1.9 : 2}" stroke-linecap="round" stroke-linejoin="round">${LOGO_ICONS[s.icon]}</g>`;
  return `${bare ? '' : `<g fill="${main}">${SHAPE[s.shape as Exclude<LogoShape, 'none'>]}</g>`}${inner}`;
}

/**
 * The logo as an SVG picture with a clear background. `measure` gives the width of the name in the chosen font; `fontCss`
 * holds the font itself, so the picture looks the same on every computer.
 */
export function logoSvg(s: LogoSpec, measure: MeasureText, opts: { ink?: LogoInk; fontCss?: string } = {}): { svg: string; width: number; height: number } {
  const ink = opts.ink ?? 'color';
  const main = ink === 'black' ? '#111111' : ink === 'white' ? '#ffffff' : s.color;
  const second = ink === 'color' ? s.accent : main;
  const on = ink === 'white' ? '#111111' : '#ffffff';
  const family = `brand-${s.font}`;
  const name = s.name.trim() || 'Name', tag = s.tagline.trim();
  const SIZE = 72, PAD = 24, GAP = 28;
  const nameW = measure(name, SIZE);
  // A long tagline gets smaller letters instead of making the logo wider than its name.
  const tagSize = tag ? Math.min(26, Math.max(13, (26 * Math.max(nameW, 260)) / Math.max(1, measure(tag, 26)))) : 0;
  const tagW = tag ? measure(tag, tagSize) : 0;
  const textW = Math.max(nameW, tagW);
  const textH = SIZE * 1.15 + (tag ? tagSize * 1.6 : 0);
  const text = (x: number, top: number, anchor: 'start' | 'middle') => `<text x="${x.toFixed(1)}" y="${(top + SIZE * 0.88).toFixed(1)}" font-size="${SIZE}" text-anchor="${anchor}" fill="${main}">${esc(name)}</text>`
    + (tag ? `<text x="${x.toFixed(1)}" y="${(top + SIZE * 1.15 + tagSize * 1.1).toFixed(1)}" font-size="${tagSize.toFixed(1)}" text-anchor="${anchor}" fill="${second}">${esc(tag)}</text>` : '');
  let body: string, width: number, height: number;
  if (s.layout === 'side') {
    const m = 118; height = Math.max(m, textH) + PAD * 2; width = PAD * 2 + m + GAP + textW;
    body = `<g transform="translate(${PAD} ${((height - m) / 2).toFixed(1)}) scale(${m / 100})">${mark(s, main, on, measure, family)}</g>${text(PAD + m + GAP, (height - textH) / 2, 'start')}`;
  } else if (s.layout === 'stacked') {
    const m = 150; width = Math.max(m, textW) + PAD * 2; height = PAD * 2 + m + 18 + textH;
    body = `<g transform="translate(${((width - m) / 2).toFixed(1)} ${PAD}) scale(${m / 100})">${mark(s, main, on, measure, family)}</g>${text(width / 2, PAD + m + 18, 'middle')}`;
  } else {
    width = textW + PAD * 2; height = textH + PAD * 2 + 16;
    body = `${text(width / 2, PAD, 'middle')}<rect x="${(width / 2 - 36).toFixed(1)}" y="${(PAD + textH + 8).toFixed(1)}" width="72" height="7" rx="3.5" fill="${second}"/>`;
  }
  const w = Math.ceil(width), h = Math.ceil(height);
  const css = opts.fontCss ? `<style>${opts.fontCss.replace(/</g, '')}</style>` : '';
  return { width: w, height: h, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="${family}" font-weight="${LOGO_FONTS[s.font].weight}">${css}${body}</svg>` };
}

// ── Ideas without AI ──
const WORDS: [RegExp, LogoIcon[]][] = [
  [/vastu|astro|jyotish|numerolog|वास्तु|ज्योतिष/i, ['compass', 'sun', 'star', 'home']], [/coach|teach|school|class|tuition|course|train|कोचिंग|स्कूल|क्लास/i, ['study', 'book', 'idea']],
  [/clinic|doctor|health|hospital|medic|dent|क्लिनिक|डॉक्टर|दवा/i, ['health', 'care', 'heart']], [/food|restaurant|hotel|kitchen|tiffin|sweet|bakery|खाना|मिठाई|टिफिन/i, ['food', 'coffee', 'fire']],
  [/cloth|fashion|tailor|boutique|saree|कपड़|बुटीक/i, ['fashion', 'bag', 'gem']], [/salon|beauty|parlou?r|makeup|सैलून|पार्लर/i, ['beauty', 'flower', 'spark']], [/jewel|gold|ज्वेल|सोना/i, ['gem', 'crown', 'star']],
  [/real estate|property|builder|construct|interior|प्रॉपर्टी|मकान/i, ['building', 'home', 'hammer']], [/repair|service|plumb|electric|मरम्मत|बिजली/i, ['tools', 'plug', 'hammer']], [/transport|courier|logistic|travel|taxi|ट्रांसपोर्ट|यात्रा/i, ['truck', 'car', 'plane']],
  [/software|website|app\b|tech|digital|computer|सॉफ्टवेयर|कंप्यूटर/i, ['code', 'globe', 'idea']], [/farm|agri|organic|dairy|seed|खेती|जैविक|डेयरी/i, ['farm', 'leaf', 'tree']], [/gym|fitness|yoga|जिम|योग/i, ['fitness', 'leaf', 'heart']],
  [/finance|loan|insur|tax|account|लोन|बीमा|हिसाब/i, ['chart', 'money', 'shield']], [/law|legal|वकील|कानून/i, ['law', 'shield']], [/photo|video|studio|फोटो|स्टूडियो/i, ['camera', 'star']], [/gift|event|wedding|party|गिफ्ट|शादी/i, ['gift', 'spark', 'heart']],
  [/pet|animal|पशु/i, ['paw', 'heart']], [/factory|manufactur|machine|फैक्ट्री|कारखाना/i, ['factory', 'tools']], [/water|पानी/i, ['water', 'leaf']], [/shop|store|kirana|grocery|mart|trad|दुकान|किराना/i, ['store', 'cart', 'bag']],
];
/** Pictures that fit what the business does; a few general ones when no word is known. */
export function iconsFor(about: string): LogoIcon[] {
  const hit = WORDS.filter(([re]) => re.test(about)).flatMap(([, i]) => i);
  return [...new Set([...hit, ...(['star', 'spark', 'leaf', 'globe'] as LogoIcon[])])];
}

/** Eight different logos for a name; the next `round` gives eight others. */
export function quickLogos(name: string, tagline: string, about: string, round = 0): LogoSpec[] {
  const icons = iconsFor(`${about} ${name}`);
  const fonts = Object.keys(LOGO_FONTS) as LogoFont[], palettes = Object.values(LOGO_PALETTES);
  const shapes: LogoShape[] = ['circle', 'none', 'rounded', 'hexagon', 'none', 'shield', 'circle', 'none'];
  const layouts: LogoLayout[] = ['side', 'stacked', 'side', 'stacked', 'side', 'stacked', 'side', 'text'];
  return layouts.map((layout, i) => {
    const n = round * 8 + i;
    const [color, accent] = palettes[(n * 5 + round) % palettes.length];
    return { name, tagline, layout, shape: shapes[(i + round * 3) % shapes.length], icon: i % 4 === 2 ? 'letters' : icons[(n - Math.floor(n / 4)) % icons.length], font: fonts[(n + round) % fonts.length], color, accent };
  });
}

export interface NameIdea { name: string; meaning: string; tagline: string }
const BEFORE = ['Shree', 'Apna', 'Nav', 'Smart', 'Pratham', 'Sahaj', 'Bharat', 'Urban'], AFTER = ['Seva', 'Hub', 'Point', 'Studio', 'World', 'Kendra', 'Plus', 'Co.'];
/** Simple combinations of the owner's own word, for when AI is not switched on. */
export function quickNames(word: string, round = 0): NameIdea[] {
  const w = word.trim().replace(/\s+/g, ' ').slice(0, 24).replace(/^\p{L}/u, (c) => c.toUpperCase());
  if (!w) return [];
  return Array.from({ length: 8 }, (_, i) => { const n = (i + round * 3) % 8; return { name: i % 2 ? `${w} ${AFTER[n]}` : `${BEFORE[n]} ${w}`, meaning: '', tagline: '' }; });
}

// ── AI replies ──
const str = { type: 'string' } as const;
export const NAME_IDEAS_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['ideas'],
  properties: { ideas: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['name', 'meaning', 'tagline'], properties: { name: str, meaning: str, tagline: str } } } },
} as const;
export const LOGO_IDEAS_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['ideas'],
  properties: {
    ideas: {
      type: 'array', items: {
        type: 'object', additionalProperties: false, required: ['icon', 'shape', 'font', 'layout', 'palette', 'why'],
        properties: { icon: { type: 'string', enum: ['letters', ...LOGO_ICON_KEYS] }, shape: { type: 'string', enum: Object.keys(LOGO_SHAPES) }, font: { type: 'string', enum: Object.keys(LOGO_FONTS) }, layout: { type: 'string', enum: Object.keys(LOGO_LAYOUTS) }, palette: { type: 'string', enum: Object.keys(LOGO_PALETTES) }, why: str },
      },
    },
  },
} as const;
const clean = (v: unknown, max: number) => String(v ?? '').replace(/[\p{C}<>]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
/** Keeps only usable, different names from an AI reply. */
export function readNameIdeas(r: { ideas?: unknown }): NameIdea[] {
  const seen = new Set<string>();
  return (Array.isArray(r?.ideas) ? r.ideas : []).map((i) => ({ name: clean(i?.name, BRAND.nameMax), meaning: clean(i?.meaning, 160), tagline: clean(i?.tagline, BRAND.taglineMax) }))
    .filter((i) => i.name.length > 1 && !seen.has(i.name.toLowerCase()) && !!seen.add(i.name.toLowerCase())).slice(0, 12);
}
/** Turns AI choices into logos; a choice that is not on our lists is dropped. */
export function readLogoIdeas(r: { ideas?: unknown }, name: string, tagline: string): (LogoSpec & { why: string })[] {
  const has = (o: object, k: unknown) => typeof k === 'string' && Object.hasOwn(o, k);
  return (Array.isArray(r?.ideas) ? r.ideas : [])
    .filter((i) => i && (i.icon === 'letters' || has(LOGO_ICONS, i.icon)) && has(LOGO_SHAPES, i.shape) && has(LOGO_FONTS, i.font) && has(LOGO_LAYOUTS, i.layout) && has(LOGO_PALETTES, i.palette)).slice(0, 8)
    .map((i) => { const [color, accent] = LOGO_PALETTES[i.palette as LogoPalette]; return { name, tagline, icon: i.icon, shape: i.shape, font: i.font, layout: i.layout, color, accent, why: clean(i.why, 160) }; });
}

// ── Card and letterhead ──
export const CARD_STYLES = { clean: 'Clean', band: 'Colour band', dark: 'Full colour' } as const;
export type CardStyle = keyof typeof CARD_STYLES;
export const LETTER_STYLES = { line: 'Line', band: 'Colour band', side: 'Side strip' } as const;
export type LetterStyle = keyof typeof LETTER_STYLES;
export interface BrandContact { legalName: string; address: string; phone: string; email: string; website: string; gstin: string; regNo: string }
export const EMPTY_CONTACT: BrandContact = { legalName: '', address: '', phone: '', email: '', website: '', gstin: '', regNo: '' };

/**
 * What the law wants on a company's or LLP's letters and is still empty. Companies Act 2013, section 12(3)(c): name,
 * registered office address, CIN, telephone number and email (website if there is one). LLP Act 2008, section 21: name,
 * registered office address, registration number and the words that it is registered with limited liability.
 */
export function letterheadMissing(entity: string | null, c: BrandContact): (keyof BrandContact)[] {
  const need: (keyof BrandContact)[] = entity === 'private_limited' || entity === 'opc' ? ['legalName', 'address', 'regNo', 'phone', 'email'] : entity === 'llp' ? ['legalName', 'address', 'regNo'] : [];
  return need.filter((k) => !c[k].trim());
}
export const regNoLabel = (entity: string | null) => (entity === 'llp' ? 'LLPIN' : entity === 'private_limited' || entity === 'opc' ? 'CIN' : 'Registration no.');
export const letterheadNote = (entity: string | null) => (entity === 'llp' ? 'Registered with limited liability' : '');

export interface CardPerson { name: string; title: string; phone: string; email: string }
const vEsc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');
/** The contact behind the card's QR code: scanning it offers to save the person in the phone. Kept short (no address), as a small print with fine dots does not scan. */
export function cardVcard(p: CardPerson, org: string, c: Pick<BrandContact, 'website'>): string {
  const web = c.website.trim();
  return ['BEGIN:VCARD', 'VERSION:3.0', `N:;${vEsc(p.name)};;;`, `FN:${vEsc(p.name)}`, `ORG:${vEsc(org)}`, p.title && `TITLE:${vEsc(p.title)}`, p.phone && `TEL:${p.phone.replace(/[^\d+]/g, '')}`, p.email && `EMAIL:${vEsc(p.email)}`,
    web && `URL:${vEsc(/^https?:\/\//i.test(web) ? web : `https://${web}`)}`, 'END:VCARD'].filter(Boolean).join('\n');
}
