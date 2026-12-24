import type { Metadata } from 'next';
import { PRIVATE } from '@/lib/seo';

/** A customer's survey link: private, never in search results. */
export const metadata: Metadata = { ...PRIVATE, title: { absolute: 'Your feedback' } };

export default function Layout({ children }: { children: React.ReactNode }) { return children; }
