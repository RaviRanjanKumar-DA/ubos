import type { Metadata } from 'next';
import { appTitle } from '@/lib/seo';

export const metadata: Metadata = appTitle('AI assistants');

export default function Layout({ children }: { children: React.ReactNode }) { return children; }
