import type { Metadata } from 'next';
import { PRIVATE } from '@/lib/seo';

/** A file somebody shared by link: private, never in search results. */
export const metadata: Metadata = { ...PRIVATE, title: { absolute: 'A file for you' } };

export default function Layout({ children }: { children: React.ReactNode }) { return children; }
