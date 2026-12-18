import type { Metadata } from 'next';
import { SITE, pageMeta } from '@/lib/seo';
import { SiteVisit } from '@/components/SiteVisit';

export const metadata: Metadata = pageMeta({
  title: 'Buy Licences',
  description: `Choose your ${SITE.name} plan and number of users, create your account and pay online by card, UPI or net banking.`,
  path: '/buy',
});

export default function Layout({ children }: { children: React.ReactNode }) { return <><SiteVisit />{children}</>; }
