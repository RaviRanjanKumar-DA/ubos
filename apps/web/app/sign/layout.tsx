import type { Metadata } from 'next';
import { PRIVATE } from '@/lib/seo';

/** Private signing links: never indexed. */
export const metadata: Metadata = { ...PRIVATE, title: { absolute: 'Sign document' } };

export default function Layout({ children }: { children: React.ReactNode }) { return children; }
