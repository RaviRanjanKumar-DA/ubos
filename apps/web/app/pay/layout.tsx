import type { Metadata } from 'next';
import { TENANT_PUBLIC } from '@/lib/seo';

/** A business's checkout page; the page sets its own title once loaded. */
export const metadata: Metadata = { ...TENANT_PUBLIC, title: { absolute: 'Checkout' } };

export default function Layout({ children }: { children: React.ReactNode }) { return children; }
