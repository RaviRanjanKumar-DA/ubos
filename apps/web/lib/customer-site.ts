import type { Metadata } from 'next';
import { pictureSrc, siteMeta, type SitePage, type SiteView } from '@ubos/shared';
import { PUBLIC_API } from '@/lib/public-api';

export type FoundSite =
  | { found: true; kind: 'website'; site: SiteView; /** Its online store (8.33), open at /shop. */ shop: string | null; domain: string | null; trackingKey: string | null }
  | { found: true; kind: 'landing'; org: string; slug: string; title: string; description: string | null };

// Kept a short while in memory: a whole site is one small answer, and visitors come in bursts. Changes show within a minute.
const KEEP_MS = 60_000, MAX = 500;
const kept = new Map<string, { at: number; v: Promise<FoundSite | null> }>();
async function read(path: string): Promise<FoundSite | null> {
  const r = await fetch(`${PUBLIC_API}/public/sites/${path}`, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`Site answer ${r.status}`);
  const v = await r.json();
  return v.found ? v : null;
}
function load(path: string): Promise<FoundSite | null> {
  const old = kept.get(path);
  if (old && Date.now() - old.at < KEEP_MS) return old.v;
  if (kept.size >= MAX) kept.delete(kept.keys().next().value!);
  const v = read(path);
  kept.delete(path);
  kept.set(path, { at: Date.now(), v });
  v.catch(() => kept.delete(path));
  return v;
}
const part = (s: string) => encodeURIComponent(decode(s));
const decode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
export const siteBySlug = (org: string, slug: string) => load(`${part(org)}/${part(slug)}`);
export const siteByHost = (host: string) => load(`host/${part(host)}`);

export const pageOf = (site: SiteView, path: string[] | undefined): SitePage | undefined => ((path?.length ?? 0) > 1 ? undefined : site.pages.find((p) => p.slug === (path?.[0] ?? '')));

/** Title, description and share picture of a customer's page, with nothing of UBOS in it. */
export function siteMetadata(site: SiteView, page: SitePage, origin: string): Metadata {
  const m = siteMeta(site, page), url = `${origin}/${page.slug}`.replace(/\/$/, '') || '/';
  const hero = page.blocks.find((b) => b.type === 'hero')?.image;
  const image = pictureSrc(typeof hero === 'string' ? hero : site.info.logo, PUBLIC_API);
  return {
    ...PLAIN, title: { absolute: m.title }, description: m.description, alternates: { canonical: url },
    openGraph: { type: 'website', siteName: site.name, title: m.title, description: m.description, url, ...(image ? { images: [image] } : {}) },
    twitter: { card: image ? 'summary_large_image' : 'summary', title: m.title, description: m.description },
    ...(site.info.logo ? { icons: { icon: pictureSrc(site.info.logo, PUBLIC_API) } } : { icons: { icon: 'data:,' } }),
  };
}
/** Takes away the UBOS defaults of the root layout. */
export const PLAIN: Metadata = { keywords: null, applicationName: null, authors: null, creator: null, publisher: null, robots: { index: true, follow: true }, verification: {} };
