import type { Metadata } from 'next';
import { PRIVATE } from '@/lib/seo';

/** Print views of invoices, quotes, receipts and contracts: never indexed. */
export const metadata: Metadata = { ...PRIVATE, title: { absolute: 'Print' } };

export default function Layout({ children }: { children: React.ReactNode }) { return children; }
