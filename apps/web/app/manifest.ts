import type { MetadataRoute } from 'next';
import { SITE } from '@/lib/seo';

/** Web app manifest: name, colours and the Signal Wave icons used when UBOS is added to a phone's home screen. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: SITE.name,
    short_name: SITE.name,
    description: SITE.description,
    start_url: '/app',
    scope: '/',
    display: 'standalone',
    background_color: '#f7f4ee',
    theme_color: '#0f5c4c',
    icons: [
      { src: '/icon.svg', type: 'image/svg+xml', sizes: 'any', purpose: 'any' },
      { src: '/icon-192.png', type: 'image/png', sizes: '192x192', purpose: 'any' },
      { src: '/icon-512.png', type: 'image/png', sizes: '512x512', purpose: 'any' },
      { src: '/icon-maskable-512.png', type: 'image/png', sizes: '512x512', purpose: 'maskable' },
    ],
  };
}
