import { LOGO_FONTS, logoSvg, type BrandContact, type CardPerson, type CardStyle, type LetterStyle, type LogoFont, type LogoInk, type LogoSpec } from '@ubos/shared';
import { api, apiUpload } from '@/lib/api';

export interface Kit { name: string; tagline: string; about: string; color: string; accent: string; spec: LogoSpec | null; contact: BrandContact; cardStyle: CardStyle; letterStyle: LetterStyle }
export interface KitView { saved: boolean; hasLogo: boolean; aiOn: boolean; entity: string | null; kit: Kit }
export const brand = <T,>(path = '', method = 'GET', body?: unknown) => api<T>(`/api/v1/brand-kit${path}`, { method, body, noWorkspace: true });
export const uploadLogo = (picture: Blob, own: boolean) => apiUpload(`/api/v1/brand-kit/logo${own ? '?own=1' : ''}`, new Blob([picture], { type: 'application/octet-stream' }));

// ── Fonts: loaded once per font, and put inside the logo file so it looks the same everywhere ──
const dataUrl = (b: Blob) => new Promise<string>((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => bad(r.error); r.readAsDataURL(b); });
const HINDI = 'U+0900-097F,U+1CD0-1CF9,U+200C-200D,U+20A8,U+20B9,U+25CC,U+A830-A839,U+A8E0-A8FF';
const loaded = new Map<LogoFont, Promise<string>>();

function fontCss(font: LogoFont): Promise<string> {
  let p = loaded.get(font);
  if (!p) {
    p = (async () => {
      const [latin, hindi] = await Promise.all(['latin', 'devanagari'].map(async (s) => {
        const r = await fetch(`/fonts/brand/${font}-${s}.woff2`);
        if (!r.ok) throw new Error('Could not load the font. Check your internet and try again.');
        return dataUrl(await r.blob());
      }));
      const weight = String(LOGO_FONTS[font].weight), family = `brand-${font}`;
      const faces = [new FontFace(family, `url(${latin})`, { weight }), new FontFace(family, `url(${hindi})`, { weight, unicodeRange: HINDI })];
      await Promise.all(faces.map((f) => f.load().then((x) => document.fonts.add(x))));
      return `@font-face{font-family:${family};font-weight:${weight};src:url(${latin})}@font-face{font-family:${family};font-weight:${weight};src:url(${hindi});unicode-range:${HINDI}}`;
    })();
    p.catch(() => loaded.delete(font));
    loaded.set(font, p);
  }
  return p;
}

let ruler: CanvasRenderingContext2D | null = null;
/** The logo as an SVG text with its font inside. */
export async function drawLogo(spec: LogoSpec, ink: LogoInk = 'color') {
  const css = await fontCss(spec.font);
  ruler ??= document.createElement('canvas').getContext('2d')!;
  const c = ruler;
  return logoSvg(spec, (text, size) => { c.font = `${LOGO_FONTS[spec.font].weight} ${size}px brand-${spec.font}, sans-serif`; return c.measureText(text).width; }, { ink, fontCss: css });
}
export const svgUrl = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

/** A sharp PNG, clear background unless `paper` is given. */
export async function logoPng(spec: LogoSpec, ink: LogoInk = 'color', paper?: string, longSide = 1600): Promise<Blob> {
  const { svg, width, height } = await drawLogo(spec, ink);
  const img = new Image();
  img.src = svgUrl(svg);
  await img.decode();
  const k = longSide / Math.max(width, height);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * k); canvas.height = Math.round(height * k);
  const g = canvas.getContext('2d')!;
  if (paper) { g.fillStyle = paper; g.fillRect(0, 0, canvas.width, canvas.height); }
  g.drawImage(img, 0, 0, canvas.width, canvas.height);
  return new Promise((ok, bad) => canvas.toBlob((b) => (b ? ok(b) : bad(new Error('Could not make the picture'))), 'image/png'));
}

/** The picture for cards and letters: drawn again in the wanted ink, or the uploaded file (`own`). */
export async function kitLogo(v: KitView, ink: LogoInk): Promise<{ url: string; own: boolean } | null> {
  if (v.kit.spec) return { url: svgUrl((await drawLogo(v.kit.spec, ink)).svg), own: false };
  return v.hasLogo ? { url: await dataUrl(await brand<Blob>('/logo')), own: true } : null;
}

export function saveFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  URL.revokeObjectURL(url);
}
export const fileName = (name: string) => name.replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'logo';

/** What was typed on the card and letter forms, for the print page in the same tab only. */
export interface Letter { date: string; to: string; subject: string; body: string; from: string }
const KEYS = { card: 'ubos.brand.card', letter: 'ubos.brand.letter' } as const;
interface Drafts { card: CardPerson; letter: Letter }
export const draft = {
  get<K extends keyof Drafts>(k: K): Drafts[K] | null { try { return JSON.parse(sessionStorage.getItem(KEYS[k]) ?? 'null'); } catch { return null; } },
  set<K extends keyof Drafts>(k: K, v: Drafts[K]) { try { sessionStorage.setItem(KEYS[k], JSON.stringify(v)); } catch { /* private window */ } },
};
