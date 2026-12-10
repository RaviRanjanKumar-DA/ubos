import type { Metadata } from 'next';
import { TENANT_PUBLIC } from '@/lib/seo';

/** A business's public help centre. Indexable so customers can find answers from search engines. */
export const metadata: Metadata = { ...TENANT_PUBLIC, title: { absolute: 'Help centre' } };

export default function Layout({ children }: { children: React.ReactNode }) { return children; }
