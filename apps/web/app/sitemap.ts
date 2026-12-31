import type { MetadataRoute } from 'next';
import { absUrl } from '@/lib/seo';
import { shownIndustries } from '@ubos/shared';
import { siteTexts } from '@/lib/site-features';
import { LEGAL_SLUGS } from '@/lib/legal';

/** Every public marketing page. Customer pages (forms, landing pages, events) belong to each tenant and are not listed. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const industries = shownIndustries(await siteTexts());
  const now = new Date();
  const page = (path: string, priority: number, changeFrequency: 'weekly' | 'monthly' | 'yearly' = 'monthly') => ({ url: absUrl(path), lastModified: now, changeFrequency, priority });
  return [
    page('/', 1, 'weekly'),
    page('/features', 0.9),
    page('/pricing', 0.9, 'weekly'),
    page('/industries', 0.8),
    ...industries.map((i) => page(`/industries/${i.slug}`, 0.7)),
    page('/signup', 0.6),
    ...LEGAL_SLUGS.map((d) => page(`/legal/${d}`, 0.2, 'yearly')),
  ];
}
