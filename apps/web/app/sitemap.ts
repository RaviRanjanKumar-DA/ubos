import type { MetadataRoute } from 'next';
import { absUrl } from '@/lib/seo';
import { INDUSTRIES } from '@/lib/site-content';
import { LEGAL_DOCS } from '@/lib/legal';

/** Every public marketing page. Customer pages (forms, landing pages, events) belong to each tenant and are not listed. */
export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  const page = (path: string, priority: number, changeFrequency: 'weekly' | 'monthly' | 'yearly' = 'monthly') => ({ url: absUrl(path), lastModified: now, changeFrequency, priority });
  return [
    page('/', 1, 'weekly'),
    page('/features', 0.9),
    page('/pricing', 0.9, 'weekly'),
    page('/industries', 0.8),
    ...INDUSTRIES.map((i) => page(`/industries/${i.slug}`, 0.7)),
    page('/signup', 0.6),
    ...LEGAL_DOCS.map((d) => page(`/legal/${d.slug}`, 0.2, 'yearly')),
  ];
}
