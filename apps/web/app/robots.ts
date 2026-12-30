import type { MetadataRoute } from 'next';
import { SITE, absUrl } from '@/lib/seo';

/** Public website is crawlable; the signed-in app, console, print views and private customer links are not. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{
      userAgent: '*',
      allow: '/',
      disallow: ['/app/', '/counter', '/console', '/print/', '/api/', '/login/callback', '/portal/', '/sign/', '/certificate/', '/survey/', '/offer/', '/files/', '/service-partner', '/chat/', '/b/*/cancel/', '/e/*/t/', '/pay/*/o/', '/s/*/*/o/', '/s/*/*/cart'],
    }],
    sitemap: absUrl('/sitemap.xml'),
    host: SITE.url,
  };
}
