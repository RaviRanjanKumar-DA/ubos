import type { Metadata } from 'next';
import { PRIVATE } from '@/lib/seo';

export const metadata: Metadata = { ...PRIVATE, title: 'Opening UBOS' };
export default function Layout({ children }: { children: React.ReactNode }) { return children; }
