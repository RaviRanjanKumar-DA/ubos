import type { Metadata } from 'next';
import { appTitle, PRIVATE } from '@/lib/seo';

export const metadata: Metadata = { ...PRIVATE, ...appTitle('Shop counter') };

export default function Layout({ children }: { children: React.ReactNode }) { return children; }
