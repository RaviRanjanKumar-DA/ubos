import type { Metadata, Viewport } from 'next';
import { Inter, Plus_Jakarta_Sans } from 'next/font/google';
import './globals.css';
import { DialogHost } from '@ubos/ui/Dialogs';
import { QueryProvider } from '@ubos/ui/QueryProvider';
import { THEME_BOOT } from '../lib/theme';

const body = Inter({ subsets: ['latin'], variable: '--font-body', display: 'swap' });
const heading = Plus_Jakarta_Sans({ subsets: ['latin'], variable: '--font-heading', display: 'swap' });

/** Private admin panel: titled for browser tabs, never indexed or followed. */
export const metadata: Metadata = {
  title: { default: 'Platform console | UBOS', template: '%s | UBOS Platform console' },
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
  referrer: 'same-origin',
  formatDetection: { telephone: false, email: false, address: false },
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#5a3bd6' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${body.variable} ${heading.variable}`} suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: THEME_BOOT }} /></head>
      <body><QueryProvider>{children}</QueryProvider><DialogHost /></body>
    </html>
  );
}
