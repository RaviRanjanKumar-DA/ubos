import type { Metadata } from 'next';
import { appTitle } from '@/lib/seo';

export const metadata: Metadata = appTitle('Webhooks & API');

export default function Layout({ children }: { children: React.ReactNode }) { return children; }
