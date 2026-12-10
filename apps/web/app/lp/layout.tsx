import type { Metadata } from 'next';
import { TENANT_PUBLIC } from '@/lib/seo';

/** A business's landing page; the page sets its own SEO title once loaded. */
export const metadata: Metadata = { ...TENANT_PUBLIC, title: { absolute: 'Landing page' } };

export default function Layout({ children }: { children: React.ReactNode }) { return children; }
