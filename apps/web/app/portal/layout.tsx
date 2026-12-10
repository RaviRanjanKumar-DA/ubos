import type { Metadata } from 'next';
import { PRIVATE } from '@/lib/seo';

/** Customer portal: the page sets its own title from the business branding; never indexed. */
export const metadata: Metadata = { ...PRIVATE, title: { absolute: 'Customer portal' } };

export default function Layout({ children }: { children: React.ReactNode }) { return children; }
