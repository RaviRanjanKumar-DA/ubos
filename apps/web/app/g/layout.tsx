import type { Metadata } from 'next';
import { TENANT_PUBLIC } from '@/lib/seo';

/** A business's public gallery. */
export const metadata: Metadata = { ...TENANT_PUBLIC, title: { absolute: 'Gallery' } };

export default function Layout({ children }: { children: React.ReactNode }) { return children; }
