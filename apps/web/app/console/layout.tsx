import type { Metadata } from 'next';
import { QueryProvider } from '@/components/QueryProvider';
import { PRIVATE, SITE } from '@/lib/seo';

/** Platform console: titled for browser tabs, never indexed (also disallowed in robots.txt). */
export const metadata: Metadata = { ...PRIVATE, title: { absolute: `Platform console | ${SITE.name}` } };

export default function Layout({ children }: { children: React.ReactNode }) { return <QueryProvider>{children}</QueryProvider>; }
