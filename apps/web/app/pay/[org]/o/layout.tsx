import type { Metadata } from 'next';
import { PRIVATE } from '@/lib/seo';

/** Private order pages: never indexed. */
export const metadata: Metadata = { ...PRIVATE, title: { absolute: 'Your order' } };

export default function Layout({ children }: { children: React.ReactNode }) { return children; }
