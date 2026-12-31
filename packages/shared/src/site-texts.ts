import { FAQS, INDUSTRIES, type Industry } from './site-content';
import { SITE_FEATURES, type FeatureGroup } from './site-features';

/**
 * The owner's own words on the public website (Platform Console → Website). Whatever is empty keeps the text that comes
 * with UBOS, so a new version can still improve what the owner never touched. Plain text only: no HTML is ever read.
 */
export interface Faq { q: string; a: string }
export interface SiteTexts {
  headline: string; intro: string; demoUrl: string; notice: string; noticeUrl: string;
  /** null = the questions that come with UBOS. */ faqs: Faq[] | null;
  /** Industries that are not shown, by slug. */ hidden: string[];
  /** Own title or text of a feature, by its id. */ features: Record<string, { title: string; text: string }>;
}
export const SITE_TEXT_LIMITS = { headline: 90, intro: 400, demoUrl: 300, notice: 160, noticeUrl: 300, q: 160, a: 900, faqs: 30, title: 80, text: 400 } as const;

const line = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
/** A page of the website (/f/…) or an https address. Anything else, such as javascript:, is no link. */
export function isSiteLink(v: string): boolean {
  if (/[\s\\<>"]/.test(v)) return false;
  if (/^\/(?!\/)/.test(v)) return true;
  try { const u = new URL(v); return u.protocol === 'https:' && !u.username && !u.password; } catch { return false; }
}
const link = (v: unknown, max: number) => { const s = line(v, max); return isSiteLink(s) ? s : ''; };

/** Reads whatever is stored or received into complete, safe texts. */
export function cleanSiteTexts(raw: unknown): SiteTexts {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const own = o.features && typeof o.features === 'object' ? (o.features as Record<string, unknown>) : {};
  const faqs = Array.isArray(o.faqs) ? o.faqs.slice(0, SITE_TEXT_LIMITS.faqs).map((f) => ({ q: line(f?.q, SITE_TEXT_LIMITS.q), a: line(f?.a, SITE_TEXT_LIMITS.a) })).filter((f) => f.q && f.a) : null;
  return {
    headline: line(o.headline, SITE_TEXT_LIMITS.headline), intro: line(o.intro, SITE_TEXT_LIMITS.intro), demoUrl: link(o.demoUrl, SITE_TEXT_LIMITS.demoUrl),
    notice: line(o.notice, SITE_TEXT_LIMITS.notice), noticeUrl: link(o.noticeUrl, SITE_TEXT_LIMITS.noticeUrl), faqs,
    hidden: Array.isArray(o.hidden) ? INDUSTRIES.map((i) => i.slug).filter((s) => (o.hidden as unknown[]).includes(s)) : [],
    features: Object.fromEntries(SITE_FEATURES.flatMap((f) => {
      const x = Object.hasOwn(own, f.id) ? (own[f.id] as { title?: unknown; text?: unknown } | null) : null;
      const title = line(x?.title, SITE_TEXT_LIMITS.title), text = line(x?.text, SITE_TEXT_LIMITS.text);
      return title || text ? [[f.id, { title, text }]] : [];
    })),
  };
}
export const shownFaqs = (t: SiteTexts): Faq[] => t.faqs ?? FAQS;
export const shownIndustries = (t: SiteTexts): Industry[] => INDUSTRIES.filter((i) => !t.hidden.includes(i.slug));
/** The feature groups with the owner's titles and texts. */
export const withOwnWords = (groups: FeatureGroup[], t: SiteTexts): FeatureGroup[] =>
  groups.map((g) => ({ ...g, features: g.features.map((f) => (Object.hasOwn(t.features, f.id) ? { ...f, title: t.features[f.id].title || f.title, text: t.features[f.id].text || f.text } : f)) }));
