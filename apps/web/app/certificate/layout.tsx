import type { Metadata } from 'next';
import { PRIVATE } from '@/lib/seo';

/** The check page of one person's certificate: not in search results. */
export const metadata: Metadata = { ...PRIVATE, title: { absolute: 'Certificate' } };

export default function Layout({ children }: { children: React.ReactNode }) { return children; }
