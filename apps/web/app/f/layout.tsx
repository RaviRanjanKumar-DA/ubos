import type { Metadata } from 'next';
import { TENANT_PUBLIC } from '@/lib/seo';

/** A business's public web form. Indexable so businesses can share and rank their forms. */
export const metadata: Metadata = { ...TENANT_PUBLIC, title: { absolute: 'Form' } };

export default function Layout({ children }: { children: React.ReactNode }) { return children; }
