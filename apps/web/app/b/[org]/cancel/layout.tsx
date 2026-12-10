import type { Metadata } from 'next';
import { PRIVATE } from '@/lib/seo';

/** Private booking cancellation links: never indexed. */
export const metadata: Metadata = { ...PRIVATE, title: { absolute: 'Cancel booking' } };

export default function Layout({ children }: { children: React.ReactNode }) { return children; }
