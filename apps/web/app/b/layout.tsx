import type { Metadata } from 'next';
import { TENANT_PUBLIC } from '@/lib/seo';

/** A business's public booking link. */
export const metadata: Metadata = { ...TENANT_PUBLIC, title: { absolute: 'Book an appointment' } };

export default function Layout({ children }: { children: React.ReactNode }) { return children; }
