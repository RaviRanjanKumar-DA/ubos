import type { Metadata } from 'next';
import { AppShell } from '@/components/AppShell';
import { QueryProvider } from '@/components/QueryProvider';
import { PRIVATE, SITE } from '@/lib/seo';

/** The signed-in app: every page has a tab title (set in its folder's layout.tsx) but is never indexed. */
export const metadata: Metadata = { ...PRIVATE, title: { absolute: SITE.name } };

export default function TenantLayout({ children }: { children: React.ReactNode }) {
  return <QueryProvider><AppShell>{children}</AppShell></QueryProvider>;
}
