import type { Metadata } from 'next';
import { appTitle } from '@/lib/seo';

export const metadata: Metadata = { ...appTitle('Partner orders'), robots: { index: false, follow: false } };

export default function Layout({ children }: { children: React.ReactNode }) { return children; }
