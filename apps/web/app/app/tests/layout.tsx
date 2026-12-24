import type { Metadata } from 'next';
import { appTitle } from '@/lib/seo';

export const metadata: Metadata = appTitle('Tests and assignments');

export default function Layout({ children }: { children: React.ReactNode }) { return children; }
