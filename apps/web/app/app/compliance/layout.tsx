import type { Metadata } from 'next';
import { appTitle } from '@/lib/seo';

export const metadata: Metadata = appTitle('Compliance (ISO 27001)');

export default function Layout({ children }: { children: React.ReactNode }) { return children; }
