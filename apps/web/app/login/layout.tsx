import type { Metadata } from 'next';
import { SITE } from '@/lib/seo';

export const metadata: Metadata = {
  title: 'Sign in',
  description: `Sign in to your ${SITE.name} account.`,
  alternates: { canonical: '/login' },
  robots: { index: true, follow: false },
};

export default function Layout({ children }: { children: React.ReactNode }) { return children; }
