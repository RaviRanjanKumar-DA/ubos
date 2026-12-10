import type { Metadata } from 'next';
import { PRIVATE } from '@/lib/seo';

/** Website chat window opened inside customer sites: never indexed. */
export const metadata: Metadata = { ...PRIVATE, title: { absolute: 'Chat' } };

export default function Layout({ children }: { children: React.ReactNode }) { return children; }
