import type { Metadata } from 'next';
import { Welcome } from '@/components/welcome/Welcome';
import { PRIVATE } from '@/lib/seo';

/** Where a sign-up or a first purchase ends on the website, so that ads can be measured without the tag on a password page. */
export const metadata: Metadata = { ...PRIVATE, title: 'Welcome' };
export default function Page() { return <Welcome />; }
