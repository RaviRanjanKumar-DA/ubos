import type { Metadata } from 'next';
import { PRIVATE } from '@/lib/seo';

/** An offer letter: private, never in search results. */
export const metadata: Metadata = { ...PRIVATE, title: { absolute: 'Your offer letter' } };

export default function Layout({ children }: { children: React.ReactNode }) { return children; }
