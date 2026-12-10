import type { Metadata } from 'next';
import { SITE } from '@/lib/seo';

export const metadata: Metadata = { title: { absolute: `Sign in | Platform console | ${SITE.name}` } };

export default function Layout({ children }: { children: React.ReactNode }) { return children; }
