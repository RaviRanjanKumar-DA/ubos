import type { Metadata } from 'next';
import { SITE, pageMeta } from '@/lib/seo';

export const metadata: Metadata = pageMeta({
  title: 'Start a Free Trial',
  description: `Create your ${SITE.name} account and try leads, calling, WhatsApp, invoices, field sales and HR free. No card needed to start.`,
  path: '/signup',
});

export default function Layout({ children }: { children: React.ReactNode }) { return children; }
