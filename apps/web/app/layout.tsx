import type { Metadata, Viewport } from 'next';
import { Inter, Plus_Jakarta_Sans } from 'next/font/google';
import './globals.css';
import { DialogHost } from '@/components/Dialogs';
import { GoogleTagGuard } from '@/components/GoogleTagGuard';
import { THEME_BOOT } from '@/lib/theme-boot';
import { SITE } from '@/lib/seo';

const body = Inter({ subsets: ['latin'], variable: '--font-body', display: 'swap' });
const heading = Plus_Jakarta_Sans({ subsets: ['latin'], variable: '--font-heading', display: 'swap' });

/** Site-wide defaults. Public pages override title/description; the app and console layouts add noindex. */
export const metadata: Metadata = {
  metadataBase: new URL(SITE.url),
  title: { default: `${SITE.name} | ${SITE.tagline}`, template: `%s | ${SITE.name}` },
  description: SITE.description,
  applicationName: SITE.name,
  keywords: SITE.keywords,
  authors: [{ name: SITE.legalName, url: SITE.url }],
  creator: SITE.legalName,
  publisher: SITE.legalName,
  formatDetection: { telephone: false, email: false, address: false },
  robots: { index: true, follow: true, googleBot: { index: true, follow: true, 'max-image-preview': 'large', 'max-snippet': -1 } },
  openGraph: { type: 'website', siteName: SITE.name, locale: SITE.locale, url: '/', title: `${SITE.name} | ${SITE.tagline}`, description: SITE.description },
  twitter: { card: 'summary_large_image', title: `${SITE.name} | ${SITE.tagline}`, description: SITE.description, ...(SITE.twitter ? { site: SITE.twitter } : {}) },
  ...(process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION ? { verification: { google: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION } } : {}),
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#0f5c4c' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${body.variable} ${heading.variable}`} suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: THEME_BOOT }} /></head>
      <body>{children}<DialogHost /><GoogleTagGuard /></body>
    </html>
  );
}
