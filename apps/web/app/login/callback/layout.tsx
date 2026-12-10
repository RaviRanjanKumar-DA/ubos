import type { Metadata } from 'next';
import { PRIVATE } from '@/lib/seo';

export const metadata: Metadata = { ...PRIVATE, title: 'Signing in…' };

export default function Layout({ children }: { children: React.ReactNode }) { return children; }
