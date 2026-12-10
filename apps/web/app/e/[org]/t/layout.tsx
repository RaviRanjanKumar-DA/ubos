import type { Metadata } from 'next';
import { PRIVATE } from '@/lib/seo';

/** Private event tickets: never indexed. */
export const metadata: Metadata = { ...PRIVATE, title: { absolute: 'Your ticket' } };

export default function Layout({ children }: { children: React.ReactNode }) { return children; }
